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
export async function enqueueInquiry(receipt,fields,storage=store) {
 if(process.env.VERCEL_ENV!=='production')return
 if(!ready()||typeof receipt!=='string'||!receipt)throw Error('Storage unavailable')
 const hash=createHash('sha256').update('pgex-inquiry-v1:'+receipt).digest('hex')
 const id=[hash.slice(0,8),hash.slice(8,12),'4'+hash.slice(13,16),'a'+hash.slice(17,20),hash.slice(20,32)].join('-')
 const item={version:1,id,receivedAt:new Date().toISOString(),fields}
 try {
  await storage.put(file(id),JSON.stringify(item),{
   access:'private',contentType:'application/json',allowOverwrite:false,addRandomSuffix:false,abortSignal:timeout()
  })
 } catch(error) {
  const prior=await storage.get(file(id),{access:'private',useCache:false,abortSignal:timeout()})
  if(prior?.statusCode!==200 || JSON.stringify((await new Response(prior.stream).json()).fields)!==JSON.stringify(fields))throw error
 }
}

// Only authenticated outgoing calls from the workshop. No garage cookies, no dynamic paths.
export function workshop(storage,key) {
 return async function(req,res) {
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  const fail=code=>res.status(code).json({ok:false})
  if(req.method!=='POST')return fail(405)
  if(!req.headers['content-type']?.startsWith('application/json')||Number(req.headers['content-length'])>4096)return fail(400)
  const {message,signature}=req.body||{}
  if(typeof message!=='string'||message.length>2000||typeof signature!=='string'||signature.length!==86||
     !verify(null,Buffer.from('pgex-workshop-v1\n'+message),key,Buffer.from(signature,'base64url')))return fail(403)
  let data
  try {data=JSON.parse(message)} catch {return fail(400)}
  if(!Number.isSafeInteger(data?.at)||Math.abs(data.at-Date.now())>180000||!uuid.test(data?.nonce))return fail(403)
  if(!ready())return fail(503)
  const ok=value=>res.status(200).json({ok:true,nonce:data.nonce,...value})
  try {
   if(data.action==='ack'){
    if(!Array.isArray(data.ids)||!data.ids.length||data.ids.length>20||
        !data.ids.every(id=>typeof id==='string' && uuid.test(id)))return fail(400)
    await storage.del(data.ids.map(file),{abortSignal:timeout()})
    return ok({confirmed:data.ids.length})
   }
   if(!['check','pull'].includes(data.action))return fail(400)
   const result=await storage.list({prefix,limit:data.action==='check'?1:20,abortSignal:timeout()})
   if(data.action==='check')return ok({version:1})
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
   return ok({items:items.filter(Boolean),more:Boolean(result.hasMore)})
  }catch{return fail(503)}
 }
}
export default workshop(store,publicKey)
