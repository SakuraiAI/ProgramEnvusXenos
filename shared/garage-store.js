import {randomBytes} from 'node:crypto'
import {get,put,del,BlobPreconditionFailedError} from '@vercel/blob'

export function privateStore(prefix){
 const pathFor=key=>prefix+'/'+key+'.json'
 // Read the original review JSON. A compressed response can have a different
 // ETag than the stored object. Keep the exact ETag for conditional PUT/DELETE.
 const reviewRead=prefix.startsWith('moje-garaz/review/')?{headers:{'Accept-Encoding':'identity'}}:{}
 return {
  async remove(key,etag){
   if(!etag||!/^accounts\/[a-f0-9]{64}$/.test(key))throw Error('Invalid account')
   await del(pathFor(key),{ifMatch:etag})
  },
  async read(key){
   const result=await get(pathFor(key),{access:'private',useCache:false,...reviewRead})
   if(!result)return null
   if(result.statusCode!==200 || !result.blob.etag)throw new Error('Storage unavailable')
   return {value:await new Response(result.stream).json(),etag:result.blob.etag}
  },
  async write(key,value,etag){
   try{
    await put(pathFor(key),JSON.stringify(value),{
     access:'private',addRandomSuffix:false,contentType:'application/json',
     ...(etag===null?{allowOverwrite:false}:{ifMatch:etag,allowOverwrite:true})
    })
    return true
   }catch(error){
    if(error instanceof BlobPreconditionFailedError)return false
    // First-write conflicts can surface as a generic BlobError. Re-read,
    // but never switch to an unconditional overwrite.
    if(etag===null && await this.read(key))return false
    throw error
   }
  }
 }
}

// Generate once per private store/environment. Rotating a provider credential
// must not change customer identifiers or log out every session.
export async function getSecret(store){
 const key='server-key'
 let saved=await store.read(key)
 if(!saved){
  await store.write(key,{value:randomBytes(32).toString('base64url')},null)
  saved=await store.read(key)
 }
 return saved?.value.value
}
