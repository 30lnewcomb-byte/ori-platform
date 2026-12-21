import { neon } from '@neondatabase/serverless'

type SqlClient = ReturnType<typeof neon>
let sqlClient: SqlClient | null = null
let schemaPromise: Promise<void> | null = null
let fileSchemaPromise: Promise<void> | null = null

function getDatabase() {
  const url = process.env.DATABASE_URL?.trim()
  if (!url) {
    throw new Error('DATABASE_URL is not configured.')
  }
  if (!sqlClient) {
    sqlClient = neon(url)
  }
  return sqlClient
}

export async function ensureConversationSchema() {
  if (!schemaPromise) {
    const sql = getDatabase()
    schemaPromise = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS ori_conversations (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT 'New chat',
        messages JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
      await sql`CREATE INDEX IF NOT EXISTS ori_conversations_user_updated_idx
        ON ori_conversations (user_id, updated_at DESC)`
    })().catch((error) => {
      schemaPromise = null
      throw error
    })
  }
  return schemaPromise
}

export function db() {
  return getDatabase()
}


export async function ensureFileSchema() {
  if (!fileSchemaPromise) {
    const sql = getDatabase()
    fileSchemaPromise = (async () => {
      await sql`CREATE TABLE IF NOT EXISTS ori_files (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        blob_pathname TEXT,
        content_base64 TEXT,
        object_key TEXT,
        staging_object_key TEXT,
        storage_provider TEXT NOT NULL DEFAULT 'legacy',
        status TEXT NOT NULL DEFAULT 'ready',
        expires_at TIMESTAMPTZ,
        name TEXT NOT NULL,
        content_type TEXT NOT NULL,
        size BIGINT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`
      // Migrate tables created by the earlier private-Blob-only version.
      await sql`ALTER TABLE ori_files ALTER COLUMN blob_pathname DROP NOT NULL`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS content_base64 TEXT`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS object_key TEXT`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS staging_object_key TEXT`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS storage_provider TEXT NOT NULL DEFAULT 'legacy'`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ready'`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS vision_summary JSONB`
      await sql`ALTER TABLE ori_files ADD COLUMN IF NOT EXISTS vision_model TEXT`
      // The old table-level check allowed only Blob or Base64 storage. New rows
      // use object_key in Neon Object Storage instead.
      await sql`ALTER TABLE ori_files DROP CONSTRAINT IF EXISTS ori_files_check`
      await sql`CREATE INDEX IF NOT EXISTS ori_files_user_created_idx
        ON ori_files (user_id, created_at DESC)`
      await sql`CREATE INDEX IF NOT EXISTS ori_files_pending_expiry_idx
        ON ori_files (status, expires_at) WHERE status = 'pending'`
      await sql`CREATE INDEX IF NOT EXISTS ori_files_staging_key_idx
        ON ori_files (staging_object_key) WHERE staging_object_key IS NOT NULL`
    })().catch((error) => {
      fileSchemaPromise = null
      throw error
    })
  }
  return fileSchemaPromise
}
