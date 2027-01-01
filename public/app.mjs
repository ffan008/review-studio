import { $, $$, el, icon, toast, api, action, safe, flash, options } from './ui.mjs'
import { categories, scriptCategories, states, interval, isScript, pad } from './model.mjs'
import * as player from './player.mjs'
import * as scriptView from './script.mjs'
import { initDispatch } from './dispatch.mjs'

let versions = [], current, kindFilter = 'all', filter = '全部', selected, editing, removeShot, upload, scriptMode = false, file, switching = 0
let draftSegment = 0, draftQuote = ''
const editor = $('#editor'), dialog = $('#importModal')
const editingNow = () => !editor.hidden
const pending = () => current.notes.filter(n => n.status === '待发送')
const filteredVersions = () => kindFilter === 'all' ? versions : versions.filter(v => (v.kind || 'video') === kindFilter)
function selectors() {
  const list = filteredVersions()
  const titles = [...new Set(list.map(v => v.title))]
  options($('#project'), titles)
  options($('#titles'), [...new Set(versions.map(v => v.title))])
  for (const b of $$('#kindTabs button')) b.classList.toggle('on', b.dataset.kind === kindFilter)
  if (!current) return
  const { title,id } = current.version
  if (titles.includes(title)) {
    $('#project').value = title
    options($('#version'), list.filter(v => v.title === title).map(v => ({ label:v.version, value:v.id })))
    $('#version').value = id
  } else {
    options($('#version'), [])
  }
  document.title = title + ' · ' + (isScript(current.version) ? '脚本审校工作台' : '审片工作台')
}
async function openVersion(id) {
  const request = ++switching
  const data = await api('versions/' + id)
  if (request !== switching) return
  current = data
  const script = isScript(data.version)
  filter = '全部'
  selected = null
  editor.hidden = true
  $('#review').hidden = false
  $('#welcome').hidden = true
  document.body.classList.remove('empty')
  document.body.classList.toggle('scriptMode', script)
  $('main').hidden = false
  $('#monitor').hidden = script
  $('#scriptStage').hidden = !script
  $('#reviewHeading').textContent = script ? '脚本批注' : '审片标注'
  options($('#category'), script ? scriptCategories : categories)
  selectors()
  if (script) {
    player.pause()
    scriptView.resetScriptTab()
  } else {
    player.loadPlayer(data.version)
  }
  render()
  localStorage.setItem('review.current', id)
}
async function refresh() {
  const id = current.version.id
  const data = await api('versions/' + id)
  if (current.version.id === id) { current = data; render() }
}
async function list(id) {
  versions = await api('versions')
  if (!versions.length) {
    $('#welcome').hidden = false
    document.body.classList.add('empty')
    return
  }
  await openVersion(id || versions.find(v => v.id === localStorage.getItem('review.current'))?.id || versions[0].id)
}
function discard() {
  return (!player.hasDrawing() && !editingNow()) || confirm('放弃当前未保存的意见和圈选？')
}
for (const b of $$('#kindTabs button')) b.onclick = safe(async () => {
  if (!discard()) return
  kindFilter = b.dataset.kind
  const list = filteredVersions()
  selectors()
  if (list.length && (!current || !list.some(v => v.id === current.version.id))) {
    await openVersion(list[0].id)
  }
})
for (const select of [$('#project'),$('#version')]) select.onchange = safe(async () => {
  select.blur()
  if (!discard()) return selectors()
  const pool = filteredVersions()
  await openVersion(select === $('#project') ? pool.find(v => v.title === select.value).id : select.value)
})
function jump(n) {
  if (editingNow()) return toast('请先保存或取消当前标注')
  if (isScript(current.version)) {
    selected = n.id
    if (filter !== '全部' && filter !== n.status) filter = '全部'
    render()
    scriptView.focusSegment(n.segmentIndex || 0)
    $('.card.active')?.scrollIntoView({ block:'nearest', behavior:'smooth' })
    return
  }
  if (!player.seek(n.snapshotFrame ?? n.start)) return
  player.setRange(n.end == null ? null : n.start, n.end)
  selected = n.id
  if (filter !== '全部' && filter !== n.status) filter = '全部'
  render()
  $('.card.active')?.scrollIntoView({ block:'nearest', behavior:'smooth' })
}
function card(n) {
  const script = isScript(current.version)
  const row = el('article','card' + (selected === n.id ? ' active' : ''))
  row.tabIndex = 0
  row.dataset.id = n.id
  row.onclick = () => jump(n)
  row.onkeydown = e => { if (e.key === 'Enter' && e.target === row) jump(n) }
  const top = el('div','cardHead')
  const tc = el('span','tc', interval(current.version,n))
  top.append(tc, el('span','spacer'),el('span','state s' + states.indexOf(n.status),n.status))
  const text = el('div','cardText')
  const bodyWrap = el('div','cardBodyWrap')
  if (script && n.quote) bodyWrap.append(el('blockquote','quoteRef',n.quote))
  bodyWrap.append(el('p','',n.comment))
  text.append(bodyWrap)
  if (!script && n.snapshot) {
    const img = el('img','thumb')
    img.alt = '查看圈选截图'
    img.loading = 'lazy'
    img.src = '/snapshot/' + n.id + '?r=' + n.revision
    img.onclick = e => {
      e.stopPropagation()
      $('#zoomImage').src = img.src
      $('#imageModal').showModal()
    }
    text.append(img)
  }
  const bottom = el('div','cardBottom')
  const resolved = n.status === '已解决'
  bottom.append(el('span',n.priority === '必改' ? 'tag must' : 'tag suggest',n.priority),
    el('span','category',n.category), el('span','spacer'),
    action('edit','编辑',() => edit(n)),
    action('trash','删除',async () => {
      if (!confirm('删除这条标注？已派发的历史单据将保留。')) return
      await api('notes/' + n.id, { revision:n.revision }, 'DELETE')
      await refresh()
    }),
    action(resolved ? 'reset' : 'check',resolved ? '重新打开' : '标为已解决',async () => {
      await api('notes/' + n.id, { revision:n.revision, status:resolved ? '待发送' : '已解决' },'PATCH')
      await refresh()
    }))
  row.append(top,text,bottom)
  return row
}
function render() {
  const { notes } = current
  $('#count').textContent = notes.length
  $('#filters').replaceChildren(...['全部',...states].map(state => {
    const b = el('button',state === filter ? 'on' : '',state)
    b.onclick = () => { filter = state; render() }
    return b
  }))
  const visible = notes.filter(n => filter === '全部' || n.status === filter)
  const cards = $('#cards')
  cards.replaceChildren(...visible.map(card))
  if (!visible.length) {
    const box = el('div','placeholder')
    const emptyHint = isScript(current.version)
      ? '点击左侧分镜卡或划选原句，添加第一条批注'
      : '暂停在目标画面，按 M 添加第一条意见'
    box.append(icon('comment'),el('b','',notes.length ? '此状态暂无标注' : '暂无标注'),
      el('span','',notes.length ? '切换状态查看其他意见' : emptyHint))
    cards.append(box)
  }
  if (isScript(current.version)) {
    const hl = editingNow() ? draftSegment : (notes.find(n => n.id === selected)?.segmentIndex ?? null)
    scriptView.renderScript(current.version, notes, hl)
  } else {
    player.drawMarkers(notes,selected)
    player.showShot(notes.find(n => n.id === selected))
  }
  $('#batch span').textContent = '批量处理修改单（' + pending().length + ' 条）'
  $('#batch').disabled = !pending().length || !!current.pending
  $('#history').classList.toggle('warning',!!current.pending)
  if (current.pending) $('#batch span').textContent = '派发结果待核对，请查看派单记录'
}
function updateDraft() {
  if (!editingNow() || !current) return
  if (isScript(current.version)) {
    const segs = current.version.storyboard?.segments || []
    const seg = draftSegment > 0 ? segs[draftSegment - 1] : null
    $('#rangeLabel').textContent = seg
      ? '#' + pad(seg.index) + (seg.time ? '｜' + seg.time : '') + '｜' + seg.title
      : '整稿意见'
    $('#quoteLine').hidden = !draftQuote
    $('#quotePreview').textContent = draftQuote
    $('.shotLine').hidden = true
    return
  }
  const range = player.range()
  $('#quoteLine').hidden = true
  $('#rangeLabel').textContent = (range.end == null ? '单点　' : '区间　') + interval(current.version, range)
  $('.shotLine').hidden = !player.hasDrawing() && (!editing?.snapshot || removeShot)
  $('#shotLabel').textContent = player.hasDrawing() ? '将保存当前画面与圈选' : '保留原圈选截图'
}
function edit(note, opts = null) {
  if (editingNow()) return $('#comment').focus()
  const script = isScript(current.version)
  if (script) {
    draftSegment = note ? (note.segmentIndex || 0) : (opts?.segmentIndex ?? 0)
    draftQuote = note ? (note.quote || '') : (opts?.quote || '')
  } else {
    player.pause()
    if (note) {
      if (!player.seek(note.start)) return
      player.setRange(note.end == null ? null : note.start, note.end)
    }
    player.showShot(null)
  }
  editing = note
  removeShot = false
  $('#review').hidden = true
  editor.hidden = false
  $('#editTitle').textContent = note ? '编辑标注' : '添加标注'
  const cats = script ? scriptCategories : categories
  options($('#category'), cats)
  $('#category').value = note?.category ?? cats[0]
  editor.elements.priority.value = note?.priority || '必改'
  $('#comment').value = note?.comment || ''
  $('#rangeHint').textContent = note && note.status !== '待发送'
    ? '修改内容后，标注将重新进入待发送列表。'
    : script ? '可拖选分镜文字带入原句引用。' : '用 I、O 设定区间。暂停后可在画面上圈选。'
  updateDraft()
  $('#comment').focus()
}
function closeEdit() {
  editing = null
  draftQuote = ''
  editor.hidden = true
  $('#review').hidden = false
  if (isScript(current.version)) {
    scriptView.renderScript(current.version, current.notes, current.notes.find(n => n.id === selected)?.segmentIndex ?? null)
  } else {
    player.clearDrawing()
    player.setRange()
    player.showShot(current.notes.find(n => n.id === selected))
  }
}
$('#add').onclick = () => edit()
$('#cancelEdit').onclick = closeEdit
$('#removeShot').onclick = () => { removeShot = true; player.clearDrawing(); updateDraft() }
$('#removeQuote').onclick = () => { draftQuote = ''; updateDraft() }
options($('#category'),categories)
editor.onsubmit = safe(async e => {
  e.preventDefault()
  if ($('#save').disabled) return
  const script = isScript(current.version)
  if (!script) player.pause()
  $('#save').disabled = true
  try {
    const input = script
      ? { segmentIndex: draftSegment, quote: draftQuote, category: $('#category').value,
          priority: editor.elements.priority.value, comment: $('#comment').value, revision: editing?.revision }
      : { ...player.range(), category:$('#category').value, priority:editor.elements.priority.value,
          comment:$('#comment').value, revision:editing?.revision, clearSnapshot:removeShot, ...player.composite() }
    const next = editing ? await api('notes/' + editing.id, input, 'PATCH')
      : await api('versions/' + current.version.id + '/notes', input)
    if (current.version.id !== next.versionId) return
    selected = next.id
    filter = '全部'
    closeEdit()
    await refresh()
    $('.card.active')?.scrollIntoView({ block:'nearest' })
    toast('标注已保存')
  } finally { $('#save').disabled = false }
})
editor.onkeydown = e => {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); editor.requestSubmit() }
}
function setMode(mode) {
  upload = mode === 'upload'
  scriptMode = mode === 'script'
  $('#byPath').classList.toggle('on', mode === 'path')
  $('#byUpload').classList.toggle('on', mode === 'upload')
  $('#byScript').classList.toggle('on', mode === 'script')
  $('#drop').hidden = !upload
  $('#localPath').hidden = upload
  $('#scriptDirWrap').hidden = !scriptMode
  $('#path').required = !upload
  $('#importHeading').textContent = scriptMode ? '导入脚本分镜' : '导入视频'
  $('#pathLabel').textContent = scriptMode ? '脚本.md 绝对路径' : '视频绝对路径'
  $('#path').placeholder = scriptMode ? '/path/to/脚本.md' : '/path/to/video.mp4'
  $('#pathHint').textContent = scriptMode ? '仅读取白名单本地 .md 与图片附件，不复制源目录。' : '仅读取原片，原地引用，不复制文件。'
}
function selectFile(value) {
  if (!value) return
  setMode('upload')
  file = value
  $('#fileName').textContent = file.name
  if (!$('#title').value) $('#title').value = file.name.replace(/\.[^.]*$/,'')
}
function showImport() {
  if (!discard()) return
  player.pause()
  $('#importForm').reset()
  $('#fileName').textContent = '拖放或点击选择视频'
  file = null
  setMode(current && isScript(current.version) ? 'script' : 'path')
  dialog.showModal()
}
for (const button of $$('.import')) button.onclick = showImport
$('#byUpload').onclick = () => setMode('upload')
$('#byPath').onclick = () => setMode('path')
$('#byScript').onclick = () => setMode('script')
$('#file').onchange = e => selectFile(e.target.files[0])
document.ondragover = e => e.preventDefault()
document.ondrop = e => {
  e.preventDefault()
  if (!e.dataTransfer.files.length || ($('dialog[open]') && !dialog.open)) return
  if (!dialog.open) showImport()
  if (dialog.open) selectFile(e.dataTransfer.files[0])
}
$('#importForm').onsubmit = async e => {
  e.preventDefault()
  if (upload && !file) return flash(dialog, '请选择视频')
  const submit = $('#importSubmit')
  if (submit.disabled) return
  submit.disabled = true
  submit.textContent = scriptMode ? '正在解析脚本…' : upload ? '正在上传并解析…' : '正在解析视频…'
  try {
    const data = Object.fromEntries(['title','editorBot','projectId','timelineId','item'].map(k => [k,$('#'+k).value]))
    data.version = $('#newVersion').value
    let result
    if (scriptMode) {
      result = await api('scripts', { ...data, path: $('#path').value, bundleDir: $('#scriptDir').value || null })
    } else {
      result = upload ? await api('upload?' + new URLSearchParams({ ...data, name:file.name }), file)
        : await api('versions',{ ...data, path:$('#path').value })
    }
    dialog.close()
    await list(result.id)
    toast('已导入 ' + result.version)
  } catch (err) { flash(dialog, err.message) }
  finally { submit.disabled = false; submit.textContent = '导入并打开' }
}
$('#help').onclick = () => $('#helpModal').showModal()
scriptView.initScriptStage({
  getNotes: () => current?.notes || [],
  addSegmentNote: (segmentIndex, quote) => {
    if (editingNow()) {
      draftSegment = segmentIndex
      if (quote) draftQuote = quote
      updateDraft()
      $('#comment').focus()
      return
    }
    edit(null, { segmentIndex, quote })
  },
})
player.initPlayer({
  jump,
  add: () => edit(),
  cancel: () => editingNow() && closeEdit(),
  change: updateDraft,
})
initDispatch({ get:() => current, refresh, pending })
safe(list)()
