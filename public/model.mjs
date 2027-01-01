export const categories = ['字幕错字', '口播删改', 'MG动画', '响度混音', '封面画面', '合规红线', '其他']
export const scriptCategories = ['钩子', '口径', '画面', '节奏', '文案', '删改', '其他']
export const priorities = ['必改', '建议']
export const states = ['待发送', '已派发', '已解决']
export const isScript = v => v?.kind === 'script'
export const pad = value => String(value).padStart(2, '0')
export function clock(seconds) {
  const n = Math.round(seconds * 10)
  return pad(Math.floor(n / 600)) + ':' + pad(Math.floor(n / 10) % 60) + '.' + n % 10
}
export const lastFrame = v => Math.max(0, Math.ceil(v.duration * v.fps - 0.0001) - 1)
export const frameAt = (v, t) => Math.max(0, Math.min(lastFrame(v), Math.floor(t * v.fps + 0.0001)))
export const frameName = frame => 'f' + String(frame).padStart(3, '0')
export const stamp = (v, frame) => clock(frame / v.fps) + ' ' + frameName(frame)
export function scriptAnchor(note) {
  if (!note || !note.segmentIndex) return '整稿意见'
  const seq = '#' + pad(note.segmentIndex)
  const parts = [seq, note.segmentTime, note.segmentTitle].filter(Boolean)
  return parts.join('｜')
}
export function interval(v, note) {
  if (isScript(v)) return scriptAnchor(note)
  return stamp(v, note.start) + (note.end == null ? '' : ' → ' + stamp(v, note.end))
}
export function buildOrder(v, notes, bot, adapter = 'orca') {
  if (isScript(v)) {
    const { id, title, version, path, bundleDir, projectId, timelineId, item, editorBot } = v
    const subject = '脚本分镜修改单 · ' + title + ' / ' + version + '（' + notes.length + ' 条）'
    const entries = notes.map(n => ({
      id: n.id, segmentIndex: n.segmentIndex ?? 0, segmentTime: n.segmentTime || '',
      segmentTitle: n.segmentTitle || '', quote: n.quote || '',
      category: n.category, priority: n.priority, comment: n.comment
    }))
    const json = {
      subject, kind: 'script', title, version, versionId: id, path, scriptPath: path, bundleDir,
      projectId, timelineId, item, bot, adapter, editorBot, count: notes.length, notes: entries
    }
    const lines = [
      '# ' + subject, '',
      (adapter === 'orca' ? '- 接收 Bot：' : '- 目标：') + (bot || '未指定'),
      '- 脚本：' + path,
      '- 项目目录：' + (bundleDir || '—'),
      '- item：' + (item ?? '—'), '',
      '请按以下分镜意见修订脚本，保留原稿并输出新版本。', ''
    ]
    entries.forEach((n, index) => {
      const seg = n.segmentIndex ? pad(n.segmentIndex) : '整稿'
      const label = [seg, n.segmentTime || '—', n.segmentTitle || '整稿意见', n.category, n.priority].join('｜')
      lines.push('## ' + (index + 1) + '. [' + label + ']')
      if (n.quote) lines.push('', '原句引用：', '> ' + n.quote.split('\n').join('\n> '))
      lines.push('', '修改意见：', ...n.comment.split('\n').map(line => '> ' + line), '')
    })
    return { subject, json, markdown: lines.join('\n') }
  }
  const { id, title, version, path, projectId, timelineId, item, fps, fpsRatio, editorBot } = v
  const subject = '审片修改单 · ' + title + ' / ' + version + '（' + notes.length + ' 条）'
  const entries = notes.map(n => ({
    id: n.id, start: stamp(v, n.start), end: n.end == null ? null : stamp(v, n.end),
    startFrame: n.start, endFrame: n.end, category: n.category, priority: n.priority,
    comment: n.comment, snapshot: n.snapshot, snapshotFrame: n.snapshotFrame,
    box: n.box && typeof n.box === 'object' ? n.box : null
  }))
  const json = { subject, title, version, versionId: id, path, projectId, timelineId, item,
    bot, adapter, editorBot, fps, fpsRatio, count: notes.length, notes: entries }
  const lines = ['# ' + subject, '', (adapter === 'orca' ? '- 接收 Bot：' : '- 目标：') + (bot || '未指定'), '- 成片：' + path,
    '- ChatCut projectId：' + (projectId || '—'), '- ChatCut timelineId：' + (timelineId || '—'),
    '- item：' + (item ?? '—'), '- 帧率：' + fpsRatio + ' fps（首帧 f000）', '',
    '请按以下意见修改，保留原成片并输出新版本。', '']
  entries.forEach((n, index) => {
    lines.push('## ' + (index + 1) + '. ' + n.start + (n.end == null ? '' : ' → ' + n.end),
      '【' + n.priority + '】' + n.category, '', ...n.comment.split('\n').map(line => '> ' + line))
    if (n.snapshot) lines.push('', '圈选截图（' + frameName(n.snapshotFrame) + '）：' + n.snapshot)
    if (n.box) lines.push('', '圈选框（归一化 x, y, w, h）：' +
      [n.box.x, n.box.y, n.box.w, n.box.h].join(', '))
    lines.push('')
  })
  return { subject, json, markdown: lines.join('\n') }
}
