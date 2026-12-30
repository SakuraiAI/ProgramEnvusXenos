import {androidToken,googleProvider} from './fcm.js'
import {createHash,randomUUID} from 'node:crypto'
import {appleProvider,validDevice,notification} from './apns.js'
import {privateStore} from './garage-store.js'

const ownerOf=(account,path)=>account.owner??path.slice('accounts/'.length)
const ownerPath=owner=>'push-owners/'+owner
const digest=token=>createHash('sha256').update(token).digest('hex')
const bucket=hash=>'push-devices/'+hash.slice(0,2)
// A single FCM wake-up can cover several workshop events. The payload stays
// empty of business data. Only the opted-in session can read its own inbox.
const recentNotices=(binding,ts)=>(binding.events||[]).filter(e=>e.at>ts-3600000)

async function change(store,key,modify){
 for(let attempt=0;attempt<6;attempt++){
  const row=await store.read(key)
  const next=modify(row?.value)
  if(!next||await store.write(key,next,row?.etag??null))return
 }
 throw Error('Concurrent notification update')
}

// Tokens are held only inside authenticated sessions. The reverse index holds
// an opaque account path and the device bucket only a digest and a random lease.
export function garagePush(store,provider,now=Date.now,google=null){
 const sender=token=>androidToken(token)?google:validDevice(token)?provider:null
 const enabled=!!(provider||google)
 const supports=platform=>platform==='android'?!!google:!!provider
 async function bind(owner,path,token,expires){
  if(!sender(token))throw Error('Notifications unavailable')
  await change(store,ownerPath(owner),previous=>{
   if(previous?.retired||previous&&previous.path!==path)throw Error('Owner no longer active')
   if(!previous)return {path}
  })
  const hash=digest(token),lease=randomUUID()
  await change(store,bucket(hash),old=>{
   const next=Object.fromEntries(Object.entries(old||{}).filter(([,v])=>v.expires>now()))
   next[hash]={lease,expires}
   return next
  })
  return {token,lease}
 }
 async function retire(owner){
  await change(store,ownerPath(owner),old=>old?.retired?null:{retired:true})
 }
 async function inbox(binding){
  if(!binding?.watch||!androidToken(binding.token))return null
  const hash=digest(binding.token)
  const device=(await store.read(bucket(hash)))?.value[hash]
  if(!device||device.lease!==binding.lease||device.expires<=now())return null
  return recentNotices(binding,now()).map(({key,stage})=>({key,stage}))
 }
 async function remember(path,lease,event){
  if(!notification(event.stage))return false
  const key=digest(JSON.stringify([lease,event.id,event.revision??0,event.stage])).slice(0,32)
  let active=false
  await change(store,path,account=>{
   const session=account?.sessions?.find(s=>s.expires>now()&&s.push?.lease===lease)
   active=!!session
   if(!session?.push.watch)return
   const events=recentNotices(session.push,now())
   if(events.some(e=>e.key===key))return
   events.push({key,stage:event.stage,at:now()})
   const next={...session,push:{...session.push,events:events.slice(-64)}}
   return {...account,sessions:account.sessions.map(s=>s===session?next:s)}
  })
  return active
 }
 async function recipients(owner){
  if(!enabled)return []
  const path=(await store.read(ownerPath(owner)))?.value.path
  if(!path||!/^accounts\/[a-f0-9]{64}$/.test(path))return []
  const account=(await store.read(path))?.value
  if(!account?.sessions||ownerOf(account,path)!==owner)return []
  const valid=await Promise.all(account.sessions.map(async session=>{
   const {token,lease}=session.push||{}
   if(!lease||!sender(token)||session.expires<=now())return null
   const hash=digest(token)
   const latest=(await store.read(bucket(hash)))?.value[hash]
   if(latest?.lease!==lease||latest.expires<=now())return null
   return {lease,token,path}
  }))
  return valid.filter(Boolean)
 }
 async function deliver(owner,event,leases){
  const active=await recipients(owner)
  const retry=[]
  await Promise.all(active.filter(entry=>leases.includes(entry.lease)).map(async entry=>{
   const {lease,path,token}=entry
   if(androidToken(token)){
    try{if(!await remember(path,lease,event))return}
    catch{retry.push(lease);return}
   }
   const result=await sender(token)(token,event.stage,event.id)
   if(result==='retry'){retry.push(lease);return}
   if(result==='invalid'){
    await change(store,path,account=>{
     if(!account?.sessions?.some(s=>s.push?.lease===lease))return
     return {...account,sessions:account.sessions.map(({push,...rest})=>push?.lease===lease?rest:push?{...rest,push}:rest)}
    })
   }else if(result!=='accepted')console.error('Notification delivery unconfirmed')
  }))
  return retry
 }
 async function probe(binding,nonce){
  if(!google||typeof nonce!=='string'||!/^[a-f0-9]{32}$/.test(nonce)||await inbox(binding)===null)return false
  return await google(binding.token,'probe',nonce)==='accepted'
 }
 return {enabled,supports,bind,retire,recipients,deliver,inbox,probe}
}
export const livePush=garagePush(privateStore('moje-garaz/v1/live'),appleProvider(),Date.now,googleProvider())
