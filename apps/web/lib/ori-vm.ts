import 'server-only'

const VM_URL =
  process.env.ORI_VM_URL?.trim().replace(/\/$/, '') ||
  'https://ori-vm-runtime.onrender.com'
const VM_API_KEY = process.env.ORI_VM_API_KEY?.trim()

const VM_WAKE_TIMEOUT_MS = 75_000
const MAX_OUTPUT = 12000
const MAX_FILE_BYTES = 100_000

let prewarmInFlight: Promise<{ status: string; service: string; version: string }> | null = null
let lastSuccessfulPrewarmAt = 0
const PREWARM_COOLDOWN_MS = 90_000

export type OriVmIntent = {
  tool: string
  action: 'execute' | 'write_and_execute' | string
  committed: boolean
}

export function shouldPrewarmOriVm(intent: OriVmIntent) {
  return (
    intent.committed &&
    intent.tool === 'ori_vm' &&
    (intent.action === 'execute' || intent.action === 'write_and_execute')
  )
}

function requireConfigured() {
  if (!VM_URL || !VM_API_KEY) {
    throw new Error('Ori VM runtime is not configured.')
  }
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<T> {
  requireConfigured()
  // A write or execution may have started a cold-start wake-up. Never race the
  // authenticated request against that in-flight wake-up.
  if (prewarmInFlight) await prewarmInFlight

  const response = await fetch(`${VM_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${VM_API_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
    signal: init.signal ?? AbortSignal.timeout(timeoutMs),
  })

  const raw = await response.text()
  let data: any = null
  try {
    data = JSON.parse(raw)
  } catch {
    data = null
  }

  if (!response.ok) {
    throw new Error(data?.detail || data?.error || `Ori VM returned HTTP ${response.status}.`)
  }

  return data as T
}

export async function prewarmOriVm() {
  if (!VM_URL) {
    throw new Error('Ori VM runtime URL is not configured.')
  }

  const response = await fetch(`${VM_URL}/v1/wake`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(VM_WAKE_TIMEOUT_MS),
  })

  const raw = await response.text()
  let data: any = null
  try {
    data = JSON.parse(raw)
  } catch {
    data = null
  }

  if (!response.ok || data?.status !== 'ready') {
    throw new Error(data?.detail || `Ori VM wake returned HTTP ${response.status}.`)
  }

  return {
    status: data.status,
    service: data.service,
    version: data.version,
  }
}

function startPrewarm() {
  if (!prewarmInFlight && Date.now() - lastSuccessfulPrewarmAt >= PREWARM_COOLDOWN_MS) {
    prewarmInFlight = prewarmOriVm()
      .then((result) => {
        lastSuccessfulPrewarmAt = Date.now()
        return result
      })
      .finally(() => {
        prewarmInFlight = null
      })
  }
  return prewarmInFlight
}

export async function ensureOriVmAwake() {
  const wake = startPrewarm()
  if (wake) return wake
  return { status: 'ready', service: 'ori-vm-runtime', version: 'cached-ready' }
}

export async function prewarmOriVmForIntent(intent: OriVmIntent) {
  if (!shouldPrewarmOriVm(intent)) {
    return { started: false as const, reason: 'speculative-or-non-vm-action' }
  }

  const wake = startPrewarm()
  return {
    started: true as const,
    wake,
  }
}

export async function getOriVmStatus() {
  await ensureOriVmAwake()
  return request<{
    service: string
    status: string
    version: string
    workspace: string
    execution: string
    commands: string[]
    workspace_usage?: { bytes: number; entries: number }
    capabilities?: Record<string, unknown>
  }>('/v1/status')
}

export async function listOriVmFiles(path = '.', recursive = false) {
  if (typeof path !== 'string' || !path.trim() || path.length > 300 || path.split(/[\\/]/).includes('..')) {
    throw new Error('Invalid VM workspace path.')
  }
  await ensureOriVmAwake()
  return request<{
    ok: boolean
    path: string
    recursive: boolean
    entries: Array<{ path: string; type: 'file' | 'directory'; bytes?: number }>
    truncated: boolean
  }>('/v1/files/list', {
    method: 'POST',
    body: JSON.stringify({ path, recursive }),
  })
}

const ALLOWED_VM_COMMANDS = new Set(['cat', 'echo', 'ls', 'pwd', 'python', 'python3'])

export async function runInOriVm(command: string, args: string[] = [], timeoutSeconds = 10) {
  if (!ALLOWED_VM_COMMANDS.has(command)) {
    throw new Error('That command is not available through Ori VM tools.')
  }
  if (!Array.isArray(args) || args.length > 32 || args.some((arg) => typeof arg !== 'string' || arg.length > 1000 || arg.includes('\0'))) {
    throw new Error('Invalid VM command arguments.')
  }

  const data = await request<{
    ok: boolean
    status: string
    exit_code: number | null
    stdout: string
    stderr: string
  }>('/v1/execute', {
    method: 'POST',
    body: JSON.stringify({
      command,
      args,
      timeout_seconds: Math.min(Math.max(timeoutSeconds, 1), 30),
    }),
  }, 90_000)

  return {
    ok: data.ok,
    exitCode: data.exit_code,
    stdout: (data.stdout ?? '').slice(-MAX_OUTPUT),
    stderr: (data.stderr ?? '').slice(-MAX_OUTPUT),
    status: data.status,
  }
}

export async function writeToOriVm(path: string, content: string) {
  if (!path || path.length > 300 || path.split(/[\\/]/).includes('..')) {
    throw new Error('VM workspace paths cannot escape the workspace.')
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_FILE_BYTES) {
    throw new Error('VM workspace file is too large.')
  }

  return request<{ ok: boolean; path: string; bytes: number }>('/v1/files/write', {
    method: 'POST',
    body: JSON.stringify({ path, content }),
  })
}

export async function readFromOriVm(path: string) {
  if (!path || path.length > 300 || path.split(/[\\/]/).includes('..')) {
    throw new Error('VM workspace paths cannot escape the workspace.')
  }

  await ensureOriVmAwake()
  return request<{ ok: boolean; path: string; content: string; bytes?: number }>('/v1/files/read', {
    method: 'POST',
    body: JSON.stringify({ path }),
  })
}

export const oriVmInfo = {
  configured: Boolean(VM_URL && VM_API_KEY),
  url: VM_URL ?? null,
  provider: 'Render',
  purpose: 'Server-side execution workspace for Ori.',
}


export type OriCadFormat = 'step' | 'stl' | '3mf'

export type OriCadCompileResult = {
  job_id: string
  created_at: number
  expires_at: number
  validation: {
    kernel: string
    kernel_validation: string
    volume_mm3: number
    bounding_box: { x_mm: number; y_mm: number; z_mm: number }
    step_round_trip_volume_mm3: number | null
  }
  artifacts: Array<{ format: OriCadFormat; name: string; size_bytes: number; sha256: string }>
}

export async function compileCadInOriVm(plan: Record<string, unknown>) {
  await ensureOriVmAwake()
  return request<OriCadCompileResult>('/v1/cad/compile', {
    method: 'POST',
    body: JSON.stringify({ plan, formats: ['step', 'stl', '3mf'] }),
  }, 90_000)
}

export async function downloadOriVmCadArtifact(jobId: string, format: OriCadFormat) {
  if (!/^[a-f0-9]{32}$/.test(jobId) || !['step', 'stl', '3mf'].includes(format)) {
    throw new Error('Invalid Ori VM CAD artifact reference.')
  }
  requireConfigured()
  if (prewarmInFlight) await prewarmInFlight
  const response = await fetch(`${VM_URL}/v1/cad/jobs/${jobId}/${format}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${VM_API_KEY}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) {
    const raw = await response.text()
    let data: any = null
    try { data = JSON.parse(raw) } catch { data = null }
    throw new Error(data?.detail || `Ori VM CAD artifact download failed with HTTP ${response.status}.`)
  }
  return new Uint8Array(await response.arrayBuffer())
}
