import 'server-only'

import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

type NeonStorageConfig = {
  endpoint: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
}

let client: S3Client | null = null
let cachedConfig: NeonStorageConfig | null = null

function readConfig(): NeonStorageConfig | null {
  const endpoint = process.env.NEON_STORAGE_ENDPOINT?.trim()
  const region = process.env.NEON_STORAGE_REGION?.trim()
  const accessKeyId = process.env.NEON_STORAGE_ACCESS_KEY_ID?.trim()
  const secretAccessKey = process.env.NEON_STORAGE_SECRET_ACCESS_KEY?.trim()
  const bucket = process.env.NEON_STORAGE_BUCKET?.trim()
  if (!endpoint || !region || !accessKeyId || !secretAccessKey || !bucket) return null

  try {
    const parsed = new URL(endpoint)
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null
  } catch {
    return null
  }

  return { endpoint, region, accessKeyId, secretAccessKey, bucket }
}

export function neonObjectStorageConfigured() {
  return readConfig() !== null
}

function storage() {
  const config = readConfig()
  if (!config) {
    throw new Error(
      'Neon Object Storage is not configured. Add the NEON_STORAGE_ENDPOINT, NEON_STORAGE_REGION, NEON_STORAGE_ACCESS_KEY_ID, NEON_STORAGE_SECRET_ACCESS_KEY, and NEON_STORAGE_BUCKET server environment variables.',
    )
  }
  if (!client || JSON.stringify(config) !== JSON.stringify(cachedConfig)) {
    client?.destroy()
    cachedConfig = config
    client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      maxAttempts: 2,
    })
  }
  return { client, bucket: config.bucket }
}

export async function putNeonObject(
  key: string,
  bytes: Uint8Array,
  contentType: string,
) {
  const { client: s3, bucket } = storage()
  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: Buffer.from(bytes),
    ContentType: contentType,
    CacheControl: 'private, no-store',
  }))
}

export async function readNeonObject(key: string): Promise<Uint8Array> {
  const { client: s3, bucket } = storage()
  const result = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))
  if (!result.Body) throw new Error('Neon Object Storage returned an empty object body.')
  return new Uint8Array(await result.Body.transformToByteArray())
}

export async function copyNeonObject(sourceKey: string, destinationKey: string) {
  const { client: s3, bucket } = storage()
  const copySource = `/${bucket}/${sourceKey.split('/').map(encodeURIComponent).join('/')}`
  await s3.send(new CopyObjectCommand({
    Bucket: bucket,
    Key: destinationKey,
    CopySource: copySource,
    MetadataDirective: 'COPY',
  }))
}

export async function deleteNeonObject(key: string) {
  const { client: s3, bucket } = storage()
  await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
}
