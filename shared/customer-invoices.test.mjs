import test from 'node:test'
import {notification} from './apns.js'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {publishInvoice,invoicePage} from './customer-invoices.js'

const owner='a'.repeat(64)
const id=randomUUID()
const payment=(document,paid=false)=>({
 document,id,revision:paid?2:1,pdf:Buffer.from('%PDF-1.7 '+(paid?'settled':'due')).toString('base64'),
 invoice:{code:'TEST',type:'Konečná',area:'Autoservis',vehicle:'Test',issued:'2026-01-01',due:'2026-01-05',
  method:'Hotově',total:1000000,deducted:300000,paid:paid?700000:0,balance:paid?0:700000,paidOn:paid?'2026-01-03':'',nextService:null}
})
function fixture(){
 const blobs=new Map()
 const f={
  files:0,stall:false,lost:false,race:false,
  async get(path,opt){
   assert.equal(opt.access,'private');assert.equal(opt.useCache,false)
   const row=blobs.get(path)
   return row?{statusCode:200,blob:{etag:row.etag},stream:row.body}:null
  },
  async put(path,body,opt){
   assert.equal(opt.access,'private')
   const index=path.endsWith('/index.json')
   if(!index)f.files++
   if(index&&f.stall)throw Error('offline')
   const old=blobs.get(path)
   if(index&&f.race){
    f.race=false
    const next=JSON.parse(old.body)
    next.entries.other={invoice:{...payment(randomUUID()).invoice,code:'SECOND'}}
    blobs.set(path,{etag:randomUUID(),body:JSON.stringify(next)})
    throw Error('concurrent writer')
   }
   if(old&&(!opt.allowOverwrite||opt.ifMatch!==old.etag))throw Error('conflict')
   blobs.set(path,{body,etag:randomUUID()})
   if(index&&f.lost){f.lost=false;throw Error('response lost')}
  },
  async del(paths){for(const path of paths)blobs.delete(path)}
 }
 return f
}
test('interrupted index update resumes from the immutable paid PDF',async()=>{
 const store=fixture(),doc=randomUUID()
 assert.equal(await publishInvoice(store,owner,payment(doc)),200)
 store.stall=true
 await assert.rejects(publishInvoice(store,owner,payment(doc,true)))
 assert.equal((await invoicePage(store,owner,0)).items[0].balance,700000)
 store.stall=false
 assert.equal(await publishInvoice(store,owner,payment(doc,true)),200)
 assert.equal(store.files,2)
 const page=await invoicePage(store,owner,0)
 assert.equal(page.items.length,1);assert.equal(page.items[0].balance,0)
 assert.equal((await invoicePage(store,owner,0,doc)).pdf,payment(doc,true).pdf)
 assert.equal(await publishInvoice(store,owner,payment(doc)),409)
 assert.equal(await invoicePage(store,'b'.repeat(64),0,doc),null)
})
test('concurrent index change preserves another invoice and stages this PDF once',async()=>{
 const store=fixture(),doc=randomUUID()
 await publishInvoice(store,owner,payment(doc))
 store.race=true
 assert.equal(await publishInvoice(store,owner,payment(doc,true)),200)
 assert.equal(store.files,2)
 assert.deepEqual((await invoicePage(store,owner,0)).items.map(i=>i.code).sort(),['SECOND','TEST'])
})
test('lost confirmation and repeated upload never duplicate the invoice',async()=>{
 const store=fixture(),doc=randomUUID()
 store.lost=true
 assert.equal(await publishInvoice(store,owner,payment(doc)),200)
 assert.equal(await publishInvoice(store,owner,payment(doc)),200)
 assert.equal((await invoicePage(store,owner,0)).items.length,1)
 assert.equal(store.files,1)
})
test('larger index keeps the original validator for a conditional write',async()=>{
 const store=fixture(),doc=randomUUID()
 const get=store.get
 store.get=async(path,options)=>{
  const result=await get(path,options)
  if(result && path.endsWith('/index.json') && result.stream.length>1024 &&
     options.headers?.['accept-encoding']!=='identity'){
   result.blob.etag='W/"compressed-response"'
  }
  return result
 }
 for(const key of [doc,randomUUID(),randomUUID()]){
  assert.equal(await publishInvoice(store,owner,payment(key)),200)
 }
 assert.equal(await publishInvoice(store,owner,payment(doc,true)),200)
 const rows=(await invoicePage(store,owner,0)).items
 assert.equal(rows.length,3)
 assert.equal(rows.filter(row=>row.balance===0).length,1)
 assert.equal(rows.find(row=>row.document===doc).balance,0)
})

function device(){
 const seen=[]
 return {
  enabled:true,seen,
  async recipients(account){
   assert.equal(account,owner)
   return [{lease:'phone-1'}]
  },
  async deliver(account,event,leases){
   seen.push({account,event,leases})
   return []
  }
 }
}
test('handover thanks the customer once in the handover message, never when ready or cancelled',()=>{
 assert.equal(notification('ready').aps.alert.body,'Váš vůz je připraven k převzetí.')
 assert.equal(notification('handed').aps.alert.body,'Vůz byl předán. Děkujeme, že jste využili naše služby. Rádi vás zase uvidíme!')
 assert.doesNotMatch(notification('cancelled').aps.alert.body,/Děkujeme/)
 assert.equal(notification('unknown'),null)
})
test('only full payment produces a generic receipt, independent of job status and other invoices',async()=>{
 const store=fixture(),push=device()
 for(const [type,stage] of [['Zálohová','advancePaid'],['Konečná','invoicePaid'],['Běžná','invoicePaid']]){
  const doc=randomUUID(),due=payment(doc),paid=payment(doc,true)
  for(const row of [due,paid]){
   row.invoice.type=type
   if(type!=='Konečná'){row.invoice.deducted=0;row.invoice.total=700000}
   if(type==='Běžná')row.invoice.area='Pneuservis'
  }
  const count=push.seen.length
  assert.equal(await publishInvoice(store,owner,due,push),200)
  const part=structuredClone(paid)
  Object.assign(part.invoice,{paid:200000,balance:500000})
  assert.equal(await publishInvoice(store,owner,part,push),200)
  assert.equal(push.seen.length,count)
  paid.revision=3
  const send=()=>publishInvoice(store,owner,paid,push)
  assert.deepEqual(await Promise.all([send(),send()]),[200,200])
  assert.equal(await send(),200)
  assert.equal(await publishInvoice(store,owner,{...paid,revision:4},push),200)
  assert.equal(push.seen.length,count+1)
  const msg=push.seen.at(-1)
  assert.equal(msg.account,owner)
  assert.deepEqual(msg.leases,['phone-1'])
  assert.equal(msg.event.stage,stage)
  assert.notEqual(msg.event.id,id)
  assert.deepEqual(Object.keys(msg.event).sort(),['id','stage'])
  assert.match(notification(stage).aps.alert.body,/Děkujeme/)
  assert.doesNotMatch(JSON.stringify(notification(stage)),/TEST|Kč|\d/)
  assert.equal((await invoicePage(store,owner,0)).items.some(row=>Object.hasOwn(row,'receipt')),false)
 }
 assert.equal(new Set(push.seen.map(x=>x.event.id)).size,3)
})
test('missing index confirmation recovers once, even if the PDF was already stored',async()=>{
 const store=fixture(),doc=randomUUID(),push=device()
 await publishInvoice(store,owner,payment(doc),push)
 const send=()=>publishInvoice(store,owner,payment(doc,true),push)
 store.stall=true
 await assert.rejects(send())
 assert.equal(push.seen.length,0)
 store.stall=false; store.lost=true
 assert.equal(await send(),200)
 assert.equal(await send(),200)
 assert.equal(push.seen.length,1)
 assert.equal((await invoicePage(store,owner,0)).items[0].balance,0)
})
test('no alert after opt-out, revocation, resharing, or a full deduction without a new payment',async()=>{
 const store=fixture(),push=device(),doc=randomUUID(),other=randomUUID()
 const paid=payment(doc,true)
 push.enabled=false
 await publishInvoice(store,owner,paid,push)
 push.enabled=true
 await publishInvoice(store,owner,{id,document:doc,revision:3,pdf:null,invoice:null},push)
 await publishInvoice(store,owner,{...paid,revision:4},push)
 const covered=payment(other)
 Object.assign(covered.invoice,{balance:0,deducted:covered.invoice.total})
 await publishInvoice(store,owner,covered,push)
 assert.equal(push.seen.length,0)
})
test('only explicit rejections are retried, errors never roll back a settled document',async()=>{
 const store=fixture(),push=device(),calls=[]
 push.recipients=async()=>[{lease:'one'},{lease:'two'}]
 push.deliver=async(account,e,leases)=>{
  calls.push(leases)
  if(calls.length===1)return ['two']
  throw Error('unknown outcome')
 }
 const doc=payment(randomUUID(),true)
 assert.equal(await publishInvoice(store,owner,doc,push),200)
 assert.equal(await publishInvoice(store,owner,doc,push),200)
 assert.deepEqual(calls,[['one','two'],['two']])
 assert.equal((await invoicePage(store,owner,0)).items[0].balance,0)
})
test('a lost claim response is recovered only by its original sender',async()=>{
 const store=fixture(),push=device(),paid=payment(randomUUID(),true)
 const write=store.put
 let missing=false
 store.put=async(path,body,options)=>{
  await write(path,body,options)
  const entry=JSON.parse(body).entries?.[paid.document]
  if(typeof entry?.receipt==='string'&&!missing){missing=true;throw Error('response lost')}
 }
 assert.equal(await publishInvoice(store,owner,paid,push),200)
 assert.equal(missing,true)
 assert.equal(await publishInvoice(store,owner,paid,push),200)
 assert.equal(push.seen.length,1)
})
test('an existing fully paid invoice from before notifications remains silent',async()=>{
 const store=fixture(),push=device(),paid=payment(randomUUID(),true)
 const write=store.put
 store.put=async(path,body,options)=>{
  const data=JSON.parse(body)
  if(data.entries)delete data.entries[paid.document].receipt
  return write(path,JSON.stringify(data),options)
 }
 await publishInvoice(store,owner,paid)
 store.put=write
 assert.equal(await publishInvoice(store,owner,{...paid,revision:3},push),200)
 assert.equal(push.seen.length,0)
})
