import 'server-only'

import { randomUUID } from 'node:crypto'
import { get } from '@vercel/blob'
import { db, ensureFileSchema } from './db'
import { deleteNeonObject, putNeonObject, readNeonObject } from './neon-storage'

export type OriStoredFile = {
  id: string
  user_id: string
  object_key: string | null
  staging_object_key: string | null
  storage_provider: string
  status: string
  blob_pathname: string | null
  content_base64: string | null
  vision_summary: unknown
  vision_model: string | null
  name: string
  content_type: string
  size: number | string
}

export async function getUserFileRecord(userId: string, fileId: string) {
  await ensureFileSchema()
  const rows = await db()`
    SELECT id, user_id, object_key, staging_object_key, storage_provider, status,
           blob_pathname, content_base64, vision_summary, vision_model, name, content_type, size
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


export type OriVisionObject = {
  label: string
  score: number
  box: { ymin: number; xmin: number; ymax: number; xmax: number }
}

export type OriVisionSummary = {
  predictions: Array<{ label: string; confidence: number }>
  objects: OriVisionObject[]
  detectorModel: string | null
  objectDetectionAvailable: boolean
  objectDetectionCompleted: boolean
  limitations: string[]
}

export async function getUserFileVisionSummary(
  userId: string,
  fileId: string,
): Promise<OriVisionSummary | null> {
  const file = await getUserFileRecord(userId, fileId)
  if (!file || file.status !== 'ready') {
    throw new Error('The attached image is not available to this account.')
  }
  if (!file.vision_summary || typeof file.vision_summary !== 'object') return null

  const raw = file.vision_summary as {
    predictions?: unknown
    objects?: unknown
    detectorModel?: unknown
    objectDetectionAvailable?: unknown
    objectDetectionCompleted?: unknown
    limitations?: unknown
  }
  const predictions = Array.isArray(raw.predictions)
    ? raw.predictions.filter((item): item is { label: string; confidence: number } =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { label?: unknown }).label === 'string' &&
        (item as { label: string }).label.length <= 100 &&
        typeof (item as { confidence?: unknown }).confidence === 'number' &&
        Number.isFinite((item as { confidence: number }).confidence) &&
        (item as { confidence: number }).confidence >= 0 &&
        (item as { confidence: number }).confidence <= 1
      ).slice(0, 5)
    : []
  if (predictions.length === 0) return null

  const objects = Array.isArray(raw.objects)
    ? raw.objects.filter((item): item is OriVisionObject => {
        if (!item || typeof item !== 'object') return false
        const value = item as { label?: unknown; score?: unknown; box?: unknown }
        if (typeof value.label !== 'string' || value.label.length > 100 ||
            typeof value.score !== 'number' || !Number.isFinite(value.score) ||
            value.score < 0 || value.score > 1 ||
            !value.box || typeof value.box !== 'object') return false
        const box = value.box as Record<string, unknown>
        const coordinates = [box.ymin, box.xmin, box.ymax, box.xmax]
        if (!coordinates.every((coordinate) =>
          typeof coordinate === 'number' && Number.isFinite(coordinate) && coordinate >= 0 && coordinate <= 1
        )) return false
        return (box.ymin as number) < (box.ymax as number) &&
          (box.xmin as number) < (box.xmax as number)
      }).slice(0, 20)
    : []

  const limitations = Array.isArray(raw.limitations)
    ? raw.limitations.filter((item): item is string => typeof item === 'string').slice(0, 8)
    : []

  return {
    predictions,
    objects,
    detectorModel: typeof raw.detectorModel === 'string' ? raw.detectorModel.slice(0, 100) : null,
    objectDetectionAvailable: raw.objectDetectionAvailable === true,
    objectDetectionCompleted: raw.objectDetectionCompleted === true,
    limitations,
  }
}

export async function saveUserFileVisionSummary(
  userId: string,
  fileId: string,
  summary: OriVisionSummary,
  model: string,
) {
  await ensureFileSchema()
  await db()`
    UPDATE ori_files
    SET vision_summary = ${JSON.stringify(summary)}::jsonb,
        vision_model = ${model}
    WHERE id = ${fileId} AND user_id = ${userId} AND status = 'ready'
  `
}

export async function saveUserGeneratedFile(
  userId: string,
  name: string,
  contentType: string,
  bytes: Uint8Array,
) {
  const safeName = name
    .split(/[\\/]/)
    .pop()!
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .replace(/\\s+/g, '-')
    .slice(0, 100)
  if (!safeName || !bytes.byteLength || bytes.byteLength > 7 * 1024 * 1024) {
    throw new Error('Generated file is empty or exceeds the storage limit.')
  }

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
  if (!Number.isFinite(usedBytes) || usedBytes < 0 || usedBytes + bytes.byteLength > 100 * 1024 * 1024) {
    throw new Error('The account has reached its current 100 MB Neon file-storage allowance.')
  }

  const id = randomUUID()
  const scope = Buffer.from(userId, 'utf8').toString('base64url')
  const objectKey = `users/${scope}/generated/${id}/${safeName}`
  await putNeonObject(objectKey, bytes, contentType)
  try {
    await sql`
      INSERT INTO ori_files (
        id, user_id, blob_pathname, content_base64, object_key,
        storage_provider, status, expires_at, name, content_type, size
      )
      VALUES (
        ${id}, ${userId}, NULL, NULL, ${objectKey},
        'neon-object-storage', 'ready', NULL, ${safeName}, ${contentType}, ${bytes.byteLength}
      )
    `
  } catch (error) {
    try { await deleteNeonObject(objectKey) } catch { console.error('Generated Neon object cleanup failed.') }
    throw error
  }

  return { id, name: safeName, size: bytes.byteLength, contentType }
}


export async function deleteUserStoredFile(userId: string, fileId: string) {
  const file = await getUserFileRecord(userId, fileId)
  if (!file) return false

  if (file.storage_provider === 'neon-object-storage') {
    if (file.object_key) await deleteNeonObject(file.object_key)
    if (file.staging_object_key) await deleteNeonObject(file.staging_object_key)
  } else if (file.blob_pathname) {
    const { del } = await import('@vercel/blob')
    await del(file.blob_pathname)
  }

  await db()`
    DELETE FROM ori_files
    WHERE id = ${fileId} AND user_id = ${userId}
  `
  return true
}


export type OriHistoryFileAttachment = {
  id: string
  name: string
  size: number
  contentType: string
  status: string
}

export async function getUserFileAttachmentMetadata(
  userId: string,
  fileIds: string[],
): Promise<Map<string, OriHistoryFileAttachment>> {
  await ensureFileSchema()
  const metadata = new Map<string, OriHistoryFileAttachment>()
  const uniqueIds = [...new Set(fileIds)]

  // Keep DB concurrency bounded for longer chat histories.
  for (let offset = 0; offset < uniqueIds.length; offset += 10) {
    const batch = uniqueIds.slice(offset, offset + 10)
    const results = await Promise.all(batch.map(async (id) => {
      const rows = await db()`
        SELECT id, name, size, content_type, status
        FROM ori_files
        WHERE id = ${id} AND user_id = ${userId}
        LIMIT 1
      `
      return Array.isArray(rows) && rows[0]
        ? rows[0] as { id: string; name: string; size: number | string; content_type: string; status: string }
        : null
    }))

    for (const row of results) {
      if (!row) continue
      const size = Number(row.size)
      if (!Number.isFinite(size) || size < 0) continue
      metadata.set(row.id, {
        id: row.id,
        name: row.name,
        size,
        contentType: row.content_type,
        status: row.status,
      })
    }
  }

  return metadata
}
