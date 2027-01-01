import { $, el, icon, toast } from './ui.mjs'
import { pad } from './model.mjs'

let hooks = null
let activeVersion = null
let activeTab = 'segments'
let activeSegment = null
let activeQuote = null
const textCache = new Map()

const TAG_CLASS = {
  '实拍': 'segTag live',
  '录屏': 'segTag screen',
  '截图': 'segTag shot',
  '动画': 'segTag mg',
  '素材': 'segTag media',
}

function hideSelectionPop() {
  const pop = $('#quotePop')
  if (pop) pop.hidden = true
  activeQuote = null
}

function bindSelectionPop() {
  const stage = $('#scriptStage')
  const pop = $('#quotePop')
  if (!stage || !pop) return
  const checkSelection = () => {
    if (!activeVersion || activeTab !== 'segments') return hideSelectionPop()
    const sel = window.getSelection()
    const text = sel?.toString().trim() || ''
    if (!text || text.length > 1000 || !sel.rangeCount) return hideSelectionPop()
    const range = sel.getRangeAt(0)
    const node = range.commonAncestorContainer.nodeType === 1
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement
    const segCard = node?.closest?.('.segCard[data-seg]')
    if (!segCard || !stage.contains(segCard)) return hideSelectionPop()
    const rect = range.getBoundingClientRect()
    if (!rect.width && !rect.height) return hideSelectionPop()
    activeQuote = { segmentIndex: Number(segCard.dataset.seg), quote: text }
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 120, rect.left + rect.width / 2 - 52)) + 'px'
    pop.style.top = Math.max(60, rect.top - 42) + 'px'
    pop.hidden = false
  }
  stage.addEventListener('mouseup', () => setTimeout(checkSelection, 10))
  stage.addEventListener('keyup', () => setTimeout(checkSelection, 10))
  stage.addEventListener('scroll', hideSelectionPop, { passive: true })
  document.addEventListener('selectionchange', () => {
    if (!window.getSelection()?.toString().trim()) hideSelectionPop()
  })
  pop.onclick = () => {
    if (!activeQuote) return
    const payload = { ...activeQuote }
    window.getSelection()?.removeAllRanges()
    hideSelectionPop()
    hooks?.addSegmentNote(payload.segmentIndex, payload.quote)
  }
}

async function fetchAssetText(versionId, asset) {
  const key = versionId + ':' + asset.key
  if (textCache.has(key)) return textCache.get(key)
  const res = await fetch('/api/versions/' + versionId + '/asset/' + asset.key)
  if (!res.ok) throw new Error('无法读取附件：' + asset.name)
  const text = await res.text()
  textCache.set(key, text)
  return text
}

function renderMaterials(board) {
  if (!board.materials || !board.materials.rows?.length) return null
  const wrap = el('section', 'scriptBlock')
  wrap.append(el('h3', '', '素材分工清单'))
  const scroller = el('div', 'tableWrap')
  const table = el('table', 'matTable')
  const thead = el('thead')
  const hr = el('tr')
  for (const h of board.materials.headers) hr.append(el('th', '', h))
  thead.append(hr)
  const tbody = el('tbody')
  for (const r of board.materials.rows) {
    const tr = el('tr')
    for (const cell of r) tr.append(el('td', '', cell))
    tbody.append(tr)
  }
  table.append(thead, tbody)
  scroller.append(table)
  wrap.append(scroller)
  return wrap
}

function renderChecks(board) {
  if (!board.checks?.length) return null
  const wrap = el('section', 'scriptBlock')
  wrap.append(el('h3', '', '自检备注'))
  const ul = el('ul', 'checkList')
  for (const c of board.checks) ul.append(el('li', '', c))
  wrap.append(ul)
  return wrap
}

function renderSegments(version, notes) {
  const board = version.storyboard || { segments: [] }
  const countBySeg = new Map()
  for (const n of notes) {
    const idx = n.segmentIndex || 0
    countBySeg.set(idx, (countBySeg.get(idx) || 0) + 1)
  }
  const container = el('div', 'segFlow')
  if (!board.structured) {
    container.append(el('p', 'scriptNotice', '未检测到标准 [MM:SS–MM:SS｜标题] 分镜格式，已按标题或空行自动切段。'))
  }
  for (const seg of board.segments) {
    const card = el('article', 'segCard' + (activeSegment === seg.index ? ' active' : ''))
    card.dataset.seg = String(seg.index)
    const head = el('div', 'segHead')
    head.append(el('span', 'segNum', pad(seg.index)))
    if (seg.time) head.append(el('span', 'tc', seg.time))
    head.append(el('b', 'segTitle', seg.title || ('段落 ' + seg.index)))
    head.append(el('span', 'spacer'))
    const segCount = countBySeg.get(seg.index) || 0
    if (segCount > 0) head.append(el('span', 'segBadge', segCount + ' 条批注'))
    const addBtn = el('button', 'ghost segAdd', '+ 批注')
    addBtn.type = 'button'
    addBtn.onclick = e => {
      e.stopPropagation()
      hooks?.addSegmentNote(seg.index, '')
    }
    head.append(addBtn)
    card.append(head)

    if (seg.tags?.length) {
      const tags = el('div', 'segTags')
      for (const t of seg.tags) tags.append(el('span', TAG_CLASS[t] || 'segTag', '【' + t + '】'))
      card.append(tags)
    }

    if (seg.vo) {
      const vo = el('p', 'segVo', seg.vo)
      vo.title = '拖选文字可带原句引用批注'
      card.append(vo)
    }
    if (seg.director) {
      const dir = el('div', 'segDir')
      dir.append(el('span', 'segDirLabel', '导演注'), el('p', '', seg.director))
      card.append(dir)
    }
    card.onclick = () => {
      if (window.getSelection()?.toString().trim()) return
      hooks?.addSegmentNote(seg.index, '')
    }
    container.append(card)
  }
  const mat = renderMaterials(board)
  if (mat) container.append(mat)
  const checks = renderChecks(board)
  if (checks) container.append(checks)
  return container
}

function renderCopywriting(version, box) {
  const copy = (version.assets || []).find(a => a.kind === 'copywriting')
  if (!copy) {
    box.append(el('div', 'placeholder', '未在项目目录找到 平台文案.md'))
    return
  }
  const pre = el('pre', 'assetText', '正在读取 平台文案.md…')
  box.append(el('div', 'assetHeader', '平台文案.md'), pre)
  fetchAssetText(version.id, copy)
    .then(text => { pre.textContent = text })
    .catch(err => { pre.textContent = err.message })
}

function renderAssets(version, box) {
  const covers = (version.assets || []).filter(a => a.kind === 'cover')
  const refs = (version.assets || []).filter(a => a.kind === 'reference')
  if (!covers.length && !refs.length) {
    box.append(el('div', 'placeholder', '未在 封面/ 或 参考/ 目录发现白名单附件'))
    return
  }
  if (covers.length) {
    const sec = el('section', 'scriptBlock')
    sec.append(el('h3', '', '封面预览'))
    const grid = el('div', 'coverGrid')
    for (const c of covers) {
      const fig = el('figure', 'coverCard')
      const img = el('img')
      img.src = '/api/versions/' + version.id + '/asset/' + c.key
      img.alt = c.name
      img.loading = 'lazy'
      img.onclick = () => { $('#zoomImage').src = img.src; $('#imageModal').showModal() }
      fig.append(img, el('figcaption', '', (c.ratio ? c.ratio + ' · ' : '') + c.name))
      grid.append(fig)
    }
    sec.append(grid)
    box.append(sec)
  }
  if (refs.length) {
    const sec = el('section', 'scriptBlock')
    sec.append(el('h3', '', '参考资料'))
    for (const r of refs) {
      if (r.type === 'image') {
        const fig = el('figure', 'coverCard')
        const img = el('img')
        img.src = '/api/versions/' + version.id + '/asset/' + r.key
        img.alt = r.name
        img.loading = 'lazy'
        img.onclick = () => { $('#zoomImage').src = img.src; $('#imageModal').showModal() }
        fig.append(img, el('figcaption', '', r.name))
        sec.append(fig)
      } else {
        const det = el('details', 'refDoc')
        det.open = true
        det.append(el('summary', '', r.name))
        const pre = el('pre', 'assetText', '正在读取…')
        det.append(pre)
        fetchAssetText(version.id, r)
          .then(text => { pre.textContent = text })
          .catch(err => { pre.textContent = err.message })
        sec.append(det)
      }
    }
    box.append(sec)
  }
}

export function initScriptStage(callbacks) {
  hooks = callbacks
  bindSelectionPop()
}

export function renderScript(version, notes = [], highlightSeg = null) {
  activeVersion = version
  activeSegment = highlightSeg
  const stage = $('#scriptStage')
  if (!stage) return
  const board = version.storyboard || { segments: [] }
  const assets = version.assets || []
  const covers = assets.filter(a => a.kind === 'cover')
  const hasCopy = assets.some(a => a.kind === 'copywriting')
  const refCount = assets.filter(a => a.kind === 'reference').length

  const head = el('div', 'scriptHead')
  const titleRow = el('div', 'scriptTitleRow')
  const titleText = el('div', 'scriptTitleText')
  titleText.append(el('h2', '', board.docTitle || version.title))
  if (board.spec) titleText.append(el('p', 'scriptSpec', board.spec))
  titleRow.append(titleText)

  if (covers.length) {
    const coverStrip = el('div', 'miniCovers')
    for (const c of covers.slice(0, 2)) {
      const btn = el('button', 'miniCover')
      btn.type = 'button'
      btn.title = '查看封面 ' + c.name
      const img = el('img')
      img.src = '/api/versions/' + version.id + '/asset/' + c.key
      img.alt = c.name
      btn.append(img, el('span', '', c.ratio || '封面'))
      btn.onclick = () => { $('#zoomImage').src = img.src; $('#imageModal').showModal() }
      coverStrip.append(btn)
    }
    titleRow.append(coverStrip)
  }
  head.append(titleRow)

  if (board.meta?.length) {
    const metaBox = el('div', 'scriptMeta')
    for (const m of board.meta) metaBox.append(el('span', 'metaPill', m.replace(/\*\*|`/g, '')))
    head.append(metaBox)
  }

  const tabs = el('div', 'scriptTabs')
  const tabDefs = [
    { id: 'segments', label: '分镜脚本（' + (board.segments?.length || 0) + ' 段）' },
    { id: 'copy', label: '平台文案' + (hasCopy ? '' : '（无）') },
    { id: 'assets', label: '封面与参考（' + (covers.length + refCount) + '）' },
  ]
  for (const t of tabDefs) {
    const b = el('button', activeTab === t.id ? 'on' : '', t.label)
    b.type = 'button'
    b.onclick = () => { activeTab = t.id; hideSelectionPop(); renderScript(version, notes, activeSegment); stage.scrollTop = 0 }
    tabs.append(b)
  }
  const fullBtn = el('button', 'ghost segAdd', '+ 整稿批注')
  fullBtn.type = 'button'
  fullBtn.onclick = () => hooks?.addSegmentNote(0, '')
  tabs.append(el('span', 'spacer'), fullBtn)
  head.append(tabs)

  const body = el('div', 'scriptBody')
  if (activeTab === 'segments') body.append(renderSegments(version, notes))
  else if (activeTab === 'copy') renderCopywriting(version, body)
  else renderAssets(version, body)

  stage.replaceChildren(head, body)
}

export function resetScriptTab() {
  activeTab = 'segments'
  activeSegment = null
  hideSelectionPop()
}

export function focusSegment(segIndex) {
  if (!activeVersion) return
  if (activeTab !== 'segments') {
    activeTab = 'segments'
    renderScript(activeVersion, hooks?.getNotes?.() || [], segIndex)
  } else {
    activeSegment = segIndex
    for (const card of document.querySelectorAll('.segCard')) {
      card.classList.toggle('active', Number(card.dataset.seg) === segIndex)
    }
  }
  if (!segIndex) {
    toast('整稿级批注')
    return
  }
  const target = document.querySelector(`.segCard[data-seg="${segIndex}"]`)
  target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}
