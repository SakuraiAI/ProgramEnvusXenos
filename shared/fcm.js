// Server-only adapter. A message carries only a wake-up signal. Status, account,
// document IDs and message text stay off the Google delivery channel.
import {IdentityPoolClient} from 'google-auth-library'
import {getVercelOidcToken} from '@vercel/oidc'

export const androidToken=value=>typeof value==='string'&&/^fcm:[A-Za-z0-9_:\-]{32,1024}$/.test(value)
const scope='https://www.googleapis.com/auth/firebase.messaging'
function authorize(email,number){
 const client=new IdentityPoolClient({
  type:'external_account',
  audience:'//iam.googleapis.com/projects/'+number+'/locations/global/workloadIdentityPools/garaz-vercel/providers/vercel',
  subject_token_type:'urn:ietf:params:oauth:token-type:jwt',
  token_url:'https://sts.googleapis.com/v1/token',
  subject_token_supplier:{getSubjectToken:async()=>getVercelOidcToken()},
  service_account_impersonation_url:'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+email+':generateAccessToken',
  scopes:[scope]
 })
 return async()=> (await client.getAccessToken()).token
}

export function googleProvider(env=process.env,request=fetch,createTokenSource=authorize){
 return sender(env,request,createTokenSource,false)
}

function sender(env,request,createTokenSource,validate){
 const {PGEX_FCM_PROJECT_ID:project,PGEX_FCM_PROJECT_NUMBER:number}=env
 if(env.VERCEL_ENV!=='production'||env.PGEX_FCM_ENABLED!=='1'||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project||'')||
    !/^[1-9][0-9]{5,19}$/.test(number||''))return null
 const access=createTokenSource('garaz-push@'+project+'.iam.gserviceaccount.com',number)
 return async function signal(token,stage,nonce){
  const probe=!validate&&stage==='probe'
  if(probe&&(typeof nonce!=='string'||!/^[a-f0-9]{32}$/.test(nonce)))return 'invalid'
  if(!validate&&!androidToken(token))return 'invalid'
  try{
   const signal=AbortSignal.timeout(validate?16000:6000)
   const bearer=await Promise.race([access(),new Promise((_,reject)=>
    signal.addEventListener('abort',()=>reject(Error('Timeout')),{once:true}))])
   if(!bearer)return 'failed'
   const response=await request('https://fcm.googleapis.com/v1/projects/'+project+'/messages:send',{
    method:'POST',redirect:'error',signal,
    headers:{authorization:'Bearer '+bearer,'content-type':'application/json'},
    body:JSON.stringify({...(validate?{validate_only:true}:{}),message:{
     ...(validate?{topic:'pgex-validate-only'}:{token:token.slice(4)}),data:probe?{action:'sync',probe:nonce}:{action:'sync'},
     android:{priority:'high',ttl:probe?'60s':'3600s',collapse_key:probe?'garage-probe':'garage-sync',restricted_package_name:'cz.pgex.garaz'}}})
   })
   if(response.ok)return 'accepted'
   if(validate)return 'FCM HTTP '+response.status
   if(response.status===429||response.status>=500)return 'retry'
   const result=await response.json()
   return result?.error?.details?.some(item=>item?.errorCode==='UNREGISTERED')?'invalid':'failed'
  }catch(error){
   if(validate){
    const status=Number(error?.response?.status)
    return status?'Federated authorization HTTP '+status:'Authorization or connection unavailable'
   }
   return 'retry'
  }
 }
}

// Vercel runs this in the build, before it promotes a production deployment.
// No customer token, data store, or workshop operation is involved.
export async function verifySender(env=process.env,request=fetch,createTokenSource=authorize){
 if(env.VERCEL_ENV!=='production'||env.PGEX_FCM_ENABLED!=='1')return
 const validate=sender(env,request,createTokenSource,true)
 if(!validate)throw Error('Missing Firebase project configuration')
 const result=await validate()
 if(result!=='accepted')throw Error('Firebase validation failed: '+result)
 console.log('Firebase sender authorized. Validation only, no delivery.')
}
