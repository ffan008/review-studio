import { execFile } from 'node:child_process'
import { check } from './config.mjs'
import { settings } from './agent-config.mjs'
import { listOrca, orcaArgs, sendOrca } from './orca.mjs'

const adapter = settings()
export const mode = adapter.mode
export async function describe() {
  if (mode === 'orca') return {adapter:mode,bots:await listOrca(adapter)}
  return {adapter:mode,target:adapter.target,bots:[]}
}
export async function destination(bot) {
  if (mode === 'orca') {
    check((await listOrca(adapter)).includes(bot),'该 Bot 不可用，请重新选择',409)
    return bot
  }
  check(bot == null || bot === adapter.target,'派发目标已变化，请重新打开预览',409)
  return adapter.target
}
export function publicPlan(order) {
  // Only the Orca invocation has fixed, public arguments. Never serialize arbitrary argv or headers.
  return mode === 'orca' ? {command:[adapter.cli,...orcaArgs(order)]} : {}
}
function sendCommand(order) {
  const {file,args,stdin,timeout} = adapter.connection
  const values = { markdownFile:order.mdPath, jsonFile:order.jsonPath }
  const argv = args.map(arg => arg.replace(/\{(markdownFile|jsonFile)\}/g,(_,key) => values[key]))
  const input = stdin === 'markdown' ? order.markdown : stdin === 'json' ? order.serialized : ''
  return new Promise(resolve => {
    let inputError = false
    const child = execFile(file,argv,{ shell:false,timeout,maxBuffer:4 * 1024 ** 2 },err => {
      if (!err && !inputError) return resolve({messageId:'command-' + order.id})
      // A nonzero exit is a failed command. A timeout, signal or broken input may be ambiguous.
      resolve({rejected:!inputError && !err?.killed && (Number.isInteger(err?.code) ||
        ['EACCES','ENOENT','E2BIG'].includes(err?.code))})
    })
    child.stdin?.on('error',() => {inputError = true})
    child.stdin?.end(input)
  })
}
async function sendWebhook(order) {
  const {url,headers} = adapter.connection
  const response = await fetch(url,{
    method:'POST',redirect:'manual',signal:AbortSignal.timeout(30000),headers,
    body:JSON.stringify({dispatchId:order.id,markdown:order.markdown,json:order.json})
  })
  await response.body?.cancel()
  if (response.ok) return {messageId:'webhook-' + order.id}
  return {rejected:response.status >= 300 && response.status < 500 && response.status !== 408}
}
export async function deliver(order) {
  check(mode !== 'copy','复制模式不支持真实派发',409)
  try {
    if (mode === 'orca') return await sendOrca(adapter.cli,order)
    if (mode === 'command') return await sendCommand(order)
    return await sendWebhook(order)
  } catch {
    // External errors can include headers, command arguments or response bodies.
    return {}
  }
}
