import { createServer } from 'node:http'
import { readFile, unlink } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { check, port, root, uuid, verifyDirectory } from './config.mjs'
import { addVersion, addScriptVersion, listVersions, details, getNote, getVersion, saveNote, removeNote, orderRecord } from './db.mjs'
import { streamVideo, servePng, receiveUpload } from './media.mjs'
import { openSafeFile, imageExts, textExts, assetMime } from './script-parser.mjs'
import { bots, dispatch, recover } from './dispatch.mjs'

const assets = new Map(['index.html','studio.css','app.mjs','model.mjs','player.mjs','script.mjs','dispatch.mjs','ui.mjs','mark.svg'].map(name =>
  ['/' + name, name]))
const mime = { html:'text/html', mjs:'text/javascript', css:'text/css', svg:'image/svg+xml' }
const origins = new Set(['127.0.0.1','localhost'].map(host => host + (port === 80 ? '' : ':' + port)))
function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
async function body(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    check(size <= 48 * 1024 ** 2, '请求过大', 413)
    chunks.push(chunk)
  }
  let data
  try { data = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch {}
  check(data && typeof data === 'object' && !Array.isArray(data), '需要 JSON 对象')
  return data
}
async function route(req, res) {
  const { method, headers } = req
  const host = headers.host, origin = 'http://' + host
  check(origins.has(host) && (headers.origin == null || headers.origin === origin) &&
    (!headers['sec-fetch-site'] || ['same-origin','none'].includes(headers['sec-fetch-site'])), '仅接受本机同源请求', 403)
  check(req.url.startsWith('/') && !req.url.startsWith('//') && !req.url.includes('\\'), '请求地址无效')
  const { pathname, searchParams } = new URL(req.url, origin)
  const read = method === 'GET' || method === 'HEAD'
  if (!read) {
    check(['POST','PATCH','DELETE'].includes(method) && headers.origin === origin &&
      headers['x-review-studio'] === '1', '写入需来自工作台同源页面', 403)
    const type = headers['content-type']?.split(';')[0]
    check(type === (pathname === '/api/upload' ? 'application/octet-stream' : 'application/json'), '不支持的内容格式', 415)
  }
  if (read) {
    const name = pathname === '/' ? 'index.html' : assets.get(pathname)
    if (name) {
      const path = join(verifyDirectory(join(root, 'public')), name)
      const file = await readFile(path, {flag:constants.O_RDONLY | constants.O_NOFOLLOW})
      res.writeHead(200, { 'Content-Type':mime[name.split('.').at(-1)] + '; charset=utf-8' })
      return res.end(file)
    }
    if (pathname === '/api/versions') return json(res, listVersions())
    if (pathname === '/api/bots') return json(res, await bots())
  }
  if (method === 'POST' && pathname === '/api/versions') return json(res, await addVersion(await body(req)), 201)
  if (method === 'POST' && pathname === '/api/scripts') {
    const data = await body(req)
    return json(res, await addScriptVersion({ ...data, path: data.path, bundleDir: data.bundleDir || data.dir || null }), 201)
  }
  if (method === 'POST' && pathname === '/api/upload') {
    const path = await receiveUpload(req, searchParams.get('name'))
    let version
    try { version = await addVersion({ ...Object.fromEntries(searchParams), path }) }
    catch (err) { await unlink(path).catch(() => {}); throw err }
    return json(res, version, 201)
  }
  const [, base, entity, id, action, extra, ...rest] = pathname.split('/')
  if (read && uuid.test(entity) && id == null) {
    if (base === 'media') return streamVideo(req, res, getVersion(entity))
    if (base === 'snapshot') return servePng(res, getNote(entity).snapshot)
  }
  if (base === 'api' && uuid.test(id) && !rest.length) {
    if (entity === 'versions') {
      if (read && !action) return json(res, details(id))
      if (read && action === 'asset' && /^[a-f0-9]{12}$/.test(extra || '')) {
        const v = getVersion(id)
        check(v.kind === 'script' && v.bundleDir, '附件不存在', 404)
        const asset = (v.assets || []).find(a => a.key === extra)
        check(asset, '附件不存在', 404)
        const target = join(v.bundleDir, asset.relPath)
        const ext = extname(target).toLowerCase()
        const allowed = asset.type === 'markdown' ? textExts : imageExts
        const opened = await openSafeFile(target, allowed, v.bundleDir)
        try {
          res.writeHead(200, { 'Content-Type': assetMime[ext], 'Content-Length': opened.size })
          if (req.method === 'HEAD') return res.end()
          await pipeline(opened.handle.createReadStream({ start: 0, autoClose: false }), res)
          return
        } finally { await opened.handle.close() }
      }
      if (method === 'POST' && action === 'notes' && !extra) return json(res, await saveNote(id, await body(req)), 201)
      if (method === 'POST' && action === 'dispatch' && !extra) return json(res, await dispatch(id, await body(req)))
      if (method === 'POST' && action === 'recover' && !extra) return json(res, await recover(id, await body(req)))
    }
    if (entity === 'notes' && !action && !extra) {
      if (method === 'PATCH') {
        const data = await body(req), prev = getNote(id)
        return json(res, await saveNote(prev.versionId, data, prev))
      }
      if (method === 'DELETE') return json(res, removeNote(id, (await body(req)).revision))
    }
    if (entity === 'history' && !action && !extra && read) return json(res, orderRecord(id))
  }
  check(false, '资源不存在', 404)
}
const server = createServer((req, res) => {
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  route(req, res).catch(err => {
    if (res.headersSent || res.destroyed) return res.destroy()
    if (!err.status && err.code !== 'ECONNRESET') console.error('本地请求处理失败')
    json(res, { error: err.status ? err.message : '处理失败，请检查本地文件和服务日志' }, err.status || 500)
  })
})
server.requestTimeout = 3600000
server.on('error', err => { console.error('无法启动：' + err.message); process.exitCode = 1 })
server.listen(port, '127.0.0.1', () => console.log('审片工作台 http://127.0.0.1:' + port))
