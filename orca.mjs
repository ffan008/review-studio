import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { check } from './config.mjs'

const execute = promisify(execFile)
const safeId = /^[A-Za-z0-9_-]{8,64}$/
const ambiguousCodes = new Set([
  'timeout','timed_out','etimedout','econnreset','network_error','service_unavailable',
  'internal_error','upstream_error','unknown','ambiguous','pending',
])
export function sanitizeError(value, max = 200) {
  if (typeof value !== 'string') return ''
  const cleaned = value
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .replace(/(bearer\s+)\S+/gi, '$1[redacted]')
    .replace(/((?:token|secret|password|api[_-]?key|authorization|cookie)\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/([?&](?:token|key|secret|code|sig)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, 'sk-[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
  return cleaned.length > max ? cleaned.slice(0, max - 1) + '…' : cleaned
}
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
export function orcaArgs({bot,subject,mdPath,from}) {
  return ['orchestration','send',...(from ? ['--from',from] : []),'--to','bot:' + bot,'--type','handoff','--priority','high',
    '--subject',subject,'--body-file',mdPath,'--json']
}
function tryParseJson(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!trimmed.startsWith('{')) return null
  try {
    const parsed = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch { return null }
}
function extractMeta(parsed) {
  if (!parsed) return {}
  const errObj = parsed.error && typeof parsed.error === 'object' ? parsed.error
    : parsed.result?.error && typeof parsed.result.error === 'object' ? parsed.result.error : null
  const rawCode = errObj?.code ?? parsed.code
  const errorCode = typeof rawCode === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(rawCode) ? rawCode : undefined
  const rawMsg = errObj?.message ?? (typeof parsed.error === 'string' ? parsed.error : parsed.message)
  const rawReqId = errObj?.data?.orchestrationRequestId ?? parsed.data?.orchestrationRequestId
  const requestId = typeof rawReqId === 'string' && safeId.test(rawReqId) ? rawReqId : undefined
  return { errorCode, message: sanitizeError(rawMsg), requestId }
}
function explicitFailure(parsed) {
  return !!parsed && (parsed.ok === false || parsed.success === false ||
    parsed.result?.ok === false || parsed.result?.success === false)
}
function classifyFailure(parsed, err) {
  const spawnCode = ['ENOENT','EACCES','E2BIG'].includes(err?.code) ? err.code : null
  if (spawnCode) return { rejected:true, errorCode:spawnCode, error:'无法执行 Orca CLI（' + spawnCode + '）' }
  if (err?.killed || err?.signal || err?.code === 'ETIMEDOUT') {
    const code = typeof err.signal === 'string' ? err.signal : err?.code === 'ETIMEDOUT' ? 'ETIMEDOUT' : 'TIMEOUT'
    return { rejected:false, errorCode:code, error:'Orca CLI 执行超时或被中断，结果未知' }
  }
  if (explicitFailure(parsed)) {
    const { errorCode, message, requestId } = extractMeta(parsed)
    const lower = errorCode?.toLowerCase()
    if (lower === 'no_active_sender_terminal') {
      return {
        rejected:true, errorCode, requestId,
        error:'Orca 无法确定发送终端（no_active_sender_terminal）：请在 Orca 终端内启动审片台，或设置 REVIEW_ORCA_FROM / orcaFrom，或改用 copy 模式',
      }
    }
    const rejected = !lower || !ambiguousCodes.has(lower)
    return { rejected, errorCode: errorCode || 'REJECTED', requestId,
      error: message || (rejected ? '目标拒绝派发或命令失败' : 'Orca 返回临时错误，结果未知') }
  }
  const exitCode = Number.isInteger(err?.code) ? 'EXIT_' + err.code : 'INVALID_RECEIPT'
  const fallback = sanitizeError(err?.stderr || err?.stdout || '')
  return { rejected:false, errorCode:exitCode,
    error: fallback || (exitCode === 'INVALID_RECEIPT' ? '未收到有效回执 JSON' : 'Orca CLI 异常退出（' + exitCode + '）') }
}
export async function sendOrca(cli,order,opts = {}) {
  let result
  try {
    const {stdout} = await execute(cli,orcaArgs({ ...order, from:opts.from }),{timeout:30000,maxBuffer:1024 ** 2})
    result = tryParseJson(stdout)
  } catch (err) {
    const parsed = tryParseJson(err?.stdout) ?? tryParseJson(err?.stderr)
    return classifyFailure(parsed, err)
  }
  if (!result || explicitFailure(result)) return classifyFailure(result, null)
  const body = result?.result ?? result
  const id = body?.messageId ?? body?.message_id ?? body?.message?.id ?? body?.id
  if (typeof id === 'string' && /^msg_[a-zA-Z0-9_-]+$/.test(id)) return { messageId:id }
  return { rejected:false, errorCode:'MISSING_MESSAGE_ID', error:'Orca 返回成功但缺少有效 messageId，结果待核对' }
}
