import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, symlink, rm, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { parseScriptMarkdown, readScriptBundle } from '../script-parser.mjs'
import { buildOrder } from '../public/model.mjs'
import { setup, start, stop, cleanup, requestJSON, origin, root, dir, env } from './harness.mjs'

const run = promisify(execFile)
// Minimal valid 1x1 PNG (RGBA)
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
)

const SAMPLE_SCRIPT_STANDARD = `# 第01期｜产品发布演示脚本

> 全局规格：9:16（1080×1920，封面另出 3:4 + 4:3）｜目标时长 60s｜风格基准：清爽解说 + 数据卡。

- **内容编号**：\`EP01\`｜**归属账号**：主账号｜**拟发档期**：\`2027-01-03 17:00\`
- **信源标注**：示例公开报道（演示口径，不构成效果承诺）

---

## 分镜脚本（括号内联导演注）

**[00:00–00:03｜开场钩子｜无口播人脸]**
\`很多团队一上来就想全盘自动化——\`
（【动画】全屏反差数据卡砸屏，轻微数字滚动 0.5s + 低频音效。）

**[00:03–00:10｜核心落点]**
\`其实最稳妥的顺序，是先挑一条高频工作流跑通。\`
（【实拍】中景口播入场，背景干净、眼神平视镜头。）

**[00:10–00:22｜公开案例拆解]**
\`先看一份公开行业报道里的拆解思路。\`
（【截图】居中浮入报道标题截图，缓慢推镜 100%→106%。）

**[00:22–00:36｜模拟操作演示]**
\`把杂乱的需求整理成结构化表格，只需三步。\`
（【录屏】分屏操作演示，右上角常驻「模拟演示」。）

**[00:36–00:50｜沉淀模板]**
\`跑顺之后顺手写成说明文档，再复制到下一个环节。\`
（【动画】横向三格流程图逐格点亮，留白充足。）

**[00:50–01:00｜结尾收口]**
\`先跑通第一步，评论区留言领取自查清单。\`
（【实拍】微笑收口，底部升起尾卡停留 3s。）

---

## 素材分工清单

| 类型 | 具体内容 | 责任方 | 备注 |
|---|---|---|---|
| 【实拍】 | 中景口播片段 | 主拍 | 竖屏 1080×1920 |
| 【截图】 | 公开报道标题截图 | 制作 | 保留来源标注 |
| 【录屏】 | 结构化表格演示录屏 | 制作 | 虚构脱敏数据 |
| 【动画】 | 反差卡、流程图与尾卡 | 动效 | 统一配色基准 |

## 自检备注
- 口径清晰，未承诺同等效果。
- 已脱敏，不含真实客户信息。
`

const SAMPLE_SCRIPT_ALT = `# 第02期｜替代写法样例

> 全局规格：9:16｜目标时长 45s

## 分镜脚本

**[00:00-00:04 | 钩子]**
\`第一句开场白。\`
（【录屏】对比录屏先行。）

**[00:04-00:15 | 观点]**
\`第二句观点说明。\`
（【实拍】口播直视镜头。）

**[00:15-00:30 | 方法]**
\`第三句拆解步骤。\`
（【动画】三步列表卡。）

**[00:30-00:45 | 收口]**
\`第四句结尾互动。\`
（【截图】总结卡片收尾。）
`

async function createFixtures() {
  const base = await realpath(await mkdtemp(join(tmpdir(), 'script-fixtures-')))
  const projDir = join(base, 'ep01-demo')
  await mkdir(join(projDir, '封面'), { recursive: true })
  await mkdir(join(projDir, '参考'), { recursive: true })
  const scriptPath = join(projDir, '脚本.md')
  await writeFile(scriptPath, SAMPLE_SCRIPT_STANDARD, 'utf8')
  await writeFile(join(projDir, '平台文案.md'), '# 平台文案示例\n\n标题与正文占位。', 'utf8')
  await writeFile(join(projDir, '封面', 'cover-3x4.png'), TINY_PNG)
  await writeFile(join(projDir, '封面', 'cover-4x3.png'), TINY_PNG)
  await writeFile(join(projDir, '参考', 'ref.md'), '# 视觉参考\n\n- 主色：浅蓝白\n', 'utf8')

  const altScriptPath = join(base, 'ep02-alt.md')
  await writeFile(altScriptPath, SAMPLE_SCRIPT_ALT, 'utf8')
  return { base, projDir, scriptPath, altScriptPath }
}

async function testParser(fx) {
  const b1 = await readScriptBundle(fx.scriptPath)
  assert.equal(b1.storyboard.structured, true)
  assert.equal(b1.storyboard.segments.length, 6, 'standard script should have 6 segments')
  assert.equal(b1.storyboard.segments[0].time, '00:00–00:03')
  assert(b1.storyboard.segments[0].tags.includes('动画'))
  assert(b1.storyboard.segments[1].tags.includes('实拍'))
  assert(b1.storyboard.segments[2].tags.includes('截图'))
  assert(b1.storyboard.segments[3].tags.includes('录屏'))
  assert.equal(b1.storyboard.materials?.rows.length, 4, 'should parse 4 material rows')
  assert.equal(b1.storyboard.checks.length, 2, 'should parse 2 check items')
  assert(b1.assets.some(a => a.kind === 'copywriting' && a.name === '平台文案.md'))
  assert.equal(b1.assets.filter(a => a.kind === 'cover').length, 2)
  assert(b1.assets.some(a => a.kind === 'reference' && a.name === 'ref.md'))

  const b2 = await readScriptBundle(fx.altScriptPath)
  assert.equal(b2.storyboard.structured, true)
  assert.equal(b2.storyboard.segments.length, 4, 'alt script should have 4 segments')

  // Graceful fallback for unstructured markdown
  const fb = parseScriptMarkdown('# 随意草稿\n\n## 第一段\n先说说背景。\n\n## 第二段\n再讲方案。', 'fallback')
  assert.equal(fb.structured, false)
  assert.equal(fb.segments.length, 2)
  console.log('✓ parser: standard(6段+4附件+4分工行) / alt(4段) / 非标降级(2段)')
}

async function testSecurity() {
  const tmp = await realpath(await mkdtemp(join(tmpdir(), 'script-sec-')))
  try {
    const md = join(tmp, 'ok.md')
    await writeFile(md, '# 标题\n\n正文内容')
    const link = join(tmp, 'sym.md')
    await symlink(md, link)
    const blockedExt = join(tmp, 'blocked.txt')
    await writeFile(blockedExt, 'nope')

    // Reject symlink
    await assert.rejects(() => readScriptBundle(link), /符号链接/)
    // Reject path traversal
    await assert.rejects(() => readScriptBundle(tmp + '/sub/../ok.md'), /跳转目录/)
    // Reject non-whitelisted extension
    await assert.rejects(() => readScriptBundle(blockedExt), /不支持的文件扩展名/)
    // Reject file outside bundleDir
    const other = await realpath(await mkdtemp(join(tmpdir(), 'script-other-')))
    try {
      const outside = join(other, 'out.md')
      await writeFile(outside, '# 外面')
      await assert.rejects(() => readScriptBundle(outside, tmp), /超出已授权项目目录/)
    } finally { await rm(other, { recursive: true, force: true }) }
    console.log('✓ security: symlink / traversal / extension / baseDir boundary rejected')
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

async function testDbMigrationAndApi(fx) {
  // Seed legacy DB without kind / script columns
  const legacyDb = join(dir, 'review.sqlite')
  const db = new DatabaseSync(legacyDb)
  db.exec(`
    CREATE TABLE versions (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, version TEXT NOT NULL, editorBot TEXT,
      projectId TEXT, timelineId TEXT, item INTEGER, path TEXT NOT NULL, signature TEXT,
      size INTEGER, width INTEGER, height INTEGER, duration REAL, fps REAL, fpsRatio TEXT,
      videoCodec TEXT, audioCodec TEXT, created TEXT, UNIQUE(title,version)
    );
    CREATE TABLE notes (
      id TEXT PRIMARY KEY, versionId TEXT REFERENCES versions(id), start INTEGER, end INTEGER,
      priority TEXT, category TEXT, comment TEXT, snapshot TEXT, snapshotFrame INTEGER,
      status TEXT DEFAULT '待发送', revision INTEGER DEFAULT 1, created TEXT
    );
    INSERT INTO versions VALUES('00000000-0000-4000-8000-000000000001','旧视频','v1','',NULL,NULL,NULL,'/tmp/old.mp4','sig',1,100,100,1,30,'30/1','h264','aac','2026-01-01');
  `)
  db.close()

  await start({ adapter: 'orca' })

  // Legacy video preserved with default kind='video'
  const listBefore = await requestJSON('versions', null, 200)
  assert.equal(listBefore.length, 1)
  assert.equal(listBefore[0].kind, 'video')

  // Import standard fixture via CLI add-script
  const { stdout } = await run(process.execPath, [
    join(root, 'cli.mjs'), 'add-script', fx.scriptPath,
    '--title', '第01期-产品介绍', '--version', 'v1', '--editor-bot', 'editor-agent', '--item', '24'
  ], { env })
  const imported = JSON.parse(stdout)
  assert.equal(imported.kind, 'script')
  assert.equal(imported.storyboard.segments.length, 6)
  const vId = imported.id

  // Duplicate version returns 409
  await requestJSON('scripts', { path: fx.scriptPath, title: '第01期-产品介绍', version: 'v1' }, 409)

  // Asset serving works and rejects bad key / CSRF
  const cover = imported.assets.find(a => a.kind === 'cover')
  const imgRes = await fetch(`${origin}/api/versions/${vId}/asset/${cover.key}`)
  assert.equal(imgRes.status, 200)
  assert(imgRes.headers.get('content-type').startsWith('image/'))
  const badRes = await fetch(`${origin}/api/versions/${vId}/asset/deadbeef0000`)
  assert.equal(badRes.status, 404)
  const csrfRes = await fetch(`${origin}/api/scripts`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: fx.scriptPath, title: 'csrf' }),
  })
  assert.equal(csrfRes.status, 403)

  // Create segment note with quote + full-script note
  const n1 = await requestJSON(`versions/${vId}/notes`, {
    segmentIndex: 1, quote: '很多团队一上来就想全盘自动化——',
    category: '钩子', priority: '必改', comment: '把开场数字节奏再加快 0.3s'
  }, 201)
  assert.equal(n1.segmentTime, '00:00–00:03')
  assert.equal(n1.quote, '很多团队一上来就想全盘自动化——')

  const n2 = await requestJSON(`versions/${vId}/notes`, {
    segmentIndex: 0, quote: '', category: '口径', priority: '建议', comment: '整体语气再克制一点'
  }, 201)
  assert.equal(n2.segmentIndex, 0)

  // Two-phase dispatch dryRun + send + Markdown/JSON check (segment 0 sorts before segment 1)
  const ids = [n2.id, n1.id]
  const revisions = { [n1.id]: n1.revision, [n2.id]: n2.revision }
  const dry = await requestJSON(`versions/${vId}/dispatch`, { bot: 'editor-agent', ids, revisions, dryRun: true })
  assert.equal(dry.json.kind, 'script')
  assert.equal(dry.json.scriptPath, fx.scriptPath)
  assert(dry.markdown.includes('[01｜00:00–00:03｜开场钩子｜无口播人脸｜钩子｜必改]'))
  assert(dry.markdown.includes('原句引用：'))
  assert(dry.markdown.includes('很多团队一上来就想全盘自动化——'))
  assert(dry.markdown.includes('把开场数字节奏再加快 0.3s'))

  const sent = await requestJSON(`versions/${vId}/dispatch`, {
    bot: 'editor-agent', ids, revisions, dryRun: false, confirm: '确认派发', token: dry.token
  })
  assert(sent.messageId)
  // Re-dispatching already sent notes -> 409
  await requestJSON(`versions/${vId}/dispatch`, { bot: 'editor-agent', ids, dryRun: true }, 409)

  // Patch note -> reopens as 待发送
  const updated = await requestJSON(`notes/${n1.id}`, {
    revision: n1.revision + 1, comment: '改为数字先滚动再定格'
  }, 200, 'PATCH')
  assert.equal(updated.status, '待发送')

  // Verify order generator directly
  const order = buildOrder(imported, [updated], 'editor-agent', 'orca')
  assert(order.markdown.includes('脚本分镜修改单'))
  console.log('✓ db migration + CLI add-script + asset API + CSRF + quote notes + 2-phase dispatch + 409 lock')
}

async function runAll() {
  let fx
  try {
    await setup()
    fx = await createFixtures()
    await testParser(fx)
    await testSecurity()
    await testDbMigrationAndApi(fx)
    console.log('ALL SCRIPT-REVIEW TESTS PASSED')
  } finally {
    if (fx?.base) await rm(fx.base, { recursive: true, force: true })
    await cleanup()
  }
}

runAll().catch(err => {
  console.error(err)
  process.exitCode = 1
})
