import { $, $$, el, icon, api, options, toast, flash, safe } from './ui.mjs'
import { interval, buildOrder, isScript, pad } from './model.mjs'
import { pause } from './player.mjs'

const modal = $('#dispatchModal'), history = $('#historyModal')
let hooks, busy = false, chosen, generation = 0, markdown, serialized, mode
const items = () => hooks.pending().filter(n => chosen.has(n.id))
function renderOrder(notes,bot) {
  const { version } = hooks.get()
  const script = isScript(version)
  const order = buildOrder(version, notes, bot, mode)
  markdown = order.markdown
  serialized = JSON.stringify(order.json,null,2)
  const sheet = $('#preview')
  sheet.hidden = false
  $("#copyText").hidden = true
  sheet.replaceChildren(el('h3','',version.title + ' · ' + version.version))
  const meta = el('div','sheetMeta')
  const media = el('p','fileName',version.path.split(/[\\/]/).pop())
  media.title = version.path
  if (script) {
    meta.append(media,
      el('p','','脚本路径　' + version.path),
      el('p','',(mode === 'orca' ? '接收 Bot　' : '目标　') + (bot || '未指定') + '　　 item　' + (version.item ?? '—') + '　　 共 ' + notes.length + ' 条'))
    sheet.append(meta, el('p','instructions','请按以下分镜意见修订脚本，保留原稿并输出新版本。'))
  } else {
    meta.append(media,el('p','','ChatCut projectId　' + (version.projectId || '—') +
      '　　 timelineId　' + (version.timelineId || '—') + '　　 item　' + (version.item ?? '—')),
      el('p','',(mode === 'orca' ? '接收 Bot　' : '目标　') + (bot || '未指定') + '　　 ' + version.fpsRatio + ' fps　　 共 ' + notes.length + ' 条'))
    sheet.append(meta, el('p','instructions','请按以下意见修改，保留原成片并输出新版本。'))
  }
  order.json.notes.forEach((n,index) => {
    const section = el('section','sheetNote')
    const heading = el('div','choiceMeta')
    const tcText = script
      ? [n.segmentIndex ? '#' + pad(n.segmentIndex) : '整稿', n.segmentTime || '—', n.segmentTitle || '整稿意见'].join('｜')
      : n.start + (n.end ? ' → ' + n.end : '')
    heading.append(el('b','num',String(index+1).padStart(2,'0')),el('span','tc',tcText),
      el('span','spacer'),el('span',n.priority === '必改' ? 'tag must' : 'tag suggest',n.priority),el('span','category',n.category))
    section.append(heading)
    if (script && n.quote) section.append(el('blockquote','quoteRef',n.quote))
    section.append(el('p','',n.comment))
    if (!script && n.snapshot) {
      const shot = el('div','shotPath')
      shot.append(icon('image'),el('span','','圈选截图 · f' + String(n.snapshotFrame).padStart(3,'0') + ' · PNG'))
      shot.title = n.snapshot
      section.append(shot)
    }
    if (!script && n.box) section.append(el('p','hint','圈选框（归一化 x, y, w, h）：' +
      [n.box.x, n.box.y, n.box.w, n.box.h].join(', ')))
    sheet.append(section)
  })
}
function update(reset = false) {
  const notes = items(), count = notes.length
  const bot = $('#bot').value
  if (reset) {
    $('#confirm').checked = false
    $('#dryInfo').hidden = true
  }
  $('#all').checked = count === hooks.pending().length
  $('#all').indeterminate = !!count && !$('#all').checked
  $('.all span').textContent = '已选 ' + count + ' / ' + hooks.pending().length + ' 条待发送'
  if (reset) renderOrder(notes,bot)
  $('#send span').textContent = '确认派发（' + count + ' 条）'
  for (const ctrl of $$('#dispatchModal input, #dispatchModal select, #dispatchModal button')) ctrl.disabled = busy
  const local = mode === 'copy'
  $('#dry').textContent = local ? '导出 Markdown + JSON' : '仅干跑'
  $('.confirm').hidden = $('#send').hidden = local
  $('#dry').classList.toggle('primary',local)
  $('#dry').disabled = busy || !count || !bot
  $('#copyJson').disabled = $('#copy').disabled = busy || !count
  $('#send').disabled = local || busy || !count || !bot || !$('#confirm').checked
}
async function open() {
  pause()
  const seq = ++generation
  chosen = new Set(hooks.pending().map(n => n.id))
  mode = 'orca'
  $('#botField').hidden = false
  $('#agentField').hidden = true
  options($('#bot'),[])
  $('#botInfo').textContent = '正在读取可用目标…'
  const { version } = hooks.get()
  $('#choices').replaceChildren(...hooks.pending().map(n => {
    const row = el('label','choice'), input = el('input'), content = el('div')
    input.type = 'checkbox'
    input.checked = true
    input.onchange = () => { input.checked ? chosen.add(n.id) : chosen.delete(n.id); update(true) }
    const meta = el('div','choiceMeta')
    meta.append(el('span',n.priority === '必改' ? 'tag must' : 'tag suggest',n.priority),
      el('span','category',n.category))
    content.append(el('span','tc',interval(version,n)))
    if (isScript(version) && n.quote) content.append(el('blockquote','quoteRef',n.quote))
    content.append(el('p','',n.comment),meta)
    row.append(input,content)
    return row
  }))
  update(true)
  modal.showModal()
  try {
    const { bots,lastBot,adapter,target } = await api('bots')
    if (!modal.open || seq !== generation) return
    mode = adapter || 'orca'
    if (mode !== 'orca') {
      options($('#bot'),[target])
      $('#botField').hidden = true
      $('#agentField').hidden = false
      $('#agentMode').textContent = {copy:'COPY · 本地模式',command:'COMMAND · 本机命令',webhook:'WEBHOOK · HTTP POST'}[mode]
      $('#agentTarget').textContent = target
      $('#botInfo').textContent = mode === 'copy' ? '只复制或保存文件，不修改标注状态。' : '由服务端配置 · 单据包含本机文件路径'
      update(true)
      return
    }
    options($('#bot'), bots)
    const stored = localStorage.getItem('review.bot.' + version.id)
    const name = [stored,version.editorBot,localStorage.getItem('review.bot'),lastBot,...bots].find(b => bots.includes(b))
    if (name) $('#bot').value = name
    $('#botInfo').textContent = !name ? '无可用 Bot，可复制修改单' : version.editorBot && !bots.includes(version.editorBot)
      ? '关联 Bot 不可用，请核对接收人' : '来自本机 Orca · ' + bots.length + ' 个可用 Bot'
    update(true)
  } catch (err) { $('#botInfo').textContent = err.message }
}
async function run(dryRun) {
  if (busy || (!dryRun && (mode === 'copy' || !$('#confirm').checked))) return
  const { version } = hooks.get()
  const notes = items(), bot = $('#bot').value
  const input = { bot, ids:notes.map(n => n.id), revisions:Object.fromEntries(notes.map(n => [n.id,n.revision])) }
  const endpoint = 'versions/' + version.id + '/dispatch'
  busy = true
  update()
  try {
    const order = await api(endpoint,{ ...input,dryRun:true })
    if (order.markdown !== markdown || (order.adapter && order.adapter !== mode)) throw new Error('修改单与预览不一致，请刷新')
    if (dryRun) {
      $('#dryInfo').textContent = (mode === 'copy' ? '已保存两份本地文件 · ' : '干跑完成，未发送 · ') + order.mdPath + '\n' + order.jsonPath
      $('#dryInfo').hidden = false
      return
    }
    await api(endpoint,{ ...input,dryRun:false,confirm:'确认派发',token:order.token })
    modal.close()
    await hooks.refresh()
    toast('已派发给 ' + bot + '，可在派单记录中查看')
  } catch (err) {
    modal.close()
    await hooks.refresh()
    toast(err.message)
  } finally {
    busy = false
    if (modal.open) { $('#confirm').checked = false; update() }
  }
}
async function records() {
  pause()
  await hooks.refresh()
  const area = $('#records'), data = hooks.get()
  area.replaceChildren()
  if (data.pending) {
    const order = data.pending
    const div = el('div','recovery'), unlock = el('button','','已核实未发送，解除锁定')
    const reconcile = el('button','','已核实送达，登记消息 ID')
    div.append(el('h3','','待核对 · ' + order.bot),el('p','',order.started + ' · ' + order.mdPath))
    if (order.errorCode || order.error) {
      const label = [order.errorCode, order.error].filter(Boolean).join(' · ')
      div.append(el('p','hint','原因：' + label))
    }
    if (order.requestId) {
      div.append(el('p','hint','请求 ID：' + order.requestId + '（可用 orca orchestration request-show --request ' + order.requestId + ' 核实）'))
    }
    div.append(el('p','','请在接收端核实是否已送达。未核实前请勿再次派发。'),reconcile,unlock)
    reconcile.onclick = async () => {
      const messageId = prompt('请粘贴已核对送达的回执 ID')
      if (!messageId || !confirm('确认这批修改单已成功送达 ' + order.bot + '？将补记派单历史，不会再发消息。')) return
      try {
        await api('versions/' + data.version.id + '/recover',{ id:order.id,confirm:'已核实送达',messageId })
        await records()
      } catch (err) { flash(history, err.message) }
    }
    unlock.onclick = async () => {
      if (!confirm('确认该消息从未发出？解除后可重新派发。')) return
      try {
        await api('versions/' + data.version.id + '/recover',{ id:order.id,confirm:'已核实未发送' })
        await records()
      } catch (err) { flash(history, err.message) }
    }
    area.append(div)
  }
  if (!data.history.length) area.append(el('p','hint','此版本暂无成功派单记录。'))
  for (const h of data.history) {
    const item = el('details'), summary = el('summary','',h.bot + ' · ' + h.count + ' 条　' + new Date(h.sentAt).toLocaleString())
    item.append(summary,el('p','hint',[(h.reconciled ? '人工核对送达 · ' : '') + h.messageId,h.mdPath,h.jsonPath].join('\n')))
    item.ontoggle = safe(async () => {
      if (!item.open || item.querySelector('pre')) return
      const record = await api('history/' + h.id)
      item.append(el('pre','',record.markdown))
    })
    area.append(item)
  }
  if (!history.open) history.showModal()
}
export function initDispatch(callbacks) {
  hooks = callbacks
  $('#batch').onclick = safe(open)
  $('#history').onclick = safe(records)
  $('#bot').onchange = () => {
    localStorage.setItem('review.bot.' + hooks.get().version.id,$('#bot').value)
    localStorage.setItem('review.bot',$('#bot').value)
    update(true)
  }
  $('#all').onchange = e => {
    chosen = new Set(e.target.checked ? hooks.pending().map(n => n.id) : [])
    for (const input of $$('#choices input')) input.checked = e.target.checked
    update(true)
  }
  $('#confirm').onchange = () => update()
  for (const button of [$('#copy'),$('#copyJson')]) button.onclick = async () => {
    const content = button.id === 'copy' ? markdown : serialized
    try { await navigator.clipboard.writeText(content); flash(modal,'修改单已复制') }
    catch {
      const raw = $('#copyText')
      raw.hidden = false
      raw.textContent = content
      $('#preview').hidden = true
      window.getSelection().selectAllChildren(raw)
      flash(modal,'已选中修改单，请按 ⌘ C 复制')
    }
  }
  $('#dry').onclick = safe(() => run(true))
  $('#send').onclick = safe(() => run(false))
  modal.oncancel = event => { if (busy) event.preventDefault() }
}
