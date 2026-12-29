import { $, $$, el, icon, toast, api, action, safe, flash, options } from './ui.mjs'
import { categories, states, interval } from './model.mjs'
import * as player from './player.mjs'
import { initDispatch } from './dispatch.mjs'

let versions = [], current, filter = '全部', selected, editing, removeShot, upload, file, switching = 0
const editor = $('#editor'), dialog = $('#importModal')
const editingNow = () => !editor.hidden
const pending = () => current.notes.filter(n => n.status === '待发送')
function selectors() {
  const titles = [...new Set(versions.map(v => v.title))]
  options($('#project'), titles)
  options($('#titles'), titles)
  if (!current) return
  const { title,id } = current.version
  $('#project').value = title
  options($('#version'), versions.filter(v => v.title === title).map(v => ({ label:v.version, value:v.id })))
  $('#version').value = id
  document.title = title + ' · 审片工作台'
}
async function openVersion(id) {
  const request = ++switching
  const data = await api('versions/' + id)
  if (request !== switching) return
  current = data
  filter = '全部'
  selected = null
  editor.hidden = true
  $('#review').hidden = false
  $('#welcome').hidden = true
  document.body.classList.remove('empty')
  $('main').hidden = false
  selectors()
  player.loadPlayer(data.version)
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
for (const select of [$('#project'),$('#version')]) select.onchange = safe(async () => {
  select.blur()
  if (!discard()) return selectors()
  await openVersion(select === $('#project') ? versions.find(v => v.title === select.value).id : select.value)
})
function jump(n) {
  if (editingNow()) return toast('请先保存或取消当前标注')
  if (!player.seek(n.snapshotFrame ?? n.start)) return
  player.setRange(n.end == null ? null : n.start, n.end)
  selected = n.id
  if (filter !== '全部' && filter !== n.status) filter = '全部'
  render()
  $('.card.active')?.scrollIntoView({ block:'nearest', behavior:'smooth' })
}
function card(n) {
  const row = el('article','card' + (selected === n.id ? ' active' : ''))
  row.tabIndex = 0
  row.dataset.id = n.id
  row.onclick = () => jump(n)
  row.onkeydown = e => { if (e.key === 'Enter' && e.target === row) jump(n) }
  const top = el('div','cardHead')
  const tc = el('span','tc', interval(current.version,n))
  top.append(tc, el('span','spacer'),el('span','state s' + states.indexOf(n.status),n.status))
  const text = el('div','cardText')
  text.append(el('p','',n.comment))
  if (n.snapshot) {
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
    box.append(icon('comment'),el('b','',notes.length ? '此状态暂无标注' : '暂无标注'),
      el('span','',notes.length ? '切换状态查看其他意见' : '暂停在目标画面，按 M 添加第一条意见'))
    cards.append(box)
  }
  player.drawMarkers(notes,selected)
  player.showShot(notes.find(n => n.id === selected))
  $('#batch span').textContent = '批量处理修改单（' + pending().length + ' 条）'
  $('#batch').disabled = !pending().length || !!current.pending
  $('#history').classList.toggle('warning',!!current.pending)
  if (current.pending) $('#batch span').textContent = '派发结果待核对，请查看派单记录'
}
function updateDraft() {
  if (!editingNow() || !current) return
  const range = player.range()
  $('#rangeLabel').textContent = (range.end == null ? '单点　' : '区间　') + interval(current.version, range)
  $('.shotLine').hidden = !player.hasDrawing() && (!editing?.snapshot || removeShot)
  $('#shotLabel').textContent = player.hasDrawing() ? '将保存当前画面与圈选' : '保留原圈选截图'
}
function edit(note) {
  if (editingNow()) return $('#comment').focus()
  player.pause()
  if (note) {
    if (!player.seek(note.start)) return
    player.setRange(note.end == null ? null : note.start, note.end)
  }
  editing = note
  player.showShot(null)
  removeShot = false
  $('#review').hidden = true
  editor.hidden = false
  $('#editTitle').textContent = note ? '编辑标注' : '添加标注'
  $('#category').value = note?.category ?? categories[0]
  editor.elements.priority.value = note?.priority || '必改'
  $('#comment').value = note?.comment || ''
  $('#rangeHint').textContent = note && note.status !== '待发送' ? '修改内容后，标注将重新进入待发送列表。' : '用 I、O 设定区间。暂停后可在画面上圈选。'
  updateDraft()
  $('#comment').focus()
}
function closeEdit() {
  editing = null
  editor.hidden = true
  $('#review').hidden = false
  player.clearDrawing()
  player.setRange()
  player.showShot(current.notes.find(n => n.id === selected))
}
$('#add').onclick = () => edit()
$('#cancelEdit').onclick = closeEdit
$('#removeShot').onclick = () => { removeShot = true; player.clearDrawing(); updateDraft() }
options($('#category'),categories)
editor.onsubmit = safe(async e => {
  e.preventDefault()
  if ($('#save').disabled) return
  player.pause()
  $('#save').disabled = true
  try {
    const input = { ...player.range(), category:$('#category').value, priority:editor.elements.priority.value,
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
  upload = mode
  $('#byPath').classList.toggle('on',!mode)
  $('#byUpload').classList.toggle('on',mode)
  $('#drop').hidden = !mode
  $('#localPath').hidden = mode
  $('#path').required = !mode
}
function selectFile(value) {
  if (!value) return
  setMode(true)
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
  setMode(false)
  dialog.showModal()
}
for (const button of $$('.import')) button.onclick = showImport
$('#byUpload').onclick = () => setMode(true)
$('#byPath').onclick = () => setMode(false)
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
  submit.textContent = upload ? '正在上传并解析…' : '正在解析视频…'
  try {
    const data = Object.fromEntries(['title','editorBot','projectId','timelineId','item'].map(k => [k,$('#'+k).value]))
    data.version = $('#newVersion').value
    const result = upload ? await api('upload?' + new URLSearchParams({ ...data, name:file.name }), file)
      : await api('versions',{ ...data, path:$('#path').value })
    dialog.close()
    await list(result.id)
    toast('已导入 ' + result.version)
  } catch (err) { flash(dialog, err.message) }
  finally { submit.disabled = false; submit.textContent = '导入并打开' }
}
$('#help').onclick = () => $('#helpModal').showModal()
player.initPlayer({ jump, add:() => edit(), cancel:() => editingNow() && closeEdit(), change:updateDraft })
initDispatch({ get:() => current, refresh, pending })
safe(list)()
