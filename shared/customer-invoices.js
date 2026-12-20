// Only the authenticated workshop uploads. The account comes from an existing
// workshop link. No client-supplied path, e-mail, plate or name resolves ownership.
import {createHash,randomUUID} from 'node:crypto'
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/
const root=owner=>{
 if(!/^[a-f0-9]{64}$/.test(owner))throw Error('Missing invoice owner')
 return 'garage-invoices/v1/live/'+owner+'/'
}
const opts=()=>({access:'private',abortSignal:AbortSignal.timeout(6000)})
async function read(storage,path){
 // Only the mutable index needs a validator for a later conditional write.
 // A compressed response may carry a different, weak representation tag.
 const mutable=path.endsWith('/index.json')
 const data=await storage.get(path,{...opts(),useCache:false,
  ...(mutable?{headers:{'accept-encoding':'identity'}}:{})})
 if(!data)return null
 if(data.statusCode!==200||!data.blob?.etag)throw Error('Invoice unavailable')
 return {data:await new Response(data.stream).json(),etag:data.blob.etag}
}
async function put(storage,path,value,etag){
 await storage.put(path,JSON.stringify(value),{...opts(),contentType:'application/json',addRandomSuffix:false,
  ...(etag?{allowOverwrite:true,ifMatch:etag}:{allowOverwrite:false})})
}
const index=(storage,owner)=>read(storage,root(owner)+'index.json')
const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n&&!/[\u0000-\u001f]/.test(v)
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v
const amount=n=>Number.isSafeInteger(n)&&n>=0&&n<=999999999
const fields=['code','type','area','vehicle','issued','due','method','total','paid','deducted','balance','paidOn','nextService']
function valid(d){
 if(!d||Object.keys(d).some(k=>!fields.includes(k))||!text(d.code,54)||!text(d.vehicle,120)||
    !['Autoservis','Pneuservis'].includes(d.area)||!['Zálohová','Konečná','Běžná'].includes(d.type)||
    !['Převodem','Hotově','Kartou'].includes(d.method)||!date(d.issued)||!date(d.due)||
    ![d.total,d.paid,d.deducted,d.balance].every(amount)||!d.total||d.total!==d.paid+d.deducted+d.balance||
    (d.deducted&&d.type!=='Konečná')||(d.paid?!date(d.paidOn):d.paidOn!==''))return false
 const n=d.nextService
 return n===null||!!(n&&Object.keys(n).sort().join(',')==='date,service'&&date(n.date)&&n.date>d.issued&&
   ['Výměna oleje','Autoservis','Pneuservis','Příprava na STK'].includes(n.service))
}
async function discard(storage,owner,name){
 if(!/^[a-f0-9]{64}$/.test(name))throw Error('Invalid invoice file')
 await storage.del([root(owner)+name+'.json'],{abortSignal:AbortSignal.timeout(6000)})
}
// A receipt is internal to one document. The index never exposes it to the app.
// Keep the decision across edits, revocation and re-sharing. A zero balance due
// solely to an advance deduction is not another receipt of money.
async function paymentReceipt(old,invoice,owner,push){
 if(old?.receipt||old?.invoice?.balance===0){
  if(invoice?.balance===0&&Array.isArray(old.receipt))return old.receipt
  return true
 }
 if(invoice?.balance!==0||!invoice.paid)return
 if(!push?.enabled)return true
 try{
  const leases=(await push.recipients(owner)).map(r=>r.lease)
  return leases.length?leases:true
 }catch{
  console.error('Payment notification recipients unavailable')
  return true
 }
}

// The balance and the pending device leases are committed together. Claim the
// notice conditionally before contacting Apple, even on a lost write response.
// The provider rechecks the owner and live device sessions on every attempt.
async function notifyPayment(storage,owner,document,revision,push){
 if(!push?.enabled)return
 try{
  for(let i=0;i<5;i++){
   const current=await index(storage,owner)
   const entries=current?.data.entries
   const row=entries?.[document]
   if(!row||row.revision!==revision||row.invoice?.balance!==0||!row.invoice.paid||!Array.isArray(row.receipt))return
   let leases=row.receipt
   const claim=randomUUID()
   const claimed={...entries,[document]:{...row,receipt:claim}}
   try{await put(storage,root(owner)+'index.json',{entries:claimed},current.etag)}
   catch(error){
    // If the write succeeded but the response was lost, only the request
    // whose claim is stored may dispatch the alert.
    const saved=(await index(storage,owner))?.data.entries?.[document]
    if(saved?.receipt!==claim){
     if(i===4)throw error
     continue
    }
   }
   const stage=row.invoice.type==='Zálohová'?'advancePaid':'invoicePaid'
   const alert={id:'paid-'+document,stage}
   // Never replay an ambiguous delivery. Only explicitly rejected devices
   // get one more attempt. An unavailable phone must not block accounting.
   leases=await push.deliver(owner,alert,leases)
   if(leases.length){
    await new Promise(resolve=>setTimeout(resolve,300))
    const latest=(await index(storage,owner))?.data.entries?.[document]
    if(latest?.revision!==revision)return
    if((await push.deliver(owner,alert,leases)).length)console.error('Payment notification unavailable')
   }
   return
  }
 }catch{console.error('Payment notification unconfirmed')}
}
export async function publishInvoice(storage,owner,event,push){
 const {document,revision,invoice,pdf,id}=event
 if(!uuid.test(document)||!uuid.test(id)||!Number.isSafeInteger(revision)||revision<1||
    Object.keys(event).some(k=>!['document','revision','invoice','pdf','id'].includes(k)))return 400
 if(invoice===null?pdf!==null:(!valid(invoice)||typeof pdf!=='string'||pdf.length>1200000||!pdf.startsWith('JVBERi0')||!/^[a-zA-Z0-9+/]+={0,2}$/.test(pdf)))return 400
 const file=invoice&&createHash('sha256').update(document+'|'+revision+'|'+pdf).digest('hex')
 const base=root(owner)
 // Immutable per document, revision and PDF. A previous attempt can have
 // committed this file even when the conditional index write failed.
 let staged=false,step='index-read',validator='none'
 try{
  for(let i=0;i<5;i++){
   step='index-read'
   const prev=await index(storage,owner)
   validator=!prev?'new':prev.etag.startsWith('W/')?'weak':'standard'
   if(prev?.data.retired)return 410
   const entries=prev?.data.entries||{}
   const old=entries[document]
   if(old&&(old.id!==id||old.revision>revision))return 409
   if(old?.revision===revision){
    if(old.file!==file||JSON.stringify(old.invoice)!==JSON.stringify(invoice))return 409
    if(Array.isArray(old.receipt))await notifyPayment(storage,owner,document,revision,push)
    return 200
   }
   if(file&&!staged){
    const path=base+file+'.json'
    step='pdf-read'
    const prior=await read(storage,path)
    if(prior){
     if(prior.data.pdf!==pdf)throw Error('Invoice file conflict')
    }else{
     step='pdf-write'
     try{await put(storage,path,{pdf},null)}
     catch(error){if((await read(storage,path))?.data.pdf!==pdf)throw error}
    }
    staged=true
   }
   const receipt=await paymentReceipt(old,invoice,owner,push)
   const next={...entries,[document]:{id,revision,invoice,file,receipt}}
   step='index-write'
   try{await put(storage,base+'index.json',{entries:next},prev?.etag)}
   catch(error){
    if(i===4)throw error
    // Keep the original file and retry only the conditional index update.
    await new Promise(resolve=>setTimeout(resolve,25*(i+1)))
    continue
   }
   if(Array.isArray(receipt))await notifyPayment(storage,owner,document,revision,push)
   step='previous-file-cleanup'
   if(old?.file)await discard(storage,owner,old.file)
   return 200
  }
  throw Error('Invoice busy')
 }catch(error){
  // Never log a path, customer, document, payload or SDK error message.
  const reason=['BlobPreconditionFailedError','BlobRequestAbortedError','BlobServiceNotAvailable','BlobAccessError','AbortError','TimeoutError'].find(
   name=>error?.name===name||error?.constructor?.name===name)
  console.error('Invoice synchronization failed',step,validator,reason||'storage')
  throw error
 }
}
export async function invoicePage(storage,owner,offset,document){
 const prev=await index(storage,owner)
 const entries=prev?.data.entries||{}
 if(document){
  const item=entries[document]
  if(!uuid.test(document)||!item?.file||!item.invoice)return null
  const copy=await read(storage,root(owner)+item.file+'.json')
  if(!copy||(await index(storage,owner))?.data.entries?.[document]?.file!==item.file)throw Error('Invoice changed')
  return {pdf:copy.data.pdf,document}
 }
 const rows=Object.entries(entries).filter(([,r])=>r.invoice).map(([document,r])=>({document,...r.invoice}))
 rows.sort((a,b)=>b.issued.localeCompare(a.issued)||a.document.localeCompare(b.document))
 return {items:rows.slice(offset,offset+20),next:offset+20<rows.length?String(offset+20):null}
}
export async function eraseInvoices(storage,owner){
 const base=root(owner)
 for(let i=0;i<6;i++){
  const prev=await index(storage,owner)
  if(prev?.data.retired)break
  try{await put(storage,base+'index.json',{retired:true},prev?.etag);break}
  catch(e){if(i===5)throw e}
 }
 let cursor
 do{
  const result=await storage.list({prefix:base,cursor,limit:100,abortSignal:AbortSignal.timeout(6000)})
  const paths=result.blobs.map(b=>b.pathname).filter(p=>p.startsWith(base)&&/^[a-f0-9]{64}\.json$/.test(p.slice(base.length)))
  if(paths.length)await storage.del(paths,{abortSignal:AbortSignal.timeout(6000)})
  cursor=result.hasMore?result.cursor:null
 }while(cursor)
}
