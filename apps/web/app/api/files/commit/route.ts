import { auth } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { db, ensureFileSchema } from '../../../../lib/db'
import { copyNeonObject, deleteNeonObject } from '../../../../lib/neon-storage'
import { getUserFileRecord } from '../../../../lib/ori-files'

export const runtime = 'nodejs'

function userStorageScope(userId: string) {
  return Buffer.from(userId, 'utf8').toString('base64url')
}

export async function POST(request: Request) {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Sign in required.' }, { status: 401 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'A JSON body is required.' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid file commit request.' }, { status: 400 })
  }
  const ids = (body as { ids?: unknown }).ids
  if (!Array.isArray(ids) || ids.length > 3 ||
      !ids.every((id) => typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id))) {
    return NextResponse.json({ error: 'Provide up to three valid uploaded file IDs.' }, { status: 400 })
  }

  try {
    await ensureFileSchema()
    const sql = db()
    const committed: string[] = []
    for (const id of [...new Set(ids as string[])]) {
      const file = await getUserFileRecord(userId, id)
      if (!file) return NextResponse.json({ error: 'One of the attached files does not belong to this account.' }, { status: 404 })
      if (file.status === 'ready') {
        committed.push(id)
        continue
      }
      if (file.status !== 'pending' || file.storage_provider !== 'neon-object-storage' || !file.object_key) {
        return NextResponse.json({ error: 'An attached file is not in a committable state.' }, { status: 409 })
      }

      const permanentKey = `users/${userStorageScope(userId)}/files/${id}/${file.name}`
      const temporaryKey = file.object_key
      await copyNeonObject(temporaryKey, permanentKey)
      try {
        const updatedRows = await sql`
          UPDATE ori_files
          SET object_key = ${permanentKey},
              staging_object_key = ${temporaryKey},
              status = 'ready',
              expires_at = NULL
          WHERE id = ${id} AND user_id = ${userId} AND status = 'pending'
          RETURNING id
        `
        if (!Array.isArray(updatedRows) || updatedRows.length !== 1) {
          throw new Error('Temporary file could not be promoted for this account.')
        }
      } catch (updateError) {
        try { await deleteNeonObject(permanentKey) } catch { console.error('Neon file promotion rollback failed.') }
        throw updateError
      }
      try {
        await deleteNeonObject(temporaryKey)
        await sql`
          UPDATE ori_files SET staging_object_key = NULL
          WHERE id = ${id} AND user_id = ${userId} AND staging_object_key = ${temporaryKey}
        `
      } catch (cleanupError) {
        console.warn('A committed Neon upload has a staging object awaiting cleanup.', cleanupError)
      }
      committed.push(id)
    }
    return NextResponse.json({ ok: true, committed })
  } catch (error) {
    console.error('Ori file commit failed:', error)
    return NextResponse.json({ error: 'Ori could not move the upload into permanent Neon storage.' }, { status: 503 })
  }
}
