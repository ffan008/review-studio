#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { addVersion, addScriptVersion } from './db.mjs'
const usage = [
  'node cli.mjs add --file <视频绝对路径> --title <项目名> [--version v1] [--editor-bot editor-agent] [--chatcut-project ID] [--chatcut-timeline ID] [--item 编号]',
  'node cli.mjs add-script <脚本.md绝对路径> --title <项目名> [--version v1] [--dir <项目目录>] [--editor-bot editor-agent] [--item 编号]',
].join('\n')
try {
  const [cmd, ...args] = process.argv.slice(2)
  if (cmd === '--help' || !cmd) console.log(usage)
  else if (cmd === 'add') {
    const names = ['file','title','version','editor-bot','chatcut-project','chatcut-timeline','item']
    const { values: input } = parseArgs({ args, options: Object.fromEntries(names.map(k => [k, { type:'string' }])) })
    const result = await addVersion({ ...input, path: input.file, editorBot: input['editor-bot'],
      projectId: input['chatcut-project'], timelineId: input['chatcut-timeline'] })
    console.log(JSON.stringify(result, null, 2))
  } else if (cmd === 'add-script') {
    const names = ['file','title','version','dir','editor-bot','item']
    const { values: input, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: Object.fromEntries(names.map(k => [k, { type:'string' }])),
    })
    const filePath = input.file || positionals[0]
    if (!filePath) throw new Error(usage)
    const result = await addScriptVersion({
      path: filePath,
      bundleDir: input.dir,
      title: input.title,
      version: input.version,
      editorBot: input['editor-bot'],
      item: input.item,
    })
    console.log(JSON.stringify({ ...result, storyboardJson: undefined, assetsJson: undefined }, null, 2))
  } else {
    throw new Error(usage)
  }
} catch (err) { console.error(err.message); process.exitCode = 1 }
