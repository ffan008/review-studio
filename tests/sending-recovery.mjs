import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { cp, chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { sanitizeError, orcaArgs, sendOrca } from '../orca.mjs'

const run = promisify(execFile)
const sourceRoot = fileURLToPath(new URL('../', import.meta.url))
const port = Number(process.env.PORT || 18792)
assert(Number.isInteger(port) && port > 0 && port <= 65535 && port !== 8790, 'Choose a dedicated test port')
const origin = 'http://127.0.0.1:' + port
const headers = { Origin: origin, 'X-Review-Studio': '1', 'Content-Type': 'application/json' }
const fakeToken = 'TEST_SECRET_VALUE_999'

async function unitTests(dir) {
  const dirty = '\x1b[31mfail\x1b[0m Bearer abc.def token=xyz123 api_key=mykey999 sk-abc1234567890 ?sig=secretval\nnext'
  const clean = sanitizeError(dirty)
  assert(!clean.includes('\x1b') && !clean.includes('\n'))
  for (const leak of ['abc.def', 'xyz123', 'mykey999', 'sk-abc1234567890', 'secretval']) {
    assert(!clean.includes(leak), 'leak not redacted: ' + leak)
  }
  assert.deepEqual(
    orcaArgs({ bot: 'editor-agent', subject: 's', mdPath: '/tmp/a.md', from: 'studio-handle' }).slice(0, 6),
    ['orchestration', 'send', '--from', 'studio-handle', '--to', 'bot:editor-agent']
  )
  assert.deepEqual(
    orcaArgs({ bot: 'editor-agent', subject: 's', mdPath: '/tmp/a.md' }).slice(0, 4),
    ['orchestration', 'send', '--to', 'bot:editor-agent']
  )
  const missing = await sendOrca(join(dir, 'missing-cli'), { bot: 'editor-agent', subject: 's', mdPath: '/tmp/a.md' })
  assert.equal(missing.rejected, true)
  assert.equal(missing.errorCode, 'ENOENT')

  const script = join(dir, 'unit-orca.mjs')
  await writeFile(script, `#!/usr/bin/env node
const mode = process.env.UNIT_MODE
if (mode === 'stderr-reject') {
  process.stderr.write(JSON.stringify({ ok: false, error: { code: 'invalid_argument', message: 'bad Bearer topsecret' } }))
  process.exit(1)
}
if (mode === 'timeout') {
  setTimeout(() => {}, 60000)
} else if (mode === 'missing-id') {
  console.log(JSON.stringify({ ok: true, result: {} }))
} else if (mode === 'ok') {
  console.log(JSON.stringify({ ok: true, result: { messageId: 'msg_unit_001' } }))
}
`)
  await chmod(script, 0o755)
  const prev = process.env.UNIT_MODE
  try {
    process.env.UNIT_MODE = 'stderr-reject'
    const r1 = await sendOrca(script, { bot: 'editor-agent', subject: 's', mdPath: '/tmp/a.md' })
    assert.equal(r1.rejected, true)
    assert.equal(r1.errorCode, 'invalid_argument')
    assert(!r1.error.includes('topsecret'))

    process.env.UNIT_MODE = 'missing-id'
    const r2 = await sendOrca(script, { bot: 'editor-agent', subject: 's', mdPath: '/tmp/a.md' })
    assert.equal(r2.rejected, false)
    assert.equal(r2.errorCode, 'MISSING_MESSAGE_ID')

    process.env.UNIT_MODE = 'ok'
    const r3 = await sendOrca(script, { bot: 'editor-agent', subject: 's', mdPath: '/tmp/a.md' })
    assert.equal(r3.messageId, 'msg_unit_001')
  } finally {
    if (prev == null) delete process.env.UNIT_MODE
    else process.env.UNIT_MODE = prev
  }
}

async function migrationTest(root) {
  const inst = 'test-migrate'
  const dbDir = join(root, 'data', inst)
  await mkdir(dbDir, { recursive: true })
  const dbFile = join(dbDir, 'review.sqlite')
  const legacy = new DatabaseSync(dbFile)
  legacy.exec(`
    CREATE TABLE versions (id TEXT PRIMARY KEY, title TEXT NOT NULL, version TEXT NOT NULL, editorBot TEXT,
      projectId TEXT, timelineId TEXT, item INTEGER, path TEXT NOT NULL, signature TEXT, size INTEGER,
      width INTEGER, height INTEGER, duration REAL, fps REAL, fpsRatio TEXT, videoCodec TEXT, audioCodec TEXT,
      created TEXT, UNIQUE(title,version));
    CREATE TABLE sending (versionId TEXT PRIMARY KEY REFERENCES versions(id), id TEXT UNIQUE, bot TEXT,
      started TEXT, mdPath TEXT, jsonPath TEXT, selection TEXT);
    INSERT INTO versions(id,title,version,path) VALUES('ver-1','legacy','v1','/tmp/legacy.md');
    INSERT INTO sending VALUES('ver-1','req-1','editor-agent','2027-01-01T00:00:00Z','/tmp/a.md','/tmp/a.json','[]');
  `)
  legacy.close()
  const { stdout } = await run(process.execPath, [
    '--input-type=module',
    '-e',
    `import { pending } from './db.mjs'; console.log(JSON.stringify(pending('ver-1')))`,
  ], { cwd: root, env: { ...process.env, REVIEW_INSTANCE: inst } })
  const row = JSON.parse(stdout)
  assert.equal(row.id, 'req-1')
  assert.equal(row.errorCode, null)
  assert.equal(row.error, null)
  assert.equal(row.requestId, null)
}

async function api(path, data, status = 200) {
  const init = data == null ? {} : { method: 'POST', headers, body: JSON.stringify(data) }
  const res = await fetch(origin + '/api/' + path, init)
  const text = await res.text()
  assert(!text.includes(fakeToken), 'Secret leaked in response: ' + text)
  assert.equal(res.status, status, path + ' -> ' + res.status + ' ' + text.slice(0, 200))
  return JSON.parse(text)
}

async function startServer(root, extraEnv = {}) {
  const child = execFile(join(root, 'start.sh'), [], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      HOME: root,
      TMPDIR: root,
      LANG: 'en_US.UTF-8',
      REVIEW_INSTANCE: 'test-recovery',
      PORT: String(port),
      ...extraEnv,
    },
  })
  let logs = ''
  child.stdout.on('data', chunk => { logs += chunk })
  child.stderr.on('data', chunk => { logs += chunk })
  await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => reject(new Error('Server exited early (' + code + '): ' + logs)))
    child.stdout.on('data', chunk => { if (String(chunk).includes(origin)) resolve() })
  })
  return {
    async stop() {
      if (child.exitCode == null && child.signalCode == null) {
        await new Promise(resolve => { child.once('exit', resolve); child.kill('SIGTERM') })
      }
      assert(!logs.includes(fakeToken), 'Secret leaked in server logs')
    },
  }
}

const temp = await realpath(await mkdtemp(join(tmpdir(), 'review-recovery-')))
let srv
try {
  const root = join(temp, 'app')
  await mkdir(root, { recursive: true })
  for (const name of ['server.mjs','cli.mjs','config.mjs','db.mjs','dispatch.mjs','adapters.mjs',
    'orca.mjs','media.mjs','script-parser.mjs','agent-config.mjs','start.sh','public']) {
    await cp(join(sourceRoot, name), join(root, name), { recursive: true })
  }
  await unitTests(temp)
  await migrationTest(root)

  const fakeCli = join(temp, 'fake-orca-recovery.mjs')
  await writeFile(fakeCli, `#!/usr/bin/env node
const args = process.argv.slice(2)
if (args[0] === 'bot' && args[1] === 'list') {
  console.log(JSON.stringify({ ok: true, result: { bots: [
    { name: 'no-handle' }, { name: 'secret-reject' }, { name: 'ambiguous' },
    { name: 'raw-crash' }, { name: 'editor-agent' }
  ] } }))
  process.exit(0)
}
const fromIdx = args.indexOf('--from')
const botIdx = args.indexOf('--to')
const bot = args[botIdx + 1].slice(4)
if (bot === 'no-handle' && fromIdx < 0) {
  console.log(JSON.stringify({ ok: false, error: {
    code: 'no_active_sender_terminal',
    message: 'Could not determine the calling terminal for this orchestration command.'
  } }))
  process.stderr.write('error: no_active_sender_terminal\\n')
  process.exit(1)
}
if (bot === 'secret-reject') {
  console.log(JSON.stringify({ ok: false, error: {
    code: 'runtime_error',
    message: 'Rejected with Bearer ${fakeToken} token=${fakeToken}'
  } }))
  process.exit(1)
}
if (bot === 'ambiguous') {
  console.log(JSON.stringify({ ok: false, error: {
    code: 'service_unavailable',
    message: 'Upstream down token=${fakeToken}',
    data: { orchestrationRequestId: 'req_ambiguous_12345' }
  } }))
  process.exit(1)
}
if (bot === 'raw-crash') {
  process.stderr.write('\\x1b[31mcrash\\x1b[0m Bearer ${fakeToken}\\n')
  process.exit(2)
}
if (bot === 'editor-agent') {
  if (fromIdx < 0 || args[fromIdx + 1] !== 'studio-fixture') {
    process.stderr.write('missing expected --from')
    process.exit(1)
  }
  console.log(JSON.stringify({ ok: true, result: { messageId: 'msg_recovery_001' } }))
}
`)
  await chmod(fakeCli, 0o755)

  const scriptDir = join(temp, 'bundle')
  await mkdir(scriptDir, { recursive: true })
  const scriptPath = join(scriptDir, 'script.md')
  await writeFile(scriptPath, '# Demo\n\n**[00:00–00:05｜开场]**\n`测试口播`\n')

  // Invalid REVIEW_ORCA_FROM must be rejected on startup
  await assert.rejects(() => startServer(root, { ORCA_CLI_COMMAND: fakeCli, REVIEW_ORCA_FROM: '--bad flag' }))

  srv = await startServer(root, { ORCA_CLI_COMMAND: fakeCli })
  const v = await api('scripts', { path: scriptPath, title: 'RecoveryFixture', version: 'v1' }, 201)
  const n = await api(`versions/${v.id}/notes`, { segmentIndex: 1, category: '口径', priority: '必改', comment: '测试意见' }, 201)
  const ids = [n.id]
  const revisions = { [n.id]: n.revision }

  const sendCase = async (bot, status) => {
    const dry = await api(`versions/${v.id}/dispatch`, { dryRun: true, ids, revisions, bot })
    return { dry, res: await api(`versions/${v.id}/dispatch`, { dryRun: false, confirm: '确认派发', token: dry.token, ids, bot }, status) }
  }

  // 1. no_active_sender_terminal auto-releases lock and gives actionable hint
  const c1 = await sendCase('no-handle', 502)
  assert.match(c1.res.error, /no_active_sender_terminal/)
  assert.match(c1.res.error, /REVIEW_ORCA_FROM/)
  let state = await api(`versions/${v.id}`)
  assert.equal(state.pending, null)
  assert.equal(state.notes[0].status, '待发送')

  // 2. Explicit rejection auto-releases lock and redacts secrets
  const c2 = await sendCase('secret-reject', 502)
  assert(c2.res.error.includes('[redacted]'))
  state = await api(`versions/${v.id}`)
  assert.equal(state.pending, null)

  // 3. Ambiguous error keeps lock with sanitized details + requestId, recoverable
  const c3 = await sendCase('ambiguous', 502)
  assert(c3.res.error.includes('service_unavailable'))
  assert(c3.res.error.includes('req_ambiguous_12345'))
  state = await api(`versions/${v.id}`)
  assert(state.pending)
  assert.equal(state.pending.errorCode, 'service_unavailable')
  assert.equal(state.pending.requestId, 'req_ambiguous_12345')
  assert(state.pending.error.includes('[redacted]'))
  await api(`versions/${v.id}/recover`, { id: state.pending.id, confirm: '已核实未发送' })

  // 4. Unparseable exit 2 keeps lock safely with stripped ANSI + redacted stderr
  await sendCase('raw-crash', 502)
  state = await api(`versions/${v.id}`)
  assert(state.pending)
  assert.equal(state.pending.errorCode, 'EXIT_2')
  assert(!state.pending.error.includes('\x1b'))
  assert(state.pending.error.includes('[redacted]'))
  await api(`versions/${v.id}/recover`, { id: state.pending.id, confirm: '已核实未发送' })

  await srv.stop()
  // 5. Explicit REVIEW_ORCA_FROM passes --from and completes dispatch
  srv = await startServer(root, { ORCA_CLI_COMMAND: fakeCli, REVIEW_ORCA_FROM: 'studio-fixture' })
  const c5 = await sendCase('editor-agent', 200)
  assert.deepEqual(c5.dry.command.slice(1, 5), ['orchestration', 'send', '--from', 'studio-fixture'])
  assert.equal(c5.res.messageId, 'msg_recovery_001')
  state = await api(`versions/${v.id}`)
  assert.equal(state.pending, null)
  assert.equal(state.history.length, 1)

  console.log('ALL SENDING-RECOVERY TESTS PASSED')
} finally {
  try { await srv?.stop() } finally { await rm(temp, { recursive: true, force: true }) }
}
