import { constants, accessSync, lstatSync, readFileSync } from 'node:fs'
import { join, delimiter, isAbsolute } from 'node:path'
import { root } from './config.mjs'

function requireValue(ok) {
  if (!ok) throw new Error('Invalid adapter setting')
}
function object(value) {
  requireValue(value && typeof value === 'object' && !Array.isArray(value))
  return value
}
function locate(file) {
  if (!file || typeof file !== 'string') return null
  const paths = isAbsolute(file) ? [file] : (process.env.PATH || '').split(delimiter)
    .filter(isAbsolute).map(dir => join(dir,file))
  for (const path of paths) {
    try { accessSync(path,constants.X_OK); return path } catch {}
  }
  return null
}
function readConfig() {
  const path = join(root, 'review-studio.config.json')
  const info = lstatSync(path,{throwIfNoEntry:false})
  if (!info) return {}
  requireValue(info.isFile() && info.size <= 65536)
  return object(JSON.parse(readFileSync(path, {encoding:'utf8',flag:constants.O_RDONLY | constants.O_NOFOLLOW})))
}
function referenced(name) {
  requireValue(typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
  const value = process.env[name]
  requireValue(value && !/[\r\n]/.test(value))
  return value
}
function commandSettings(command) {
  const env = process.env
  const file = locate(env.REVIEW_AGENT_COMMAND ?? command.file)
  const args = env.REVIEW_AGENT_ARGS == null ? command.args ?? [] : JSON.parse(env.REVIEW_AGENT_ARGS)
  const stdin = env.REVIEW_AGENT_STDIN ?? command.stdin ?? 'none'
  const timeout = Number(env.REVIEW_AGENT_TIMEOUT_MS ?? command.timeoutMs ?? 180000)
  requireValue(file && Array.isArray(args) && args.every(a => typeof a === 'string' && !a.includes('\0')))
  requireValue(['none','markdown','json'].includes(stdin) && Number.isInteger(timeout) && timeout >= 100 && timeout <= 3600000)
  requireValue(stdin !== 'none' || args.some(a => /\{(markdownFile|jsonFile)\}/.test(a)))
  return {file,args,stdin,timeout}
}
function webhookSettings(config) {
  const env = process.env
  const url = new URL(env.REVIEW_WEBHOOK_URL ?? config.url)
  requireValue(!url.username && !url.password && !url.hash)
  requireValue(url.protocol === 'https:' || (url.protocol === 'http:' &&
    ['localhost','127.0.0.1','[::1]'].includes(url.hostname)))
  const headers = new Headers({'Content-Type':'application/json'})
  const raw = env.REVIEW_WEBHOOK_HEADERS == null ? config.headers ?? {} : JSON.parse(env.REVIEW_WEBHOOK_HEADERS)
  for (const [key,entry] of Object.entries(object(raw))) {
    requireValue(!/^(host|connection|content-type|content-length|transfer-encoding|upgrade|proxy-authorization|cookie)$/i.test(key))
    const value = typeof entry === 'string' ? entry : referenced(object(entry).env)
    requireValue(!/[\r\n]/.test(value))
    headers.set(key,value)
  }
  const bearer = env.REVIEW_WEBHOOK_BEARER_ENV ?? config.bearerEnv
  if (bearer != null) headers.set('Authorization','Bearer ' + referenced(bearer))
  return {url,headers}
}
export function settings() {
  try {
    const env = process.env, config = readConfig()
    const cliPath = env.ORCA_CLI_COMMAND ?? config.orcaCli
    const cli = cliPath != null ? (isAbsolute(cliPath) ? locate(cliPath) : null)
      : locate('/Applications/Orca.app/Contents/Resources/bin/orca') || locate('orca')
    const requested = env.REVIEW_AGENT_ADAPTER ?? config.adapter ?? 'auto'
    const mode = requested === 'auto' ? (cli ? 'orca' : 'copy') : requested
    requireValue(['copy','orca','command','webhook'].includes(mode))
    const preferred = env.REVIEW_PREFERRED_BOTS?.split(',') ?? config.preferredBots ?? []
    requireValue(Array.isArray(preferred) && preferred.every(s => typeof s === 'string'))
    const preferredBots = preferred.map(s => s.trim()).filter(Boolean)
    if (mode === 'orca') {
      const orcaFrom = env.REVIEW_ORCA_FROM ?? config.orcaFrom ?? null
      requireValue(orcaFrom == null || (typeof orcaFrom === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(orcaFrom)))
      return { mode,cli,preferredBots,orcaFrom }
    }
    if (mode === 'copy') return { mode,target:'本地导出' }
    const target = env.REVIEW_AGENT_TARGET ?? config.target ?? (mode === 'command' ? 'Command' : 'Webhook')
    requireValue(typeof target === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,63}$/u.test(target))
    return { mode, target, connection:mode === 'command'
      ? commandSettings(object(config.command ?? {})) : webhookSettings(object(config.webhook ?? {})) }
  } catch {
    // Configuration and parser errors can contain credential-bearing URLs or private argv.
    throw new Error('智能体配置无效，请检查配置文件、可执行文件与环境变量。')
  }
}
