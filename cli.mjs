#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { addVersion } from './db.mjs'
const usage = 'node cli.mjs add --file <视频绝对路径> --title <项目名> [--version v1] [--editor-bot editor-agent] [--chatcut-project ID] [--chatcut-timeline ID] [--item 编号]'
try {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === '--help') console.log(usage)
  else {
    if (cmd !== 'add') throw new Error(usage)
    const names = ['file','title','version','editor-bot','chatcut-project','chatcut-timeline','item']
    const { values: input } = parseArgs({ args, options: Object.fromEntries(names.map(k => [k, { type:'string' }])) })
    const result = await addVersion({ ...input, path: input.file, editorBot: input['editor-bot'],
      projectId: input['chatcut-project'], timelineId: input['chatcut-timeline'] })
    console.log(JSON.stringify(result, null, 2))
  }
} catch (err) { console.error(err.message); process.exitCode = 1 }
