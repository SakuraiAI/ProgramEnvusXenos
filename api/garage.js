import {randomBytes} from 'node:crypto'
import {get,put,del,BlobPreconditionFailedError} from '@vercel/blob'
import {customerUpdates,customerHistory,eraseCustomerHistory} from './workshop.js'
import {activeGarage,createGarageHandler} from '../shared/garage.js'

const pathFor=key=>'moje-garaz/v1/'+(process.env.VERCEL_ENV==='production'?'live':'preview')+'/'+key+'.json'
const store={
 async remove(key,etag){
  if(!etag||!/^accounts\/[a-f0-9]{64}$/.test(key))throw Error('Invalid account')
  await del(pathFor(key),{ifMatch:etag})
 },
 async read(key){
  const result=await get(pathFor(key),{access:'private',useCache:false})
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

// Generate once per private store/environment. Rotating a provider credential
// must not change customer identifiers or log out every session.
async function getSecret(){
 const key='server-key'
 let saved=await store.read(key)
 if(!saved){
  await store.write(key,{value:randomBytes(32).toString('base64url')},null)
  saved=await store.read(key)
 }
 return saved?.value.value
}

export async function verifiedGarage(req,email){
 if(process.env.VERCEL_ENV!=='production'||typeof email!=='string')return null
 const account=await activeGarage(req,store)
 return account&&account.email===email?account.owner:null
}

async function setup(key){
 const secret=await getSecret()
 async function sendCode(email,code,purpose){
  const deleting=purpose==='delete'
  const response=await fetch('https://api.resend.com/emails',{
   method:'POST',signal:AbortSignal.timeout(10000),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
   body:JSON.stringify({
    from:'PGEX Autoservis <poptavky@programenvusxenos.com>',to:[email],
    subject:deleting?'Smazání účtu Moje garáž | PGEX':'Ověřovací kód pro Moji garáž | PGEX',
    text:['Moje garáž  /  PGEX','',...(deleting?['Tento kód slouží pouze k trvalému smazání účtu a jeho historie. Sjednané opravy se nezruší.','']:[]),'Váš ověřovací kód je '+code+'.','',
     'Zadejte ho v aplikaci Moje garáž nebo na webu programenvusxenos.com do 10 minut. Kód nikomu nesdělujte, ani pracovníkům servisu.',
     deleting?'Pokud jste o smazání nežádali, kód nezadávejte. Váš účet zůstane aktivní.':'Pokud jste o kód nežádali, zprávu ignorujte. Bez ověření účet nevznikne.'].join('\n')
   })
  })
  if(!response.ok||!(await response.json()).id)throw new Error('Mail not accepted')
 }
 return createGarageHandler({store,secret,sendCode,follow:customerUpdates,history:customerHistory,eraseHistory:eraseCustomerHistory})
}

let ready
export default async function garage(req,res){
 res.setHeader('Cache-Control','private, no-store')
 if(process.env.VERCEL_ENV!=='production'&&req.method!=='GET'){
  return res.status(403).json({ok:false,error:'Registrace je dostupná jen na hlavním webu PGEX.'})
 }
 const key=process.env.RESEND_API_KEY?.trim()||process.env.ProgramEnvusXenos?.trim()
 const mail=/^re_[A-Za-z0-9_-]+$/.test(key||'')
 const storage=Boolean(process.env.BLOB_READ_WRITE_TOKEN||process.env.BLOB_STORE_ID)
 if(!mail||!storage){
  const missing=[!mail&&'odesílání e-mailů',!storage&&'soukromé úložiště'].filter(Boolean).join(' a ')
  return res.status(503).json({ok:false,error:'Pro přihlášení do garáže zatím chybí '+missing+'.'})
 }
 let handler
 try{
  ready??=setup(key)
  handler=await ready
 }catch{
  ready=undefined
  return res.status(503).json({ok:false,error:'Registrace a přihlášení jsou dočasně nedostupné. Zkuste to prosím později.'})
 }
 return handler(req,res)
}
