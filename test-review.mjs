// Test the deployed HTTP handlers against a local, conditional in-memory blob
// provider. No Vercel credentials, deployed endpoint or email service are used.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {reviewConfig} from './shared/review.js'

const records=new Map()
const writes=[]
let simulateCompression=false
let outbound=0
let time=Date.UTC(2026,11,18,14,30)
Date.now=()=>time
const advance=s=>{time+=1000*s}
globalThis.fetch=async()=>{outbound++;throw Error('Network disabled for tests')}
class Conflict extends Error{}
globalThis.fakeStorage={
 BlobPreconditionFailedError:Conflict,
 async get(path,opts){
  assert.equal(opts.access,'private')
  const row=records.get(path)
  // A transformed representation can carry a validator that the write API rejects.
  if(simulateCompression && row && Buffer.byteLength(row.data)>1024 &&
     opts.headers?.['Accept-Encoding']!=='identity')
   return {statusCode:200,stream:row.data,blob:{etag:'W/"'+row.etag+'"'}}
  return row?{statusCode:200,stream:row.data,blob:{etag:row.etag}}:null
 },
 async put(path,data,opts){
  assert.equal(opts.access,'private')
  if((!opts.allowOverwrite&&records.has(path))||(opts.ifMatch&&opts.ifMatch!==records.get(path)?.etag))throw new Conflict()
  writes.push(path)
  records.set(path,{data,etag:randomUUID()})
 },
 async del(path,opts){
  assert.ok(opts.ifMatch && opts.ifMatch===records.get(path)?.etag)
  records.delete(path)
 }
}
registerHooks({resolve(name,context,next){
 if(name==='@vercel/blob')return {url:'data:text/javascript,export const {get,put,del,BlobPreconditionFailedError,list}=globalThis.fakeStorage',shortCircuit:true}
 return next(name,context)
}})
const password=randomBytes(24).toString('base64url')
const verifier=createHash('sha256').update(password).digest('hex')
Object.assign(process.env,{VERCEL_ENV:'production',VERCEL:'1',RESEND_API_KEY:'re_test',BLOB_READ_WRITE_TOKEN:'mock-storage-only',PGEX_APP_REVIEW_SHA256:verifier})
const {email,id}=reviewConfig()
const {default:garage}=await import('./api/garage.js')
const {default:inquiry}=await import('./api/inquiry.js')
const {default:inbox}=await import('./api/review.js')
const host='programenvusxenos.com'
const credentials={email,password}
const start={action:'start',mode:'login',email}
const history={action:'history',account:email,cursor:null}
const payload={account:email,email:'different@example.test',vehicle:'Car 1',date:'',service:'Diagnostika',name:'Fictional Customer',phone:'000000000',description:'Test content must stay out of storage'}
async function call(handler,body,cookie='',headers={}){
 const req={method:body===undefined?'GET':'POST',body,headers:{cookie,host,origin:'https://'+host,'x-vercel-forwarded-for':'203.0.113.8',
  'content-type':handler===inbox?'application/x-www-form-urlencoded':'application/json',...headers}}
 const res={headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v},status(s){this.statusCode=s;return this},
  json(d){this.data=d},send(d){this.data=d}}
 await handler(req,res)
 assert.match(res.headers['cache-control'],/no-store/)
 return {status:res.statusCode,data:res.data,cookie:res.headers['set-cookie']?.split(';')[0]}
}
async function currentCode(type='Sign in'){
 const r=await call(inbox,new URLSearchParams(credentials).toString())
 assert.equal(r.status,200)
 const digits=r.data.match(new RegExp('<b>'+type+'</b><output>([0-9]{6})</output>'))?.[1]
 assert.ok(digits,'expected fresh code')
 return digits
}
async function login(){
 const c=await call(garage,start)
 assert.equal(c.status,200)
 assert.equal(c.data.code,undefined)
 const code=await currentCode()
 const proof={action:'verify',requestId:c.data.requestId,code}
 const accepted=await call(garage,proof)
 assert.equal(accepted.status,200)
 assert.ok(accepted.cookie?.startsWith('__Host-pgex-garage=review.'))
 assert.equal((await call(garage,proof)).status,400)
 assert.ok(!(await call(inbox,credentials)).data.includes('<output>'))
 return accepted
}
test('Off by default, disabled outside production and on invalid setup',async()=>{
 for(const bad of ['', 'bad', 'x'.repeat(64)]){
  process.env.PGEX_APP_REVIEW_SHA256=bad
  assert.equal((await call(inbox)).status,404)
  assert.equal((await call(garage,start)).status,401)
  assert.equal((await call(inquiry,payload)).status,401)
 }
 process.env.PGEX_APP_REVIEW_SHA256=verifier
 process.env.VERCEL_ENV='preview'
 assert.equal((await call(inbox)).status,404)
 assert.equal((await call(garage,start)).status,403)
 process.env.VERCEL_ENV='production'
 assert.equal(records.size,0)
})
test('Inbox has no codes on GET, rejects wrong credentials, wrong origin, wrong host and missing trusted address',async()=>{
 assert.ok((await call(inbox)).data.includes('name="password"'))
 assert.equal((await call(inbox,credentials,'',{origin:'https://elsewhere.test'})).status,403)
 assert.equal((await call(inbox,credentials,'',{host:'elsewhere.test'})).status,404)
 assert.equal((await call(inbox,credentials,'',{'x-vercel-forwarded-for':undefined})).status,429)
 assert.equal((await call(inbox,{...credentials,password:randomBytes(24).toString('base64url')})).status,403)
 assert.equal((await call(inbox,{...credentials,email:'ordinary@example.test'})).status,403)
 assert.equal((await call(garage,{...start,email:'other@review.invalid'})).status,400)
 assert.ok((await call(inbox,credentials)).data.includes('No active code'))
})
test('Repeated sign-in and expiry, one car, one job, verified follow, logout',async()=>{
 const pending=await call(garage,JSON.stringify(start))
 assert.equal(pending.status,200)
 const stale={action:'verify',requestId:pending.data.requestId,code:await currentCode()}
 assert.equal((await call(garage,start)).status,429)
 advance(601)
 assert.equal((await call(garage,stale)).status,400)
 assert.ok((await call(inbox,credentials)).data.includes('No active code'))
 const first=await login()
 const car=(await call(garage,history,first.cookie)).data.items[0]
 assert.equal(car.vehicle,'Škoda Octavia · DEMO')
 assert.equal(car.stage,'working')
 assert.ok(car.appointment<time)
 const follow={action:'follow',account:email,ids:[car.id,randomUUID()]}
 assert.deepEqual((await call(garage,follow,first.cookie)).data.updates.map(u=>u.id),[car.id])
 assert.equal((await call(garage,undefined,first.cookie)).data.user.email,email)
 assert.equal((await call(garage,history)).status,401)
 assert.equal((await call(garage,{...history,account:'someone@example.test'},first.cookie)).status,401)
 assert.equal((await call(garage,{action:'logout'},first.cookie)).status,200)
 assert.equal((await call(garage,history,first.cookie)).status,401)
 advance(61)
 const again=await login()
 assert.deepEqual((await call(garage,history,again.cookie)).data.items,[car])
})
test('Review invoice and notification preference stay isolated to the sample account and session',async()=>{
 advance(3601)
 const first=await login()
 const auth={account:email,profileId:first.data.profileId}
 const list={...auth,action:'invoices',cursor:null}
 const {items,next}=(await call(garage,list,first.cookie)).data
 assert.equal(next,null)
 assert.equal(items.length,1)
 const [demo]=items
 assert.equal(demo.code,'DEMO-001')
 assert.equal(demo.total,85000)
 assert.equal(demo.paid,demo.total)
 assert.equal(demo.balance,0)
 assert.equal(demo.deducted,0)
 assert.equal(demo.method,'Hotově')
 assert.equal(demo.vehicle,'Škoda Octavia · DEMO')
 assert.deepEqual((await call(garage,{...list,cursor:'1'},first.cookie)).data.items,[])
 const file={...auth,action:'invoicePdf',document:demo.document}
 const sample=(await call(garage,file,first.cookie)).data
 assert.equal(sample.document,demo.document)
 const bytes=Buffer.from(sample.pdf,'base64')
 assert.ok(bytes.length>1000&&sample.pdf.length<1200000)
 assert.equal(bytes.subarray(0,5).toString(),'%PDF-')
 assert.equal((await call(garage,{...file,document:randomUUID()},first.cookie)).status,404)
 const state={...auth,action:'notifications',mode:'state'}
 for(const input of [list,file,state]){
  assert.equal((await call(garage,input)).status,401)
  assert.equal((await call(garage,{...input,profileId:randomUUID()},first.cookie)).status,401)
  assert.equal((await call(garage,{...input,account:'guest@example.test'},first.cookie)).status,401)
 }
 const token=randomBytes(32).toString('hex')
 const toggle=async(mode,extra={})=>call(garage,{...state,mode,...extra},first.cookie)
 assert.deepEqual((await toggle('state')).data,{ok:true,available:true,enabled:false})
 assert.equal((await toggle('enable')).status,400)
 assert.equal((await toggle('refresh',{token})).data.enabled,false)
 assert.equal((await toggle('enable',{token})).data.enabled,true)
 assert.equal((await toggle('refresh',{token})).data.enabled,true)
 assert.equal((await toggle('state')).data.enabled,true)
 assert.ok(!JSON.stringify([...records.values()]).includes(token))
 advance(61)
 const second=await login()
 assert.equal((await call(garage,state,second.cookie)).data.enabled,false)
 assert.equal((await call(garage,file,second.cookie)).data.document,demo.document)
 assert.equal((await toggle('disable')).data.enabled,false)
 assert.equal((await toggle('state')).data.enabled,false)
 await call(garage,{action:'logout'},first.cookie)
 assert.equal((await call(garage,file,first.cookie)).status,401)
 assert.equal((await toggle('state')).status,401)
 assert.ok(writes.every(path=>path.startsWith('moje-garaz/review/v1/'+id+'/')&&!path.includes('/push-')))
 assert.equal(outbound,0)
})
test('Test submissions never go to live email, workshop, or receipt delivery. Retries are deduplicated',async()=>{
 advance(61)
 const {cookie}=await login()
 assert.equal((await call(inquiry,payload)).status,401)
 assert.equal((await call(inquiry,{...payload,account:'other@example.test'},cookie)).status,401)
 const {account,...guest}=payload
 assert.equal((await call(inquiry,{...guest,email})).status,400)
 assert.equal((await call(inquiry,guest,cookie)).status,401)
 assert.equal((await call(inquiry,{...payload,phone:'bad'},cookie)).status,400)
 const results=await Promise.all([call(inquiry,payload,cookie),call(inquiry,payload,cookie)])
 assert.deepEqual(results.map(r=>r.status),[200,200])
 assert.equal(results[0].data.tracking,results[1].data.tracking)
 assert.equal((await call(garage,history,cookie)).data.items.length,2)
 const blobs=JSON.stringify([...records.values()])
 for(const text of [password,payload.name,payload.description,payload.phone,payload.email])assert.ok(!blobs.includes(text))
 assert.ok(writes.every(path=>path.startsWith('moje-garaz/review/v1/'+id+'/')))
 assert.equal(outbound,0)
})
test('Account deletion uses a fresh code, clears all sessions and the new account only has a fresh demo',async()=>{
 advance(3601)
 const first=await login()
 const original=(await call(garage,history,first.cookie)).data.items.at(-1)
 const firstAuth={account:email,profileId:first.data.profileId}
 const oldDoc=(await call(garage,{...firstAuth,action:'invoices'},first.cookie)).data.items[0].document
 await call(garage,{...firstAuth,action:'notifications',mode:'enable',token:randomBytes(32).toString('hex')},first.cookie)
 advance(61)
 const {cookie}=await login()
 const begin=await call(garage,{action:'deleteStart',account:email},cookie)
 const proof={action:'deleteConfirm',account:email,code:await currentCode('Delete this test account'),requestId:begin.data.requestId}
 assert.equal((await call(garage,proof,first.cookie)).status,400)
 assert.equal((await call(garage,proof,cookie)).data.deleted,true)
 assert.equal((await call(garage,history,first.cookie)).status,401)
 assert.equal((await call(garage,history,cookie)).status,401)
 assert.ok((await call(inbox,credentials)).data.includes('No active code'))
 advance(61)
 const after=await login()
 assert.notEqual(after.data.profileId,first.data.profileId)
 const items=(await call(garage,history,after.cookie)).data.items
 assert.equal(items.length,1)
 assert.notEqual(items[0].id,original.id)
 const fresh={account:email,profileId:after.data.profileId}
 assert.equal((await call(garage,{...fresh,action:'invoicePdf',document:oldDoc},after.cookie)).status,404)
 assert.equal((await call(garage,{...fresh,action:'notifications',mode:'state'},after.cookie)).data.enabled,false)
})
test('Turning the test environment off or rotating credentials cuts access even with a valid test session',async()=>{
 advance(3601)
 const {cookie}=await login()
 for(const change of ['',createHash('sha256').update('rotated').digest('hex')]){
  process.env.PGEX_APP_REVIEW_SHA256=change
  assert.equal((await call(inquiry,payload,cookie)).status,401)
  assert.equal((await call(garage,history,cookie)).status,401)
  assert.equal((await call(garage,undefined,cookie)).data.user,null)
 }
 process.env.PGEX_APP_REVIEW_SHA256=verifier
 assert.equal(outbound,0)
})
test('Inbox attempts are rate limited even across repeated invalid credentials',async()=>{
 advance(3601)
 for(let i=0;i<30;i++)assert.equal((await call(inbox,{})).status,403)
 assert.equal((await call(inbox,credentials)).status,429)
 advance(3601)
 assert.equal((await call(inbox,credentials)).status,200)
 assert.ok(writes.every(path=>path.startsWith('moje-garaz/review/v1/')))
 assert.equal(outbound,0)
})

// Optional release check: use the actual packaged web UI, with only the native
// networking bridge substituted by the same isolated request handlers above.
if(process.env.REVIEW_UI_HTML) test('Packaged iPhone UI: new code, sign-in, example and documents, submission, logout, restore',async()=>{
 const {readFileSync}=await import('node:fs')
 const {createRequire}=await import('node:module')
 const {JSDOM}=createRequire(process.env.REVIEW_UI_PACKAGE)('jsdom')
 const ui=readFileSync(process.env.REVIEW_UI_HTML,'utf8')
 let cookie='',pending=[],errors=[],pdfs=0
 advance(3601)
 async function deliver(w,{route,body,id}){
  if(route==='clearAlerts'&&!id)return
  if(route==='device'){
   assert.ok(['opened','token'].includes(body.mode))
   w.garageReply(id,200,{ok:true,...(body.mode==='token'?{token:randomBytes(32).toString('hex')}:{})})
   return
  }
  assert.ok(['garage','inquiry'].includes(route))
  const response=await call(route==='garage'?garage:inquiry,body??undefined,cookie)
  if(response.cookie)cookie=response.cookie
  if(body?.action==='invoicePdf'){
   assert.equal(response.data.document,body.document)
   assert.ok(response.data.pdf.startsWith('JVBERi0'))
   pdfs++
   w.garageReply(id,200,{ok:true})
   return
  }
  w.garageReply(id,response.status,response.data)
 }
 const dom=new JSDOM(ui,{url:'https://test.invalid/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
  w.TextEncoder=TextEncoder;w.scrollTo=()=>{};w.pgexNativeAlerts=true
  w.webkit={messageHandlers:{garage:{postMessage:raw=>{
   pending.push(Promise.resolve().then(()=>deliver(w,JSON.parse(raw))).catch(e=>errors.push(e)))
  }}}}
 }})
 const {window:w}=dom,d=w.document
 const visible=text=>d.querySelector('#root').textContent.includes(text)
 const wait=async test=>{
  for(let i=0;i<80;i++){
   await new Promise(resolve=>setTimeout(resolve,16))
   await Promise.all(pending.splice(0))
   if(errors.length)throw errors.shift()
   if(test())return
  }
  assert.fail('Timed out waiting for '+test.toString())
 }
 const tap=async text=>{
  const button=()=>Array.from(d.querySelectorAll('button')).find(b=>!b.disabled&&(b.textContent.trim()===text||b.getAttribute('aria-label')===text))
  await wait(button);button().click()
 }
 const field=async(name,value)=>{
  await wait(()=>d.querySelector('[name="'+name+'"]'))
  const el=d.querySelector('[name="'+name+'"]')
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value)
  for(const event of ['input','change'])el.dispatchEvent(new w.Event(event,{bubbles:true}))
  await wait(()=>el.value===value)
 }
 const signIn=async()=>{
  await field('email',email)
  await tap('Poslat ověřovací kód')
  await wait(()=>d.querySelector('[name="code"]'))
  await field('code',await currentCode())
  await tap('Otevřít garáž')
  await wait(()=>visible('Škoda Octavia · DEMO'))
 }
 try{
  await signIn()
  await tap('Historie');await wait(()=>visible('Probíhá oprava'))
  await tap('Dokumenty');await wait(()=>visible('Souhrn poptávky'))
  await tap('Moje faktury')
  await wait(()=>visible('DEMO-001')&&visible('Uhrazeno'))
  await tap('Otevřít PDF');await wait(()=>pdfs===1)
  await tap('Zpět');await wait(()=>visible('Souhrn poptávky'))
  d.querySelector('button.item').click()
  await wait(()=>visible('Potvrzený termín')&&visible('Sdílet souhrn'))
  await tap('Zpět');await tap('Poptat servis')
  await field('description','Fictional test only');await field('name','App Review');await field('phone','000000000')
  await field('service','Výměna oleje')
  await tap('Zkontrolovat poptávku');await tap('Odeslat do servisu')
  await wait(()=>visible('Poptávka odeslána'))
  await tap('Zobrazit poptávky');await wait(()=>visible('Výměna oleje'))
  await tap('Můj účet');await tap('Zapnout oznámení')
  await tap('Vypnout oznámení');await wait(()=>visible('Zapnout oznámení'))
  await tap('Odhlásit se')
  await wait(()=>visible('Přihlášení'));assert.equal(w.localStorage.length,0)
  advance(601)
  await signIn()
  await tap('Historie');await wait(()=>visible('Výměna oleje')&&visible('Probíhá oprava'))
  assert.equal(outbound,0)
 }finally{w.close()}
})

// Workspaces use the review-only backend. No live inbox, session or profile is used.
async function workspace(){
 const issued=await call(inbox,new URLSearchParams({...credentials,action:'workspace'}).toString())
 assert.equal(issued.status,200)
 const address=issued.data.match(/<code>([^<]+)<\/code>/)?.[1]
 assert.ok(address?.endsWith('@sync.review.invalid'))
 assert.ok(!issued.data.includes(password))
 assert.ok(issued.data.includes('value="'+address+'"'))
 assert.ok(!issued.data.includes('Create test address'))
 return address
}
async function workspaceCode(address,purpose='Sign in'){
 const message=await call(inbox,{email:address,password})
 assert.equal(message.status,200)
 const digits=message.data.match(new RegExp('<b>'+purpose+'</b><output>([0-9]{6})</output>'))?.[1]
 assert.ok(digits)
 return digits
}
async function workspaceLogin(address){
 const pending=await call(garage,{...start,email:address})
 assert.equal(pending.status,200)
 const code=await workspaceCode(address)
 const signed=await call(garage,{action:'verify',requestId:pending.data.requestId,code})
 assert.equal(signed.status,200)
 assert.ok(signed.cookie?.startsWith('__Host-pgex-garage=review.'))
 return signed
}
test('Only the authenticated review inbox can create separate sync test addresses',async()=>{
 advance(3601)
 const base=writes.length
 assert.equal((await call(inbox,{action:'workspace',email,password:'x'})).status,403)
 const one=await workspace(),two=await workspace()
 assert.notEqual(one,two)
 assert.ok(!(await call(inbox,credentials)).data.includes(one))
 assert.equal((await call(inbox,{action:'workspace',email:one,password})).status,403)
 const invalid='f'.repeat(64)+'@sync.review.invalid'
 assert.equal((await call(garage,{...start,email:invalid})).status,400)
 assert.equal((await call(inbox,{email:invalid,password})).status,403)
 const main=await login()
 assert.equal((await call(garage,{action:'sync',account:email,profileId:main.data.profileId},main.cookie)).status,403)
 const a=await workspaceLogin(one),b=await workspaceLogin(two)
 const read={action:'sync',account:one,profileId:a.data.profileId}
 const snapshot={cars:[{name:'Review test',year:'2021',km:'1701'}],drafts:[],reminders:[],removed:[]}
 assert.equal((await call(garage,{...read,revision:0,snapshot},a.cookie)).data.revision,1)
 for(const other of [main,b]){
  assert.equal((await call(garage,read,other.cookie)).status,401)
  assert.equal((await call(garage,{...read,revision:1,snapshot},other.cookie)).status,401)
 }
 const other={action:'sync',account:two,profileId:b.data.profileId}
 assert.equal((await call(garage,other,b.cookie)).data.snapshot.cars.length,0)
 assert.equal((await call(garage,{...read,profileId:b.data.profileId},a.cookie)).status,401)
 assert.equal((await call(inquiry,{...payload,account:one},b.cookie)).status,401)
 assert.equal((await call(inquiry,{...payload,account:one},a.cookie)).status,200)
 assert.equal((await call(inquiry,JSON.stringify({...payload,account:undefined,email:one}))).status,400)
 const c=await call(garage,{action:'deleteStart',account:one},a.cookie)
 assert.equal(c.status,200)
 assert.ok(!(await call(inbox,{email:two,password})).data.includes('<output>'))
 const code=await workspaceCode(one,'Delete this test account')
 assert.equal((await call(garage,{action:'deleteConfirm',requestId:c.data.requestId,account:one,code},a.cookie)).data.deleted,true)
 assert.equal((await call(garage,read,a.cookie)).status,401)
 assert.equal((await call(garage,other,b.cookie)).status,200)
 assert.ok(writes.slice(base).every(path=>path.startsWith('moje-garaz/review/v1/'+id+'/')))
 assert.equal(outbound,0)
})
test('Sync reviewer can sign in on two clients and clean up without changing the shared sample',async()=>{
 advance(3601)
 const address=await workspace()
 const a=await workspaceLogin(address)
 advance(61)
 const b=await workspaceLogin(address)
 assert.notEqual(a.cookie,b.cookie)
 assert.equal(a.data.profileId,b.data.profileId)
 const read={action:'sync',account:address,profileId:a.data.profileId}
 const snapshot=(await call(garage,read,a.cookie)).data.snapshot
 snapshot.cars.push({name:'Test',km:'100',year:'2024'})
 assert.equal((await call(garage,{...read,revision:0,snapshot},a.cookie)).status,200)
 const data=(await call(garage,read,b.cookie)).data
 assert.deepEqual(data.snapshot,snapshot)
 data.snapshot.cars[0].km='101'
 assert.equal((await call(garage,{...read,revision:data.revision,snapshot:data.snapshot},b.cookie)).data.revision,2)
 const stale=await call(garage,{...read,revision:1,snapshot},a.cookie)
 assert.ok(stale.data.conflict)
 assert.equal(stale.data.snapshot.cars[0].km,'101')
 snapshot.cars=[]
 assert.equal((await call(garage,{...read,revision:2,snapshot},b.cookie)).status,200)
 assert.equal((await call(garage,read,a.cookie)).data.snapshot.cars.length,0)
 process.env.PGEX_APP_REVIEW_SHA256=''
 try {
  assert.equal((await call(garage,read,a.cookie)).status,401)
  assert.equal((await call(inquiry,{...payload,account:address},b.cookie)).status,401)
 } finally {process.env.PGEX_APP_REVIEW_SHA256=verifier}
 assert.equal(outbound,0)
})

test('Large review profiles retain conditional writes and can be removed with two active sessions',async()=>{
 advance(3601)
 const address=await workspace()
 const a=await workspaceLogin(address)
 advance(61)
 const b=await workspaceLogin(address)
 const read={action:'sync',account:address,profileId:a.data.profileId}
 const empty=(await call(garage,read,a.cookie)).data.snapshot
 const cars=Array.from({length:15},(_,i)=>({name:'SYNC TEST '+i,year:'2023',km:'1000'}))
 const profile='moje-garaz/review/v1/'+id+'/accounts/'+a.cookie.split('review.')[1].split('.')[0]+'.json'
 simulateCompression=true
 try {
  const write={...read,revision:0,snapshot:{...empty,cars}}
  assert.equal((await call(garage,write,a.cookie)).data.revision,1)
  assert.ok(Buffer.byteLength(records.get(profile).data)>1024)
  assert.deepEqual((await call(garage,read,b.cookie)).data.snapshot.cars,cars)
  assert.equal((await call(garage,write,b.cookie)).data.conflict,true)
  assert.equal((await call(garage,{...read,revision:1,snapshot:empty},b.cookie)).data.revision,2)
  assert.deepEqual((await call(garage,read,a.cookie)).data.snapshot,empty)
  const pending=await call(garage,{action:'deleteStart',account:address},a.cookie)
  assert.equal(pending.status,200)
  const code=await workspaceCode(address,'Delete this test account')
  const confirm={action:'deleteConfirm',account:address,requestId:pending.data.requestId,code}
  assert.equal((await call(garage,confirm,a.cookie)).data.deleted,true)
  assert.equal(records.has(profile),false)
  for(const s of [a,b])assert.equal((await call(garage,read,s.cookie)).status,401)
 }finally{simulateCompression=false}
 assert.equal(outbound,0)
})

if(process.env.REVIEW_UI_HTML && process.env.REVIEW_SYNC_UI==='1') test('Two packaged iPhone interfaces, review login, offline conflict, lost receipt and cleanup',async()=>{
 const {readFileSync}=await import('node:fs')
 const {createRequire}=await import('node:module')
 const {JSDOM,VirtualConsole}=createRequire(process.env.REVIEW_UI_PACKAGE)('jsdom')
 const ui=readFileSync(process.env.REVIEW_UI_HTML,'utf8')
 const errors=[],windows=[]
 advance(3601)
 const address=await workspace()
 let conflicts=0,submissions=0,commits=0
 const sleep=ms=>new Promise(r=>setTimeout(r,ms))
 async function until(fn,what){
  for(let n=0;n<200;n++){
   if(errors.length)throw errors.shift()
   if(fn())return
   await sleep(20)
  }
  assert.fail('Timed out: '+what)
 }
 async function client(){
  const state={disconnect:false,loseReceipt:false,blockWrite:false,waiting:false}
  let cookie=''
  async function send(w,{route,id,body}){
   if(route==='clearAlerts'&&!id){state.cleared=true;return}
   if(route==='device'){
    if(id)w.garageReply(id,200,{ok:true})
    return
   }
   if(route==='inquiry')submissions++
   assert.equal(route,'garage')
   if(state.disconnect){w.garageReply(id,0,{});return}
   const writing=body?.action==='sync'&&body.snapshot
   if(writing&&state.blockWrite){
    state.waiting=true
    await until(()=>!state.blockWrite,'release first client')
    state.waiting=false
   }
   const response=await call(garage,body??undefined,cookie)
   if(response.cookie)cookie=response.cookie
   if(response.data?.conflict)conflicts++
   else if(writing&&response.status===200){
    commits++
    if(state.loseReceipt){state.loseReceipt=false;w.garageReply(id,0,{});return}
   }
   w.garageReply(id,response.status,response.data)
  }
  const vc=new VirtualConsole()
  vc.on('jsdomError',e=>errors.push(e))
  const {window:w}=new JSDOM(ui,{url:'https://test.invalid/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc,beforeParse(w){
   w.TextEncoder=TextEncoder;w.scrollTo=()=>{};w.pgexNativeAlerts=true
   w.webkit={messageHandlers:{garage:{postMessage:msg=>Promise.resolve().then(()=>send(w,JSON.parse(msg))).catch(e=>errors.push(e))}}}
  }})
  windows.push(w)
  const d=w.document
  const get=()=>JSON.parse(w.localStorage.getItem('pgex-garage-v1/'+address))
  const visible=s=>d.body.textContent.includes(s)
  const show=s=>until(()=>visible(s),s)
  const tap=async label=>{
   const find=()=>[...d.querySelectorAll('button')].find(b=>!b.disabled&&(b.getAttribute('aria-label')||b.textContent.trim())===label)
   await until(find,label);find().click();await sleep(35)
  }
  const field=async(name,value)=>{
   const el=()=>d.querySelector('[name="'+name+'"]')
   await until(el,name)
   const f=el()
   Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f),'value').set.call(f,value)
   for(const event of ['input','change'])f.dispatchEvent(new w.Event(event,{bubbles:true}))
   await sleep(25)
   assert.ok(f.value===value,'form input retained')
  }
  await field('email',address);await tap('Poslat ověřovací kód')
  await until(()=>d.querySelector('[name="code"]'),'code field')
  await field('code',await workspaceCode(address));await tap('Otevřít garáž')
  await show('Škoda Octavia · DEMO')
  await tap('Můj účet');await show('Synchronizace garáže')
  assert.ok(!get()?.cloud?.on)
  await tap('Zapnout synchronizaci');await show('Synchronizováno v')
  await tap('Zpět')
  return {state,show,get,tap,field,close(){w.close()},online(){state.disconnect=false;w.dispatchEvent(new w.Event('online'))}}
 }
 try{
  let a=await client()
  await a.tap('Přidat vůz');await a.field('car','SYNC TEST');await a.field('km','1000');await a.tap('Přidat do garáže')
  await until(()=>a.get().cloud.base.cars.some(c=>c.name==='SYNC TEST'),'first saved car')
  await a.tap('Poptat servis');await a.tap('Uložit koncept')
  await until(()=>a.get().cloud.base.drafts.length===1,'first saved draft')
  await a.tap('Zakázka')
  // An Apple reviewer may have just one device. Sign out of the disposable
  // profile and recover its data from the account in a completely fresh UI.
  await a.tap('Můj účet');await a.tap('Odhlásit se')
  await a.show('Přihlášení')
  assert.equal(a.get(),null);assert.equal(a.state.cleared,true)
  a.close()
  advance(61)
  a=await client()
  await a.tap('Škoda Octavia · DEMO');await a.tap('SYNC TEST')
  await a.show('1000 km');await a.show('Pokračovat v poptávce')
  assert.equal(a.get().drafts.length,1)
  advance(61)
  const b=await client()
  assert.equal(b.get().cloud.base.drafts.length,1)
  await b.tap('Škoda Octavia · DEMO');await b.tap('SYNC TEST')
  await b.show('1000 km')
  a.state.disconnect=true
  await a.tap('Upravit tachometr a rok výroby');await a.field('km','1234');await a.tap('Uložit údaje')
  await a.show('Synchronizace se nezdařila')
  const car=c=>c.cars.find(v=>v.name==='SYNC TEST')
  assert.equal(car(a.get()).km,'1234')
  assert.equal(car(a.get().cloud.base).km,'1000')
  await b.tap('Upravit tachometr a rok výroby');await b.field('year','2020');await b.tap('Uložit údaje')
  await until(()=>car(b.get().cloud.base)?.year==='2020','year saved on second device')
  a.online()
  await until(()=>car(a.get().cloud.base)?.year==='2020'&&car(a.get().cloud.base)?.km==='1234','reconnected and merged')
  await b.tap('Obnovit');await b.show('1234 km')
  // Hold one write until the other client has committed its own edit at the same revision.
  a.state.blockWrite=true
  await a.tap('Pokračovat v poptávce');await a.field('service','Diagnostika');await a.tap('Uložit koncept')
  await until(()=>a.state.waiting,'first client waiting')
  await b.tap('Pokračovat v poptávce');await b.field('service','Pneuservis');await b.tap('Uložit koncept')
  await until(()=>b.get().cloud.base.drafts[0]?.service==='Pneuservis','second change won race')
  a.state.blockWrite=false
  await until(()=>a.get().cloud.base.drafts.length===2,'preserve conflicting drafts')
  assert.ok(conflicts>0)
  await b.tap('Obnovit')
  await until(()=>b.get().cloud.base.drafts.length===2,'both drafts restored')
  for(const instance of [a,b]){
   assert.deepEqual(instance.get().drafts.map(d=>d.service).sort(),['Diagnostika','Pneuservis'])
   assert.equal(new Set(instance.get().drafts.map(d=>d.key)).size,2)
  }
  const before=commits
  b.state.loseReceipt=true
  await b.tap('Upravit tachometr a rok výroby');await b.field('km','1500');await b.tap('Uložit údaje')
  await b.show('Synchronizace se nezdařila')
  assert.equal(commits,before+1)
  b.online()
  await until(()=>car(b.get().cloud.base)?.km==='1500','confirmed after lost acknowledgement')
  assert.equal(commits,before+1)
  await a.tap('Obnovit');await a.show('1500 km')
  assert.equal(a.get().drafts.length,2)
  await b.tap('SYNC TEST');await b.tap('Odebrat SYNC TEST');await b.tap('Odebrat z garáže')
  await until(()=>b.get().cloud.base.drafts.length===0,'draft cleanup')
  await a.tap('Obnovit')
  await until(()=>!car(a.get())&&!a.get().drafts.length,'deletion reached first screen')
  assert.equal(a.get().cars.length,1)
  assert.equal(a.get().cars[0].name,'Škoda Octavia · DEMO')
  assert.equal(outbound,0);assert.equal(submissions,0);assert.equal(errors.length,0)
 }finally{windows.forEach(w=>w.close())}
})
