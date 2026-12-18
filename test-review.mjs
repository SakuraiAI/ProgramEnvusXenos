// Test the deployed HTTP handlers against a local, conditional in-memory blob
// provider. No Vercel credentials, deployed endpoint or email service are used.
import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {reviewConfig} from './shared/review.js'

const records=new Map()
const writes=[]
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
 let cookie='',pending=[],errors=[]
 advance(3601)
 async function deliver(w,{route,body,id}){
  assert.ok(['garage','inquiry'].includes(route))
  const response=await call(route==='garage'?garage:inquiry,body??undefined,cookie)
  if(response.cookie)cookie=response.cookie
  w.garageReply(id,response.status,response.data)
 }
 const dom=new JSDOM(ui,{url:'https://test.invalid/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
  w.TextEncoder=TextEncoder;w.scrollTo=()=>{}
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
  d.querySelector('button.item').click()
  await wait(()=>visible('Potvrzený termín')&&visible('Sdílet souhrn'))
  await tap('Zpět');await tap('Poptat servis')
  await field('description','Fictional test only');await field('name','App Review');await field('phone','000000000')
  await field('service','Výměna oleje')
  await tap('Zkontrolovat poptávku');await tap('Odeslat do servisu')
  await wait(()=>visible('Poptávka odeslána'))
  await tap('Zobrazit poptávky');await wait(()=>visible('Výměna oleje'))
  await tap('Můj účet');await tap('Odhlásit se')
  await wait(()=>visible('Přihlášení'));assert.equal(w.localStorage.length,0)
  advance(601)
  await signIn()
  await tap('Historie');await wait(()=>visible('Výměna oleje')&&visible('Probíhá oprava'))
  assert.equal(outbound,0)
 }finally{w.close()}
})
