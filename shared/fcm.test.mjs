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

import {createHash} from 'node:crypto'
import {createGarageHandler} from './garage.js'

// A public request can never name a destination or supply notification text.
async function probeFixture(){
 const rows=new Map(),sent=[]
 let ts=1000000,version=0
 const store={
  async read(k){return structuredClone(rows.get(k))},
  async write(k,value,etag){
   if((rows.get(k)?.etag??null)!==etag)return false
   rows.set(k,{value,etag:String(++version)})
   return true
  }
 }
 const google=googleProvider(env,async(url,o)=>{sent.push(JSON.parse(o.body).message);return {ok:true}},sign)
 const now=()=>ts, push=garagePush(store,null,now,google)
 const owner='b'.repeat(64),path='accounts/'+owner,key=owner+'.'+'x'.repeat(43)
 const email='probe@example.test',profileId='local'
 const watch='00000000-0000-4000-8000-000000000001'
 const expires=ts+8640000
 const binding=await push.bind(owner,path,android,expires)
 const sibling=await push.bind(owner,path,android+'two',expires)
 const digest=createHash('sha256').update(key).digest('hex')
 const account={owner,email,id:profileId,sessions:[{digest,expires,push:{...binding,watch}},
  {digest:'f'.repeat(64),expires,push:{...sibling,watch}}]}
 await store.write(path,account,null)
 const body={action:'notifications',mode:'probe',platform:'android',profileId,account:email,watch,probe:'a'.repeat(32)}
 const host='programenvusxenos.com'
 async function send(overrides={},waitForLock=async()=>{},cookie=key){
  const res={setHeader(){},status(code){this.code=code;return this},json(obj){this.data=obj}}
  await createGarageHandler({secret:'s'.repeat(64),store,now,push,waitForLock})({
    method:'POST',headers:{host,origin:'https://'+host,'content-type':'application/json',cookie:'__Host-pgex-garage='+cookie},
    body:{...body,...overrides}
  },res)
  return res
 }
 return {send,rows,path,sent,body,expire:()=>{ts=expires},rotate:()=>push.bind(owner,path,android,expires),advance:()=>{ts+=60000}}
}

test('probe wakes just the requested installation and never adds service events',async()=>{
 const {send,sent,body,rows,path,advance}=await probeFixture()
 const sessions=structuredClone(rows.get(path).value.sessions)
 const results=await Promise.all([send(),send()])
 assert.deepEqual(results.map(r=>r.code).sort(),[200,429])
 assert.deepEqual(results.find(r=>r.code===200).data,{ok:true,accepted:true})
 assert.deepEqual(sent,[{token:android.slice(4),data:{action:'sync',probe:body.probe},
  android:{priority:'high',ttl:'60s',collapse_key:'garage-probe',restricted_package_name:'cz.pgex.garaz'}}])
 assert.deepEqual(rows.get(path).value.sessions,sessions)
 for(let i=1;i<10;i++){advance();assert.equal((await send()).code,200)}
 advance();assert.equal((await send()).code,429)
})

test('probe rejects foreign payloads, anonymous callers and missing or wrong watches',async()=>{
 const {send,sent}=await probeFixture()
 assert.equal((await send({},undefined,'')).code,401)
 for(const patch of [{token:android},{text:'other'},{platform:'ios'},{platform:undefined},{watch:undefined},
  {probe:'untrusted'},{probe:42},{probe:undefined},{mode:'enable',token:android},{mode:'events'}])
  assert.equal((await send(patch)).code,400)
 assert.equal((await send({profileId:'other'})).code,401)
 assert.equal((await send({watch:'00000000-0000-4000-8000-000000000009'})).code,409)
 assert.equal(sent.length,0)
})

test('probe cancels if the phone is disabled, replaced, expired, logged out or removed during delay',async()=>{
 for(const change of ['disable','rotate','expire','logout','delete']){
  const {send,sent,rows,path,expire,rotate}=await probeFixture()
  const result=await send({},async()=>{
   const account=rows.get(path).value
   if(change==='disable')delete account.sessions[0].push
   if(change==='rotate')await rotate()
   if(change==='expire')expire()
   if(change==='logout')account.sessions.shift()
   if(change==='delete')rows.delete(path)
  })
  assert.ok(result.code>=400)
  assert.equal(sent.length,0)
 }
})
