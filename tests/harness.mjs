import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { drawScene } from './scene.mjs'

export const run=promisify(execFile)
export const sourceRoot=fileURLToPath(new URL('../',import.meta.url))
const port=Number(process.env.PORT || 18790)
assert(Number.isInteger(port) && port>0 && port<=65535 && port!==8790,'Choose a dedicated test port')
export const origin='http://127.0.0.1:'+port
export const temp=await realpath(await mkdtemp(join(tmpdir(),'review-studio-')))
export const root=join(temp,'app')
export const dir=join(root,'data','test-isolated')
export const fake=join(root,'tests','fake-orca.mjs')
export const secret=randomUUID()
export const env={PATH:process.env.PATH,HOME:temp,TMPDIR:temp,LANG:'en_US.UTF-8',
  REVIEW_INSTANCE:'test-isolated',PORT:String(port),ORCA_CLI_COMMAND:fake,TEST_PRIVATE:secret}
export const reqHeaders={Origin:origin,'X-Review-Studio':'1','Content-Type':'application/json'}
const configFile=join(root,'review-studio.config.json')
let child,logs=''
export async function setup() {
  await mkdir(dir,{recursive:true})
  await mkdir(join(root,'tests'))
  for(const name of ['server.mjs','cli.mjs','config.mjs','db.mjs','dispatch.mjs','adapters.mjs',
    'orca.mjs','media.mjs','script-parser.mjs','agent-config.mjs','start.sh','public','tests/fake-orca.mjs','tests/fake-command.mjs']) {
    await cp(join(sourceRoot,name),join(root,name),{recursive:true})
  }
}
export async function requestJSON(path,data,status=200,method='POST') {
  const init=data==null?{}:{method,headers:reqHeaders,body:JSON.stringify(data)}
  const response=await fetch(origin+'/api/'+path,init)
  const text=await response.text()
  assert(!text.includes(secret),'Secret in API response')
  assert.equal(response.status,status,path+' '+text.slice(0,180))
  return JSON.parse(text)
}
export async function stop() {
  if(!child || child.exitCode!=null || child.signalCode!=null) return
  const done=once(child,'exit')
  child.kill('SIGTERM')
  await done
  assert(!logs.includes(secret),'Secret in service logs')
}
export async function start(config={},extraEnv={}) {
  await stop()
  await writeFile(configFile,JSON.stringify(config))
  child=execFile(join(root,'start.sh'),[],{cwd:temp,env:{...env,...extraEnv}})
  child.stdout.on('data',line=>{logs+=line})
  child.stderr.on('data',line=>{logs+=line})
  await new Promise((resolve,reject)=>{
    child.once('error',reject)
    child.once('exit',()=>reject(new Error('Isolated server failed to listen. Check PORT and test configuration.')))
    child.stdout.on('data',line=>{if(line.includes(origin)) resolve()})
  })
}
export async function cleanup() {
  try { await stop() } finally { await rm(temp,{recursive:true,force:true}) }
}
export async function fixtures(page) {
  const art=join(temp,'scene.png'), video=join(temp,'stillwater.mp4'), sample=join(dir,'sample.mp4')
  await writeFile(art,Buffer.from(await page.evaluate(drawScene),'base64'))
  const common=['-c:v','libx264','-pix_fmt','yuv420p','-movflags','+faststart']
  await run('ffmpeg',['-v','error','-i',art,'-f','lavfi','-i','anullsrc=channel_layout=stereo:sample_rate=48000',
    '-vf','zoompan=z=1+on*0.00035:x=iw/2-iw/zoom/2:y=ih/2-ih/zoom/2:d=150:s=720x1280:fps=30',
    '-t','5','-preset','fast','-crf','17',...common,'-c:a','aac',video])
  await run('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=640x360:duration=2:rate=30000/1001',...common,sample])
  return {video,sample}
}
