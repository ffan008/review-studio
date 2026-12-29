export const $ = selector => document.querySelector(selector)
export const $$ = selector => [...document.querySelectorAll(selector)]
export function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text != null) node.textContent = text
  return node
}
const paths = {
  folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Z M3 10h18',
  down:'m6 9 6 6 6-6', right:'m9 6 6 6-6 6',
  keyboard:'M3 5h18v14H3z M6 9h.3m3.5 0h.3m3.5 0h.3m3.5 0h.3M6 12h.3m3.5 0h.3m3.5 0h.3m3.5 0h.3M8 15h8',
  import:'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
  history:'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2',
  film:'M3 3h18v18H3zM7 3v18M17 3v18M3 8h4m10 0h4M3 16h4m10 0h4M7 12h10',
  monitor:'M3 4h18v13H3zM8 21h8m-4-4v4',
  expand:'M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6',
  pointer:'m4 3 16 9-7 1-3 7z', rect:'M4 5h16v14H4z', arrow:'M5 19 19 5M7 5h12v12',
  pen:'m4 16 12-12q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4',
  undo:'M9 4 3 10l6 6M3 10h12a6 6 0 0 1 0 12', trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7',
  back:'M5 5v14m14-14L8 12l11 7Z', next:'M19 5v14M5 5l11 7-11 7Z',
  play:'M6 4v16l14-8Z', pause:'M6 4h4v16H6zm8 0h4v16h-4z',
  sound:'M3 9h4l5-4v14l-5-4H3zm13 0q3 3 0 6m3-9q6 6 0 12',
  mute:'M3 9h4l5-4v14l-5-4H3zm13 1 5 5m0-5-5 5', close:'m6 6 12 12M6 18 18 6',
  plus:'M12 4v16M4 12h16', send:'m3 10 18-7-7 18-3-8zM11 13 21 3',
  image:'M3 4h18v16H3zM3 17l5-5 4 4 4-6 5 6M8 8h.01', upload:'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
  doc:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h6', copy:'M9 9h12v12H9zM15 6V3H3v12h3',
  edit:'m4 16 12-12 4 4L8 20l-5 1zM13 7l4 4', check:'M4 12l5 5L20 6',
  comment:'M3 4h18v13H9l-6 4zM8 9h8m-8 4h5', time:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-5v5l3 2',
  reset:'M3 11a9 9 0 1 1 2 7M3 5v6h6'
}
export function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns,'svg')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  const path = document.createElementNS(ns,'path')
  path.setAttribute('d', paths[name])
  if (['play','pause'].includes(name)) path.setAttribute('fill','currentColor')
  svg.append(path)
  return svg
}
for (const i of $$('[data-icon]')) i.replaceWith(icon(i.dataset.icon))
for (const b of $$('.close')) b.onclick = () => b.closest('dialog').close()
for (const b of $$('button[title]')) b.setAttribute('aria-label', b.title)
let timer
export function toast(message) {
  const t = $('#toast')
  t.textContent = message
  t.hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => { t.hidden = true }, 3700)
}
export async function api(path, data, method = 'POST') {
  const init = data == null ? {} : { method, headers:{ 'X-Review-Studio':'1',
    'Content-Type': data instanceof File ? 'application/octet-stream' : 'application/json' },
    body:data instanceof File ? data : JSON.stringify(data) }
  const res = await fetch('/api/' + path, init)
  const result = await res.json()
  if (!res.ok) throw new Error(result.error || '请求失败')
  return result
}
export function safe(fn) {
  return async (...args) => {
    try { await fn(...args) } catch (err) { toast(err.message) }
  }
}
export function action(name, label, fn) {
  const button = el('button','iconBtn ghost')
  button.title = label
  button.setAttribute('aria-label',label)
  button.append(icon(name))
  button.onclick = event => { event.stopPropagation(); safe(fn)() }
  return button
}
export function options(select, entries) {
  select.replaceChildren(...entries.map(e => new Option(e.label ?? e, e.value ?? e)))
}
export function flash(dialog, text) {
  const t = $('#toast')
  dialog.append(t)
  toast(text)
}
for (const dlg of $$('dialog')) dlg.addEventListener('close', () => {
  if (dlg.contains($('#toast'))) { document.body.append($('#toast')); $('#toast').hidden = true }
})
