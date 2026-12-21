import { auth } from '@clerk/nextjs/server'
import { del, get } from '@vercel/blob'
import { NextResponse } from 'next/server'
import { db, ensureFileSchema } from '../../../../lib/db'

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
    await ensureFileSchema()
    const sql = db()
    const rows = await sql`
      SELECT blob_pathname, content_base64, name, content_type
      FROM ori_files
      WHERE id = ${id} AND user_id = ${userId}
      LIMIT 1
    `
    const file = (Array.isArray(rows) ? rows[0] : undefined) as {
      blob_pathname: string | null
      content_base64: string | null
      name: string
      content_type: string
    } | undefined
    if (!file) {
      return NextResponse.json({ error: 'File not found.' }, { status: 404 })
    }

    let body: ReadableStream<Uint8Array>
    if (file.blob_pathname) {
      const blob = await get(file.blob_pathname, { access: 'private' })
      if (!blob?.stream) {
        return NextResponse.json({ error: 'Stored file could not be found or has no readable content.' }, { status: 404 })
      }
      body = blob.stream
    } else if (file.content_base64) {
      const storedBytes = Buffer.from(file.content_base64, 'base64')
      body = new ReadableStream<Uint8Array>({
        start(controller) {
          const chunk = new Uint8Array(storedBytes.length)
          chunk.set(storedBytes)
          controller.enqueue(chunk)
          controller.close()
        },
      })
    } else {
      return NextResponse.json({ error: 'Stored file has no readable content.' }, { status: 404 })
    }

    return new Response(body, {
      headers: {
        'Content-Type': file.content_type || 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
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
    const sql = db()
    const rows = await sql`
      SELECT blob_pathname
      FROM ori_files
      WHERE id = ${id} AND user_id = ${userId}
      LIMIT 1
    `
    const file = (Array.isArray(rows) ? rows[0] : undefined) as { blob_pathname: string | null } | undefined
    if (!file) {
      return NextResponse.json({ error: 'File not found.' }, { status: 404 })
    }

    if (file.blob_pathname) {
      await del(file.blob_pathname)
    }
    await sql`
      DELETE FROM ori_files
      WHERE id = ${id} AND user_id = ${userId}
    `
    return new Response(null, { status: 204 })
  } catch (error) {
    console.error('Ori file deletion failed:', error)
    return NextResponse.json({ error: 'Ori could not remove that stored file.' }, { status: 503 })
  }
}
