// Server only. No account data, contact details, vehicle names or job numbers in alerts.
import {connect} from 'node:http2'
import {createPrivateKey, sign} from 'node:crypto'

const messages={
 accepted:'Servis přijal vaši zakázku.',
 working:'Na opravě vašeho vozu se pracuje.',
 parts:'Oprava čeká na náhradní díly.',
 ready:'Váš vůz je připraven k převzetí.',
 handed:'Vůz byl předán. Děkujeme, že jste využili naše služby. Rádi vás zase uvidíme!',
 advancePaid:'Zálohu jsme přijali. Děkujeme za platbu.',
 invoicePaid:'Děkujeme za platbu. Vaše faktura je uhrazená.',
 cancelled:'Zakázka byla zrušena.'
}

export function notification(stage){
 if(!Object.hasOwn(messages,stage))return null
 return {aps:{alert:{title:'Moje garáž',body:messages[stage]},sound:'default'}}
}

const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
const topic='cz.pgex.garaz'
export function appleProvider(env=process.env,open=connect){
 const {PGEX_APNS_TEAM_ID:team,PGEX_APNS_KEY_ID:kid,PGEX_APNS_PRIVATE_KEY:source}=env
 if(env.VERCEL_ENV!=='production'||env.PGEX_APNS_ENABLED!=='1'||
    !/^[A-Z0-9]{10}$/.test(team||'')||!/^[A-Z0-9]{10}$/.test(kid||'')||!source)return null
 let key
 try{key=createPrivateKey(source.replaceAll('\\n','\n'))}catch{return null}
 if(key.asymmetricKeyType!=='ec'||key.asymmetricKeyDetails?.namedCurve!=='prime256v1')return null
 let jwt,issued
 function token(){
  const now=Math.floor(Date.now()/1000)
  if(jwt&&now-issued<2700&&issued<=now)return jwt
  const head=encode({alg:'ES256',kid})+'.'+encode({iss:team,iat:now})
  jwt=head+'.'+sign('sha256',Buffer.from(head),{key,dsaEncoding:'ieee-p1363'}).toString('base64url')
  issued=now
  return jwt
 }
 return function send(device,stage,id){
  const payload=notification(stage)
  if(!payload||!validDevice(device))throw Error('Invalid alert')
  // Only Apple's production service, for TestFlight and App Store installations.
  const bearer=token()
  return new Promise(resolve=>{
   const client=open('https://api.push.apple.com')
   const timer=setTimeout(()=>finish('unknown'),4500)
   let settled=false
   function finish(result){
    if(settled)return
    settled=true;clearTimeout(timer);client.destroy();resolve(result)
   }
   client.on('error',()=>finish('unknown'))
   client.once('connect',()=>{
    try{
     const req=client.request({
      ':method':'POST',':path':'/3/device/'+device,authorization:'bearer '+bearer,
      'apns-topic':topic,'apns-push-type':'alert','apns-priority':'10',
      'apns-expiration':String(Math.floor(Date.now()/1000)+3600),
      'apns-collapse-id':id,'content-type':'application/json'
     })
     let status=0,body=''
     req.on('response',headers=>{status=headers[':status']})
     req.on('data',part=>{if(body.length<2048)body+=part})
     req.on('error',()=>finish('unknown'))
     req.on('end',()=>{
      if(status===200)return finish('accepted')
      let reason
      try{reason=JSON.parse(body).reason}catch{}
      if(status===410||reason==='BadDeviceToken'||reason==='DeviceTokenNotForTopic')return finish('invalid')
      finish(status===429||status>=500?'retry':'failed')
     })
     req.end(JSON.stringify(payload))
    }catch{finish('failed')}
   })
  })
 }
}
export const validDevice=token=>typeof token==='string'&&/^(?:[0-9a-f]{2}){16,128}$/.test(token)
