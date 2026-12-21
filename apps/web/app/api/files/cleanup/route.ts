import { NextResponse } from 'next/server'
import { del } from '@vercel/blob'
import { db, ensureFileSchema } from '../../../../lib/db'
import { deleteNeonObject } from '../../../../lib/neon-storage'

export const runtime = 'nodejs'
export const maxDuration = 60

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  const authorization = request.headers.get('authorization')
  if (!secret || authorization !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  try {
    await ensureFileSchema()
    const sql = db()
    const rows = await sql`
      SELECT id, user_id, object_key, staging_object_key, blob_pathname, status
      FROM ori_files
      WHERE (status = 'pending' AND expires_at < NOW())
         OR staging_object_key IS NOT NULL
      ORDER BY created_at ASC
      LIMIT 100
    `
    let removedTemporary = 0
    let removedStaging = 0
    for (const row of rows as Array<{
      id: string
      user_id: string
      object_key: string | null
      staging_object_key: string | null
      blob_pathname: string | null
      status: string
    }>) {
      if (row.status === 'pending') {
        if (row.object_key) await deleteNeonObject(row.object_key)
        if (row.blob_pathname) await del(row.blob_pathname)
        await sql`DELETE FROM ori_files WHERE id = ${row.id} AND user_id = ${row.user_id} AND status = 'pending'`
        removedTemporary += 1
      } else if (row.staging_object_key) {
        await deleteNeonObject(row.staging_object_key)
        await sql`
          UPDATE ori_files SET staging_object_key = NULL
          WHERE id = ${row.id} AND user_id = ${row.user_id}
        `
        removedStaging += 1
      }
    }
    return NextResponse.json({ ok: true, removedTemporary, removedStaging })
  } catch (error) {
    console.error('Ori file cleanup failed:', error)
    return NextResponse.json({ error: 'File cleanup failed.' }, { status: 503 })
  }
}
