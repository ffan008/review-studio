#!/usr/bin/env node
// Isolated fixture. It has no path to a real CLI and never starts a child.
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { data } from '../config.mjs'
import assert from 'node:assert/strict'
assert.match(process.env.REVIEW_INSTANCE || '', /^test-/)
const args = process.argv.slice(2)
const names = ['other bot','review-agent','editor-agent','「带引号」 "名字"', '拒绝', '无回执']
if (args.join(' ') === 'bot list --json') {
  console.log(JSON.stringify({ ok:true,result:{ bots:[...names.map(name => ({name})),{name:'已暂停',paused:true}] } }))
} else {
  const bot = args[3].slice(4)
  assert(names.includes(bot))
  assert.deepEqual(args,['orchestration','send','--to','bot:' + bot,'--type','handoff','--priority','high',
    '--subject',args[9],'--body-file',args[11],'--json'])
  assert(args[11].startsWith(join(data,'dispatches') + '/'))
  assert(readFileSync(args[11],'utf8').includes(args[9]))
  appendFileSync(join(data,'fake.log'),JSON.stringify(args) + '\n')
  await new Promise(resolve => setTimeout(resolve,100))
  if (bot === '无回执') console.log('{}')
  else if (bot === '拒绝') console.log('{"ok":false}')
  else console.log('{"ok":true,"result":{"messageId":"msg_isolated_001"}}')
}
