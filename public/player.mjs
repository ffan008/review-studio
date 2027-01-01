import { $, $$, el, icon, toast, safe } from './ui.mjs'
import { clock, stamp, frameName, interval, lastFrame, frameAt } from './model.mjs'

const video = $('#video'), canvas = $('#draw'), screen = $('#screen'), stage = $('#stage')
const ctx = canvas.getContext('2d')
let v, inPoint, outPoint, tool, stroke, shapes = [], frameOfDrawing, raf
let hooks, saved, showSaved
export const frame = () => frameAt(v, video.currentTime)
export const hasDrawing = () => shapes.length > 0
export const paused = () => video.paused
export function range() {
  return { start:inPoint ?? frameOfDrawing ?? frame(), end:outPoint ?? null }
}
export function setRange(start = null, end = null) {
  inPoint = start
  outPoint = end
  $('#in span').textContent = start == null ? '设入点' : stamp(v, start)
  $('#out span').textContent = end == null ? '设出点' : stamp(v, end)
  $('#in').classList.toggle('on',start != null)
  $('#out').classList.toggle('on',end != null)
  $('#resetRange').hidden = start == null && end == null
  const bar = $('#selection')
  bar.hidden = start == null
  if (start != null) {
    bar.style.left = percent(start)
    bar.style.width = percent((end ?? start) - start)
  }
  hooks?.change()
}
function markIn() { setRange(frame(), outPoint > frame() ? outPoint : null) }
function markOut() {
  if (inPoint == null || frame() <= inPoint) return toast('请先在更早的画面设置入点')
  setRange(inPoint, frame())
}
const percent = n => (100 * n / Math.max(1, lastFrame(v))) + '%'
function fit() {
  if (!v) return
  const ratio = v.width / v.height
  // Leave the full image reachable even when a wide frame fills the monitor.
  const gutter = stage.clientWidth > 550 ? 76 : 53
  const width = Math.max(1, Math.min(stage.clientWidth - 2 * gutter, (stage.clientHeight - 8) * ratio))
  screen.style.width = width + 'px'
  screen.style.height = width / ratio + 'px'
}
function update() {
  if (!v) return
  const current = frame()
  $('#time').textContent = clock(current / v.fps)
  $('#frame').textContent = frameName(current)
  $('#seek').value = current
  $('#played').style.width = $('#needle').style.left = percent(current)
  overlay()
  hooks.change()
}
function overlay() {
  const preview = video.paused && tool === 'move' && !hasDrawing()
  const atShot = preview && saved?.snapshot && frame() === saved.snapshotFrame
  $('#firstPlay').hidden = !preview || frame() !== 0 || atShot || !$('#videoError').hidden
  $('#shotToggle').hidden = !atShot
  $('#savedShot').hidden = !atShot || !showSaved
  const label = showSaved ? '隐藏圈选' : '显示圈选'
  if ($('#shotToggle').textContent !== label) $('#shotToggle').textContent = label
}
export function showShot(note) {
  saved = note
  showSaved = true
  if (note?.snapshot) $('#savedShot').src = '/snapshot/' + note.id + '?r=' + note.revision
  overlay()
}
function tick() {
  update()
  if (!video.paused) raf = requestAnimationFrame(tick)
}
function playback() {
  cancelAnimationFrame(raf)
  $('#play').replaceChildren(icon(video.paused ? 'play' : 'pause'))
  $('#play').setAttribute('aria-label', video.paused ? '播放' : '暂停')
  tick()
}
function canMove() {
  if (!hasDrawing() && !stroke) return true
  toast('请先保存标注或清空圈选，避免截图与帧错位')
  return false
}
export async function toggle() {
  if (!video.paused) return video.pause()
  if (!canMove()) return
  chooseTool('move')
  await video.play()
}
export function pause() { video.pause() }
export function seek(value) {
  if (!canMove()) { update(); return false }
  pause()
  const n = Math.min(lastFrame(v), Math.max(0, value))
  video.currentTime = Math.min((n + 0.02) / v.fps, v.duration - 0.00001)
  update()
  return true
}
function chooseTool(name) {
  if (name !== 'move') pause()
  tool = name
  for (const b of $$('[data-tool]')) b.classList.toggle('on', b.dataset.tool === name)
  canvas.style.pointerEvents = name === 'move' ? 'none' : 'auto'
  overlay()
}
function drawShape({ type, points }) {
  const [x,y] = points[0], [u,w] = points.at(-1)
  const line = Math.max(3, Math.min(v.width,v.height) * 0.008)
  ctx.lineWidth = line
  ctx.lineJoin = ctx.lineCap = 'round'
  ctx.strokeStyle = '#ff5646'
  ctx.shadowColor = '#0009'
  ctx.shadowBlur = line / 2
  ctx.beginPath()
  if (type === 'rect') ctx.rect(x, y, u-x, w-y)
  else if (type === 'pen') {
    ctx.moveTo(x,y)
    for (const [a,b] of points) ctx.lineTo(a,b)
  } else {
    ctx.moveTo(x,y)
    ctx.lineTo(u,w)
    const theta = Math.atan2(w-y,u-x)
    const r = Math.min(line * 5, Math.hypot(w-y,u-x) * .5)
    for (const angle of [theta-0.55,theta+0.55]) {
      ctx.moveTo(u,w)
      ctx.lineTo(u-r*Math.cos(angle),w-r*Math.sin(angle))
    }
  }
  ctx.stroke()
}
function paint() {
  ctx.clearRect(0,0,canvas.width,canvas.height)
  shapes.forEach(drawShape)
  if (stroke) drawShape(stroke)
  $('#clear').disabled = $('#undo').disabled = !shapes.length
  if (!shapes.length && !stroke) frameOfDrawing = null
  hooks?.change()
}
export function clearDrawing() {
  shapes = []
  stroke = null
  chooseTool('move')
  paint()
}
function undo() { shapes.pop(); paint() }
function point(e) {
  const box = canvas.getBoundingClientRect()
  return [(e.clientX - box.left) * canvas.width / box.width, (e.clientY - box.top) * canvas.height / box.height]
}
export function selectionBox() {
  if (!shapes.length) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const { points } of shapes) for (const [rawX, rawY] of points) {
    const x = Math.min(v.width, Math.max(0, rawX)), y = Math.min(v.height, Math.max(0, rawY))
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  const round = n => Math.round(n * 10000) / 10000
  const x = round(minX / v.width), y = round(minY / v.height)
  const w = Math.min(round((maxX - minX) / v.width), round(1 - x))
  const h = Math.min(round((maxY - minY) / v.height), round(1 - y))
  return { x, y, w, h }
}
export function composite() {
  if (!hasDrawing()) return {}
  if (video.readyState < 2 || video.seeking || frame() !== frameOfDrawing) throw new Error('请等待画面定位完成再保存')
  const output = document.createElement('canvas')
  output.width = v.width
  output.height = v.height
  const context = output.getContext('2d')
  context.drawImage(video,0,0,v.width,v.height)
  context.drawImage(canvas,0,0)
  return { png:output.toDataURL('image/png'), snapshotFrame:frameOfDrawing, box:selectionBox() }
}
export function loadPlayer(version) {
  v = version
  saved = null
  pause()
  clearDrawing()
  setRange()
  $('#videoError').hidden = true
  $('#metadata').textContent = [v.width + ' × ' + v.height, Number(v.fps.toFixed(3)) + ' fps',
    v.videoCodec.toUpperCase(), (v.audioCodec || '无音频').toUpperCase()].join('   ·   ')
  $('#length').textContent = clock(v.duration)
  $('#seek').max = lastFrame(v)
  canvas.width = v.width
  canvas.height = v.height
  video.src = '/media/' + v.id
  video.defaultPlaybackRate = video.playbackRate = Number($('#rate').value)
  fit()
  update()
  ticks()
}
function ticks() {
  if (!v) return
  const ruler = $('#ticks')
  ruler.replaceChildren()
  const steps = Math.max(2, Math.floor(ruler.clientWidth / 100))
  for (let i = 0; i <= steps; i++) {
    const time = clock(v.duration * i / steps)
    const label = el('span','',v.duration < steps ? time : time.slice(0,-2))
    label.style.left = (100 * i / steps) + '%'
    ruler.append(label)
  }
}
export function drawMarkers(notes, selected) {
  const markers = $('#markers'), tip = $('#tooltip')
  markers.replaceChildren()
  tip.hidden = true
  for (const n of notes) {
    const text = interval(v,n) + ' · ' + n.category + ' · ' + n.comment
    const b = el('button','marker ' + (n.priority === '必改' ? 'must' : 'suggest') + (n.end == null ? ' dot' : ' band'))
    b.classList.toggle('active', selected === n.id)
    b.classList.toggle('done', n.status === '已解决')
    b.setAttribute('aria-label',text)
    b.style.left = percent(n.start)
    if (n.end != null) b.style.width = percent(n.end - n.start)
    b.onmouseenter = () => {
      tip.textContent = text
      tip.hidden = false
      const rect = b.getBoundingClientRect()
      tip.style.left = Math.max(6, Math.min(innerWidth - tip.offsetWidth - 6, rect.left - 10)) + 'px'
      tip.style.top = (rect.top - tip.offsetHeight - 12) + 'px'
    }
    b.onmouseleave = () => { tip.hidden = true }
    b.onclick = () => { tip.hidden = true; hooks.jump(n) }
    markers.append(b)
  }
}
export function initPlayer(callbacks) {
  hooks = callbacks
  new ResizeObserver(() => { fit(); ticks() }).observe(stage)
  video.onloadedmetadata = () => { fit(); update() }
  video.onplay = video.onpause = playback
  video.onseeked = update
  video.onerror = () => { $('#videoError').hidden = false; overlay() }
  $('#shotToggle').onclick = () => { showSaved = !showSaved; overlay() }
  $('#firstPlay').onclick = video.onclick = $('#play').onclick = safe(toggle)
  $('#back').onclick = () => seek(frame()-1)
  $('#next').onclick = () => seek(frame()+1)
  $('#in').onclick = markIn
  $('#out').onclick = markOut
  $('#resetRange').onclick = () => setRange()
  $('#seek').oninput = e => seek(Number(e.target.value))
  $('#rate').onchange = e => { video.playbackRate = Number(e.target.value); e.target.blur() }
  $('#volume').onclick = () => {
    video.muted = !video.muted
    $('#volume').replaceChildren(icon(video.muted ? 'mute' : 'sound'))
  }
  $('#full').onclick = safe(async () => document.fullscreenElement ? document.exitFullscreen() : $('#monitor').requestFullscreen())
  for (const b of $$('[data-tool]')) b.onclick = () => chooseTool(b.dataset.tool)
  $('#undo').onclick = undo
  $('#clear').onclick = clearDrawing
  canvas.onpointerdown = e => {
    if (!video.paused || video.seeking || video.readyState < 2 || tool === 'move' || stroke || e.button !== 0) return
    canvas.setPointerCapture(e.pointerId)
    frameOfDrawing = frame()
    stroke = { type:tool, points:[point(e)], pointer:e.pointerId }
  }
  canvas.onpointermove = e => {
    if (stroke?.pointer !== e.pointerId) return
    stroke.points.push(point(e))
    paint()
  }
  canvas.onpointerup = e => {
    if (stroke?.pointer !== e.pointerId) return
    if (stroke.points.length > 1) shapes.push(stroke)
    stroke = null
    paint()
  }
  canvas.onpointercancel = () => { stroke = null; paint() }
  document.addEventListener('keydown', e => {
    if ($('dialog[open]') || e.isComposing) return
    const inScript = document.body.classList.contains('scriptMode')
    if (e.key === 'Escape') {
      if (!inScript && tool !== 'move') chooseTool('move')
      else hooks.cancel()
      return
    }
    if (e.target.closest('input,textarea,select,[contenteditable]') && e.target !== $('#seek')) return
    if (inScript) {
      if (!e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyM') { e.preventDefault(); hooks.add() }
      return
    }
    if (!v) return
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); return }
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const keys = { Space:safe(toggle), Comma:() => seek(frame()-1), Period:() => seek(frame()+1),
      KeyI:markIn, KeyO:markOut, KeyM:hooks.add }
    if (keys[e.code]) { e.preventDefault(); keys[e.code]() }
  })
}
