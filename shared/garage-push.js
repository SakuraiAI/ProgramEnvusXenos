import {createHash,randomUUID} from 'node:crypto'
import {appleProvider,validDevice} from './apns.js'
import {privateStore} from './garage-store.js'

const ownerOf=(account,path)=>account.owner??path.slice('accounts/'.length)
const ownerPath=owner=>'push-owners/'+owner
const digest=token=>createHash('sha256').update(token).digest('hex')
const bucket=hash=>'push-devices/'+hash.slice(0,2)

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
export function garagePush(store,provider,now=Date.now){
 async function bind(owner,path,token,expires){
  if(!provider||!validDevice(token))throw Error('Notifications unavailable')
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
 async function recipients(owner){
  if(!provider)return []
  const path=(await store.read(ownerPath(owner)))?.value.path
  if(!path||!/^accounts\/[a-f0-9]{64}$/.test(path))return []
  const account=(await store.read(path))?.value
  if(!account?.sessions||ownerOf(account,path)!==owner)return []
  const valid=await Promise.all(account.sessions.map(async session=>{
   const {token,lease}=session.push||{}
   if(!lease||!validDevice(token)||session.expires<=now())return null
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
   const result=await provider(token,event.stage,event.id)
   if(result==='retry'){retry.push(lease);return}
   if(result==='invalid'){
    await change(store,path,account=>{
     if(!account?.sessions?.some(s=>s.push?.lease===lease))return
     return {...account,sessions:account.sessions.map(({push,...rest})=>push?.lease===lease?rest:push?{...rest,push}:rest)}
    })
   }else if(result!=='accepted')console.error('Apple notification delivery unconfirmed')
  }))
  return retry
 }
 return {enabled:!!provider,bind,retire,recipients,deliver}
}
export const livePush=garagePush(privateStore('moje-garaz/v1/live'),appleProvider())
