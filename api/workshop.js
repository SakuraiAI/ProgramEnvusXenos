import {invoicePage,publishInvoice,eraseInvoices} from '../shared/customer-invoices.js'
import {livePush} from '../shared/garage-push.js'
import {createHash,verify} from 'node:crypto'
import {get,put,list,del} from '@vercel/blob'

// This public verification key grants no access. Its private half stays on the workshop host.
const publicKey = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAsBuysi3wRKY48MaTa2XJJPUUTaOWB9NK8jcPlg+1/Vo=
-----END PUBLIC KEY-----`
const prefix='service-inquiries/v1/live/'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
const file=id=>prefix+id+'.json'
const ready=()=>process.env.VERCEL_ENV==='production' && Boolean(process.env.BLOB_READ_WRITE_TOKEN||process.env.BLOB_STORE_ID)
const store={get,put,list,del}
const timeout=()=>AbortSignal.timeout(6000)

// Stable for a replay of the same accepted workshop email. No address or phone in filenames.
export async function enqueueInquiry(receipt,fields,storage=store,owner=null) {
 if(process.env.VERCEL_ENV!=='production')return
 if(!ready()||typeof receipt!=='string'||!receipt)throw Error('Storage unavailable')
 const hash=createHash('sha256').update('pgex-inquiry-v1:'+receipt).digest('hex')
 const id=[hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-')
 const item={version:1,id,receivedAt:new Date().toISOString(),fields}
 if(owner){
  if(!/^[a-f0-9]{64}$/.test(owner))throw Error('Invalid account')
  // An unindexed link (e.g. a delayed queue write) never holds a repair update.
  const link={id,owner}
  try{await saveStatus(storage,link,null)}catch(error){
   const prior=await readStatus(storage,id)
   if(prior?.value.retired)return
   if(prior?.value.owner!==owner)throw error
  }
  item.linked=true
 }
 try {
  await storage.put(file(id),JSON.stringify(item),{
   access:'private',contentType:'application/json',allowOverwrite:false,addRandomSuffix:false,abortSignal:timeout()
  })
 } catch(error) {
  const prior=await storage.get(file(id),{access:'private',useCache:false,abortSignal:timeout()})
  if(prior?.statusCode!==200)throw error
  const previous=await new Response(prior.stream).json()
  if(previous.id!==id||previous.version!==item.version||previous.linked!==item.linked||JSON.stringify(previous.fields)!==JSON.stringify(fields))throw error
  item.receivedAt=previous.receivedAt
 }
 if(owner){
  // If temporary storage fails, the workshop acknowledgement retries before removing the envelope.
  try{await rememberEnvelope(storage,owner,item)}catch{console.error('History awaiting workshop acknowledgement')}
 }
 return id
}

// Status survives removal of the delivery envelope. Store no phone, email or job details here.
const statusPath=id=>'service-status/v1/live/'+id+'.json'
const stages=['accepted','working','parts','ready','handed','cancelled']
async function readStatus(storage,id){
 if(!uuid.test(id))throw Error('Invalid id')
 const res=await storage.get(statusPath(id),{access:'private',useCache:false,abortSignal:timeout()})
 if(!res)return null
 if(res.statusCode!==200||!res.blob?.etag)throw Error('Read failed')
 const value=await new Response(res.stream).json()
 if(value.retired===true&&Object.keys(value).length===1)return {value,etag:res.blob.etag}
 if(value.id!==id||!validOwner(value.owner)||'retired' in value)throw Error('Invalid link')
 return {value,etag:res.blob.etag}
}
async function saveStatus(storage,value,etag){
 await storage.put(statusPath(value.id),JSON.stringify(value.retired?{retired:true}:value),{
  access:'private',contentType:'application/json',addRandomSuffix:false,abortSignal:timeout(),
  ...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})
 })
}
// A terminal marker blocks delayed writes and replays of the original receipt.
// Never erase another customer's status, even if an index contains a stale ID.
async function retireStatus(storage,owner,id){
 for(let attempt=0;attempt<5;attempt++){
  const current=await readStatus(storage,id)
  if(!current||current.value.retired||current.value.owner!==owner)return
  try{
   await saveStatus(storage,{id,retired:true},current.etag)
   return
  }catch(error){if(attempt===4)throw error}
 }
}
export async function customerUpdates(owner,ids,storage=store){
 if(!ready()||!validOwner(owner))throw Error('Not available')
 const {items}=await loadIndex(storage,owner)
 const active=new Set(items.map(item=>item.id))
 return readUpdates(storage,owner,ids.filter(id=>active.has(id)))
}
async function readUpdates(storage,owner,ids){
 const rows=await Promise.all(ids.map(async id=>{
  const data=(await readStatus(storage,id))?.value
  if(!data||data.owner!==owner)return null
  return {id,revision:data.revision??0,stage:data.stage??'sent',appointment:data.appointment??null}
 }))
 return rows.filter(Boolean)
}
// One private, bounded index per verified account. Never derive an owner from contact fields.
const historyPath=owner=>'service-history/v1/live/'+owner+'.json'
const validOwner=owner=>typeof owner==='string' && /^[a-f0-9]{64}$/.test(owner)
function summary({id,vehicle,service,date,sentAt}){
 if(typeof id!=='string'||!uuid.test(id)||typeof vehicle!=='string'||!vehicle.trim()||vehicle.length>120||
    typeof service!=='string'||service.length>100||typeof date!=='string'||(date!==''&&!/^\d{4}-\d{2}-\d{2}$/.test(date))||
    !Number.isSafeInteger(sentAt)||sentAt<1577836800000||sentAt>Date.now()+300000)throw Error('Invalid summary')
 return {id,vehicle:vehicle.trim(),service,date,sentAt}
}
async function loadIndex(storage,owner){
 if(!validOwner(owner))throw Error('Unknown account')
 const res=await storage.get(historyPath(owner),{access:'private',useCache:false,abortSignal:timeout()})
 if(!res)return {items:[],pending:[],etag:null}
 if(res.statusCode!==200||!res.blob?.etag)throw Error('History unavailable')
 const data=await new Response(res.stream).json()
 const {items=[],pending=[],retired=false}=data
 if(typeof retired!=='boolean'||(!retired&&!data.items)||!Array.isArray(items)||items.length>100||
    (retired&&items.length)||!Array.isArray(pending)||pending.length>100||
    !pending.every(id=>typeof id==='string'&&uuid.test(id)))throw Error('Invalid history')
 const rows=items.map(summary)
 if(new Set([...rows.map(r=>r.id),...pending]).size!==rows.length+pending.length)throw Error('Invalid history IDs')
 return {items:rows,pending,retired,etag:res.blob.etag}
}
async function writeIndex(storage,owner,data,etag){
 await storage.put(historyPath(owner),JSON.stringify(data),{
  access:'private',contentType:'application/json',addRandomSuffix:false,abortSignal:timeout(),
  ...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})
 })
}
// Hide removed rows and persist their IDs in one conditional write. A timeout
// at any later step leaves a resumable cleanup, never an empty success.
async function cleanIndex(storage,owner){
 for(let attempt=0;attempt<5;attempt++){
  const index=await loadIndex(storage,owner)
  const {pending,items,retired,etag}=index
  if(!pending.length)return index
  for(let i=0;i<pending.length;i+=8){
   await Promise.all(pending.slice(i,i+8).map(id=>retireStatus(storage,owner,id)))
  }
  try{
   await writeIndex(storage,owner,retired?{retired:true}:{items},etag)
  }catch(error){if(attempt===4)throw error}
 }
 const index=await loadIndex(storage,owner)
 if(index.pending.length)throw Error('History cleanup incomplete')
 return index
}
async function remember(storage,owner,input){
 const row=summary(input)
 for(let attempt=0;attempt<5;attempt++){
  const {items,etag,retired}=await cleanIndex(storage,owner)
  // A late workshop acknowledgement must never recreate deleted history.
  if(retired)return retireStatus(storage,owner,row.id)
  const prior=items.find(r=>r.id===row.id)
  if(prior){
   if(prior.vehicle!==row.vehicle||prior.service!==row.service||prior.date!==row.date)throw Error('Conflicting summary')
   return
  }
  const link=await readStatus(storage,row.id)
  if(link?.value.retired)return
  if(link?.value.owner!==owner)throw Error('Missing link')
  const next=[...items,row].sort((a,b)=>b.sentAt-a.sentAt||a.id.localeCompare(b.id))
  const pending=next.splice(100).map(item=>item.id)
  try {
   await writeIndex(storage,owner,pending.length?{items:next,pending}:{items:next},etag)
  }catch(error){if(attempt===4)throw error;continue}
  if(pending.length)await cleanIndex(storage,owner)
  return
 }
}
export async function customerInvoices(owner,offset,document){
 if(!ready()||!validOwner(owner))throw Error('Not available')
 return invoicePage(store,owner,offset,document)
}
export async function eraseCustomerHistory(owner,storage=store){
 await eraseInvoices(storage,owner)
 if(!ready()||!validOwner(owner))throw Error('Not available')
 // A write barrier also covers requests accepted just before deletion. Keep
 // only a non-reusable marker, without any vehicles, dates or request IDs.
 for(let attempt=0;attempt<5;attempt++){
  const {items,etag,retired}=await cleanIndex(storage,owner)
  if(retired)return
  const pending=items.map(item=>item.id)
  try{
   await writeIndex(storage,owner,pending.length?{retired:true,pending}:{retired:true},etag)
  }catch(error){if(attempt===4)throw error;continue}
  if(pending.length)await cleanIndex(storage,owner)
  return
 }
}
async function rememberEnvelope(storage,owner,item){
 const {vehicle,service,date}=item.fields
 await remember(storage,owner,{id:item.id,vehicle,service,date,sentAt:Date.parse(item.receivedAt)})
}
export async function customerHistory(owner,cursor,storage=store){
 if(!ready()||!validOwner(owner))throw Error('Not available')
 const {items}=await loadIndex(storage,owner)
 const start=cursor?items.findIndex(i=>i.id===cursor)+1:0
 if(cursor&&!start)throw Error('History changed')
 const page=items.slice(start,start+10)
 // Re-check the authoritative owner even if the private index is stale or corrupted.
 const states=await readUpdates(storage,owner,page.map(i=>i.id))
 const byId=new Map(states.map(r=>[r.id,r]))
 return {items:page.filter(i=>byId.has(i.id)).map(i=>({...i,...byId.get(i.id)})),
         next:start+page.length<items.length?page.at(-1).id:null}
}

async function publish(storage,event,push){
 if(!event||typeof event.id!=='string'||!uuid.test(event.id)||!Number.isSafeInteger(event.revision)||event.revision<1||
    !stages.includes(event.stage)||Object.keys(event).some(k=>!['id','revision','stage','appointment'].includes(k)))return 400
 const {id,revision,stage,appointment}=event
 if(appointment!==null&&(!Number.isSafeInteger(appointment)||appointment<1577836800000||appointment>4102444800000||appointment%60000))return 400
 const record=await readStatus(storage,id)
 if(!record)return 404
 const old=record.value
 if(old.retired)return 200
 const index=await loadIndex(storage,old.owner)
 if(index.retired||index.pending.includes(id)){
  await retireStatus(storage,old.owner,id)
  return 200
 }
 // A delayed acknowledgement or restore must establish membership first.
 if(!index.items.some(item=>item.id===id))return 503
 if(old.revision>revision)return 409
 // Only a new stage can alert. A retry of the same revision can only
 // retry recipients for whom Apple explicitly rejected this delivery.
 const replay=old.revision===revision
 if(replay&&(old.stage!==stage||old.appointment!==appointment))return 409
 if(replay&&!old.retryAlert)return 200
 const {retryAlert,...base}=old
 const updated={...base,revision,stage,appointment}
 const alert=push?.enabled&&(replay||old.stage!==stage)
 let leases=[]
 if(alert){
  if(replay)leases=retryAlert.leases
  else leases=(await push.recipients(old.owner)).map(r=>r.lease)
 }
 // Claim delivery with the same conditional write which saves the new state.
 // A concurrent request cannot send the same alert twice.
 await saveStatus(storage,updated,record.etag)
 if(leases.length){
  const current=await readStatus(storage,id)
  if(current?.value.revision!==revision||current.value.owner!==old.owner)return 200
  const retry=await push.deliver(old.owner,event,leases)
  const attempt=(retryAlert?.attempt&&replay?retryAlert.attempt:0)+1
  if(retry.length&&attempt<4){
   await saveStatus(storage,{...updated,retryAlert:{leases:retry,attempt}},current.etag)
   return 503
  }
  if(retry.length)console.error('Apple notification delivery unavailable')
 }
 return 200
}

// Only authenticated outgoing calls from the workshop. No garage cookies, no dynamic paths.
export function workshop(storage,key,push=livePush) {
 return async function(req,res) {
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  const fail=code=>res.status(code).json({ok:false})
  if(req.method!=='POST')return fail(405)
  if(!req.headers['content-type']?.startsWith('application/json')||Number(req.headers['content-length'])>1250000)return fail(400)
  const {message,signature}=req.body||{}
  if(typeof message!=='string'||message.length>1220000||typeof signature!=='string'||signature.length!==86||
     !verify(null,Buffer.from('pgex-workshop-v1\n'+message),key,Buffer.from(signature,'base64url')))return fail(403)
  let data
  try {data=JSON.parse(message)} catch {return fail(400)}
  if(data?.action!=='invoice'&&message.length>2000)return fail(400)
  if(!Number.isSafeInteger(data?.at)||Math.abs(data.at-Date.now())>180000||!uuid.test(data?.nonce))return fail(403)
  if(!ready())return fail(503)
  const ok=value=>res.status(200).json({ok:true,nonce:data.nonce,...value})
  try {
   if(data.action==='invoice'){
    if(typeof data.event?.id!=='string'||!uuid.test(data.event.id))return fail(400)
    const link=(await readStatus(storage,data.event.id))?.value
    if(!link||link.retired||!validOwner(link.owner))return fail(404)
    const index=await loadIndex(storage,link.owner)
    if(!index.items.some(it=>it.id===data.event.id))return fail(404)
    const status=await publishInvoice(storage,link.owner,data.event,push)
    return status===200?ok({revision:data.event.revision}):fail(status)
   }
   if(data.action==='restore'){
    // A signed workshop can restore only a pre-existing, linked record, never reassign it.
    if(!data.summary||Object.keys(data.summary).sort().join(',')!=='date,id,sentAt,service,vehicle')return fail(400)
    let row
    try{row=summary(data.summary)}catch{return fail(400)}
    const linked=await readStatus(storage,row.id)
    if(linked?.value.retired)return ok({restored:false,retired:true})
    if(!linked||!validOwner(linked.value.owner))return fail(404)
    await remember(storage,linked.value.owner,row)
    return ok({restored:true})
   }
   if(data.action==='publish'){
    const result=await publish(storage,data.event,push)
    return result===200?ok({revision:data.event.revision}):fail(result)
   }
   if(data.action==='ack'){
    if(!Array.isArray(data.ids)||!data.ids.length||data.ids.length>20||
        !data.ids.every(id=>typeof id==='string' && uuid.test(id)))return fail(400)
    for(const id of data.ids){
     const res=await storage.get(file(id),{access:'private',useCache:false,abortSignal:timeout()})
     if(!res)continue
     if(res.statusCode!==200)throw Error('Read failed')
     const item=await new Response(res.stream).json()
     if(item.id!==id)throw Error('Mismatched item')
     if(item.linked){
      const linked=await readStatus(storage,id)
      if(linked?.value.retired)continue
      if(!linked||!validOwner(linked.value.owner))throw Error('Missing link')
      await rememberEnvelope(storage,linked.value.owner,item)
     }
    }
    await storage.del(data.ids.map(file),{abortSignal:timeout()})
    return ok({confirmed:data.ids.length})
   }
   if(!['check','pull'].includes(data.action))return fail(400)
   const result=await storage.list({prefix,limit:data.action==='check'?1:20,abortSignal:timeout()})
   if(data.action==='check')return ok({version:1,garage:true,history:true})
   const items=await Promise.all(result.blobs.map(async blob=>{
    const id=blob.pathname.slice(prefix.length,-5)
    if(!uuid.test(id)||file(id)!==blob.pathname||blob.size>24000)throw Error('Invalid item')
    const entry=await storage.get(file(id),{access:'private',useCache:false,abortSignal:timeout()})
    if(!entry)return null
    if(entry.statusCode!==200)throw Error('Read failed')
    const value=await new Response(entry.stream).json()
    if(value.id!==id)throw Error('Mismatched item')
    return value
   }))
   const deliverable=items.filter(entry=>entry&&(!entry.linked||data.acceptLinks===true))
   const linkedIds=deliverable.filter(entry=>entry.linked).map(entry=>entry.id)
   return ok({items:deliverable.map(({linked,...row})=>row),linkedIds,more:Boolean(result.hasMore)})
  }catch{return fail(503)}
 }
}
export default workshop(store,publicKey)
