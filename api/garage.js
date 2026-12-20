import {livePush} from '../shared/garage-push.js'
import {privateStore,getSecret} from '../shared/garage-store.js'
import {reviewRoute,reviewConfig,reviewService} from '../shared/review.js'
import {customerInvoices,customerUpdates,customerHistory,eraseCustomerHistory} from './workshop.js'
import {activeGarage,createGarageHandler} from '../shared/garage.js'

const store=privateStore('moje-garaz/v1/'+(process.env.VERCEL_ENV==='production'?'live':'preview'))

export async function getReview(){
 const config=reviewConfig()
 if(!config)return null
 const storage=privateStore('moje-garaz/review/v1/'+config.id)
 return reviewService(config,storage,await getSecret(storage))
}

export async function verifiedGarage(req,email){
 if(process.env.VERCEL_ENV!=='production'||typeof email!=='string')return null
 const account=await activeGarage(req,store)
 return account&&account.email===email?account.owner:null
}

async function setup(key){
 const secret=await getSecret(store)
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
 return createGarageHandler({store,secret,sendCode,push:livePush,invoices:customerInvoices,follow:customerUpdates,history:customerHistory,eraseHistory:eraseCustomerHistory})
}

let ready
export default async function garage(req,res){
 res.setHeader('Cache-Control','private, no-store')
 if(process.env.VERCEL_ENV!=='production'&&req.method!=='GET'){
  return res.status(403).json({ok:false,error:'Registrace je dostupná jen na hlavním webu PGEX.'})
 }
 if(reviewRoute(req)){
  try{
   const review=await getReview()
   if(review)return await review.garage(req,res)
   if(req.method==='GET')return res.status(200).json({ok:true,user:null})
   return res.status(401).json({ok:false,error:'Testovací účet není dostupný.'})
  }catch{return res.status(503).json({ok:false,error:'Testovací účet je dočasně nedostupný.'})}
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
