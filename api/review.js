import {getReview} from './garage.js'
import {reviewConfig} from '../shared/review.js'

const host='programenvusxenos.com'
const endpoint='/api/review'
const form=`<form action="${endpoint}" method="post">
<label>Email<input required type="email" name="email" autocomplete="username" autocapitalize="none" maxlength="100"></label>
<label>Inbox password<input required type="password" name="password" autocomplete="current-password" maxlength="64"></label>
<button>View current codes</button></form>`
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
 if(req.method==='GET')return show(200,`<p>First request a code in the app. Open this inbox with the credentials in App Review Information. Only the test account is supported.</p><p>Documents includes a fictional paid invoice. The repair notification switch is simulated for this session. No repair alerts are delivered in this test account.</p>${form}`)
 if(req.method!=='POST')return show(405,'<p>Method not allowed.</p>')
 if(req.headers.origin!=='https://'+host||
  !/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||'')||
  Number(req.headers['content-length'])>1024)return show(403,'<p>Use the inbox form.</p>')
 try{
  const body=typeof req.body==='string'?Object.fromEntries(new URLSearchParams(req.body)):req.body
  const review=await getReview()
  const result=await review.inbox(req,body?.email,body?.password)
  if(result.status===429)return show(429,'<p>Too many attempts. Try again later.</p>')
  if(result.status!==200)return show(403,'<p role="alert">Check the email and inbox password.</p>'+form)
  const codes=result.messages.map(({purpose,code,expires})=>{
   const label=purpose==='login'?'Sign in':'Delete this test account'
   const time=new Date(expires).toISOString().slice(11,19)
   return `<article><b>${label}</b><output>${code}</output>Expires at ${time} UTC</article>`
  }).join('')
  return show(200,(codes||'<p>No active code. Request one in Moje garáž first.</p>')+
   `<p>Return to the app to enter your six-digit code. Use only fictional details in this shared test account.</p><a href="${endpoint}">Check again</a>`)
 }catch{return show(503,'<p>Inbox temporarily unavailable. Please try again.</p>')}
}
