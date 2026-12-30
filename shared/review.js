// One dedicated synthetic tenant. The deployment holds the SHA-256 verifier of
// a uniformly random 192-bit password. No account or inbox is enabled by default.
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {accountKey,reviewAddress,reviewSession,createGarageHandler,appendReviewItem,limitMailbox} from './garage.js'

const hash=s=>createHash('sha256').update(s).digest('hex')
export function reviewConfig(env=process.env){
 const verifier=env.PGEX_APP_REVIEW_SHA256?.trim()
 if(env.VERCEL_ENV!=='production'||!verifier||!/^[a-f0-9]{64}$/.test(verifier))return null
 const id=hash('pgex-review-v1:'+verifier)
 return {id,email:'garage-'+id.slice(0,16)+'@review.invalid',verifier}
}

// Routing hints are not credentials. The selected handler always checks the
// server-signed request, exact address, OTP, session and account generation.
export function reviewRoute(req){
 let body=req.body
 if(typeof body==='string' && body.length<=2048){
  try{body=JSON.parse(body)}catch{return false}
 }
 if(req.method==='POST'&&body?.action==='start')return reviewAddress(body.email)
 if(req.method==='POST'&&body?.action==='verify'){
  const id=body.requestId
  return typeof id==='string'&&id.length<=512&&reviewAddress(Buffer.from(id.split('.')[0],'base64url').toString())
 }
 return reviewSession(req)||reviewAddress(body?.account)
}

export function reviewService(config,store,secret,now=Date.now){
 const mac=(...values)=>createHmac('sha256',secret).update(JSON.stringify(values)).digest()
 const {email,verifier}=config
 // One isolated, randomly named profile per review run. An address alone grants
 // no session: the usual password-protected test inbox and a fresh code are required.
 // Do not list old addresses. Generating one creates neither a profile nor a mailbox.
 const workspaceTag=id=>mac('sync-review-v1',id).subarray(0,16)
 function newWorkspace(){
  const id=randomBytes(16).toString('hex')
  return id+workspaceTag(id).toString('hex')+'@sync.review.invalid'
 }
 function isWorkspace(address){
  if(typeof address!=='string')return false
  const match=/^([0-9a-f]{32})([0-9a-f]{32})@sync\.review\.invalid$/.exec(address)
  return !!match&&timingSafeEqual(workspaceTag(match[1]),Buffer.from(match[2],'hex'))
 }
 // The ticket is a digest of a fresh random challenge. Only the test inbox
 // can render the matching six digits. No fixed code or stored cleartext OTP.
 function codeFor(purpose,ticket){
  const n=mac('review-inbox-v1',purpose,ticket).readUInt32BE(0)
  return String(n%1000000).padStart(6,'0')
 }
 function seed(ts){
  const appointment=Math.floor(ts/60000)*60000-3600000
  return [{id:randomUUID(),vehicle:'Škoda Octavia · DEMO',service:'Diagnostika',
   date:'',sentAt:ts-86400000,stage:'working',revision:2,appointment}]
 }
 function updates(items,ids){
  return items.filter(row=>ids.includes(row.id)).map(({id,stage,appointment,revision})=>({id,stage,appointment,revision}))
 }
 // A review session can toggle the normal switch. No device token, owner
 // index, notification queue or connection to APNs is created for the example.
 const push={enabled:true,bind:async()=>({lease:randomUUID()})}
 async function invoices(owner,cursor,requested){
  // Scope the document link to this account generation, including after deletion.
  const key=mac('sample-document',owner).toString('hex')
  const document=[key.slice(0,8),key.slice(8,12),'8'+key.slice(13,16),'a'+key.slice(17,20),key.slice(20,32)].join('-')
  if(requested!==undefined){
   if(requested!==document)return null
   const pdf=await readFile(join(process.cwd(),'shared','review-invoice.pdf'),'base64')
   return {document,pdf}
  }
  if(cursor)return {items:[],next:null}
  const item={document,vehicle:'Škoda Octavia · DEMO',area:'Autoservis',code:'DEMO-001',
   type:'Běžná',issued:'2026-10-12',paidOn:'2026-10-12',method:'Hotově',
   total:85000,paid:85000,deducted:0,balance:0}
  return {items:[item],next:null}
 }
 const garage=createGarageHandler({store,secret,now,review:{email,isWorkspace,codeFor,seed,updates,push,invoices}})
 async function inquiry(req,account,fields){
  if(account!==email&&!isWorkspace(account))return null
  return appendReviewItem(req,store,account,fields,now)
 }
 async function inbox(req,username,password,createWorkspace=false){
  if(!await limitMailbox(req,store,secret,now()))return {status:429}
  if(typeof username!=='string'||typeof password!=='string'||!/^[A-Za-z0-9_-]{32}$/.test(password)||
     !timingSafeEqual(Buffer.from(hash(password),'hex'),Buffer.from(verifier,'hex'))||
     username.length>100)return {status:403}
  const address=username.trim().toLowerCase()
  if(createWorkspace)return address===email?{status:200,address:newWorkspace()}:{status:403}
  if(address!==email&&!isWorkspace(address))return {status:403}
  const key=accountKey(secret,address)
  const [bucket,record]=await Promise.all([store.read('pending/'+key.slice(0,2)),store.read('accounts/'+key)])
  const account=record?.value
  const login=bucket?.value[key]
  const removal=account?.removal
  const messages=[]
  function append(item,purpose){
   if(!item?.ticket||item.expires<=now()||item.tries>=5)return
   messages.push({purpose,code:codeFor(purpose,item.ticket),expires:item.expires})
  }
  if(!account?.retiring&&login?.generation===(account?.id??null))append(login,'login')
  if(account?.sessions?.some(s=>s.expires>now()&&s.digest===removal?.session))append(removal,'delete')
  return {status:200,messages}
 }
 return {garage,inquiry,inbox}
}
