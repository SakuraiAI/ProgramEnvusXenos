import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {inbox,failure,resetInbox} from './scripts/inquiry-storage-fixture.mjs'
const {default:inquiry}=await import('./api/inquiry.js')
const email='driver@example.org'
const payload={name:'Zkouška',vehicle:'Test vehicle',phone:'000000000',description:'Servisní zkouška',email}
const headers={origin:'https://programenvusxenos.com','content-type':'application/json','x-vercel-forwarded-for':'203.0.113.7'}
async function call(t,mode,extra={}){
 resetInbox(mode)
 const messages=[]
 const previous=globalThis.fetch
 t.after(()=>{globalThis.fetch=previous})
 Object.assign(process.env,{VERCEL:'1',VERCEL_ENV:'production',RESEND_API_KEY:'re_fixture_only',...extra})
 globalThis.fetch=async (url,opt)=>{
  assert.equal(url,'https://api.resend.com/emails')
  const mail=JSON.parse(opt.body)
  messages.push(mail)
  return Response.json({id:randomUUID()})
 }
 const res={messages,setHeader(){},status(code){this.code=code;return this},json(data){this.body=data}}
 await inquiry({method:'POST',headers,body:payload},res)
 return res
}
test('An unavailable queue never returns success or sends a customer receipt',async t=>{
 const result=await call(t,'offline')
 assert.equal(result.code,503)
 assert.match(result.body.error,/nelze ověřit/)
 assert.equal(result.body.ok,undefined)
 assert.equal(result.body.queued,undefined)
 assert.equal(inbox.size,0)
 assert.equal(failure.writes,3)
 assert.equal(result.messages.length,1)
 assert(!result.messages[0].to.includes(email))
})
for(const [mode,count] of [['temporary',3],['lost',1]]){
 test('One queue row and one receipt after '+mode+' storage failure',async t=>{
  const result=await call(t,mode)
  assert.equal(result.code,200)
  assert.equal(result.body.confirmation,'accepted')
  assert.equal(result.body.queued,true)
  assert.equal(result.body.tracking,undefined)
  assert.equal(failure.writes,count)
  assert.equal(inbox.size,1)
  assert.equal(result.messages.length,2)
  assert.deepEqual(result.messages[1].to,[email])
  assert.match(result.messages[1].text,/fronty pro servis/)
 })
}
for(const env of ['preview','']){
 test('No workshop request outside production ('+(env||'not configured')+')',async t=>{
  const result=await call(t,'ok',{VERCEL_ENV:env})
  assert.equal(result.code,503)
  assert.equal(result.messages.length,0)
  assert.equal(inbox.size,0)
 })
}
