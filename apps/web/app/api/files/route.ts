import { auth } from '@clerk/nextjs/server'
import { del, put } from '@vercel/blob'
import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { db, ensureFileSchema } from '../../../lib/db'

export const runtime = 'nodejs'

const MAX_FILE_BYTES = 3.5 * 1024 * 1024
const MAX_EXTRACTED_CHARS = 2400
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

async function extractText(file: File, extension: string): Promise<string | null> {
  if (!TEXT_EXTENSIONS.has(extension)) return null
  try {
    const bytes = await file.arrayBuffer()
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (text.includes('\0')) return null
    return text.slice(0, MAX_EXTRACTED_CHARS)
  } catch {
    // Binary STL and other binary variants are stored, but are not treated as text.
    return null
  }
}

export async function POST(request: Request) {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.', code: 'UNAUTHORIZED' }, { status: 401 })
  }

  const hasBlobOidc = Boolean(process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN)
  const hasBlobToken = Boolean(process.env.BLOB_READ_WRITE_TOKEN)
  if (!hasBlobOidc && !hasBlobToken) {
    return NextResponse.json(
      { error: 'Private file storage is not connected to Ori Platform yet.', code: 'FILE_STORAGE_NOT_CONFIGURED' },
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
  const id = randomUUID()
  const pathname = `users/${userId}/uploads/${id}-${name}`

  let blob: Awaited<ReturnType<typeof put>> | null = null
  try {
    blob = await put(pathname, file, {
      access: 'private',
      addRandomSuffix: true,
    })

    await ensureFileSchema()
    const sql = db()
    await sql`
      INSERT INTO ori_files (id, user_id, blob_pathname, name, content_type, size)
      VALUES (${id}, ${userId}, ${blob.pathname}, ${name}, ${contentType}, ${file.size})
    `

    return NextResponse.json({
      id,
      name,
      size: file.size,
      contentType,
      extractedText,
    })
  } catch (error) {
    if (blob) {
      try {
        await del(blob.url)
      } catch {
        console.error('Ori file upload cleanup failed.')
      }
    }
    console.error('Ori file upload failed:', error)
    return NextResponse.json(
      { error: 'Ori could not store that file. Check that private file storage is connected.' , code: 'FILE_UPLOAD_FAILED' },
      { status: 503 },
    )
  }
}
