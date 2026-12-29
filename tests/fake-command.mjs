import { readFileSync, appendFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { data } from '../config.mjs'
assert.match(process.env.REVIEW_INSTANCE || '',/^test-/)
const [format,md,json,arg] = process.argv.slice(2)
const input = readFileSync(0,'utf8')
assert(md.startsWith(join(data,'dispatches')+'/'))
assert(json.startsWith(join(data,'dispatches')+'/'))
assert.equal(arg,'one argument & two words')
assert.equal(input,format==='none'?'':readFileSync(format==='json'?json:md,'utf8'))
assert(readFileSync(md,'utf8').includes(JSON.parse(readFileSync(json,'utf8')).subject))
appendFileSync(join(data,'command.log'),format+'\n')
console.error(process.env.TEST_PRIVATE)
if(process.env.TEST_REJECT) process.exitCode=3
