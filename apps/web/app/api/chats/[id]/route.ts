import { auth } from '@clerk/nextjs/server'
import { NextResponse } from 'next/server'
import { db, ensureConversationSchema } from '../../../../lib/db'
import { getUserFileAttachmentMetadata } from '../../../../lib/ori-files'

type Attachment = {
  id: string
  name: string
  size: number
  contentType: string
}

type Message = {
  role: 'user' | 'assistant'
  content: string
  attachments?: Attachment[]
}

function cleanMessages(value: unknown): Message[] | null {
  if (!Array.isArray(value) || value.length > 200) return null
  const messages: Message[] = []

  for (const item of value) {
    if (
      !item ||
      typeof item !== 'object' ||
      ((item as Message).role !== 'user' && (item as Message).role !== 'assistant') ||
      typeof (item as Message).content !== 'string' ||
      (item as Message).content.length > 12000
    ) return null

    const message = item as Message
    let attachments: Attachment[] | undefined
    if (message.attachments !== undefined) {
      if (!Array.isArray(message.attachments) || message.attachments.length > 3) {
        return null
      }
      attachments = []
      for (const attachment of message.attachments) {
        if (
          !attachment ||
          typeof attachment.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(attachment.id) ||
          typeof attachment.name !== 'string' || !attachment.name || attachment.name.length > 100 ||
          typeof attachment.size !== 'number' || !Number.isFinite(attachment.size) ||
          attachment.size <= 0 || attachment.size > 3.5 * 1024 * 1024 ||
          typeof attachment.contentType !== 'string' || attachment.contentType.length > 120
        ) return null
        attachments.push({
          id: attachment.id,
          name: attachment.name,
          size: attachment.size,
          contentType: attachment.contentType,
        })
      }
    }

    messages.push({
      role: message.role,
      content: message.content,
      ...(attachments ? { attachments } : {}),
    })
  }

  return messages
}

function cleanTitle(value: unknown) {
  if (typeof value !== 'string') return null
  const title = value.replace(/\s+/g, ' ').trim()
  if (!title) return null
  return title.slice(0, 56)
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

  const { id } = await params
  if (!id || id.length > 100) {
    return NextResponse.json({ error: 'Invalid conversation ID.' }, { status: 400 })
  }

  let body: { title?: unknown; messages?: unknown }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 })
  }

  const cleanedMessages = cleanMessages(body.messages)
  const title = cleanTitle(body.title)
  if (!cleanedMessages || !title) {
    return NextResponse.json({ error: 'A valid title and messages array are required.' }, { status: 400 })
  }

  const attachmentIds = [...new Set(cleanedMessages.flatMap((message) =>
    (message.attachments ?? []).map((attachment) => attachment.id)
  ))]
  if (attachmentIds.length > 60) {
    return NextResponse.json({ error: 'A conversation can retain at most 60 file attachments.' }, { status: 413 })
  }

  try {
    const fileMetadata = await getUserFileAttachmentMetadata(userId, attachmentIds)
    if (fileMetadata.size !== attachmentIds.length) {
      return NextResponse.json({ error: 'One or more attached files do not belong to this account.' }, { status: 404 })
    }
    const messages = cleanedMessages.map((message) => {
      if (!message.attachments) return message
      const verified = message.attachments.map((attachment) => fileMetadata.get(attachment.id))
      if (verified.some((file) => !file || file.status !== 'ready')) {
        throw new Error('A conversation attachment is not ready for history storage.')
      }
      return {
        ...message,
        attachments: verified.map((file) => ({
          id: file!.id,
          name: file!.name,
          size: file!.size,
          contentType: file!.contentType,
        })),
      }
    })

    await ensureConversationSchema()
    const sql = db()
    await sql`
      INSERT INTO ori_conversations (id, user_id, title, messages)
      VALUES (${id}, ${userId}, ${title}, ${JSON.stringify(messages)}::jsonb)
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        messages = EXCLUDED.messages,
        updated_at = NOW()
      WHERE ori_conversations.user_id = ${userId}
    `

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('Ori chat history write failed:', error)
    return NextResponse.json(
      { error: 'Ori could not save your conversation.', code: 'CHAT_HISTORY_WRITE_FAILED' },
      { status: 503 },
    )
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

  const { id } = await params
  if (!id || id.length > 100) {
    return NextResponse.json({ error: 'Invalid conversation ID.' }, { status: 400 })
  }

  try {
    await ensureConversationSchema()
    const sql = db()
    await sql`
      DELETE FROM ori_conversations
      WHERE id = ${id} AND user_id = ${userId}
    `
    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('Ori chat history delete failed:', error)
    return NextResponse.json(
      { error: 'Ori could not delete that conversation.', code: 'CHAT_HISTORY_DELETE_FAILED' },
      { status: 503 },
    )
  }
}
