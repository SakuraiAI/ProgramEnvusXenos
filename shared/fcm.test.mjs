import {test} from 'node:test'
import assert from 'node:assert/strict'
import {googleProvider,androidToken,verifySender} from './fcm.js'
import {garagePush} from './garage-push.js'
const env={VERCEL_ENV:'production',PGEX_FCM_ENABLED:'1',PGEX_FCM_PROJECT_NUMBER:'123456789012',PGEX_FCM_PROJECT_ID:'unit-demo'}
const android='fcm:'+'a'.repeat(40)+':test-1'
const apple='e1'.repeat(32)
const sign=()=>async()=>'testing'
test('Android receives only a sync hint from the enabled production provider',async()=>{
 for(const bad of [{},{...env,VERCEL_ENV:'preview'},{...env,PGEX_FCM_ENABLED:'0'},{...env,PGEX_FCM_PROJECT_NUMBER:'wrong'},{...env,PGEX_FCM_PROJECT_ID:'wrong/path'}])
  assert.equal(googleProvider(bad),null)
 const sent=[]
 const service=googleProvider(env,async(url,o)=>{sent.push({url,...o});return {ok:true}},sign)
 assert.equal(await service(apple),'invalid')
 assert.equal(await service(android,'invoicePaid','private'),'accepted')
 assert.equal(sent.length,1)
 assert.equal(sent[0].url,'https://fcm.googleapis.com/v1/projects/unit-demo/messages:send')
 assert.deepEqual(JSON.parse(sent[0].body),{message:{token:android.slice(4),data:{action:'sync'},android:{
  priority:'high',ttl:'3600s',collapse_key:'garage-sync',restricted_package_name:'cz.pgex.garaz'}}})
 for(const bad of [apple,'fcm:','fcm:'+apple+' bad',null,7,'fcm:'+apple.repeat(20)])assert.equal(androidToken(bad),false)
})
test('unregistered and permanent failures are distinct from retryable deliveries',async()=>{
 for(const [status,reason,result] of [[404,'UNREGISTERED','invalid'],[403,'SENDER_ID_MISMATCH','failed'],[500,'','retry'],[429,'','retry'],[0,'','retry']]){
  const provider=googleProvider(env,async()=>{
   if(!status)throw Error('offline')
   return {ok:false,status,json:async()=>({error:{details:[{errorCode:reason}]}})}
  },sign)
  assert.equal(await provider(android),result)
 }
})
test('One event reaches both opted in phones. Logout prevents delayed delivery.',async()=>{
 const rows=new Map(),calls=[]
 const store={read:async k=>rows.get(k),write:async(k,value)=>{rows.set(k,{value,etag:'v'});return true}}
 const owner='a'.repeat(64),path='accounts/'+owner
 const receive=p=>async t=>{calls.push([p,t]);return 'accepted'}
 const push=garagePush(store,receive('apple'),()=>10,receive('google'))
 const ios=await push.bind(owner,path,apple,20),andr=await push.bind(owner,path,android,20)
 await store.write(path,{owner,sessions:[ios,andr].map(push=>({push,expires:20}))})
 const leases=(await push.recipients(owner)).map(r=>r.lease)
 assert.equal(leases.length,2)
 const event={stage:'ready',id:'example'}
 assert.deepEqual(await push.deliver(owner,event,leases),[])
 assert.deepEqual(calls,[['apple',apple],['google',android]])
 calls.length=0
 await store.write(path,{owner,sessions:[{push:ios,expires:20}]})
 await push.deliver(owner,event,leases)
 assert.deepEqual(calls,[['apple',apple]])
 await assert.rejects(garagePush(store,receive('apple'),()=>10).bind(owner,path,android,20))
})

test('Vercel uses a federated sender without a private key, only in production',async()=>{
 assert.equal(typeof googleProvider(env),'function')
 const provider=googleProvider(env,async()=>({ok:true}),(email,number)=>{
  assert.equal(email,'garaz-push@unit-demo.iam.gserviceaccount.com')
  assert.equal(number,env.PGEX_FCM_PROJECT_NUMBER)
  return async()=>'fixture'
 })
 assert.equal(await provider(android),'accepted')
})

test('production validation is non-delivering and fails closed before deployment',async()=>{
 const requests=[]
 const check=async(url,o)=>{requests.push(JSON.parse(o.body));return {ok:true}}
 await verifySender({...env,VERCEL_ENV:'preview'},check,sign)
 await verifySender({...env,PGEX_FCM_ENABLED:'0'},check,sign)
 assert.equal(requests.length,0)
 await verifySender(env,check,sign)
 assert.equal(requests.length,1)
 assert.equal(requests[0].validate_only,true)
 assert.equal(requests[0].message.token,undefined)
 assert.equal(requests[0].message.topic,'pgex-validate-only')
 await assert.rejects(verifySender({...env,PGEX_FCM_PROJECT_NUMBER:''},check,sign),/configuration/)
 await assert.rejects(verifySender(env,async()=>({ok:false,status:403}),sign),/FCM HTTP 403/)
 await assert.rejects(verifySender(env,check,()=>async()=>{throw Error('never log this')}),/Authorization or connection unavailable/)
})
