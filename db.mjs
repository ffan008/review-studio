import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { lstatSync } from 'node:fs'
import { unlink } from 'node:fs/promises'
import { data, check, field } from './config.mjs'
import { probe, savePng } from './media.mjs'
import { readScriptBundle } from './script-parser.mjs'
import { lastFrame, categories, scriptCategories, priorities } from './public/model.mjs'

const file = join(data, 'review.sqlite')
for (const suffix of ['', '-wal', '-shm', '-journal']) {
  const stat = lstatSync(file + suffix, { throwIfNoEntry: false })
  check(!stat || (stat.isFile() && stat.nlink === 1), '数据库路径不安全')
}
const db = new DatabaseSync(file)
db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS versions (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, version TEXT NOT NULL, editorBot TEXT,
    projectId TEXT, timelineId TEXT, item INTEGER, path TEXT NOT NULL, signature TEXT,
    size INTEGER, width INTEGER, height INTEGER, duration REAL, fps REAL, fpsRatio TEXT,
    videoCodec TEXT, audioCodec TEXT, created TEXT, UNIQUE(title,version)
  );
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY, versionId TEXT REFERENCES versions(id), start INTEGER, end INTEGER,
    priority TEXT, category TEXT, comment TEXT, snapshot TEXT, snapshotFrame INTEGER,
    status TEXT DEFAULT '待发送', revision INTEGER DEFAULT 1, created TEXT
  );
  CREATE INDEX IF NOT EXISTS note_time ON notes(versionId, start);
  CREATE TABLE IF NOT EXISTS history (
    id TEXT PRIMARY KEY, versionId TEXT REFERENCES versions(id), bot TEXT, messageId TEXT,
    count INTEGER, sentAt TEXT, mdPath TEXT, jsonPath TEXT, markdown TEXT, payload TEXT
  );
  CREATE TABLE IF NOT EXISTS sending (
    versionId TEXT PRIMARY KEY REFERENCES versions(id), id TEXT UNIQUE, bot TEXT,
    started TEXT, mdPath TEXT, jsonPath TEXT, selection TEXT
  );
`)
const get = (sql, ...params) => db.prepare(sql).get(...params)
const all = (sql, ...params) => db.prepare(sql).all(...params)
const run = (sql, ...params) => db.prepare(sql).run(...params)
if (!all('PRAGMA table_info(notes)').some(col => col.name === 'box')) db.exec('ALTER TABLE notes ADD COLUMN box TEXT')
for (const [table, col, def] of [
  ['versions', 'kind', "TEXT DEFAULT 'video'"],
  ['versions', 'bundleDir', 'TEXT'],
  ['versions', 'storyboardJson', 'TEXT'],
  ['versions', 'assetsJson', 'TEXT'],
  ['notes', 'segmentIndex', 'INTEGER'],
  ['notes', 'segmentTime', 'TEXT'],
  ['notes', 'segmentTitle', 'TEXT'],
  ['notes', 'quote', 'TEXT'],
  ['sending', 'errorCode', 'TEXT'],
  ['sending', 'error', 'TEXT'],
  ['sending', 'requestId', 'TEXT'],
]) {
  if (!all(`PRAGMA table_info(${table})`).some(c => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`)
}
const parseVersion = row => row ? {
  ...row,
  kind: row.kind || 'video',
  storyboard: row.storyboardJson ? JSON.parse(row.storyboardJson) : null,
  assets: row.assetsJson ? JSON.parse(row.assetsJson) : [],
} : row
const parseNote = row => row ? { ...row, box: row.box ? JSON.parse(row.box) : null } : row
function transaction(fn) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = fn()
    db.exec('COMMIT')
    return value
  } catch (err) { db.exec('ROLLBACK'); throw err }
}
export function getVersion(id) {
  const v = parseVersion(get('SELECT * FROM versions WHERE id=?', id))
  check(v, '版本不存在', 404)
  return v
}
export function listVersions() {
  return all("SELECT id,title,version,COALESCE(kind,'video') AS kind,created FROM versions ORDER BY rowid DESC")
}
function parseCommonMeta(input) {
  const title = field(input.title, '标题', 140, true)
  const version = field(input.version ?? 'v1', '版本号', 30, true)
  const editor = field(input.editorBot, '编辑 Bot')
  const project = field(input.projectId, '项目 ID', 256)
  const timeline = field(input.timelineId, '时间线 ID', 256)
  const item = input.item == null || input.item === '' ? null : Number(input.item)
  check(item == null || (/^\d+$/.test(String(input.item)) && Number.isSafeInteger(item) && item >= 0), 'item 须为非负整数')
  return { title, version, editor, project, timeline, item }
}
export async function addVersion(input) {
  const { title, version, editor, project, timeline, item } = parseCommonMeta(input)
  const m = await probe(input.path)
  const id = randomUUID()
  const result = run(`INSERT INTO versions(
      id,title,version,editorBot,projectId,timelineId,item,path,signature,size,width,height,duration,fps,fpsRatio,videoCodec,audioCodec,created,kind
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'video')
    ON CONFLICT(title,version) DO NOTHING`, id, title, version, editor, project, timeline, item,
    m.path, m.signature, m.size, m.width, m.height, m.duration, m.fps, m.fpsRatio,
    m.videoCodec, m.audioCodec, new Date().toISOString())
  check(result.changes, '该项目已有同名版本，请换一个版本号', 409)
  return getVersion(id)
}
export async function addScriptVersion(input) {
  const { title, version, editor, project, timeline, item } = parseCommonMeta(input)
  const bundle = await readScriptBundle(input.path, input.bundleDir || null)
  const id = randomUUID()
  const result = run(`INSERT INTO versions(
      id,title,version,editorBot,projectId,timelineId,item,path,signature,size,created,kind,bundleDir,storyboardJson,assetsJson
    ) VALUES(?,?,?,?,?,?,?,?,?,?,?,'script',?,?,?)
    ON CONFLICT(title,version) DO NOTHING`, id, title, version, editor, project, timeline, item,
    bundle.path, bundle.signature, bundle.size, new Date().toISOString(),
    bundle.bundleDir, JSON.stringify(bundle.storyboard), JSON.stringify(bundle.assets))
  check(result.changes, '该项目已有同名版本，请换一个版本号', 409)
  return getVersion(id)
}
export function getNote(id) {
  const note = parseNote(get('SELECT * FROM notes WHERE id=?', id))
  check(note, '标注不存在', 404)
  return note
}
export const notesFor = id => {
  const v = get('SELECT kind FROM versions WHERE id=?', id)
  const order = v?.kind === 'script' ? 'COALESCE(segmentIndex, 999999), rowid' : 'start, rowid'
  return all(`SELECT * FROM notes WHERE versionId=? ORDER BY ${order}`, id).map(parseNote)
}
export const pending = id => get('SELECT * FROM sending WHERE versionId=?', id)
export const lastBot = () => get('SELECT bot FROM history ORDER BY rowid DESC LIMIT 1')?.bot
export function details(id) {
  return { version: getVersion(id), notes: notesFor(id), pending: pending(id) || null,
    history: all("SELECT id,bot,count,sentAt,messageId,mdPath,jsonPath,json_extract(payload,'$.reconciled') AS reconciled FROM history WHERE versionId=? ORDER BY rowid DESC", id) }
}
export function orderRecord(id) {
  const row = get('SELECT * FROM history WHERE id=?', id)
  check(row, '记录不存在', 404)
  return { ...row, payload: JSON.parse(row.payload) }
}
function writable(id) { check(!pending(id), '该版派单进行中或结果待核对，请查看派单记录', 409) }
function matches(id, revision) { check(getNote(id).revision === revision, '标注已变化，请刷新再操作', 409) }
export function removeNote(id, revision) {
  return transaction(() => {
    writable(getNote(id).versionId)
    matches(id, revision)
    run('DELETE FROM notes WHERE id=?', id)
    return { id }
  })
}
function validateBox(box) {
  if (box == null) return null
  check(typeof box === 'object' && !Array.isArray(box), '圈选框坐标格式无效')
  const { x, y, w, h } = box
  check([x, y, w, h].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1),
    '圈选框归一化坐标需在 0–1 之间')
  check(w > 0 && h > 0 && x + w <= 1 + 1e-6 && y + h <= 1 + 1e-6, '圈选框范围超出画面')
  return { x, y, w, h }
}
export async function saveNote(versionId, input, previous = null) {
  const v = getVersion(versionId)
  writable(versionId)
  const n = { ...previous, ...input }
  const id = previous?.id || randomUUID()
  if (v.kind === 'script') {
    const segIdx = n.segmentIndex == null || n.segmentIndex === '' ? 0 : Number(n.segmentIndex)
    const segs = v.storyboard?.segments || []
    check(Number.isSafeInteger(segIdx) && segIdx >= 0 && segIdx <= segs.length, '分镜段落序号无效')
    const seg = segIdx > 0 ? segs[segIdx - 1] : null
    const segTime = seg ? seg.time : ''
    const segTitle = seg ? seg.title : '整稿意见'
    check(scriptCategories.includes(n.category) && priorities.includes(n.priority), '分类或优先级无效')
    check(typeof n.comment === 'string' && n.comment.trim() && n.comment.length <= 4000 && !n.comment.includes('\0'), '请填写 1 至 4000 字的具体意见')
    const quote = n.quote == null ? '' : String(n.quote).trim()
    check(quote.length <= 1000 && !quote.includes('\0'), '原句引用过长或含非法字符')
    const comment = n.comment.trim()
    return transaction(() => {
      writable(versionId)
      const values = [segIdx, null, n.priority, n.category, comment, segIdx, segTime, segTitle, quote]
      if (previous) {
        matches(id, input.revision)
        const changed = ['segmentIndex','priority','category','comment','quote'].some(k => (previous[k] ?? '') !== (k === 'segmentIndex' ? segIdx : k === 'comment' ? comment : k === 'quote' ? quote : n[k]))
        const status = input.status ?? (changed ? '待发送' : previous.status)
        check(status === '待发送' || status === '已解决' || (!changed && status === previous.status), '状态无效')
        run(`UPDATE notes SET start=?, end=?, priority=?, category=?, comment=?,
          segmentIndex=?, segmentTime=?, segmentTitle=?, quote=?, status=?, revision=revision+1 WHERE id=?`,
          ...values, status, id)
      } else {
        run(`INSERT INTO notes(id,versionId,start,end,priority,category,comment,segmentIndex,segmentTime,segmentTitle,quote,created)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, id, versionId, ...values, new Date().toISOString())
      }
      return getNote(id)
    })
  }
  const frame = value => Number.isSafeInteger(value) && value >= 0 && value <= lastFrame(v)
  check(frame(n.start) && (n.end == null || (frame(n.end) && n.end > n.start)), '请检查入点和出点的帧号')
  check(categories.includes(n.category) && priorities.includes(n.priority), '分类或优先级无效')
  check(typeof n.comment === 'string' && n.comment.trim() && n.comment.length <= 4000 && !n.comment.includes('\0'), '请填写 1 至 4000 字的具体意见')
  const comment = n.comment.trim()
  let snapshot = previous?.snapshot || null, shotFrame = previous?.snapshotFrame ?? null
  let box = previous?.box ?? null
  if (input.clearSnapshot) { snapshot = null; shotFrame = null; box = null }
  check(input.box == null || input.png, '圈选框坐标需与圈选截图一同保存')
  if (input.png) {
    shotFrame = input.snapshotFrame
    check(frame(shotFrame) && shotFrame >= n.start && shotFrame <= (n.end ?? n.start), '截图帧需在标注范围内')
    box = validateBox(input.box)
    snapshot = await savePng(input.png, v)
  }
  try {
    check(!snapshot || (shotFrame >= n.start && shotFrame <= (n.end ?? n.start)), '原截图超出新范围，请清除截图')
    return transaction(() => {
      writable(versionId)
      const values = [n.start, n.end ?? null, n.priority, n.category, comment, snapshot, shotFrame,
        box ? JSON.stringify(box) : null]
      if (previous) {
        matches(id, input.revision)
        const changed = input.png || input.clearSnapshot || ['start','end','priority','category','comment'].some(k => previous[k] !== n[k])
        const status = input.status ?? (changed ? '待发送' : previous.status)
        check(status === '待发送' || status === '已解决' || (!changed && status === previous.status), '状态无效')
        run(`UPDATE notes SET start=?, end=?, priority=?, category=?, comment=?, snapshot=?,
          snapshotFrame=?, box=?, status=?, revision=revision+1 WHERE id=?`, ...values, status, id)
      } else {
        run(`INSERT INTO notes(id,versionId,start,end,priority,category,comment,snapshot,snapshotFrame,box,created)
          VALUES(?,?,?,?,?,?,?,?,?,?,?)`, id, versionId, ...values, new Date().toISOString())
      }
      return getNote(id)
    })
  } catch (err) {
    if (input.png) await unlink(snapshot).catch(() => {})
    throw err
  }
}
export function selected(versionId, ids) {
  check(Array.isArray(ids) && ids.length && ids.every(id => typeof id === 'string'), '请选择待发送标注')
  const set = new Set(ids)
  const notes = notesFor(versionId).filter(n => set.has(n.id) && n.status === '待发送')
  check(notes.length === ids.length, '选择重复、已派发或已失效，请刷新', 409)
  return notes
}
const selection = notes => JSON.stringify(notes.map(n => [n.id, n.revision]))
export function reserve(order) {
  transaction(() => {
    const { versionId, id, bot, mdPath, jsonPath, notes } = order
    writable(versionId)
    const current = selected(versionId, notes.map(n => n.id))
    check(selection(current) === selection(notes), '标注已变化，请重新预览', 409)
    run('INSERT INTO sending(versionId,id,bot,started,mdPath,jsonPath,selection) VALUES(?,?,?,?,?,?,?)', versionId, id, bot,
      new Date().toISOString(), mdPath, jsonPath, selection(notes))
  })
}
export function markPendingError(versionId, id, { errorCode = null, error = null, requestId = null } = {}) {
  run('UPDATE sending SET errorCode=?, error=?, requestId=? WHERE versionId=? AND id=?',
    errorCode, error, requestId, versionId, id)
}
export function release(versionId, id) {
  const result = run('DELETE FROM sending WHERE versionId=? AND id=?', versionId, id)
  check(result.changes, '没有该待核对记录', 409)
  return { released:true }
}
export function commit(order, messageId) {
  return transaction(() => {
    const { id, versionId, bot, notes, mdPath, jsonPath, markdown, json } = order
    if (order.reconciled) {
      check(!get('SELECT id FROM history WHERE messageId=?',messageId), '该消息 ID 已登记', 409)
      json.reconciled = true
    }
    release(versionId, id)
    run('INSERT INTO history VALUES(?,?,?,?,?,?,?,?,?,?)', id, versionId, bot, messageId, notes.length,
      order.started || new Date().toISOString(), mdPath, jsonPath, markdown, JSON.stringify(json))
    for (const n of notes) run("UPDATE notes SET status='已派发', revision=revision+1 WHERE id=?", n.id)
    return orderRecord(id)
  })
}
