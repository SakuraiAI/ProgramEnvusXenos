// Offline factory for the delivery tests. The production handler still has to write a queue entry.
import {registerHooks} from 'node:module'
import assert from 'node:assert/strict'
export const inbox=new Map()
export const failure={mode:'ok',writes:0}
export function resetInbox(mode='ok'){
 inbox.clear()
 failure.mode=mode
 failure.writes=0
}
Object.assign(process.env,{VERCEL_ENV:'production',BLOB_READ_WRITE_TOKEN:'offline-test-only'})
globalThis.inquiryStorageForTests={
 async put(path,data,opts){
  assert.equal(opts.access,'private')
  assert.equal(opts.allowOverwrite,false)
  assert.match(path,/^service-inquiries\/v1\/live\//)
  failure.writes++
  if(failure.mode==='offline'||(failure.mode==='temporary'&&failure.writes<3))throw Error('Storage down')
  if(inbox.has(path))throw Error('Already stored')
  inbox.set(path,data)
  if(failure.mode==='lost')throw Error('Response lost')
 },
 async get(path,opts){
  assert.equal(opts.access,'private')
  assert.equal(opts.useCache,false)
  if(!inbox.has(path))return null
  return {statusCode:200,stream:inbox.get(path)}
 }
}
registerHooks({resolve(name,context,next){
 if(name==='@vercel/blob')return {url:'data:text/javascript,export const {put,get,del,list,BlobPreconditionFailedError}=globalThis.inquiryStorageForTests',shortCircuit:true}
 return next(name,context)
}})
