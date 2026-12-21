import { auth } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { db, ensureFileSchema } from '../../../lib/db'
import { neonObjectStorageConfigured, putNeonObject, deleteNeonObject } from '../../../lib/neon-storage'

export const runtime = 'nodejs'

const MAX_FILE_BYTES = 3.5 * 1024 * 1024
const MAX_EXTRACTED_CHARS = 2400
const MAX_STORAGE_PER_USER = 100 * 1024 * 1024
const TEMPORARY_FILE_TTL_HOURS = 24
const ALLOWED_EXTENSIONS = new Set([
  'txt', 'md', 'csv', 'json', 'yaml', 'yml',
  'py', 'js', 'ts', 'tsx', 'jsx', 'html', 'css', 'sql',
  'scad', 'obj', 'stl', 'step', 'stp', 'gltf',
  'glb', '3mf', 'pdf', 'png', 'jpg', 'jpeg', 'webp',
])
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'csv', 'json', 'yaml', 'yml',
  'py', 'js', 'ts', 'tsx', 'jsx', 'html', 'css', 'sql',
  'scad', 'obj', 'stl', 'step', 'stp', 'gltf',
])

function safeFileName(name: string) {
  return name
    .split(/[\\/]/)
    .pop()!
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\s+/g, '-')
    .slice(0, 100)
}

function userStorageScope(userId: string) {
  return Buffer.from(userId, 'utf8').toString('base64url')
}

async function extractText(file: File, extension: string): Promise<string | null> {
  if (!TEXT_EXTENSIONS.has(extension)) return null
  try {
    const bytes = await file.arrayBuffer()
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (text.includes('\0')) return null
    return text.slice(0, MAX_EXTRACTED_CHARS)
  } catch {
    // Binary STL and other binary variants are stored as files, never parsed as text.
    return null
  }
}

export async function POST(request: Request) {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.', code: 'UNAUTHORIZED' }, { status: 401 })
  }
  if (!neonObjectStorageConfigured()) {
    return NextResponse.json(
      { error: 'Neon Object Storage is not configured for this deployment yet.', code: 'NEON_STORAGE_NOT_CONFIGURED' },
      { status: 503 },
    )
  }

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return NextResponse.json({ error: 'A valid multipart file upload is required.' }, { status: 400 })
  }

  const file = form.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Choose a file to upload.' }, { status: 400 })
  }
  if (file.size <= 0) {
    return NextResponse.json({ error: 'The selected file is empty.' }, { status: 400 })
  }
  if (file.size > MAX_FILE_BYTES) {
    return NextResponse.json({ error: 'Files must be 3.5 MB or smaller right now.' }, { status: 413 })
  }

  const name = safeFileName(file.name)
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  if (!name || !extension || !ALLOWED_EXTENSIONS.has(extension)) {
    return NextResponse.json(
      { error: 'That file type is not supported yet. Try a text, code, document, or common 3D model file.' },
      { status: 415 },
    )
  }

  const contentType = file.type || 'application/octet-stream'
  const extractedText = await extractText(file, extension)
  const fileBytes = new Uint8Array(await file.arrayBuffer())
  const id = randomUUID()
  const scope = userStorageScope(userId)
  const temporaryKey = `temporary/${scope}/${id}/${name}`
  let objectUploaded = false

  try {
    await ensureFileSchema()
    const sql = db()
    const usageRows = await sql`
      SELECT COALESCE(SUM(size), 0)::bigint AS used_bytes
      FROM ori_files
      WHERE user_id = ${userId} AND storage_provider = 'neon-object-storage'
    `
    if (!Array.isArray(usageRows) || !usageRows[0]) {
      throw new Error('Could not verify private Neon file storage usage.')
    }
    const usedBytes = Number((usageRows[0] as { used_bytes?: number | string }).used_bytes)
    if (!Number.isFinite(usedBytes) || usedBytes < 0) {
      throw new Error('Could not verify private Neon file storage usage.')
    }
    if (usedBytes + file.size > MAX_STORAGE_PER_USER) {
      return NextResponse.json(
        { error: 'This account has reached its current 100 MB file-storage allowance.', code: 'NEON_FILE_QUOTA_EXCEEDED' },
        { status: 413 },
      )
    }

    await putNeonObject(temporaryKey, fileBytes, contentType)
    objectUploaded = true
    await sql`
      INSERT INTO ori_files (
        id, user_id, blob_pathname, content_base64, object_key,
        storage_provider, status, expires_at, name, content_type, size
      )
      VALUES (
        ${id}, ${userId}, NULL, NULL, ${temporaryKey},
        'neon-object-storage', 'pending',
        NOW() + (${TEMPORARY_FILE_TTL_HOURS} * INTERVAL '1 hour'),
        ${name}, ${contentType}, ${file.size}
      )
    `

    return NextResponse.json({
      id,
      name,
      size: file.size,
      contentType,
      extractedText,
      storage: 'neon-object-storage',
      status: 'temporary',
    })
  } catch (error) {
    if (objectUploaded) {
      try {
        await deleteNeonObject(temporaryKey)
      } catch {
        console.error('Temporary Neon file cleanup failed.')
      }
    }
    console.error('Ori Neon file upload failed:', error)
    return NextResponse.json(
      { error: 'Ori could not store that file in Neon Object Storage. Please try again.', code: 'FILE_UPLOAD_FAILED' },
      { status: 503 },
    )
  }
}
