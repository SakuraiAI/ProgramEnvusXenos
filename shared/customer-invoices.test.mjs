import test from 'node:test'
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
