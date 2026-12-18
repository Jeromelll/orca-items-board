// Runs the local `orca` CLI with execFile (no shell), resolves its location on GUI PATHs, and
// turns JSON envelopes and failures into typed errors the panel can show.
import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'

export interface RunOptions {
  timeoutMs?: number
  /** Per-call environment overrides, merged over the base env. `undefined` removes a key. */
  env?: NodeJS.ProcessEnv
}

/** Runs `orca <args>` and resolves with stdout, or rejects with OrcaCliError. */
export type RunOrca = (args: string[], options?: RunOptions) => Promise<string>

export class OrcaCliError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'OrcaCliError'
    this.code = code
  }
}

export interface ExecErrorLike {
  code?: string | number | null
  killed?: boolean
  signal?: string | null
  message?: string
}

export type ExecCallback = (error: ExecErrorLike | null, stdout: string, stderr: string) => void

export interface ExecOptions {
  timeout: number
  killSignal: string
  maxBuffer: number
  encoding: 'utf8'
  windowsHide: boolean
  env?: NodeJS.ProcessEnv
}

export type ExecLike = (file: string, args: string[], options: ExecOptions, callback: ExecCallback) => void

export interface OrcaCliOptions {
  resolveBinary?: () => string
  exec?: ExecLike
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  home?: string
  timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 20_000
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024

/** Env overrides that make an `orca` CLI write run as one bot chat. */
export function botChatEnv(chatId: string): NodeJS.ProcessEnv {
  return {
    ORCA_AGENT_SESSION_ID: chatId,
    ORCA_AGENT_SESSION_SPAWN_TOKEN: undefined,
    ORCA_AGENT_SESSION_TOOL_TOKEN: undefined,
    ORCA_ENVIRONMENT: undefined,
    ORCA_PAIRING_CODE: undefined,
    ORCA_REMOTE_PAIRING: undefined
  }
}

function mergeEnv(base: NodeJS.ProcessEnv, overrides?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (!overrides) return base
  const merged: NodeJS.ProcessEnv = { ...base }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete merged[key]
    else merged[key] = value
  }
  return merged
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)]
}

/** Candidate locations for the CLI, most explicit first. */
export function orcaBinaryCandidates(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): string[] {
  const candidates: string[] = []
  for (const key of ['ORCA_CLI_PATH', 'ORCA_CLI', 'ORCA_BIN']) {
    const value = env[key]
    if (typeof value === 'string' && value.trim()) candidates.push(value.trim())
  }
  const pathValue = env.PATH ?? env.Path ?? ''
  const pathDirs = pathValue.split(delimiter).filter(Boolean)
  const names = platform === 'win32' ? ['orca.exe', 'orca.cmd', 'orca'] : ['orca']
  for (const dir of pathDirs) {
    for (const name of names) candidates.push(join(dir, name))
  }
  if (platform === 'darwin') {
    // Apps launched from Finder/Dock often have a minimal PATH that lacks the bundled CLI.
    candidates.push('/Applications/Orca.app/Contents/Resources/bin/orca')
    candidates.push(join(home, 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'))
  }
  if (platform === 'linux') {
    candidates.push('/usr/local/bin/orca', '/usr/bin/orca', join(home, '.local', 'bin', 'orca'))
  }
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA
    if (local) candidates.push(join(local, 'Programs', 'Orca', 'resources', 'bin', 'orca.exe'))
  }
  return dedupe(candidates)
}

export function resolveOrcaBinary(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir()
): string {
  const candidates = orcaBinaryCandidates(env, platform, home)
  for (const candidate of candidates) {
    const hasSeparator = candidate.includes('/') || candidate.includes('\\')
    if (!hasSeparator) return candidate
    if (isExecutable(candidate)) return candidate
  }
  throw new OrcaCliError(
    'orca_cli_missing',
    '找不到 orca 命令。已检查 PATH 与 Orca 的常见安装位置（如 /Applications/Orca.app/Contents/Resources/bin/orca）。请确认已安装 Orca 桌面版，或设置环境变量 ORCA_CLI_PATH 指向 orca 可执行文件。'
  )
}

export function tryParseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function summarize(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return '（无输出）'
  return clean.length > 240 ? `${clean.slice(0, 240)}…` : clean
}

/** Parses an `orca --json` envelope and returns `result`, or throws OrcaCliError. */
export function parseOrcaJson<T>(stdout: string): T {
  const parsed = tryParseJson(stdout)
  if (parsed === undefined || parsed === null || typeof parsed !== 'object') {
    throw new OrcaCliError('orca_cli_bad_json', `orca CLI 返回了无法解析的输出：${summarize(stdout)}`)
  }
  const envelope = parsed as { ok?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } }
  if (envelope.ok !== true) {
    const message =
      typeof envelope.error?.message === 'string' && envelope.error.message
        ? envelope.error.message
        : `orca CLI 调用失败：${summarize(stdout)}`
    const code = typeof envelope.error?.code === 'string' ? envelope.error.code : 'orca_cli_failed'
    throw new OrcaCliError(code, message)
  }
  return envelope.result as T
}

/** Builds a RunOrca backed by child_process.execFile. */
export function createRunOrca(options: OrcaCliOptions = {}): RunOrca {
  const exec = (options.exec ?? (execFile as unknown as ExecLike))
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const home = options.home ?? homedir()
  const resolveBinary =
    options.resolveBinary ?? (() => resolveOrcaBinary(env, platform, home))
  const defaultTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  let binary: string | null = null

  return (args: string[], runOptions?: RunOptions): Promise<string> =>
    new Promise((resolve, reject) => {
      let file: string
      try {
        if (binary === null) binary = resolveBinary()
        file = binary
      } catch (error) {
        reject(error)
        return
      }
      const timeout = runOptions?.timeoutMs ?? defaultTimeout
      const callEnv = mergeEnv(env, runOptions?.env)
      exec(
        file,
        args,
        {
          timeout,
          killSignal: 'SIGKILL',
          maxBuffer: MAX_OUTPUT_BYTES,
          encoding: 'utf8',
          windowsHide: true,
          env: callEnv
        },
        (error, stdout, stderr) => {
          const out = typeof stdout === 'string' ? stdout : String(stdout ?? '')
          const errOut = typeof stderr === 'string' ? stderr : String(stderr ?? '')
          if (error) {
            const code = error.code
            if (code === 'ENOENT') {
              reject(
                new OrcaCliError(
                  'orca_cli_missing',
                  `无法启动 orca（${file}）：找不到可执行文件。请确认 Orca 桌面版已安装，或设置环境变量 ORCA_CLI_PATH。`
                )
              )
              return
            }
            if (error.killed || error.signal === 'SIGKILL') {
              reject(
                new OrcaCliError(
                  'orca_cli_timeout',
                  `orca CLI 调用超时（${Math.round(timeout / 1000)} 秒）：${summarize(args.join(' '))}`
                )
              )
              return
            }
            const parsed = tryParseJson(out) as
              | { ok?: unknown; error?: { code?: unknown; message?: unknown } }
              | undefined
            const apiError =
              parsed && parsed.ok === false && parsed.error && typeof parsed.error === 'object'
                ? parsed.error
                : null
            const message =
              (apiError && typeof apiError.message === 'string' && apiError.message) ||
              errOut.trim() ||
              out.trim() ||
              error.message ||
              'orca CLI 调用失败'
            const apiCode =
              apiError && typeof apiError.code === 'string' && apiError.code
                ? apiError.code
                : 'orca_cli_failed'
            reject(new OrcaCliError(apiCode, message))
            return
          }
          resolve(out)
        }
      )
    })
}
