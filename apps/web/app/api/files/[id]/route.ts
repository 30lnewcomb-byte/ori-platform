import { auth } from '@clerk/nextjs/server'
import { del } from '@vercel/blob'
import { NextResponse } from 'next/server'
import { db, ensureFileSchema } from '../../../../lib/db'
import { deleteNeonObject } from '../../../../lib/neon-storage'
import { getUserFileRecord, readUserFileBytes } from '../../../../lib/ori-files'

export const runtime = 'nodejs'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  }
  const { id } = await params
  if (!id || id.length > 100) {
    return NextResponse.json({ error: 'Invalid file ID.' }, { status: 400 })
  }

  try {
    const { file, bytes } = await readUserFileBytes(userId, id, false)
    const body = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer
    return new Response(body, {
      headers: {
        'Content-Type': file.content_type || 'application/octet-stream',
        'Content-Length': String(bytes.byteLength),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ori could not retrieve that file.'
    if (message.includes('not found')) {
      return NextResponse.json({ error: 'File not found.' }, { status: 404 })
    }
    console.error('Ori file download failed:', error)
    return NextResponse.json({ error: 'Ori could not retrieve that file.' }, { status: 503 })
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId } = await auth()
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })
  }
  const { id } = await params
  if (!id || id.length > 100) {
    return NextResponse.json({ error: 'Invalid file ID.' }, { status: 400 })
  }

  try {
    await ensureFileSchema()
    const file = await getUserFileRecord(userId, id)
    if (!file) return NextResponse.json({ error: 'File not found.' }, { status: 404 })

    if (file.storage_provider === 'neon-object-storage') {
      if (file.object_key) await deleteNeonObject(file.object_key)
      if (file.staging_object_key) await deleteNeonObject(file.staging_object_key)
    } else if (file.blob_pathname) {
      await del(file.blob_pathname)
    }
    await db()`
      DELETE FROM ori_files
      WHERE id = ${id} AND user_id = ${userId}
    `
    return new Response(null, { status: 204 })
  } catch (error) {
    console.error('Ori file deletion failed:', error)
    return NextResponse.json({ error: 'Ori could not remove that file from storage.' }, { status: 503 })
  }
}
