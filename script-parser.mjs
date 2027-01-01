import { open, readdir, realpath, lstat } from 'node:fs/promises'
import { constants as fs } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, dirname, extname, isAbsolute, join, normalize, relative } from 'node:path'
import { check } from './config.mjs'

export const textExts = new Set(['.md'])
export const imageExts = new Set(['.png', '.jpg', '.jpeg', '.webp'])
export const assetMime = {
  '.md': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}
const MAX_MD_BYTES = 2 * 1024 * 1024
const MAX_IMAGE_BYTES = 20 * 1024 * 1024
const identity = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs].join(':')
const isSafeRel = rel => rel && !rel.startsWith('..') && !isAbsolute(rel) && !rel.includes('\\') && !/[\x00-\x1f\x7f]/.test(rel)
const assetKey = rel => createHash('sha256').update(rel).digest('hex').slice(0, 12)

export async function verifyDir(absPath) {
  check(typeof absPath === 'string' && isAbsolute(absPath) && normalize(absPath) === absPath &&
    !/[\x00-\x1f\x7f]/.test(absPath), '目录必须为真实绝对路径，不能包含跳转目录')
  let stat
  try {
    stat = await lstat(absPath, { bigint: true })
  } catch {
    check(false, '找不到目录或没有读取权限', 404)
  }
  check(stat.isDirectory() && (await realpath(absPath)).normalize() === absPath.normalize(), '不接受符号链接目录')
  return absPath
}

export async function openSafeFile(absPath, allowedExts, baseDir = null) {
  check(typeof absPath === 'string' && isAbsolute(absPath) && normalize(absPath) === absPath &&
    !/[\x00-\x1f\x7f]/.test(absPath), '请使用完整绝对路径，不能包含跳转目录')
  const ext = extname(absPath).toLowerCase()
  check(allowedExts.has(ext), '不支持的文件扩展名：' + ext)
  if (baseDir) {
    const rel = relative(baseDir, absPath)
    check(isSafeRel(rel), '路径超出已授权项目目录', 403)
  }
  let handle
  try {
    const stat = await lstat(absPath, { bigint: true })
    check(stat.isFile() && (await realpath(absPath)).normalize() === absPath.normalize(), '不接受符号链接和特殊文件')
    handle = await open(absPath, fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK)
    const opened = await handle.stat({ bigint: true })
    check(opened.isFile() && identity(opened) === identity(stat), '文件已变更，请重新导入', 409)
    const limit = textExts.has(ext) ? MAX_MD_BYTES : MAX_IMAGE_BYTES
    check(Number(opened.size) <= limit, '文件超出允许大小限制', 413)
    return { handle, ext, size: Number(opened.size), signature: identity(opened) }
  } catch (err) {
    await handle?.close()
    if (err.status) throw err
    check(false, '找不到文件或没有读取权限', 404)
  }
}

export async function readSafeText(absPath, baseDir = null) {
  const file = await openSafeFile(absPath, textExts, baseDir)
  try {
    const buf = await file.handle.readFile()
    return { content: buf.toString('utf8'), size: file.size, signature: file.signature }
  } finally {
    await file.handle.close()
  }
}

function stripTicks(text) {
  const t = text.trim()
  return t.startsWith('`') && t.endsWith('`') && t.length >= 2 ? t.slice(1, -1).trim() : t
}

function extractTags(text) {
  const seen = new Set()
  const known = ['实拍', '录屏', '截图', '素材', '动画']
  for (const m of text.matchAll(/【([^】]{1,12})】/g)) {
    const tag = m[1].trim()
    if (known.includes(tag) || seen.size < 6) seen.add(tag)
  }
  return [...seen]
}

function parseTable(lines) {
  const rows = lines
    .map(line => line.trim())
    .filter(line => line.startsWith('|') && line.endsWith('|'))
    .map(line => line.slice(1, -1).split('|').map(cell => cell.trim()))
  if (rows.length < 2) return null
  const isSep = row => row.every(cell => /^:?-{2,}:?$/.test(cell))
  const headers = rows[0]
  const body = (isSep(rows[1]) ? rows.slice(2) : rows.slice(1)).filter(r => r.some(Boolean))
  return { headers, rows: body }
}

const SEG_HEADER_RE = /^\*\*\[\s*(\d{1,2}:\d{2}\s*[–—\-~～]\s*\d{1,2}:\d{2})\s*[|｜]\s*([^\]]+?)\s*\]\*\*\s*$/
const ALT_SEG_RE = /^(?:#{2,3}\s+)?\[\s*(\d{1,2}:\d{2}\s*[–—\-~～]\s*\d{1,2}:\d{2})\s*[|｜]\s*([^\]]+?)\s*\]\s*$/

function parseSegmentBody(bodyLines) {
  const voLines = []
  const dirLines = []
  for (const raw of bodyLines) {
    const line = raw.trim()
    if (!line || line === '---') continue
    if ((line.startsWith('（') && line.endsWith('）')) || (line.startsWith('(') && line.endsWith(')'))) {
      dirLines.push(line.slice(1, -1).trim())
      continue
    }
    const inlineNote = /^(.*?)\s*（([^（）]*【[^】]+】.*)）\s*$/.exec(line)
    if (inlineNote) {
      if (inlineNote[1].trim()) voLines.push(stripTicks(inlineNote[1]))
      dirLines.push(inlineNote[2].trim())
      continue
    }
    voLines.push(stripTicks(line))
  }
  const director = dirLines.join('\n')
  const vo = voLines.join('\n')
  return { vo, director, tags: extractTags(director + '\n' + vo) }
}

function fallbackSegments(raw) {
  const lines = raw.split(/\r?\n/)
  const segments = []
  let heading = '正文', buf = []
  const flush = () => {
    const text = buf.join('\n').trim()
    if (!text) return
    segments.push({ index: segments.length + 1, time: '', title: heading, vo: text, director: '', tags: extractTags(text) })
    buf = []
  }
  for (const line of lines) {
    const h = /^#{1,3}\s+(.+)$/.exec(line.trim())
    if (h) { flush(); heading = h[1].trim(); continue }
    if (line.trim() === '---') { flush(); continue }
    buf.push(line)
  }
  flush()
  if (segments.length <= 1) {
    const paras = raw.split(/\n{2,}/).map(p => p.trim()).filter(p => p && !p.startsWith('#'))
    if (paras.length > 1) {
      return paras.map((p, i) => ({ index: i + 1, time: '', title: '段落 ' + (i + 1), vo: p, director: '', tags: extractTags(p) }))
    }
  }
  return segments.length ? segments : [{ index: 1, time: '', title: '正文', vo: raw.trim(), director: '', tags: [] }]
}

export function parseScriptMarkdown(raw, fallbackTitle = '未命名脚本') {
  const lines = String(raw || '').replace(/^\uFEFF/, '').split(/\r?\n/)
  let docTitle = fallbackTitle
  let spec = ''
  const meta = []
  let section = 'intro'
  const scriptLines = []
  const materialLines = []
  const checkLines = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (docTitle === fallbackTitle && /^#\s+/.test(trimmed)) {
      docTitle = trimmed.replace(/^#\s+/, '').trim()
      continue
    }
    if (/^##\s+/.test(trimmed)) {
      const name = trimmed.replace(/^##\s+/, '').trim()
      if (name.includes('分镜')) section = 'script'
      else if (name.includes('素材分工') || name.includes('素材清单')) section = 'materials'
      else if (name.includes('自检') || name.includes('备注')) section = 'checks'
      else section = section === 'script' ? 'other' : section
      continue
    }
    if (section === 'intro') {
      if (trimmed.startsWith('>')) {
        const q = trimmed.replace(/^>\s*/, '').trim()
        if (!spec) spec = q.replace(/^全局规格\s*[：:]\s*/, '').trim()
        else spec += '\n' + q
      } else if (/^[-*]\s+/.test(trimmed)) {
        meta.push(trimmed.replace(/^[-*]\s+/, '').trim())
      } else if (SEG_HEADER_RE.test(trimmed)) {
        section = 'script'
        scriptLines.push(line)
      }
      continue
    }
    if (section === 'script') scriptLines.push(line)
    else if (section === 'materials') materialLines.push(line)
    else if (section === 'checks' && /^[-*]\s+/.test(trimmed)) checkLines.push(trimmed.replace(/^[-*]\s+/, '').trim())
  }

  const candidate = scriptLines.length ? scriptLines : lines
  const segments = []
  let current = null
  const commit = () => {
    if (!current) return
    segments.push({
      index: segments.length + 1,
      time: current.time,
      title: current.title,
      ...parseSegmentBody(current.lines),
    })
    current = null
  }
  for (const line of candidate) {
    const trimmed = line.trim()
    const match = SEG_HEADER_RE.exec(trimmed) || ALT_SEG_RE.exec(trimmed)
    if (match) {
      commit()
      current = { time: match[1].replace(/\s+/g, ''), title: match[2].trim(), lines: [] }
    } else if (current) {
      current.lines.push(line)
    }
  }
  commit()

  const finalSegments = segments.length ? segments : fallbackSegments(raw)
  const materials = parseTable(materialLines)
  return { docTitle, spec, meta, segments: finalSegments, materials, checks: checkLines, structured: segments.length > 0 }
}

function guessRatio(name) {
  if (/3x4|3_4|3-4/i.test(name)) return '3:4'
  if (/4x3|4_3|4-3/i.test(name)) return '4:3'
  if (/9x16|9_16|9-16/i.test(name)) return '9:16'
  if (/16x9|16_9|16-9/i.test(name)) return '16:9'
  return ''
}

async function scanSubdir(baseDir, subdir, allowedExts, kind) {
  const dirPath = join(baseDir, subdir)
  let entries
  try {
    const stat = await lstat(dirPath, { bigint: true })
    if (!stat.isDirectory() || (await realpath(dirPath)).normalize() !== dirPath.normalize()) return []
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return []
  }
  const items = []
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))) {
    if (!entry.isFile() || entry.isSymbolicLink() || entry.name.startsWith('.')) continue
    const ext = extname(entry.name).toLowerCase()
    if (!allowedExts.has(ext)) continue
    const full = join(dirPath, entry.name)
    try {
      const f = await openSafeFile(full, allowedExts, baseDir)
      await f.handle.close()
      const relPath = relative(baseDir, full)
      items.push({
        key: assetKey(relPath),
        kind,
        type: textExts.has(ext) ? 'markdown' : 'image',
        name: entry.name,
        relPath,
        ratio: textExts.has(ext) ? '' : guessRatio(entry.name),
        size: f.size,
        signature: f.signature,
      })
    } catch {
      // Skip unsafe or unreadable optional attachment without failing import.
    }
  }
  return items
}

export async function readScriptBundle(scriptPath, bundleDirArg = null) {
  const baseDir = await verifyDir(bundleDirArg || dirname(scriptPath))
  const scriptFile = await readSafeText(scriptPath, baseDir)
  const storyboard = parseScriptMarkdown(scriptFile.content, basename(scriptPath, extname(scriptPath)))
  const assets = []

  const copyPath = join(baseDir, '平台文案.md')
  try {
    const f = await openSafeFile(copyPath, textExts, baseDir)
    await f.handle.close()
    const relPath = '平台文案.md'
    assets.push({
      key: assetKey(relPath),
      kind: 'copywriting',
      type: 'markdown',
      name: relPath,
      relPath,
      ratio: '',
      size: f.size,
      signature: f.signature,
    })
  } catch {
    // Optional file missing or unsafe.
  }

  assets.push(
    ...(await scanSubdir(baseDir, '封面', imageExts, 'cover')),
    ...(await scanSubdir(baseDir, '参考', new Set([...textExts, ...imageExts]), 'reference')),
  )

  return {
    path: scriptPath,
    bundleDir: baseDir,
    signature: scriptFile.signature,
    size: scriptFile.size,
    storyboard,
    assets,
  }
}
