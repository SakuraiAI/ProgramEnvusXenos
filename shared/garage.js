import {changeGarage,validGarage,maxSyncBytes} from './garage-sync.js'
import {createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'
import {isIP} from 'node:net'
import {androidToken} from './fcm.js'
import {validEmail} from './inquiry.js'

const hosts = new Set(['programenvusxenos.com', 'www.programenvusxenos.com', 'program-envus-xenos.vercel.app'])
const cookieName = '__Host-pgex-garage'
const sessionSeconds = 7 * 86400
const lifetime = 600, cooldown = 60
const hour = 3600000
const unavailable = 'Přístup do garáže teď není dostupný. Zkuste to prosím později.'
const invalid = 'Kód je nesprávný nebo už neplatí. Zkontrolujte ho nebo si vyžádejte nový.'
const hash = text => createHash('sha256').update(text).digest('hex')
const equal = (a,b) => a.length===b.length && timingSafeEqual(Buffer.from(a),Buffer.from(b))
const randomToken = () => randomBytes(32).toString('base64url')
const sessionCookie = token => cookieName+'='+token+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+(token?sessionSeconds:0)
const recent = (times, now) => (times||[]).filter(ts=>ts>now-hour)
const retry = (until,now) => Math.max(1,Math.ceil((until-now)/1000))

// Re-evaluate the whole operation on conflicts, including limits and token revocation.
// The callbacks are synchronous and have no external side effects.
async function update(store,key,modify) {
 for(let i=0;i<6;i++) {
  const snapshot = await store.read(key)
  const {next,result} = modify(snapshot?.value)
  if(next===undefined || await store.write(key,next,snapshot?.etag??null))return result
 }
 throw new Error('Concurrent update')
}

// Ephemeral data is partitioned into a bounded number of buckets, not one
// permanent file for each unverified email or client address.
function changeBucket(store,kind,key,now,modify) {
 return update(store,kind+'/'+key.slice(0,2),records=>{
  const next = Object.fromEntries(Object.entries(records||{}).filter(([,v])=>v.until>now))
  const {value,result}=modify(next[key])
  if(!value)return {result}
  next[key]=value
  return {next,result}
 })
}

function clientNetwork(req) {
 const raw=req.headers['x-vercel-forwarded-for']
 if(typeof raw!=='string')return null
 const ip=raw.trim()
 if(isIP(ip)===4)return ip
 if(isIP(ip)!==6)return null
 const parts=new URL('http://['+ip+']').hostname.slice(1,-1).split('::')
 const head=parts[0]?parts[0].split(':'):[]
 const tail=parts[1]?parts[1].split(':'):[]
 return [...head,...Array(8-head.length-tail.length).fill('0'),...tail].slice(0,4).join(':')+'::/64'
}

function sessionToken(req) {
 const pair=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='))
 return pair?.slice(cookieName.length+1)
}
export const reviewSession=req=>sessionToken(req)?.startsWith('review.')===true

function readSession(req,review=false) {
 const raw=sessionToken(req)
 if(review!==(raw?.startsWith('review.')===true))return null
 const token=review?raw.slice('review.'.length):raw
 if(!token || !/^[a-f0-9]{64}\.[a-zA-Z0-9_-]{43}$/.test(token))return null
 return {path:'accounts/'+token.slice(0,64),digest:hash(token)}
}

export async function activeGarage(req,store,now=Date.now,review=false){
 const session=readSession(req,review)
 if(!session)return null
 const account=(await store.read(session.path))?.value
 if(!account?.sessions?.some(s=>s.expires>now() && equal(s.digest,session.digest)))return null
 return {...(review?{reviewItems:account.reviewItems}:{}),owner:account.owner??session.path.slice('accounts/'.length),email:account.email,profileId:account.id,legacy:!account.owner}
}

export const accountKey=(secret,email)=>createHmac('sha256',secret).update(JSON.stringify(['email',email])).digest('hex')
export const reviewAddress=value=>typeof value==='string' && /@(?:sync\.)?review\.invalid$/i.test(value.trim())

export function createGarageHandler({store,secret,sendCode,now=Date.now,follow,history,eraseHistory,push,invoices,review=null,waitForLock=()=>wait(8000)}) {
 if(!secret || secret.length<32)throw new Error('Missing garage secret')
 // The review tenant can use only its own sample document and session switch.
 if(review){
  push=review.push
  invoices=review.invoices
 }
 // Reserved addresses cannot register with the customer service, even when review is disabled.
 const allowedEmail=email=>review?(email===review.email||review.isWorkspace?.(email)===true):!reviewAddress(email)
 const newCode=(purpose,ticket)=>review?review.codeFor(purpose,ticket):String(randomInt(1000000)).padStart(6,'0')
 const currentUser=req=>activeGarage(req,store,now,!!review)
 const mac = (...args) => createHmac('sha256',secret).update(JSON.stringify(args)).digest('hex')
 // A conditional delete must never remove a subsequently re-created account.
 // A pending marker has no email, login sessions or usable credentials.
 async function finishRemoval(path,snapshot){
  if(!snapshot?.value.retiring)return
  if(!review){
   await eraseHistory(snapshot.value.retiring)
   await push?.retire(snapshot.value.retiring)
  }
  await store.remove(path,snapshot.etag)
 }
 return async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  const ok = fields=>res.status(200).json({ok:true,...fields})
  const fail = (status,error)=>res.status(status).json({ok:false,error})
  const throttled = seconds=>{
   res.setHeader('Retry-After',String(seconds))
   return res.status(429).json({ok:false,error:'Příliš mnoho žádostí. Zkuste to prosím později.',retryAfter:seconds})
  }
  try {
   const session=readSession(req,!!review)
   if(req.method==='GET'){
    if(!session)return ok({user:null})
    const account=await currentUser(req)
    if(!account){
     res.setHeader('Set-Cookie',sessionCookie(''))
     return ok({user:null})
    }
    return ok({user:{email:account.email},profileId:account.profileId,legacy:account.legacy})
   }
   if(req.method!=='POST'){
    res.setHeader('Allow','GET, POST')
    return fail(405,'Nepodporovaný požadavek.')
   }
   const {origin,host}=req.headers
   if(!hosts.has(host)||origin!=='https://'+host)return fail(403,'Použijte prosím web PGEX.')
   if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return fail(415,'Neplatný formát.')
   if(Number(req.headers['content-length'])>maxSyncBytes)return fail(413,'Příliš dlouhý požadavek.')
   let data
   try{
    data=req.body
    if(typeof data==='string'){
     if(Buffer.byteLength(data)>maxSyncBytes)return fail(413,'Příliš dlouhý požadavek.')
     data=JSON.parse(data)
    }
    if(!data||typeof data!=='object'||Array.isArray(data))throw new Error()
    const limit=data.action==='sync'?maxSyncBytes:2048
    if(Number(req.headers['content-length'])>limit||Buffer.byteLength(JSON.stringify(data))>limit)return fail(413,'Příliš dlouhý požadavek.')
   }catch{return fail(400,'Neplatný požadavek.')}

   if(data.action==='sync'){
    if(review&&!review.isWorkspace?.(data.account))return fail(403,'Synchronizace není pro sdílený ukázkový účet dostupná.')
    if(!session||!data.account||!data.profileId)return fail(401,'Přihlaste se znovu.')
    const writing=Object.hasOwn(data,'snapshot')
    const fields=writing?['action','account','profileId','revision','snapshot']:['action','account','profileId']
    if(Object.keys(data).some(k=>!fields.includes(k))||writing&&(!Number.isSafeInteger(data.revision)||data.revision<0))
     return fail(400,'Neplatný požadavek na synchronizaci.')
    if(writing&&!validGarage(data.snapshot))return fail(422,'Zkontrolujte počet a obsah vozů, připomínek a konceptů.')
    const result=await update(store,session.path,account=>changeGarage(account,data,a=>
     !a.retiring&&a.id===data.profileId&&a.email===data.account&&
     a.sessions?.some(s=>s.expires>now()&&equal(s.digest,session.digest))))
    if(result.error)return fail(result.error,'Přihlaste se znovu.')
    return ok(result)
   }

   if(data.action==='deleteStart'||data.action==='deleteConfirm'){
    if((!review&&!eraseHistory)||!store.remove)return fail(503,unavailable)
    if(!session)return fail(401,'Přihlaste se znovu.')
    const ts=now(), confirm=data.action==='deleteConfirm'
    const allowed=confirm?['action','account','requestId','code']:['action','account']
    if(Object.keys(data).some(k=>!allowed.includes(k)))return fail(400,invalid)
    const {requestId,code}=data
    if(confirm&&(typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{43}$/.test(requestId)||
      typeof code!=='string'||!/^\d{6}$/.test(code)))return fail(400,invalid)
    const challenge=confirm?requestId:randomToken()
    const digits=confirm?code:newCode('delete',hash(challenge))
    const proof=mac('delete-only',session.digest,challenge,digits)
    const result=await update(store,session.path,account=>{
     if(!account||!allowedEmail(account.email)||typeof data.account!=='string'||data.account!==account.email||
        !account.sessions?.some(s=>s.expires>now()&&equal(s.digest,session.digest)))return {result:'unauthorized'}
     const pending=account.removal
     if(!confirm){
      const times=recent(pending?.times,ts)
      if(times.length>=5)return {result:retry(times[0]+hour,ts)}
      if(times.at(-1)>ts-cooldown*1000)return {result:retry(times.at(-1)+cooldown*1000,ts)}
      const removal={times:[...times,ts],digest:proof,session:session.digest,ticket:hash(challenge),tries:0,expires:ts+lifetime*1000}
      return {next:{...account,removal},result:'sent'}
     }
     if(!pending||pending.tries>=5||pending.expires<=now()||pending.session!==session.digest||
       !equal(pending.ticket,hash(challenge)))return {result:'invalid'}
     if(!equal(pending.digest,proof)){
      return {next:{...account,removal:{...pending,tries:pending.tries+1}},result:'invalid'}
     }
     return {next:{retiring:account.owner??session.path.slice('accounts/'.length)},result:'delete'}
    })
    if(result==='unauthorized')return fail(401,'Přihlaste se znovu.')
    if(result==='invalid')return fail(400,invalid)
    if(typeof result==='number')return throttled(result)
    if(!confirm){
     if(!review)await sendCode(data.account,digits,'delete')
     return ok({requestId:challenge,expiresIn:lifetime,retryAfter:cooldown})
    }
    await finishRemoval(session.path,await store.read(session.path))
    res.setHeader('Set-Cookie',sessionCookie(''))
    return ok({deleted:true,user:null})
   }
   if(data.action==='notifications'&&push){
    if(!session||!data.account)return fail(401,'Přihlaste se znovu.')
    const who=await currentUser(req)
    if(!who||who.email!==data.account||who.profileId!==data.profileId)return fail(401,'Přihlaste se znovu.')
    const probe=data.mode==='probe'
    const fields=['action','account','profileId','mode','platform','watch',probe?'probe':'token']
    if(!['enable','disable','refresh','state','events','probe'].includes(data.mode)||
       Object.keys(data).some(k=>!fields.includes(k)))return fail(400,invalid)
    if(data.platform!==undefined&&data.platform!=='android')return fail(400,invalid)
    const android=data.platform==='android'
    if(data.watch!==undefined&&(!android||typeof data.watch!=='string'||
       !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(data.watch)))return fail(400,invalid)
    const available=push.supports?push.supports(data.platform):(!android&&!!push.enabled)
    const active=s=>s.expires>now()&&equal(s.digest,session.digest)
    const current=(await store.read(session.path))?.value?.sessions?.find(active)
    if(!current)return fail(401,'Přihlaste se znovu.')
    if(probe){
     if(review||!android||!data.watch||typeof data.probe!=='string'||!/^[a-f0-9]{32}$/.test(data.probe))return fail(400,invalid)
     const notReady=()=>fail(409,'Přímá oznámení zatím nejsou na tomto telefonu aktivní.')
     const binding=current.push
     if(!available||!push.probe||binding?.watch!==data.watch||await push.inbox(binding)===null)return notReady()
     // One authenticated installation only. Reserve the cooldown atomically,
     // across all sessions on this profile. No order, invoice or inbox writes.
     const limit=await update(store,session.path,account=>{
      const match=account?.sessions?.find(active)?.push
      if(account?.id!==who.profileId||match?.lease!==binding.lease||match.watch!==data.watch)return {result:false}
      const ts=now(),times=recent(account.notificationTests,ts)
      if(times.length>=10)return {result:retry(times[0]+hour,ts)}
      if(times.at(-1)>ts-60000)return {result:retry(times.at(-1)+60000,ts)}
      return {next:{...account,notificationTests:[...times,ts]},result:true}
     })
     if(limit===false)return notReady()
     if(typeof limit==='number')return throttled(limit)
     // Let the user lock the screen. Check authorization and the device lease
     // again afterwards, including logout, account deletion and opt-out.
     await waitForLock()
     const latest=(await store.read(session.path))?.value
     const target=latest?.sessions?.find(active)?.push
     if(latest?.id!==who.profileId||target?.lease!==binding.lease||target.watch!==data.watch||
        target.token!==binding.token)return notReady()
     if(!await push.probe(target,data.probe))return fail(503,'Zkušební oznámení se nepodařilo odeslat.')
     return ok({accepted:true})
    }
    if(data.mode==='events'){
     if(!android||!data.watch||data.token!==undefined)return fail(400,invalid)
     const events=available&&current.push?.watch===data.watch?await push.inbox(current.push):null
     return ok({enabled:events!==null,available,events:events||[]})
    }
    if(data.mode==='state')return ok({enabled:!!current.push&&android===androidToken(current.push.token)&&
      (!data.watch||data.watch===current.push.watch),available})
    const turningOff=data.mode==='disable'
    const valid=android?androidToken(data.token):typeof data.token==='string'&&/^(?:[a-f0-9]{2}){16,128}$/.test(data.token)
    if(!turningOff&&(!available||!valid))return fail(400,'Oznámení zatím nelze zapnout.')
    if(current.push&&android!==androidToken(current.push.token))return fail(409,invalid)
    if(data.mode==='refresh'&&!current.push)return ok({enabled:false})
    // Keep an active lease on app restart. Rotating it during a delivery can
    // otherwise orphan a pending notice for this same installation.
    if(!turningOff&&android&&data.watch&&current.push?.watch===data.watch&&
       current.push.token===data.token&&await push.inbox(current.push)!==null)return ok({enabled:true})
    const binding=turningOff?null:await push.bind(who.owner,session.path,data.token,current.expires)
    const saved=await update(store,session.path,account=>{
     if(!account||account.id!==who.profileId||!account.sessions?.some(active))return {result:false}
     const sessions=account.sessions.map(({push:old,...rest})=>{
      if(!active(rest))return old?{...rest,push:old}:rest
      if(binding&&android&&data.watch){
       const events=old?.watch===data.watch?old.events:undefined
       return {...rest,push:{...binding,watch:data.watch,...(events?{events}:{})}}
      }
      return binding?{...rest,push:binding}:rest
     })
     if(account.sessions.find(active)?.push?.lease!==current.push?.lease)return {result:false}
     return {next:{...account,sessions},result:true}
    })
    return saved?ok({enabled:!!binding}):fail(409,'Stav oznámení se mezitím změnil.')
   }
   if((data.action==='invoices'||data.action==='invoicePdf')&&invoices){
    const who=await currentUser(req)
    if(!who||who.email!==data.account||who.profileId!==data.profileId)return fail(401,'Přihlaste se znovu.')
    if(data.action==='invoicePdf'){
     if(typeof data.document!=='string'||!/^[a-f0-9-]{36}$/.test(data.document))return fail(404,'Doklad není dostupný.')
     const result=await invoices(who.owner,0,data.document)
     if(!result)return fail(404,'Doklad není dostupný.')
     if((await currentUser(req))?.profileId!==who.profileId)return fail(401,'Přihlaste se znovu.')
     return ok(result)
    }
    if(Object.keys(data).some(k=>!['action','account','profileId','cursor'].includes(k))||
       (data.cursor!=null&&(typeof data.cursor!=='string'||!/^\d{1,8}$/.test(data.cursor))))return fail(400,invalid)
    const page=await invoices(who.owner,Number(data.cursor||0))
    if((await currentUser(req))?.profileId!==who.profileId)return fail(401,'Přihlaste se znovu.')
    return ok(page)
   }
   if(data.action==='history'&&(history||review)){
    const who=await currentUser(req)
    if(!who||who.email!==data.account)return fail(401,'Přihlaste se znovu ke svému účtu.')
    if(Object.keys(data).some(k=>!['action','account','cursor'].includes(k))||
       (data.cursor!=null&&(typeof data.cursor!=='string'||!/^([a-f0-9]{8})-([a-f0-9]{4})-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(data.cursor))))
     return fail(400,'Neplatný požadavek na historii.')
    if(review)return ok({items:who.reviewItems,next:null})
    return ok(await history(who.owner,data.cursor??null))
   }
   if(data.action==='follow'&&(follow||review)){
    const who=await currentUser(req)
    if(!who||who.email!==data.account)return fail(401,'Přihlaste se znovu ke svému účtu.')
    if(!Array.isArray(data.ids)||data.ids.length>12||!data.ids.every(id=>
       typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)))
      return fail(400,'Neplatný seznam poptávek.')
    if(review)return ok({updates:review.updates(who.reviewItems,data.ids)})
    return ok({updates:await follow(who.owner,[...new Set(data.ids)])})
   }
   if(data.action==='logout'){
    if(session)await update(store,session.path,account=>{
     if(!account?.sessions)return {}
     const sessions=account.sessions.filter(s=>s.expires>now()&&!equal(s.digest,session.digest))
     return sessions.length===account.sessions.length?{}:{next:{...account,sessions}}
    })
    res.setHeader('Set-Cookie',sessionCookie(''))
    return ok({user:null})
   }

   if(data.action==='start'){
    const email=typeof data.email==='string'?data.email.trim().toLowerCase():''
    if(!validEmail(email)||!allowedEmail(email)||!['register','login'].includes(data.mode))return fail(400,'Zkontrolujte e-mailovou adresu.')
    const ip=clientNetwork(req)
    if(!ip)return fail(503,unavailable)
    const ts=now(), key=accountKey(secret,email)
    const ipWait=await changeBucket(store,'limits',mac('ip',ip),ts,state=>{
     const times=recent(state?.times,ts)
     if(times.length>=15)return {result:retry(times[0]+hour,ts)}
     return {value:{times:[...times,ts],until:ts+hour}}
    })
    if(ipWait)return throttled(ipWait)
    const path='accounts/'+key
    const current=await store.read(path)
    if(current?.value.retiring)await finishRemoval(path,current)
    const generation=current?.value.id??null
    const nonce=randomToken()
    // The browser already knows this address. Keep it out of pending storage
    // and bind it and the challenge nonce together before looking anything up.
    const ref=Buffer.from(email).toString('base64url')+'.'+nonce
    const requestId=ref+'.'+mac('request',ref)
    const ticket=hash(nonce)
    const code=newCode('login',ticket)
    const digest=mac('otp',requestId,code)
    const wait=await changeBucket(store,'pending',key,ts,state=>{
     const times=recent(state?.times,ts)
     if(times.length>=5)return {result:retry(times[0]+hour,ts)}
     if(times.at(-1)>ts-cooldown*1000)return {result:retry(times.at(-1)+cooldown*1000,ts)}
     return {value:{times:[...times,ts],until:ts+hour,ticket,digest,tries:0,expires:ts+lifetime*1000,generation}}
    })
    if(wait)return throttled(wait)
    try{if(!review)await sendCode(email,code)}catch{
     await changeBucket(store,'pending',key,now(),state=>state?.ticket===ticket?
      {value:{times:state.times,until:state.until}}:{})
     return fail(503,'Kód se nepodařilo odeslat. Zkuste to prosím za chvíli.')
    }
    return ok({requestId,expiresIn:lifetime,retryAfter:cooldown})
   }

   if(data.action!=='verify')return fail(400,'Neplatný požadavek.')
   const {requestId,code}=data
   if(typeof code!=='string'||!/^\d{6}$/.test(code)||typeof requestId!=='string'||
    !/^[A-Za-z0-9_-]{1,340}\.[A-Za-z0-9_-]{43}\.[a-f0-9]{64}$/.test(requestId))return fail(400,invalid)
   const [encoded,nonce,sig]=requestId.split('.')
   if(!equal(sig,mac('request',encoded+'.'+nonce)))return fail(400,invalid)
   const email=Buffer.from(encoded,'base64url').toString()
   if(!allowedEmail(email))return fail(400,invalid)
   const key=accountKey(secret,email)
   const verified=await changeBucket(store,'pending',key,now(),state=>{
    if(!state?.ticket||!equal(state.ticket,hash(nonce))||state.expires<=now()||state.tries>=5)return {}
    const correct=equal(state.digest,mac('otp',requestId,code))
    const value=correct||state.tries>=4?{times:state.times,until:state.until}:{...state,tries:state.tries+1}
    return {value,result:correct?{generation:state.generation}:null}
   })
   if(!verified)return fail(400,invalid)
   const token=key+'.'+randomToken()
   const ts=now()
   const profile=await update(store,'accounts/'+key,existing=>{
    if(existing?.retiring||verified.generation!==(existing?.id??null))return {}
    // Existing accounts keep their links. A new registration always gets a fresh owner.
    const account=existing||{...(review?{reviewItems:review.seed(ts)}:{}),id:randomUUID(),owner:randomBytes(32).toString('hex'),email,createdAt:ts,sessions:[]}
    const sessions=account.sessions.filter(s=>s.expires>ts).slice(-7)
    sessions.push({digest:hash(token),expires:ts+sessionSeconds*1000})
    return {next:{...account,sessions},result:{profileId:account.id,legacy:!account.owner}}
   })
   if(!profile)return fail(400,invalid)
   res.setHeader('Set-Cookie',sessionCookie(review?'review.'+token:token))
   return ok({user:{email},...profile})
  }catch{return fail(503,unavailable)}
 }
}

// A review request has no workshop owner, email or payment side effects.
// Keep just the same compact history fields as the app and preserve the example.
export async function appendReviewItem(req,store,email,{vehicle,service,date},now){
 const session=readSession(req,true)
 if(!session)return null
 const ts=now(),id=randomUUID()
 return update(store,session.path,account=>{
  if(account?.email!==email||!account.reviewItems?.length||
   !account.sessions?.some(s=>s.expires>now()&&equal(s.digest,session.digest)))return {result:null}
  const items=account.reviewItems
  const prior=items.find(r=>r.stage==='sent'&&ts-r.sentAt<60000&&r.vehicle===vehicle&&r.service===service&&r.date===date)
  if(prior)return {result:prior.id}
  const row={id,vehicle,service,date,sentAt:ts,stage:'sent',revision:0,appointment:null}
  return {next:{...account,reviewItems:[row,...items.slice(0,-1).slice(0,8),items.at(-1)]},result:id}
 })
}

export async function limitMailbox(req,store,secret,ts){
 const ip=clientNetwork(req)
 if(!ip)return false
 const key=createHmac('sha256',secret).update('mailbox:'+ip).digest('hex')
 return changeBucket(store,'mail-limits',key,ts,state=>{
  const times=recent(state?.times,ts)
  if(times.length>=30)return {result:false}
  return {value:{times:[...times,ts],until:ts+hour},result:true}
 })
}
