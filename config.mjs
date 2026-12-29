import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { mkdirSync, lstatSync, realpathSync } from 'node:fs'

export const root = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '')
export function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status })
}
export function field(value, label, max = 140, required = false) {
  if (value == null) value = ''
  check(typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value), label + '含有非法字符')
  const str = value.trim()
  check(str.length <= max && (!required || str), label + '不能为空或超出长度限制')
  return str
}
function directory(parent, name) {
  const path = join(parent, name)
  try { mkdirSync(path, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
  return verifyDirectory(path)
}
export function verifyDirectory(path) {
  check(lstatSync(path).isDirectory() && realpathSync(path) === path, '目录必须为项目内的真实目录')
  return path
}
const base = directory(root, 'data')
const instance = process.env.REVIEW_INSTANCE || ''
check(!instance || /^test-[a-z0-9-]{1,60}$/.test(instance), '无效测试实例')
export const data = instance ? directory(base, instance) : base
export const uploads = directory(data, 'uploads')
export const snapshots = directory(data, 'snapshots')
export const dispatches = directory(data, 'dispatches')
export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
export const port = Number(process.env.PORT || 8790)
check(Number.isInteger(port) && port >= 1 && port <= 65535, '端口无效')
