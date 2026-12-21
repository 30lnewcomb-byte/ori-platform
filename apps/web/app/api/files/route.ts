import { auth } from '@clerk/nextjs/server'
import { del, put } from '@vercel/blob'
import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { db, ensureFileSchema } from '../../../lib/db'

export const runtime = 'nodejs'

const MAX_FILE_BYTES = 3.5 * 1024 * 1024
const MAX_EXTRACTED_CHARS = 2400
const MAX_DATABASE_STORAGE_PER_USER = 50 * 1024 * 1024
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
  const fileBytes = await file.arrayBuffer()
  const id = randomUUID()
  const pathname = `users/${userId}/uploads/${id}-${name}`
  const hasBlobOidc = Boolean(process.env.BLOB_STORE_ID && process.env.VERCEL_OIDC_TOKEN)
  const hasBlobToken = Boolean(process.env.BLOB_READ_WRITE_TOKEN)
  const useBlob = hasBlobOidc || hasBlobToken

  let blob: Awaited<ReturnType<typeof put>> | null = null
  try {
    await ensureFileSchema()
    const sql = db()
    let blobPathname: string | null = null
    let contentBase64: string | null = null

    if (useBlob) {
      blob = await put(pathname, new Uint8Array(fileBytes), {
        access: 'private',
        addRandomSuffix: true,
      })
      blobPathname = blob.pathname
    } else {
      const usageRows = await sql`
        SELECT COALESCE(SUM(size), 0)::bigint AS used_bytes
        FROM ori_files
        WHERE user_id = ${userId} AND content_base64 IS NOT NULL
      `
      if (!Array.isArray(usageRows) || !usageRows[0]) {
        throw new Error('Could not verify private file storage usage.')
      }
      const usage = Number(
        (usageRows[0] as { used_bytes?: string | number }).used_bytes,
      )
      if (!Number.isFinite(usage) || usage < 0) {
        throw new Error('Could not verify private file storage usage.')
      }
      if (usage + file.size > MAX_DATABASE_STORAGE_PER_USER) {
        return NextResponse.json(
          {
            error: 'Your private database file allowance is full. Connect a private Vercel Blob store to increase file capacity.',
            code: 'DATABASE_FILE_QUOTA_EXCEEDED',
          },
          { status: 413 },
        )
      }
      contentBase64 = Buffer.from(fileBytes).toString('base64')
    }

    await sql`
      INSERT INTO ori_files (id, user_id, blob_pathname, content_base64, name, content_type, size)
      VALUES (${id}, ${userId}, ${blobPathname}, ${contentBase64}, ${name}, ${contentType}, ${file.size})
    `

    return NextResponse.json({
      id,
      name,
      size: file.size,
      contentType,
      extractedText,
      storage: useBlob ? 'private-blob' : 'private-database',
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
      { error: 'Ori could not store that file. Please try again.', code: 'FILE_UPLOAD_FAILED' },
      { status: 503 },
    )
  }
}
