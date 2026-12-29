import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { check } from './config.mjs'

const execute = promisify(execFile)
export async function listOrca({cli,preferredBots}) {
  let body
  try {
    const {stdout} = await execute(cli,['bot','list','--json'],{timeout:10000,maxBuffer:4 * 1024 ** 2})
    body = JSON.parse(stdout)
  } catch { check(false,'无法读取 Orca Bot 列表，请检查 CLI 或复制修改单',503) }
  const rows = body?.result?.bots ?? body?.bots ?? body
  check(body?.ok !== false && Array.isArray(rows), 'Orca 列表格式无效', 503)
  const rank = name => {
    const index = preferredBots.indexOf(name)
    return index < 0 ? preferredBots.length : index
  }
  const names = rows.filter(row => row && !row.paused && row.enabled !== false)
    .map(row => typeof row === 'string' ? row : row.name)
    .filter(name => typeof name === 'string' && name.trim() && !/[\x00-\x1f\x7f]/.test(name))
  return [...new Set(names)].sort((a,b) => rank(a) - rank(b))
}
export function orcaArgs({bot,subject,mdPath}) {
  return ['orchestration','send','--to','bot:' + bot,'--type','handoff','--priority','high',
    '--subject',subject,'--body-file',mdPath,'--json']
}
export async function sendOrca(cli,order) {
  let result
  try {
    const {stdout} = await execute(cli,orcaArgs(order),{timeout:30000,maxBuffer:1024 ** 2})
    result = JSON.parse(stdout)
  } catch (err) {
    return ['ENOENT','EACCES'].includes(err.code) ? { rejected:true } : {}
  }
  if (result?.ok === false || result?.success === false || result?.result?.ok === false ||
      result?.result?.success === false) return { rejected:true }
  const body = result?.result ?? result
  const id = body?.messageId ?? body?.message_id ?? body?.message?.id ?? body?.id
  return { messageId:typeof id === 'string' && /^msg_[a-zA-Z0-9_-]+$/.test(id) ? id : undefined }
}
