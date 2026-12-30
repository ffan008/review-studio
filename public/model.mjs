export const categories = ['字幕错字', '口播删改', 'MG动画', '响度混音', '封面画面', '合规红线', '其他']
export const priorities = ['必改', '建议']
export const states = ['待发送', '已派发', '已解决']
export const pad = value => String(value).padStart(2, '0')
export function clock(seconds) {
  const n = Math.round(seconds * 10)
  return pad(Math.floor(n / 600)) + ':' + pad(Math.floor(n / 10) % 60) + '.' + n % 10
}
export const lastFrame = v => Math.max(0, Math.ceil(v.duration * v.fps - 0.0001) - 1)
export const frameAt = (v, t) => Math.max(0, Math.min(lastFrame(v), Math.floor(t * v.fps + 0.0001)))
export const frameName = frame => 'f' + String(frame).padStart(3, '0')
export const stamp = (v, frame) => clock(frame / v.fps) + ' ' + frameName(frame)
export function interval(v, note) {
  return stamp(v, note.start) + (note.end == null ? '' : ' → ' + stamp(v, note.end))
}
export function buildOrder(v, notes, bot, adapter = 'orca') {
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
