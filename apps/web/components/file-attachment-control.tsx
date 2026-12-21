'use client'

import { useRef, useState, type ChangeEvent } from 'react'

export type UploadedAttachment = {
  id: string
  name: string
  size: number
  contentType: string
  extractedText: string | null
}

type Props = {
  attachments: UploadedAttachment[]
  onChange: (attachments: UploadedAttachment[]) => void
  onError: (message: string) => void
  onUploadingChange: (uploading: boolean) => void
  disabled?: boolean
}

const ACCEPTED_FILES = [
  '.txt', '.md', '.csv', '.json', '.yaml', '.yml',
  '.py', '.js', '.ts', '.tsx', '.jsx', '.html', '.css', '.sql',
  '.scad', '.obj', '.stl', '.step', '.stp', '.gltf', '.glb', '.3mf',
  '.pdf', '.png', '.jpg', '.jpeg', '.webp',
].join(',')

function formatSize(size: number) {
  if (size < 1024) return size + ' B'
  if (size < 1024 * 1024) return (size / 1024).toFixed(0) + ' KB'
  return (size / (1024 * 1024)).toFixed(1) + ' MB'
}

export default function FileAttachmentControl({
  attachments,
  onChange,
  onError,
  onUploadingChange,
  disabled = false,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)

  async function removeAttachment(attachment: UploadedAttachment) {
    setUploading(true)
    onUploadingChange(true)
    onError('')
    try {
      const response = await fetch('/api/files/' + encodeURIComponent(attachment.id), {
        method: 'DELETE',
        cache: 'no-store',
      })
      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw new Error(data?.error ?? 'Ori could not remove that stored file.')
      }
      onChange(attachments.filter((item) => item.id !== attachment.id))
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Ori could not remove that stored file.')
    } finally {
      setUploading(false)
      onUploadingChange(false)
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    if (attachments.length >= 3) {
      onError('Attach up to three files to one message.')
      return
    }

    setUploading(true)
    onUploadingChange(true)
    onError('')

    try {
      const form = new FormData()
      form.append('file', file)
      const response = await fetch('/api/files', {
        method: 'POST',
        body: form,
        cache: 'no-store',
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data?.error ?? 'Ori could not upload that file.')
      }

      onChange([
        ...attachments,
        {
          id: data.id,
          name: data.name,
          size: data.size,
          contentType: data.contentType,
          extractedText: typeof data.extractedText === 'string' ? data.extractedText : null,
        },
      ])
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Ori could not upload that file.')
    } finally {
      setUploading(false)
      onUploadingChange(false)
    }
  }

  return (
    <div className="fileAttachmentControl">
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPTED_FILES}
        className="visuallyHiddenFileInput"
        onChange={handleFileChange}
        disabled={disabled || uploading || attachments.length >= 3}
        aria-label="Choose a file to attach"
      />
      <button
        type="button"
        className="fileAttachButton"
        onClick={() => inputRef.current?.click()}
        disabled={disabled || uploading || attachments.length >= 3}
        aria-label="Attach a file"
        title="Attach a file"
      >
        <span aria-hidden="true">＋</span>
        <span>Attach</span>
      </button>
      {uploading && <span className="fileUploadStatus">Uploading…</span>}
      {attachments.length > 0 && (
        <div className="fileAttachmentList" aria-label="Attached files">
          {attachments.map((attachment) => (
            <div className="fileAttachmentChip" key={attachment.id}>
              <a href={'/api/files/' + encodeURIComponent(attachment.id)} target="_blank" rel="noreferrer">
                <span aria-hidden="true">↗</span>
                {attachment.name}
                <small>{formatSize(attachment.size)}</small>
              </a>
              <button
                type="button"
                onClick={() => void removeAttachment(attachment)}
                aria-label={'Remove ' + attachment.name}
                disabled={disabled || uploading}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
