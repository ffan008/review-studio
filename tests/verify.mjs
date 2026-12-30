import assert from 'node:assert/strict'
import { request, createServer } from 'node:http'
import { once } from 'node:events'
import { join, isAbsolute } from 'node:path'
import { mkdir, readFile, writeFile, stat, symlink } from 'node:fs/promises'
import { origin,temp,root,sourceRoot,dir,fake,secret,env,run,reqHeaders,setup,start,stop,
  cleanup,fixtures,requestJSON as api } from './harness.mjs'
import { browser } from './chrome.mjs'
import { runBrowser, previewMode } from './browser.mjs'

const report={origin}
const get=path=>api(path)
async function security(v,sample) {
  const post = (headers, path = 'versions') => fetch(origin+'/api/'+path,{method:'POST',headers,body:'{}'})
  assert.equal((await post({})).status,403)
  assert.equal((await post({...reqHeaders,Origin:'http://outside.invalid'})).status,403)
  assert.equal((await post({...reqHeaders,'Content-Type':'text/plain'})).status,415)
  const hostStatus = await new Promise((resolve,reject) => {
    const r = request(origin + '/api/versions',{headers:{Host:'outside.invalid'}},response => { response.resume();resolve(response.statusCode) })
    r.on('error',reject);r.end()
  })
  assert.equal(hostStatus,403)
  for (const path of ['/../server.mjs','/media/not-id','/snapshot/'+v.id,'/data/review.sqlite','/api/versions/..%2Fsecret']) {
    assert.equal((await fetch(origin+path)).status,404)
  }
  const link = join(dir,'link.mp4'), bad = join(dir,'bad.mp4')
  await symlink(sample,link)
  const folder = join(dir,'symlink')
  await symlink(dir,folder)
  await writeFile(bad,'this is not an mp4')
  for (const path of ['abc.mp4',link,bad,join(folder,'sample.mp4'),join(root,'cli.mjs'),dir+'/../fake.mp4']) {
    await api('versions',{path,title:'应拒绝'},400)
  }
  const audio = join(dir,'audio.mp4')
  await run('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=330:duration=0.2','-c:a','aac',audio])
  await api('versions',{path:audio,title:'纯音频'},400)
  const tempVideo = join(dir,'replace.mp4')
  await writeFile(tempVideo,await readFile(sample))
  const replaced = await api('versions',{title:'替换测试',path:tempVideo},201)
  await writeFile(tempVideo,'changed')
  assert.equal((await fetch(origin+'/media/'+replaced.id)).status,409)
  report.security = 'Host/Origin/写头/类型、路径穿越、未知 ID、软链与父目录软链、伪装文件、纯音频、原件被替换均拒绝'
}
async function ranges(v) {
  const url = origin + '/media/' + v.id
  const head = await fetch(url,{method:'HEAD'})
  assert.equal(+head.headers.get('Content-Length'),v.size)
  assert.equal(head.headers.get('Accept-Ranges'),'bytes')
  report.ranges = []
  for (const [range,status,expected,size] of [
    ['bytes=2048-3071',206,'bytes 2048-3071/'+v.size,1024],
    ['bytes=-37',206,'bytes '+(v.size-37)+'-'+(v.size-1)+'/'+v.size,37],
    ['bytes='+(v.size-25)+'-',206,'bytes '+(v.size-25)+'-'+(v.size-1)+'/'+v.size,25],
    ['bytes='+v.size+'-',416,'bytes */'+v.size,0],['bytes=22-3',416,'bytes */'+v.size,0]]) {
    const r = await fetch(url,{headers:{Range:range}})
    const bytes = (await r.arrayBuffer()).byteLength
    assert.equal(r.status,status)
    assert.equal(r.headers.get('Content-Range'),expected)
    assert.equal(bytes,size)
    assert.equal(+r.headers.get('Content-Length'),size)
    report.ranges.push([range,status,expected,bytes])
  }
  assert.equal(v.fps,30)
}
const note = (start,end=null) => ({start,end,comment:'<img src=x onerror=alert(1)> 测试',category:'其他',priority:'建议'})
async function crud(v1,v2) {
  const endpoint = 'versions/'+v1.id+'/notes'
  const a = await api(endpoint,note(4),201)
  const b = await api(endpoint,note(1,3),201)
  const details = () => get('versions/'+v1.id)
  assert.deepEqual((await details()).notes.map(n=>n.id),[b.id,a.id])
  assert.equal((await get('versions/'+v2.id)).notes.length,0)
  await api(endpoint,note(-1),400)
  await api(endpoint,note(3,2),400)
  await api(endpoint,{...note(1),category:'错误'},400)
  await api(endpoint,{...note(2),png:'data:image/png;base64,YQ==',snapshotFrame:2},400)
  await api(endpoint,{...note(2),box:{x:0.1,y:0.1,w:0.2,h:0.2}},400)
  for (const n of [a,b]) {
    const key='notes/'+n.id
    await api(key,{revision:1,status:'已派发'},400,'PATCH')
    const changed=await api(key,{revision:1,comment:'调整后的意见'},200,'PATCH')
    assert.equal(changed.comment,'调整后的意见')
    await api(key,{revision:1},409,'DELETE')
    assert.equal((await api(key,{revision:2,status:'已解决'},200,'PATCH')).status,'已解决')
    await api(key,{revision:3},200,'DELETE')
  }
  assert.equal((await details()).notes.length,0)
  report.crud = '单点与区间新增、排序、编辑、解决、删除、陈旧版本冲突、跨版隔离通过'
}
async function dry(v) {
  const key = 'versions/'+v.id
  const {notes} = await get(key)
  const {bots} = await get('bots')
  assert(bots.includes('editor-agent'))
  const ids = notes.slice(0,3).map(n=>n.id)
  const order = await api(key+'/dispatch',{dryRun:true,ids,bot:'editor-agent'})
  const md = await readFile(order.mdPath,'utf8')
  const json = JSON.parse(await readFile(order.jsonPath,'utf8'))
  assert.deepEqual(json,order.json)
  for (const value of [v.title,v.version,v.path,v.projectId,v.timelineId,v.item,'editor-agent','必改','建议','MG动画',
      notes[0].comment,notes[1].snapshot,'00:01.3 f039','00:02.1 f062']) assert(md.includes(value),'缺失 '+value)
  assert.equal(json.notes[1].snapshot,notes[1].snapshot)
  assert.equal(json.notes[1].endFrame,62)
  assert.equal(json.notes[0].box,null)
  assert.deepEqual(json.notes[1].box,notes[1].box)
  assert(notes[1].box && md.includes('圈选框（归一化 x, y, w, h）：' +
    [notes[1].box.x,notes[1].box.y,notes[1].box.w,notes[1].box.h].join(', ')))
  assert.equal(json.count,3)
  assert.deepEqual(order.command,[fake,'orchestration','send','--to','bot:editor-agent','--type','handoff','--priority','high',
    '--subject',json.subject,'--body-file',order.mdPath,'--json'])
  const after = await get(key)
  assert.equal(after.history.length,0)
  assert.deepEqual(after.notes,notes)
  report.dryRun = { bots, count:order.count, files:2, history:0, changed:0 }
}
async function simulated(v,v2) {
  const key = 'versions/'+v.id, path = key+'/dispatch'
  const a = await api(key+'/notes',note(1),201), b = await api(key+'/notes',note(3,6),201)
  const fakeList = await get('bots')
  assert.deepEqual(fakeList.bots.slice(0,2),['editor-agent','review-agent'])
  assert(!fakeList.bots.includes('已暂停'))
  async function prepare(bot,n=a) {
    const ids = [n.id]
    const {token} = await api(path,{dryRun:true,ids,bot})
    return {dryRun:false,confirm:'确认派发',token,ids,bot}
  }
  const send = await prepare('「带引号」 "名字"')
  await api(path,{...send,confirm:''},403)
  const second = await prepare(send.bot)
  const results = await Promise.all([send,send,second].map(data=>fetch(origin+'/api/'+path,
    {method:'POST',headers:reqHeaders,body:JSON.stringify(data)})))
  report.concurrent=results.map(r=>r.status).sort()
  assert.deepEqual(report.concurrent,[200,409,409])
  const success = await get(key)
  assert.equal(success.history.length,1)
  assert.equal(success.notes[0].status,'已派发')
  assert.equal(success.notes[1].status,'待发送')
  const record = await get('history/'+success.history[0].id)
  assert.equal(record.messageId,'msg_isolated_001')
  assert.equal(record.payload.notes[0].id,a.id)
  assert.equal((await get('versions/'+v2.id)).history.length,0)
  await api(path,{dryRun:true,ids:[a.id],bot:'editor-agent'},409)
  await api(path,await prepare('拒绝',b),502)
  assert.equal((await get(key)).pending,null)
  await api(path,await prepare('无回执',b),502)
  const locked = await get(key)
  assert(locked.pending)
  assert.equal(locked.history.length,1)
  await api(key+'/notes',note(12),409)
  await api(key+'/recover',{confirm:'已核实未发送',id:locked.pending.id})
  const stale = await prepare('editor-agent',b)
  await api('notes/'+b.id,{revision:1,comment:'预览后修改'},200,'PATCH')
  await api(path,stale,409)
  await api(path,await prepare('无回执',b),502)
  const uncertain = (await get(key)).pending
  await api(key+'/recover',{confirm:'已核实送达',id:uncertain.id,messageId:'bad id'},400)
  await api(key+'/recover',{confirm:'已核实送达',id:uncertain.id,messageId:'msg_manual_fixture'})
  const corrected = await get(key)
  assert.equal(corrected.history[0].reconciled,1)
  assert.equal(corrected.notes[1].status,'已派发')
  assert.equal((await readFile(join(dir,'fake.log'),'utf8')).trim().split('\n').length,4)
  report.simulation = '隔离假 CLI 成功、明确拒绝、回执不明与恢复、过期内容、引号、重复和并发确认、部分派发和历史隔离均通过'
}
async function makeVersion(sample,title,bot) {
  const v=await api('versions',{path:sample,title,editorBot:bot},201)
  const key='versions/'+v.id
  const n=await api(key+'/notes',note(7),201)
  return {id:v.id,key,path:key+'/dispatch',ids:[n.id]}
}
const confirmData = (order,ids)=>({dryRun:false,confirm:'确认派发',token:order.token,ids,bot:order.bot})
async function copyMode(page,sample) {
  await start({adapter:'auto'},{ORCA_CLI_COMMAND:join(temp,'absent')})
  assert.equal((await get('bots')).adapter,'copy')
  const {id,key,path,ids}=await makeVersion(sample,'Local export')
  await start({adapter:'orca'},{REVIEW_AGENT_ADAPTER:'copy'})
  const order=await api(path,{dryRun:true,ids})
  assert(!order.token && !order.command)
  assert.equal(await readFile(order.mdPath,'utf8'),order.markdown)
  assert.deepEqual(JSON.parse(await readFile(order.jsonPath,'utf8')),order.json)
  await api(path,confirmData(order,ids),409)
  await previewMode(page,origin,id,'copy','本地导出')
  const after=await get(key)
  assert.equal(after.notes[0].status,'待发送')
  assert.equal(after.history.length,0)
  report.copy='auto fallback, explicit override, MD + JSON, 409 on delivery, unchanged history'
}
async function commands(page,sample) {
  const log=join(dir,'command.log')
  const calls=async()=>{try{return (await readFile(log,'utf8')).trim().split('\n')}catch{return []}}
  for(const [index,format] of ['none','markdown','json'].entries()) {
    const command={file:process.execPath,args:[join(root,'tests','fake-command.mjs'),format,
      '{markdownFile}','{jsonFile}','one argument & two words'],stdin:format}
    const config={adapter:'command',target:'editor-agent',command}
    await start(config)
    assert.deepEqual(await get('bots'),{adapter:'command',target:'editor-agent',bots:[]})
    const {id,key,path,ids}=await makeVersion(sample,'Command '+format)
    await api(path,{dryRun:true,ids,bot:'alternate'},409)
    const order=await api(path,{dryRun:true,ids,file:'untrusted-input',args:['invalid']})
    assert(!order.command)
    assert.equal((await calls()).length,index)
    if(index===0) await previewMode(page,origin,id,'command','editor-agent')
    const data=confirmData(order,ids)
    await api(path,{...data,confirm:''},403)
    const accepted=await api(path,data)
    assert.match(accepted.messageId,/^command-/)
    await api(path,data,409)
    assert.equal((await get(key)).history.length,1)
    assert.equal((await calls())[index],format)
    if(index===2) {
      await start(config,{TEST_REJECT:'1'})
      const rejected=await makeVersion(sample,'Command rejected')
      const dry=await api(rejected.path,{dryRun:true,ids:rejected.ids})
      await api(rejected.path,confirmData(dry,rejected.ids),502)
      const state=await get(rejected.key)
      assert(!state.pending && !state.history.length)
    }
  }
  report.command='file argv, Markdown stdin, JSON stdin, safe rejection, replay 409'
}
async function webhook(page,sample) {
  const requests=[]
  let status=202
  const server=createServer(async(req,res)=>{
    let raw=''
    for await (const chunk of req) raw+=chunk
    requests.push({url:req.url,method:req.method,headers:req.headers,raw})
    if(status===307) res.setHeader('Location','http://127.0.0.1:'+server.address().port+'/redirect')
    res.writeHead(status)
    res.end('private response '+secret)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try {
    const url='http://127.0.0.1:'+server.address().port+'/receive?code='+secret
    await start({adapter:'webhook',target:'editor-agent',webhook:{url,bearerEnv:'TEST_PRIVATE',
      headers:{'X-Local':'fixture','X-Dynamic':{env:'TEST_PRIVATE'}}}})
    assert.deepEqual(await get('bots'),{adapter:'webhook',target:'editor-agent',bots:[]})
    for (const code of [202,307,422,503]) {
      status=code
      const {id,path,key,ids}=await makeVersion(sample,'Webhook '+code)
      if (code===202) await previewMode(page,origin,id,'webhook','editor-agent')
      const n=requests.length
      const dry=await api(path,{dryRun:true,ids,url:'https://example.invalid',headers:{'X-Local':'ignored'}})
      assert(!dry.command && requests.length===n)
      const result=await api(path,confirmData(dry,ids),code===202?200:502)
      assert.equal(requests.length,n+1)
      const received=requests.at(-1)
      assert.equal(received.method,'POST')
      assert(received.url==='/receive?code='+secret && received.headers.authorization==='Bearer '+secret)
      assert(received.headers['x-dynamic']===secret && received.headers['x-local']==='fixture')
      const body=JSON.parse(received.raw)
      assert.equal(body.markdown,dry.markdown)
      assert.deepEqual(body.json,dry.json)
      const state=await get(key)
      if (code===202) {
        assert.equal(result.messageId,'webhook-'+body.dispatchId)
        assert.equal(state.history.length,1)
      } else {
        assert.equal(state.history.length,0)
        assert.equal(!!state.pending,code===503)
      }
    }
    report.webhook='local POST 202, redirect 307 blocked, 422 rejected, 503 locked, no secret echo'
  } finally { server.closeAllConnections();server.close() }
}
let page
try {
  await setup()
  page=await browser(temp)
  const {video,sample}=await fixtures(page)
  const title='暮色航线 · 竖版预告'
  const args=[join(root,'cli.mjs'),'add','--file',video,'--title',title,'--version','v2','--editor-bot','editor-agent',
    '--chatcut-project','stillwater','--chatcut-timeline','preview','--item','2']
  const v2=JSON.parse((await run(process.execPath,args,{cwd:dir,env})).stdout)
  assert.equal(v2.path,video)
  assert(v2.duration===5 && v2.width===720 && v2.height===1280 && v2.audioCodec==='aac')
  report.media={size:v2.size,fps:v2.fpsRatio,width:v2.width,height:v2.height,duration:v2.duration,audio:v2.audioCodec}
  await start({preferredBots:['other bot']},{REVIEW_PREFERRED_BOTS:'editor-agent, review-agent'})
  assert.equal((await get('bots')).adapter,'orca')
  const v1=await api('versions',{path:sample,title,version:'v1',editorBot:'review-agent'},201)
  assert.equal(v1.fps,30000/1001)
  await api('versions',{path:sample,title,version:'v1'},409)
  await ranges(v2)
  await crud(v1,v2)
  let screenshots
  if (process.env.REVIEW_SCREENSHOTS==='1' && !process.env.TEST_VIDEO) {
    screenshots=join(sourceRoot,'docs','screenshots')
    await mkdir(screenshots,{recursive:true})
  }
  report.browser=await runBrowser({page,origin,v1,v2,sample,dir,get,screenshots})
  await dry(v2)
  await security(v2,sample)
  await simulated(v1,v2)
  const fixture=await makeVersion(sample,'Browser receipt','review-agent')
  await previewMode(page,origin,fixture.id,'orca','review-agent',true)
  await copyMode(page,sample)
  await commands(page,sample)
  await webhook(page,sample)
  if (process.env.TEST_VIDEO) {
    const path=process.env.TEST_VIDEO
    assert(isAbsolute(path),'TEST_VIDEO must be absolute')
    const before=await stat(path)
    const v=await api('versions',{title:'External input',path},201)
    const r=await fetch(origin+'/media/'+v.id,{headers:{Range:'bytes=0-15'}})
    assert.equal(r.status,206)
    assert.equal((await r.arrayBuffer()).byteLength,16)
    const after=await stat(path)
    assert.equal(before.mtimeMs,after.mtimeMs)
    assert.equal(before.size,after.size)
    report.external={size:v.size,fps:v.fpsRatio,readOnly:true}
  }
  await stop()
  assert.deepEqual(page.errors,[])
  assert.deepEqual(page.exceptions,[])
  Object.assign(report.browser,{driver:page.driver,version:page.version,consoleErrors:0,exceptions:0})
  console.log(JSON.stringify(report,null,2))
} finally {
  try { await page?.close() } finally { await cleanup() }
}
