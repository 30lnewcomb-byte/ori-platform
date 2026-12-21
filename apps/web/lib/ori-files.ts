import 'server-only'

import { get } from '@vercel/blob'
import { db, ensureFileSchema } from './db'
import { readNeonObject } from './neon-storage'

export type OriStoredFile = {
  id: string
  user_id: string
  object_key: string | null
  staging_object_key: string | null
  storage_provider: string
  status: string
  blob_pathname: string | null
  content_base64: string | null
  name: string
  content_type: string
  size: number | string
}

export async function getUserFileRecord(userId: string, fileId: string) {
  await ensureFileSchema()
  const rows = await db()`
    SELECT id, user_id, object_key, staging_object_key, storage_provider, status,
           blob_pathname, content_base64, name, content_type, size
    FROM ori_files
    WHERE id = ${fileId} AND user_id = ${userId}
    LIMIT 1
  `
  return (Array.isArray(rows) ? rows[0] : undefined) as OriStoredFile | undefined
}

export async function readUserFileBytes(
  userId: string,
  fileId: string,
  requireReady = true,
): Promise<{ file: OriStoredFile; bytes: Uint8Array }> {
  const file = await getUserFileRecord(userId, fileId)
  if (!file) throw new Error('The attached file was not found for this account.')
  if (requireReady && file.status !== 'ready') {
    throw new Error('The attached file has not been committed to permanent storage yet.')
  }

  if (file.storage_provider === 'neon-object-storage' && file.object_key) {
    return { file, bytes: await readNeonObject(file.object_key) }
  }
  if (file.blob_pathname) {
    const blob = await get(file.blob_pathname, { access: 'private' })
    if (!blob?.stream) throw new Error('The stored legacy file has no readable content.')
    return { file, bytes: new Uint8Array(await new Response(blob.stream).arrayBuffer()) }
  }
  if (file.content_base64) {
    return { file, bytes: new Uint8Array(Buffer.from(file.content_base64, 'base64')) }
  }
  throw new Error('The stored file has no readable content.')
}
