import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'

export function controls(page) {
  const evaluate=page.evaluate
  const click = (selector,index=0) => evaluate(([s,i])=>document.querySelectorAll(s)[i].click(),[selector,index])
  const text = selector=>evaluate(s=>document.querySelector(s).textContent,selector)
  const value = (selector,v) => evaluate(([s,v])=>{
    const input=document.querySelector(s)
    input.value=v
    input.dispatchEvent(new Event(s==='#seek'?'input':'change',{bubbles:true}))
  },[selector,v])
  async function until(fn,arg) {
    for(let i=0;i<160;i++){
      if(await evaluate(fn,arg)) return
      await wait(50)
    }
    throw new Error('Timed out waiting for '+fn.toString()+' '+await text('#toast'))
  }
  const ready = id=>until(id=>{
    const video=document.querySelector('video')
    return video.readyState>=2 && !video.seeking && video.src.endsWith(id)
  },id)
  return {evaluate,click,text,value,until,ready}
}
export async function runBrowser({page,origin,v1,v2,sample,dir,get,screenshots}) {
  const {evaluate,click,text,value,until,ready}=controls(page)
  const key='versions/'+v2.id
  const count = selector=>evaluate(s=>document.querySelectorAll(s).length,selector)
  const frame = async n=>assert.equal(await text('#frame'),'f'+String(n).padStart(3,'0'))
  const seek = async n=>{await value('#seek',n);await ready(v2.id);await frame(n)}
  const select = async id=>{await value('#version',id);await ready(id)}
  const ratio = ()=>evaluate(()=>{const r=document.querySelector('#screen').getBoundingClientRect();return r.width/r.height})
  async function save(comment,category,priority='必改') {
    const before=await count('.card')
    await page.key('KeyM')
    await value('#category',category)
    await value('#comment',comment)
    await click('#editor input[value="'+priority+'"]')
    await click('#save')
    await until(n=>document.querySelectorAll('.card').length===n,before+1)
  }
  async function draw(tool,points) {
    await click('[data-tool='+tool+']')
    const box=await evaluate(()=>document.querySelector('#draw').getBoundingClientRect().toJSON())
    const move=([x,y])=>page.move(box.x+box.width*x,box.y+box.height*y)
    await move(points[0])
    await page.mouse(true)
    for(const point of points.slice(1)) await move(point)
    await page.mouse(false)
  }
  await page.goto(origin)
  await ready(v1.id)
  await click('.top .import')
  await value('#path',v2.path)
  await value('#title',v2.title)
  await value('#newVersion','v3')
  await click('#importSubmit')
  await until(()=>!document.querySelector('#importModal').open)
  const v3=(await get('versions')).find(v=>v.version==='v3')
  assert.equal((await get('versions/'+v3.id)).version.path,v2.path)
  await ready(v3.id)
  const bytes=await readFile(sample)
  for (const drop of [false,true]) {
    if (!drop) { await click('.top .import');await click('#byUpload') }
    await evaluate(({base64,drop})=>{
      const transfer=new DataTransfer()
      transfer.items.add(new File([Uint8Array.from(atob(base64),ch=>ch.charCodeAt(0))],
        drop?'drag-demo.mp4':'file-demo.mp4',{type:'video/mp4'}))
      if (drop) document.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer}))
      else {
        const input=document.querySelector('#file')
        input.files=transfer.files
        input.dispatchEvent(new Event('change',{bubbles:true}))
      }
    },{base64:bytes.toString('base64'),drop})
    await click('#importSubmit')
    await until(()=>!document.querySelector('#importModal').open)
    const upload=(await get('versions'))[0]
    assert.equal(upload.title,drop?'drag-demo':'file-demo')
    const uploaded=(await get('versions/'+upload.id)).version
    assert(uploaded.path.startsWith(join(dir,'uploads')+'/'))
    assert.deepEqual(await readFile(uploaded.path),bytes)
    await ready(upload.id)
    assert(Math.abs(await ratio()-16/9)<.001)
  }
  await value('#project',v2.title)
  await ready(v3.id)
  await select(v2.id)
  assert(Math.abs(await ratio()-9/16)<.001)
  await page.key('Space')
  await until(()=>document.querySelector('video').currentTime>.14)
  await page.key('Space')
  assert(await evaluate(()=>document.querySelector('video').paused))
  for (const speed of ['.5','1.25','1.5','2','1']) {
    await value('#rate',speed)
    assert.equal(await evaluate(()=>document.querySelector('video').playbackRate),Number(speed))
  }
  await seek(12)
  await page.key('Period');await frame(13)
  await page.key('Comma');await frame(12)
  await page.key('KeyM')
  await page.key('Period');await page.key('KeyI');await page.key('KeyO')
  await frame(12)
  await click('#cancelEdit')
  await save('片名出现前留 6 帧空镜，让观众先看到湖面。','封面画面')
  await seek(39);await page.key('KeyI')
  await seek(62);await page.key('KeyO')
  await seek(39)
  assert.match(await text('#in'),/00:01.3 f039/)
  assert.match(await text('#out'),/00:02.1 f062/)
  await draw('rect',[[.05,.2],[.95,.44]]);await click('#undo')
  await draw('pen',[[.12,.75],[.36,.71],[.6,.75]]);await click('#clear')
  await draw('rect',[[.50,.58],[.73,.735]])
  await draw('arrow',[[.31,.535],[.485,.605]])
  await draw('pen',[[.24,.875],[.35,.879],[.5,.876],[.65,.878],[.77,.873]])
  await save('帆船向右缓慢移动，水面的倒影跟着船身一起走。','MG动画','建议')
  const shot=(await get(key)).notes[1]
  assert.equal(shot.snapshotFrame,39)
  assert(shot.snapshot.startsWith(join(dir,'snapshots')+'/'))
  assert.equal((await get(key)).notes[0].box,null)
  for(const [k,expected] of Object.entries({x:.24,y:.535,w:.53,h:.344})) {
    assert(typeof shot.box?.[k]==='number' && Math.abs(shot.box[k]-expected)<.004,'box '+k+' '+JSON.stringify(shot.box))
  }
  const png=await readFile(shot.snapshot)
  assert.equal(png.readUInt32BE(16),720)
  assert.equal(png.readUInt32BE(20),1280)
  await click('.thumb')
  await until(()=>document.querySelector('#zoomImage').naturalWidth>0)
  const pixels=await evaluate(()=>{
    const image=document.querySelector('#zoomImage'), v=document.querySelector('video')
    const c=document.createElement('canvas'); c.width=720;c.height=1280
    const ctx=c.getContext('2d',{willReadFrequently:true})
    ctx.drawImage(v,0,0)
    const frame=ctx.getImageData(0,0,720,1280).data
    ctx.drawImage(image,0,0)
    const composite=ctx.getImageData(0,0,720,1280).data
    let red=0,original=0,pen=0
    for(let i=0;i<composite.length;i+=4) {
      if(frame[i]===composite[i] && frame[i+1]===composite[i+1] && frame[i+2]===composite[i+2]) original++
      if(composite[i]===255 && composite[i+1]===86 && composite[i+2]===70 && frame[i]!==255) {
        red++
        if(i/4/720>1100 && i/4/720<1150) pen++
      }
    }
    return {red,original,pen}
  })
  assert(pixels.red>3000 && pixels.original>850000 && pixels.pen>900,JSON.stringify(pixels))
  await click('#imageModal .close')
  await seek(78)
  await save('字幕整体上移一行，避免贴近底部的播放控件。','字幕错字')
  await seek(98);await page.key('KeyI');await seek(117);await page.key('KeyO')
  await save('风声在这里渐弱，给下一句旁白留些空间。','响度混音','建议')
  await seek(137)
  await save('片尾的英文小字可以略微加亮。','封面画面','建议')
  await click('.card [title="编辑"]',4)
  await value('#comment','片尾的英文小字略微加亮，保持当前字号。')
  await click('#save')
  await until(()=>document.querySelectorAll('.card')[4].textContent.includes('保持当前字号'))
  await click('.card [title="标为已解决"]',4)
  await until(()=>document.querySelector('.state.s2')!==null)
  await click('#filters button',3)
  assert.equal(await count('.card'),1)
  await click('#filters button')
  assert.equal(await count('.marker.dot'),3)
  assert.equal(await count('.marker.band'),2)
  await evaluate(()=>document.querySelector('.marker.dot').dispatchEvent(new MouseEvent('mouseenter')))
  assert(await evaluate(()=>!document.querySelector('#tooltip').hidden))
  await click('.marker.dot');await frame(12)
  await click('.card',2);await frame(78)
  await select(v3.id);assert.equal(await count('.card'),0)
  await select(v2.id)
  await click('.marker.band');await ready(v2.id);await frame(39)
  await until(()=>document.querySelector('#savedShot').naturalWidth>0)
  await click('#shotToggle');assert(await evaluate(()=>document.querySelector('#savedShot').hidden))
  await click('#shotToggle');assert(await evaluate(()=>!document.querySelector('#savedShot').hidden))
  assert.equal(await evaluate(()=>document.querySelector('.card.active').dataset.id),shot.id)
  await page.move(8,70)
  await until(()=>document.querySelector('#toast').hidden)
  await wait(220)
  if(screenshots) await writeFile(join(screenshots,'workbench.png'),await page.screenshot())
  await click('#batch')
  await until(()=>document.querySelector('#bot').value==='editor-agent')
  assert.equal(await count('#choices input:checked'),4)
  await click('#choices input',3)
  assert.equal(await count('#choices input:checked'),3)
  assert(!(await text('#preview')).includes('风声'))
  assert(await evaluate(()=>document.querySelector('#send').disabled))
  await click('#confirm')
  assert(await evaluate(()=>!document.querySelector('#send').disabled))
  await click('#confirm')
  await wait(180)
  if(screenshots) await writeFile(join(screenshots,'dispatch-preview.png'),await page.screenshot())
  await click('#dry');await until(()=>!document.querySelector('#dryInfo').hidden)
  assert.match(await text('#dryInfo'),/未发送/)
  await click('#dispatchModal .close')
  await click('#history');await until(()=>document.querySelector('#historyModal').open)
  assert.match(await text('#records'),/暂无成功派单/)
  await click('#historyModal .close')
  return {upload:bytes.length,drop:bytes.length,markers:[3,2],png:{width:720,height:1280,bytes:png.length,...pixels}}
}

export async function previewMode(page,origin,id,adapter,target,send=false) {
  const {evaluate,click,text,until,ready}=controls(page)
  await evaluate(id=>localStorage.setItem('review.current',id),id)
  await page.goto(origin)
  await ready(id)
  assert.equal(await evaluate(()=>document.querySelectorAll('.card img').length),0)
  assert.match(await text('.cardText'),/onerror=alert/)
  await click('#batch')
  await until(target=>document.querySelector('#bot').value===target,target)
  if(adapter!=='orca') {
    assert.equal(await text('#agentTarget'),target)
    assert((await text('#agentMode')).includes(adapter.toUpperCase()))
  }
  if(adapter==='copy') {
    assert(await evaluate(()=>document.querySelector('#send').hidden))
    await click('#dry')
    await until(()=>!document.querySelector('#dryInfo').hidden)
    assert.match(await text('#dryInfo'),/已保存/)
  } else if(send) {
    await click('#confirm')
    await click('#send')
    await until(()=>document.querySelector('.state.s1')!==null)
    await click('#history');await until(()=>document.querySelector('#records summary')!==null)
    await click('#records summary')
    await until(()=>document.querySelector('#records pre')!==null)
    assert.match(await text('#records'),/msg_isolated_001/)
  }
}
