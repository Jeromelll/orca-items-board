import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, test } from 'orca/testing'
import {
  botChatEnv,
  createRunOrca,
  orcaBinaryCandidates,
  OrcaCliError,
  parseOrcaJson,
  resolveOrcaBinary,
  type ExecCallback,
  type ExecLike,
  type ExecOptions
} from './orca-cli'

test('builds candidate locations from env, PATH and platform defaults', () => {
  const env = { PATH: '/usr/bin:/opt/bin', ORCA_CLI_PATH: '/custom/orca' }
  const candidates = orcaBinaryCandidates(env, 'darwin', '/home/tester')
  assert.equal(candidates[0], '/custom/orca')
  assert.ok(candidates.includes('/opt/bin/orca'))
  assert.ok(candidates.includes('/Applications/Orca.app/Contents/Resources/bin/orca'))
  assert.ok(candidates.includes('/home/tester/Applications/Orca.app/Contents/Resources/bin/orca'))
  assert.equal(new Set(candidates).size, candidates.length)
})

test('resolves an executable from PATH and rejects when none exists', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-items-board-cli-'))
  try {
    const binary = join(dir, 'orca')
    writeFileSync(binary, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    const env = { PATH: dir }
    assert.equal(resolveOrcaBinary(env, 'linux', '/home/tester'), binary)
    // win32 has no fixed fallback directories, so a missing PATH directory is a clean miss
    // regardless of what is installed on this machine.
    assert.throws(
      () => resolveOrcaBinary({ PATH: join(dir, 'missing') }, 'win32', '/home/tester'),
      (error: unknown) => error instanceof OrcaCliError && error.code === 'orca_cli_missing'
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('parses envelopes and reports CLI errors', () => {
  assert.deepEqual(parseOrcaJson<{ bots: string[] }>('{"ok":true,"result":{"bots":["a"]}}'), {
    bots: ['a']
  })
  assert.throws(
    () => parseOrcaJson('{"ok":false,"error":{"code":"invalid_argument","message":"No bot named X"}}'),
    (error: unknown) =>
      error instanceof OrcaCliError &&
      error.code === 'invalid_argument' &&
      error.message === 'No bot named X'
  )
  assert.throws(
    () => parseOrcaJson('not json at all'),
    (error: unknown) => error instanceof OrcaCliError && error.code === 'orca_cli_bad_json'
  )
})

function fakeExec(behavior: (file: string, args: string[], options: ExecOptions, callback: ExecCallback) => void) {
  const calls: { file: string; args: string[]; options: ExecOptions }[] = []
  const exec: ExecLike = (file, args, options, callback) => {
    calls.push({ file, args, options })
    behavior(file, args, options, callback)
  }
  return { exec, calls }
}

test('createRunOrca passes argv without a shell and caches the binary', async () => {
  const { exec, calls } = fakeExec((_file, _args, _options, callback) => {
    callback(null, '{"ok":true}\n', '')
  })
  let resolved = 0
  const run = createRunOrca({
    resolveBinary: () => {
      resolved += 1
      return '/fake/orca'
    },
    exec,
    timeoutMs: 1_234
  })
  const out = await run(['bot', 'item', 'list', '--bot', 'Name With Space', '--json'])
  assert.equal(out, '{"ok":true}\n')
  await run(['bot', 'list', '--json'])
  assert.equal(resolved, 1)
  assert.equal(calls[0].file, '/fake/orca')
  assert.deepEqual(calls[0].args, ['bot', 'item', 'list', '--bot', 'Name With Space', '--json'])
  assert.equal(calls[0].options.timeout, 1_234)
  assert.equal(calls[0].options.windowsHide, true)
})

test('createRunOrca turns spawn, timeout and CLI errors into typed codes', async () => {
  const missing = createRunOrca({
    resolveBinary: () => '/fake/orca',
    exec: (_file, _args, _options, callback) => {
      callback(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), '', '')
    }
  })
  await assert.rejects(missing(['bot', 'list', '--json']), (error: unknown) => {
    return error instanceof OrcaCliError && error.code === 'orca_cli_missing'
  })

  const timedOut = createRunOrca({
    resolveBinary: () => '/fake/orca',
    exec: (_file, _args, _options, callback) => {
      callback({ killed: true, signal: 'SIGKILL', message: 'killed' }, '', '')
    }
  })
  await assert.rejects(timedOut(['bot', 'list', '--json']), (error: unknown) => {
    return error instanceof OrcaCliError && error.code === 'orca_cli_timeout' && error.message.includes('超时')
  })

  const apiFailure = createRunOrca({
    resolveBinary: () => '/fake/orca',
    exec: (_file, _args, _options, callback) => {
      callback(
        Object.assign(new Error('exit 1'), { code: 1 }),
        '{"ok":false,"error":{"code":"invalid_argument","message":"No bot named X"}}',
        ''
      )
    }
  })
  await assert.rejects(apiFailure(['bot', 'item', 'list', '--bot', 'X', '--json']), (error: unknown) => {
    return (
      error instanceof OrcaCliError &&
      error.code === 'invalid_argument' &&
      error.message === 'No bot named X'
    )
  })

  const stderrFailure = createRunOrca({
    resolveBinary: () => '/fake/orca',
    exec: (_file, _args, _options, callback) => {
      callback(Object.assign(new Error('exit 2'), { code: 2 }), '', 'permission denied')
    }
  })
  await assert.rejects(stderrFailure(['bot', 'list', '--json']), (error: unknown) => {
    return (
      error instanceof OrcaCliError &&
      error.code === 'orca_cli_failed' &&
      error.message === 'permission denied'
    )
  })
})


test('passes per-call env overrides over process env and deletes bot-write session tokens', async () => {
  const { exec, calls } = fakeExec((_file, _args, _options, callback) => {
    callback(null, '{"ok":true}\n', '')
  })
  const baseEnv = {
    PATH: '/bin',
    ORCA_AGENT_SESSION_ID: 'outer-chat',
    ORCA_AGENT_SESSION_SPAWN_TOKEN: 'spawn-token',
    ORCA_AGENT_SESSION_TOOL_TOKEN: 'tool-token',
    ORCA_ENVIRONMENT: 'server-a',
    ORCA_PAIRING_CODE: 'orca://pair?x',
    ORCA_REMOTE_PAIRING: 'pair',
    KEEP_ME: 'yes'
  }
  const run = createRunOrca({
    resolveBinary: () => '/fake/orca',
    exec,
    env: baseEnv
  })
  await run(['bot', 'item', 'comment', '1', '--text', 'hi', '--json'], {
    env: botChatEnv('bot-chat')
  })
  const env = calls[0].options.env
  assert.ok(env)
  assert.equal(env.PATH, '/bin')
  assert.equal(env.KEEP_ME, 'yes')
  assert.equal(env.ORCA_AGENT_SESSION_ID, 'bot-chat')
  assert.equal(env.ORCA_AGENT_SESSION_SPAWN_TOKEN, undefined)
  assert.equal(env.ORCA_AGENT_SESSION_TOOL_TOKEN, undefined)
  assert.equal(env.ORCA_ENVIRONMENT, undefined)
  assert.equal(env.ORCA_PAIRING_CODE, undefined)
  assert.equal(env.ORCA_REMOTE_PAIRING, undefined)
  assert.equal('ORCA_AGENT_SESSION_SPAWN_TOKEN' in env, false)

  await run(['bot', 'list', '--json'])
  assert.equal(calls[1].options.env?.ORCA_AGENT_SESSION_ID, 'outer-chat')
  assert.equal(calls[1].options.env?.ORCA_AGENT_SESSION_SPAWN_TOKEN, 'spawn-token')
})
