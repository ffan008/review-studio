import { open, unlink, realpath, lstat } from 'node:fs/promises'
import { constants as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { extname, isAbsolute, join, normalize } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { crc32, inflateSync } from 'node:zlib'
import { check, uploads, snapshots, uuid, verifyDirectory } from './config.mjs'

const run = promisify(execFile)
const types = { '.mp4':'video/mp4', '.m4v':'video/mp4', '.mov':'video/quicktime',
  '.webm':'video/webm', '.mkv':'video/x-matroska', '.avi':'video/x-msvideo' }
const extension = path => extname(path).toLowerCase()
const maxUpload = 16 * 1024 ** 3
export function parseRate(value) {
  const [num, den = '1'] = String(value).split('/')
  const rate = Number(num) / Number(den)
  return Number.isFinite(rate) && rate > 0 && rate <= 1000 ? rate : 0
}
const identity = stat => [stat.dev, stat.ino, stat.size, stat.mtimeNs].join(':')
async function regular(path) {
  check(typeof path === 'string' && isAbsolute(path) && normalize(path) === path &&
    !/[\x00-\x1f\x7f]/.test(path), '请使用完整绝对路径，不能包含跳转目录')
  let handle
  try {
    const stat = await lstat(path, { bigint: true })
    check(stat.isFile() && (await realpath(path)).normalize() === path.normalize(), '不接受符号链接和特殊文件')
    handle = await open(path, fs.O_RDONLY | fs.O_NOFOLLOW | fs.O_NONBLOCK)
    const opened = await handle.stat({ bigint: true })
    check(opened.isFile() && identity(opened) === identity(stat), '文件已变更，请重新导入', 409)
    return { handle, signature: identity(opened), size: Number(opened.size) }
  } catch (err) {
    await handle?.close()
    if (err.status) throw err
    check(false, '找不到文件或没有读取权限', 404)
  }
}
export async function probe(path) {
  check(typeof path === 'string' && types[extension(path)], '仅支持 MP4、M4V、MOV、WebM、MKV、AVI 视频')
  const { handle, signature, size } = await regular(path)
  try {
    const head = Buffer.alloc(16)
    await handle.read(head, 0, head.length, 0)
    const ext = extension(path)
    const format = ['.mkv', '.webm'].includes(ext) ? 'matroska' : ext === '.avi' ? 'avi' : 'mov'
    const valid = format === 'matroska' ? head.readUInt32BE() === 0x1a45dfa3
      : format === 'avi' ? head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'AVI '
      : ['ftyp','moov','mdat','free','wide','skip'].includes(head.toString('ascii', 4, 8))
    check(valid, '文件内容与视频容器不符')
    let info
    try {
      const { stdout } = await run('ffprobe', ['-v','error','-protocol_whitelist','file','-f',format,
        '-show_entries','stream=codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration:stream_disposition=attached_pic:stream_side_data=rotation:format=duration',
        '-of','json','-i',path], { timeout: 30000, maxBuffer: 1024 * 1024 })
      info = JSON.parse(stdout)
    } catch (err) {
      check(false, err.code === 'ENOENT' ? '请安装 ffprobe 后再导入' : 'ffprobe 无法解析此视频')
    }
    const video = info.streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic && s.width && s.height)
    check(video, '文件中没有真实视频流')
    const fpsRatio = parseRate(video.avg_frame_rate) ? video.avg_frame_rate : video.r_frame_rate
    const fps = parseRate(fpsRatio)
    const duration = Number(video.duration) || Number(info.format?.duration)
    check(fps && Number.isFinite(duration) && duration > 0, '视频时长或帧率无效')
    const rotated = video.side_data_list?.some(s => Math.abs(s.rotation) % 180 === 90)
    const [width, height] = rotated ? [video.height, video.width] : [video.width, video.height]
    check(identity(await lstat(path, { bigint: true })) === signature, '导入时文件已变更', 409)
    return { path, signature, size, width, height, duration, fps, fpsRatio,
      videoCodec: video.codec_name || 'unknown', audioCodec: info.streams.find(s => s.codec_type === 'audio')?.codec_name || '' }
  } finally { await handle.close() }
}
export async function receiveUpload(req, name) {
  const ext = extension(name || '')
  check(types[ext], '不支持该视频扩展名')
  check(Number(req.headers['content-length']) <= maxUpload, '上传文件需带长度，最大 16 GiB', 413)
  const path = join(verifyDirectory(uploads), randomUUID() + ext)
  const file = await open(path, 'wx', 0o600)
  try {
    await pipeline(req, file.createWriteStream())
    return path
  } catch (err) {
    await file.close()
    await unlink(path).catch(() => {})
    throw err
  }
}
export function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value)
  if (!match || !(match[1] || match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return start <= end && start < size ? { start, end } : null
}
export async function streamVideo(req, res, version) {
  const { path, signature } = version
  check(types[extension(path)], '无效媒体', 404)
  const file = await regular(path)
  const { handle, size } = file
  try {
    check(signature === file.signature, '原文件已变更，请作为新版本导入', 409)
    res.setHeader('Accept-Ranges','bytes')
    const partial = req.headers.range != null
    const range = partial ? byteRange(req.headers.range, size) : { start:0, end:size-1 }
    if (!range) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size, 'Content-Length': 0 })
      return res.end()
    }
    if (partial) res.setHeader('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + size)
    res.writeHead(partial ? 206 : 200, {
      'Content-Type':types[extension(path)], 'Content-Length':range.end - range.start + 1 })
    if (req.method === 'HEAD') return res.end()
    await pipeline(handle.createReadStream({ ...range, autoClose: false }), res)
  } finally { await handle.close() }
}

function validatePng(png, v) {
  check(png.length > 50 && png.subarray(0,8).toString('hex') === '89504e470d0a1a0a', '截图必须是 PNG')
  const chunks = []
  let offset = 8, ended = false
  while (offset + 12 <= png.length && !ended) {
    const length = png.readUInt32BE(offset)
    const pos = offset + 8, next = pos + length
    const tag = png.toString('latin1', offset + 4, pos)
    check(next + 4 <= png.length && crc32(png.subarray(offset + 4, next)) === png.readUInt32BE(next), 'PNG 数据损坏')
    if (offset === 8) {
      check(tag === 'IHDR' && length === 13 && png.readUInt32BE(pos) === v.width &&
        png.readUInt32BE(pos+4) === v.height && png.toString('hex', pos+8, next) === '0806000000',
      '请使用原始画幅的 RGBA 圈选截图')
    } else if (tag === 'IDAT') chunks.push(png.subarray(pos, next))
    else if (tag === 'IEND' && !length) ended = true
    else check(['sRGB','gAMA','pHYs','cHRM'].includes(tag), 'PNG 区块无效')
    offset = next + 4
  }
  check(ended && offset === png.length && chunks.length && v.width * v.height <= 34e6, '截图过大或不完整')
  const expected = (v.width * 4 + 1) * v.height
  let pixels
  try { pixels = inflateSync(Buffer.concat(chunks), { maxOutputLength: expected }) } catch {}
  check(pixels?.length === expected, '截图像素无效')
}
export async function savePng(input, v) {
  const prefix = 'data:image/png;base64,'
  check(typeof input === 'string' && input.startsWith(prefix), '截图格式无效')
  const png = Buffer.from(input.slice(prefix.length), 'base64')
  validatePng(png, v)
  const path = join(verifyDirectory(snapshots), randomUUID() + '.png')
  const file = await open(path, 'wx', 0o600)
  try { await file.writeFile(png) } finally { await file.close() }
  return path
}
export async function servePng(res, path) {
  check(path?.startsWith(snapshots + '/') && uuid.test(path.slice(snapshots.length + 1, -4)) && path.endsWith('.png'), '截图不存在', 404)
  const { handle, size } = await regular(path)
  try {
    const sig = Buffer.alloc(8)
    await handle.read(sig, 0, 8, 0)
    check(sig.toString('hex') === '89504e470d0a1a0a', '截图已失效', 404)
    res.writeHead(200, { 'Content-Type':'image/png', 'Content-Length':size })
    await pipeline(handle.createReadStream({ start:0, autoClose:false }), res)
  } finally { await handle.close() }
}
