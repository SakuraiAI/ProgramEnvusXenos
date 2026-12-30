import {getReview} from './garage.js'
import {reviewConfig} from '../shared/review.js'

const host='programenvusxenos.com'
const endpoint='/api/review'
const createAddress=`<details><summary>Test garage sync</summary>
<p>Enter the original credentials supplied in App Review Information above. Generate one address per review and use it on both devices. Enter fictional information only.</p>
<button name="action" value="workspace">Create test address</button></details>`
function form(generated=''){
 // Only the server-generated address may be prefilled. Never reflect a submitted field.
 if(generated&&!/^[0-9a-f]{64}@sync\.review\.invalid$/.test(generated))throw Error('Invalid test address')
 return `<form action="${endpoint}" method="post">
<label>Email<input required type="email" name="email" autocomplete="${generated?'off':'username'}" autocapitalize="none" maxlength="100" value="${generated}"></label>
<label>Inbox password<input required type="password" name="password" autocomplete="current-password" maxlength="64"></label>
<button>View current codes</button>
${generated?'':createAddress}</form>`
}
function page(message){
 return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review inbox | Moje garáž</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;padding:clamp(20px,7vw,56px) 20px;max-width:31rem;color:#f4f4f4;background:#101114;font:1rem/1.5 system-ui}
strong{color:#eac67a}h1{font-size:1.75rem;margin:.5rem 0}p{color:#d2d3d5}
label,input,button{display:block;width:100%;font:inherit}label{margin-top:1.25rem}
input,button,article{margin-top:.5rem;border-radius:.65rem;padding:.8rem}input,article{background:#1b1d22;color:inherit;border:1px solid #747781}
button{color:#171513;background:#eac67a;border:0;font-weight:650;margin-top:1.5rem;cursor:pointer}
a{color:#eac67a;display:inline-block;padding:1rem 0}output{font:bold 2rem monospace;display:block;letter-spacing:.1em}
details{margin-top:1.75rem}summary{cursor:pointer;color:#eac67a}code{overflow-wrap:anywhere;-webkit-user-select:all;user-select:all;display:block;padding:1rem 0;color:#eac67a;font-size:1.1rem}
</style><main><strong>PGEX · Moje garáž</strong><h1>Review inbox</h1>${message}</main></html>`
}
export default async function inbox(req,res){
 res.setHeader('Cache-Control','private, no-store, max-age=0')
 res.setHeader('X-Robots-Tag','noindex, nofollow')
 res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
 res.setHeader('Referrer-Policy','same-origin')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Content-Type','text/html; charset=utf-8')
 const show=(status,html)=>res.status(status).send(page(html))
 if(req.headers.host!==host||!reviewConfig())return res.status(404).send('Not found')
 if(req.method==='GET')return show(200,`<p>For sync, open “Test garage sync” below before signing in. For the shared demo, request a code in the app first. Only test addresses are supported.</p><p>Documents includes a fictional paid invoice. The repair notification switch is simulated for this session. No repair alerts are delivered in this test account.</p>${form()}`)
 if(req.method!=='POST')return show(405,'<p>Method not allowed.</p>')
 if(req.headers.origin!=='https://'+host||
  !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||'')||
  Number(req.headers['content-length'])>1024)return show(403,'<p>Use the inbox form.</p>')
 try{
  const body=typeof req.body==='string'?Object.fromEntries(new URLSearchParams(req.body)):req.body
  const review=await getReview()
  const result=await review.inbox(req,body?.email,body?.password,body?.action==='workspace')
  if(result.status===429)return show(429,'<p>Too many attempts. Try again later.</p>')
  if(result.status!==200)return show(403,'<p role="alert">Check the email and inbox password.</p>'+form())
  if(result.address)return show(200,`<h2>Your sync test address</h2>
   <p>Copy this address now. Use the same one on both devices. The inbox does not list previous addresses.</p>
   <code>${result.address}</code>
   <p>In the app, request a sign-in code for this address. Return here and enter the original inbox password for the prefilled address. Choose “View current codes”. Wait at least one minute between requests.</p>
   <p>Use fictional data only. This profile is isolated from customers and the workshop. You can delete it in the app after testing.</p>`+form(result.address))
  const codes=result.messages.map(({purpose,code,expires})=>{
   const label=purpose==='login'?'Sign in':'Delete this test account'
   const time=new Date(expires).toISOString().slice(11,19)
   return `<article><b>${label}</b><output>${code}</output>Expires at ${time} UTC</article>`
  }).join('')
  return show(200,(codes||'<p>No active code. Request one in Moje garáž first.</p>')+
   `<p>Return to the app to enter your six-digit code. Use only fictional details in this test account.</p><a href="${endpoint}">Check again</a>`)
 }catch{return show(503,'<p>Inbox temporarily unavailable. Please try again.</p>')}
}
