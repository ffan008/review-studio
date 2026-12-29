import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { access, readFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

async function executable() {
  const candidates = [process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium']
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    for (const name of ['google-chrome','chromium','chromium-browser','chrome']) candidates.push(join(dir,name))
  }
  for (const path of candidates.filter(Boolean)) {
    try { await access(path,constants.X_OK); return path } catch {}
  }
  throw new Error('Install Chrome or Chromium, or set CHROME_PATH.')
}

export async function browser(temp) {
  const executablePath = await executable()
  const env = { ...process.env, TMPDIR:temp }
  const args = ['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run']
  let playwright
  if (process.env.REVIEW_BROWSER !== 'cdp') {
    try { playwright = await import('playwright') }
    catch (err) { if (err.code !== 'ERR_MODULE_NOT_FOUND' || process.env.REVIEW_BROWSER === 'playwright') throw err }
  }
  const errors = [], exceptions = []
  if (playwright) {
    const b = await playwright.chromium.launch({executablePath,args,env,headless:true})
    const page = await b.newPage({viewport:{width:1440,height:960},locale:'zh-CN'})
    page.on('console',message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('pageerror',err=>exceptions.push(err.message))
    return {
      driver:'Playwright',version:b.version(),errors,exceptions,
      evaluate:(fn,arg)=>page.evaluate(fn,arg),
      goto:url=>page.goto(url),
      key:key=>page.keyboard.press(key),
      move:(x,y)=>page.mouse.move(x,y),
      mouse:down=>down ? page.mouse.down() : page.mouse.up(),
      screenshot:()=>page.screenshot({type:'png'}),
      close:()=>b.close()
    }
  }
  // Keep the debugging socket bound to loopback, with a new disposable profile.
  const profile = join(temp,'profile')
  const child = execFile(executablePath,[...args,'--headless=new','--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,'about:blank'],{env,maxBuffer:8*1024**2})
  let socket
  const close = async () => {
    socket?.close()
    if (child.exitCode == null && child.signalCode == null) {
      const done=once(child,'exit')
      child.kill()
      await done
    }
  }
  try {
    let port
    for (let i=0;i<120 && !port;i++) {
      try { port=Number((await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0]) }
      catch { await wait(100) }
    }
    if (!port) throw new Error('Chrome did not start')
    const tabs = await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()
    socket = new WebSocket(tabs.find(t=>t.type==='page').webSocketDebuggerUrl)
    await once(socket,'open')
    const queue = new Map()
    let id = 0
    socket.onmessage = ({data}) => {
      const event = JSON.parse(data), job = queue.get(event.id)
      if (job) {
        queue.delete(event.id)
        if (event.error) job.reject(new Error(event.error.message))
        else job.resolve(event.result)
      } else if (event.method === 'Runtime.exceptionThrown') exceptions.push(event.params.exceptionDetails.text)
      else if (event.method === 'Runtime.consoleAPICalled' && event.params.type === 'error') errors.push('console.error')
      else if (event.method === 'Log.entryAdded' && event.params.entry.level === 'error') errors.push(event.params.entry.text)
    }
    const call = (method,params={}) => new Promise((resolve,reject) => {
      queue.set(++id,{resolve,reject})
      socket.send(JSON.stringify({id,method,params}))
    })
    socket.onclose=()=>{ for(const job of queue.values()) job.reject(new Error('Chrome disconnected')) }
    await call('Runtime.enable')
    await call('Log.enable')
    await call('Page.enable')
    await call('Emulation.setDeviceMetricsOverride',{width:1440,height:960,deviceScaleFactor:1,mobile:false})
    const evaluate = async (fn,arg) => {
      const result = await call('Runtime.evaluate',{expression:'('+fn.toString()+')('+JSON.stringify(arg)+')',
        awaitPromise:true,returnByValue:true,userGesture:true})
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Page evaluation failed')
      return result.result.value
    }
    let x=0,y=0,pressed=false
    return {
      driver:'CDP',version:(await call('Browser.getVersion')).product,errors,exceptions,evaluate,close,
      goto:async url=>{
        await call('Page.navigate',{url})
        for (let i=0;i<100;i++) {
          await wait(50)
          if (await evaluate(()=>location.protocol==='http:' && document.readyState==='complete')) return
        }
        throw new Error('Timed out loading the test page')
      },
      key:async code=>{
        const key = ({Space:' ',Period:'.',Comma:','})[code] || code.slice(-1).toLowerCase()
        for (const type of ['keyDown','keyUp']) await call('Input.dispatchKeyEvent',{type,key,code})
      },
      move:async (a,b)=>{
        x=a;y=b
        await call('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:pressed?'left':'none',buttons:pressed?1:0})
      },
      mouse:async down=>{
        pressed=down
        await call('Input.dispatchMouseEvent',{type:down?'mousePressed':'mouseReleased',x,y,button:'left',buttons:down?1:0,clickCount:1})
      },
      screenshot:async()=>Buffer.from((await call('Page.captureScreenshot',{format:'png'})).data,'base64')
    }
  } catch (err) { await close(); throw err }
}
