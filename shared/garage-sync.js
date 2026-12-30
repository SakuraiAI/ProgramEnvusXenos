// One bounded document lives inside the private account. The same conditional
// write protects it against stale clients, simultaneous logouts and deletion.
const shape=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&
 Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k))
const text=(v,max)=>typeof v==='string'&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(v)
const name=v=>text(v,120)&&v.trim()===v&&v.length>0
const normal=v=>v.normalize('NFC').toLowerCase()
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v)
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v
const unique=(items,key)=>new Set(items.map(key)).size===items.length
const list=(v,n)=>Array.isArray(v)&&v.length<=n
const detailKeys=['description','name','phone','email']
const details=v=>v===null||(shape(v,detailKeys)&&text(v.description,1500)&&text(v.name,100)&&text(v.phone,40)&&text(v.email,254))
const reminderTypes=['Výměna oleje','Autoservis','Pneuservis','Příprava na STK']
export const maxSyncBytes=131072
export const blankGarage=()=>({cars:[],reminders:[],drafts:[],removed:[]})
export function validGarage(v){
 if(!shape(v,['cars','reminders','drafts','removed'])||!list(v.cars,150)||!list(v.reminders,48)||
    !list(v.drafts,20)||!list(v.removed,100)||Buffer.byteLength(JSON.stringify(v))>112000)return false
 if(!v.cars.every(c=>shape(c,['name','year','km'])&&name(c.name)&&
     typeof c.km==='string'&&(c.km===''||/^\d{1,7}$/.test(c.km))&&typeof c.year==='string'&&
     (c.year===''||(/^\d{4}$/.test(c.year)&&+c.year>=1886&&+c.year<=new Date().getUTCFullYear()+1))))return false
 const cars=new Set(v.cars.map(c=>normal(c.name)))
 if(cars.size!==v.cars.length)return false
 const inGarage=r=>uuid(r.key)&&name(r.vehicle)&&cars.has(normal(r.vehicle))
 return v.reminders.every(r=>shape(r,['key','vehicle','service','date','when'])&&inGarage(r)&&
   reminderTypes.includes(r.service)&&day(r.date)&&Number.isSafeInteger(r.when)&&r.when>0&&r.when<253402300800000)&&
   unique(v.reminders,r=>r.key)&&unique(v.reminders,r=>normal(r.vehicle)+'\0'+r.service)&&
   v.drafts.every(d=>shape(d,['key','vehicle','service','date','details'])&&inGarage(d)&&
    text(d.service,100)&&(d.date===''||day(d.date))&&details(d.details))&&
   unique(v.drafts,d=>d.key)&&v.removed.every(uuid)&&unique(v.removed,k=>k)
}

export function changeGarage(account,data,authorized){
 if(!account||!authorized(account))return {result:{error:401}}
 const revision=account.garageSync?.revision??0
 const snapshot=account.garageSync?.snapshot??blankGarage()
 const reply={revision,snapshot,profileId:account.id}
 if(!Object.hasOwn(data,'snapshot'))return {result:reply}
 if(data.revision!==revision)return {result:{...reply,conflict:true}}
 const garageSync={revision:revision+1,snapshot:data.snapshot}
 return {next:{...account,garageSync},result:{revision:garageSync.revision,profileId:account.id}}
}
