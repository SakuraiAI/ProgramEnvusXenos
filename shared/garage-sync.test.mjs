import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createGarageHandler} from './garage.js'
import {blankGarage,validGarage} from './garage-sync.js'

const email='a@example.test',vehicle='Škoda Octavia',host='programenvusxenos.com'
const example=()=>({
 cars:[{name:vehicle,km:'98123',year:'2018'}],
 reminders:[{key:'00000000-0000-4000-8000-000000000001',service:'Pneuservis',vehicle,date:'2034-05-01',when:Date.UTC(2034,3,17,7)}],
 drafts:[{key:'00000000-0000-4000-8000-000000000002',service:'',vehicle,date:'',details:null}],
 removed:[]
})
async function setup(){
 let timestamp=Date.UTC(2026,1,1),otp
 const rows=new Map(),store={
  async read(k){return structuredClone(rows.get(k))},
  async write(k,value,etag){
   if((rows.get(k)?.etag??null)!==etag)return false
   rows.set(k,{etag:String(+etag+1),value:structuredClone(value)})
   return true
  },
  async remove(k,etag){assert.equal(rows.get(k)?.etag,etag);rows.delete(k)}
 }
 const endpoint=createGarageHandler({secret:'sync-test-only'.repeat(4),store,now:()=>timestamp,
  sendCode:async(_,code)=>{otp=code},eraseHistory:async()=>{}})
 async function call(body,cookie,headers={}){
  const res={setHeader(k,v){if(k==='Set-Cookie')this.cookie=v.split(';')[0]},status(code){this.code=code;return this},json(obj){this.body=obj}}
  await endpoint({body,method:'POST',headers:{host,origin:'https://'+host,'content-type':'application/json','x-vercel-forwarded-for':'203.0.113.15',cookie,...headers}},res)
  return res
 }
 async function login(address,mode){
  timestamp+=65000
  const challenge=await call({action:'start',mode,email:address})
  const session=await call({action:'verify',requestId:challenge.body.requestId,code:otp})
  assert.equal(session.code,200)
  return {cookie:session.cookie,profileId:session.body.profileId}
 }
 const first=await login(email,'register'),read={action:'sync',account:email,profileId:first.profileId}
 const write={...read,revision:0,snapshot:example()}
 return {call,login,first,read,write,rows,code:()=>otp,expire:()=>{timestamp+=8*86400000}}
}
test('only the authenticated session for this account and profile may read or update',async()=>{
 const {call,login,first,read,write}=await setup()
 const other=await login('b@example.test','register')
 for(const body of [read,write]){
  assert.equal((await call(body)).code,401)
  assert.equal((await call(body,other.cookie)).code,401)
  assert.equal((await call({...body,profileId:other.profileId},first.cookie)).code,401)
  assert.equal((await call({...body,account:'b@example.test'},first.cookie)).code,401)
  assert.equal((await call(body,first.cookie,{origin:'https://invalid.test'})).code,403)
 }
 assert.deepEqual((await call(read,first.cookie)).body.snapshot,blankGarage())
})
test('concurrent writes never silently overwrite. Stale revision returns current, isolated snapshot',async()=>{
 const {call,login,first,read,write}=await setup()
 const second=await login(email,'login')
 const other=example()
 other.cars[0].km='99999'
 const res=await Promise.all([call(write,first.cookie),call({...write,snapshot:other},second.cookie)])
 assert.equal(res.filter(r=>r.body.conflict).length,1)
 const conflict=res.find(r=>r.body.conflict).body
 const fresh=await call(read,first.cookie)
 assert.deepEqual(fresh.body.snapshot,conflict.snapshot)
 assert.equal(fresh.body.revision,1)
 assert.deepEqual(Object.keys(fresh.body).sort(),['ok','profileId','revision','snapshot'])
 assert.equal((await call({...write,snapshot:blankGarage(),revision:1},second.cookie)).body.revision,2)
 assert.deepEqual((await call(read,first.cookie)).body.snapshot,blankGarage())
})
test('schema and byte limits do not allow account internals, invalid dates, alarm types or duplicate names',async()=>{
 const {call,first,read,write}=await setup()
 for(const alter of [
  v=>v.sessions=[],v=>v.cars.push({...v.cars[0],name:vehicle.toLowerCase()}),
  v=>v.cars[0].km='-1',v=>v.cars[0].year='2222',v=>v.cars[0].secret='secret',
  v=>v.drafts[0].description='unexpected',v=>v.drafts[0].details={token:'unexpected'},
  v=>v.drafts[0].vehicle='absent',v=>v.reminders[0].date='2034-02-31',
  v=>v.reminders[0].when=1.5,v=>v.reminders[0].service='custom',v=>v.reminders.push(v.reminders[0]),
  v=>v.removed=['secret'],v=>v.cars=Array(151).fill(null),v=>v.drafts=Array(21).fill(null)
 ]){
  const snapshot=example();alter(snapshot)
  assert.equal(validGarage(snapshot),false)
  assert.equal((await call({...write,snapshot},first.cookie)).code,422)
 }
 assert.equal((await call({...write,revision:-1},first.cookie)).code,400)
 assert.equal((await call({...write,token:'secret'},first.cookie)).code,400)
 assert.equal((await call({...read,payload:'x'.repeat(132000)},first.cookie)).code,413)
 assert.equal((await call({action:'history',padding:'x'.repeat(2050)},first.cookie)).code,413)
 assert.equal((await call(read,first.cookie)).body.revision,0)
})
test('explicitly included draft detail can exceed the old 2 KiB limit and is erased with the profile',async()=>{
 const {call,login,first,read,write,rows,code}=await setup()
 write.snapshot.drafts[0].details={name:'Test',description:'ž'.repeat(1500),phone:'',email:''}
 assert.equal((await call(write,first.cookie)).code,200)
 assert.deepEqual((await call(read,first.cookie)).body.snapshot,write.snapshot)
 const ticket=await call({action:'deleteStart',account:email},first.cookie)
 const deletion=await call({action:'deleteConfirm',requestId:ticket.body.requestId,code:code(),account:email},first.cookie)
 assert.equal(deletion.body.deleted,true)
 assert.equal((await call(read,first.cookie)).code,401)
 assert.ok(!JSON.stringify([...rows.values()]).includes('Octavia'))
 const next=await login(email,'register')
 assert.equal((await call(write,next.cookie)).code,401)
 assert.deepEqual((await call({...read,profileId:next.profileId},next.cookie)).body.snapshot,blankGarage())
})
test('expired or logged out sessions do not save queued edits',async()=>{
 const {call,first,write,login,expire}=await setup()
 await call({action:'logout'},first.cookie)
 assert.equal((await call(write,first.cookie)).code,401)
 const fresh=await login(email,'login')
 expire()
 assert.equal((await call(write,fresh.cookie)).code,401)
})
