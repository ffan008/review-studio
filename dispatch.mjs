import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { writeFile, readFile, lstat } from 'node:fs/promises'
import { check, field, dispatches, verifyDirectory } from './config.mjs'
import { getVersion, selected, reserve, markPendingError, commit, release, lastBot, pending } from './db.mjs'
import { buildOrder } from './public/model.mjs'
import { mode, describe, destination, deliver, publicPlan } from './adapters.mjs'

const active = new Set()
const previews = new Map()
export async function bots() {
  const result = await describe()
  if (mode === 'orca') result.lastBot = lastBot()
  return result
}
function trimPreviews() {
  for (const [key, order] of previews) {
    if (Date.now() > order.expires || previews.size >= 64) previews.delete(key)
  }
}
async function prepare(versionId, data) {
  const v = getVersion(versionId)
  const bot = await destination(data.bot)
  const notes = selected(versionId, data.ids)
  if (data.revisions) check(notes.every(n => data.revisions[n.id] === n.revision), '标注已变化，请刷新', 409)
  const id = randomUUID()
  const content = buildOrder(v, notes, bot, mode)
  verifyDirectory(dispatches)
  const mdPath = join(dispatches, id + '.md'), jsonPath = join(dispatches, id + '.json')
  const serialized = JSON.stringify(content.json, null, 2) + '\n'
  await writeFile(mdPath, content.markdown, { flag:'wx', mode:0o600 })
  await writeFile(jsonPath, serialized, { flag:'wx', mode:0o600 })
  const order = { id, versionId, notes, bot, mdPath, jsonPath, ...content, serialized }
  const response = { dryRun:true, adapter:mode, bot, count:notes.length, mdPath, jsonPath,
    ...publicPlan(order), ...content }
  if (mode !== 'copy') {
    trimPreviews()
    response.token = randomUUID()
    previews.set(response.token, { ...order, expires:Date.now() + 5 * 60 * 1000 })
  }
  return response
}
async function send(versionId, data) {
  check(mode !== 'copy', '复制模式只允许本地导出', 409)
  check(data.dryRun === false && data.confirm === '确认派发', '请先预览并明确确认派发', 403)
  const order = previews.get(data.token)
  check(order && order.versionId === versionId && (data.bot ?? order.bot) === order.bot && order.expires >= Date.now(),
    '预览已失效或正在派发，请重新预览', 409)
  check(JSON.stringify(order.notes.map(n => n.id)) === JSON.stringify(data.ids), '派发内容已变化', 409)
  previews.delete(data.token)
  check(!active.has(versionId), '本版本正在派发', 409)
  active.add(versionId)
  try {
    await destination(order.bot)
    verifyDirectory(dispatches)
    for (const [path, value] of [[order.mdPath,order.markdown],[order.jsonPath,order.serialized]]) {
      check((await lstat(path)).isFile() && await readFile(path,'utf8') === value, '修改单内容已改变，请重新预览', 409)
    }
    reserve(order)
    const result = await deliver(order)
    if (result.rejected) {
      release(versionId, order.id)
      const detail = result.error || '目标拒绝派发或命令失败，请核对后重试'
      check(false, detail, 502)
    }
    if (!result.messageId) {
      markPendingError(versionId, order.id, result)
      const parts = [result.errorCode, result.error].filter(Boolean).join(' · ')
      const suffix = result.requestId ? '（请求 ID：' + result.requestId + '）' : ''
      check(false, '未收到有效回执，已锁定等待核对' + (parts ? '：' + parts : '') + suffix, 502)
    }
    return commit(order, result.messageId)
  } finally { active.delete(versionId) }
}
export async function dispatch(versionId, data) {
  return data.dryRun === true ? prepare(versionId, data) : send(versionId, data)
}
export async function recover(versionId, data) {
  check(!active.has(versionId), '派发仍在执行，请稍后再核对', 409)
  const row = pending(versionId)
  check(row && row.id === data.id, '待核对记录已变化', 409)
  if (data.confirm === '已核实送达') {
    const messageId = field(data.messageId, '回执 ID', 150, true)
    check(/^[a-zA-Z0-9_-]+$/.test(messageId), '请填写实际送达的回执 ID')
    const notes = selected(versionId, JSON.parse(row.selection).map(([id]) => id))
    verifyDirectory(dispatches)
    const file = join(dispatches,row.id + '.json')
    check(file === row.jsonPath && (await lstat(file)).isFile(), '派单快照不可用',409)
    const stored = JSON.parse(await readFile(file,'utf8'))
    const order = buildOrder(getVersion(versionId), notes, row.bot, stored.adapter ?? 'orca')
    return commit({ ...row, ...order, notes, reconciled:true }, messageId)
  }
  check(data.confirm === '已核实未发送', '请先核实消息未发出', 409)
  return release(versionId, data.id)
}
