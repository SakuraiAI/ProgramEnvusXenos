// Keep the challenge only in this tab while the user checks their inbox.
// The session itself belongs to the server. Never store the verification code.
let pending

export function showAccount({body, openDemo, openInquiry}){
 const dialog=body.closest('dialog')
 body.innerHTML=`<section class="entrance garage-auth">
  <img class="welcome-photo" alt="" src="/workshop/interior.webp">
  <div class="welcome-copy">
   <p class="eyebrow">Zákaznický účet PGEX</p>
   <h2 tabindex="-1" id="panelTitle">Moje garáž</h2>
   <div class="auth-step"></div>
   <p class="auth-error" role="alert"></p>
   <div class="auth-demo">
    <button type="button" class="under">Vyzkoušet ukázku</button>
    <span>Ukázka používá fiktivní údaje.</span>
   </div>
  </div>
 </section>`
 const root=body.querySelector('.garage-auth')
 const step=root.querySelector('.auth-step')
 const error=root.querySelector('.auth-error')
 const find=selector=>step.querySelector(selector)
 const controller=new AbortController()
 let timer, busy=false
 function dispose(){
  controller.abort()
  clearInterval(timer)
  observer.disconnect()
  dialog.removeEventListener('close',onClose)
  root.remove()
 }
 function onClose(){if(!dialog.open)dispose()}
 const observer=new MutationObserver(()=>{if(!body.contains(root))dispose()})
 observer.observe(body,{childList:true})
 dialog.addEventListener('close',onClose)
 root.querySelector('.auth-demo button').onclick=()=>openDemo()

 function render(html){
  clearInterval(timer)
  error.textContent=''
  step.innerHTML=html
  body.scrollTop=0
 }
 function setBusy(value){
  busy=value
  step.setAttribute('aria-busy',String(value))
  for(const control of step.querySelectorAll('button,input')){
   if(control.tagName==='INPUT')control.readOnly=value
   else control.disabled=value||control.hasAttribute('data-wait')
  }
 }
 function countdown(button,until){
  clearInterval(timer)
  const label=button.textContent
  function tick(){
   if(!root.isConnected)return dispose()
   const seconds=Math.max(0,Math.ceil((until-Date.now())/1000))
   button.toggleAttribute('data-wait',seconds>0)
   button.disabled=busy||seconds>0
   button.textContent=seconds?`${label} za ${seconds} s`:label
   if(!seconds)clearInterval(timer)
  }
  timer=setInterval(tick,1000)
  tick()
 }
 async function request(payload,onSuccess,onFailure){
  if(busy)return
  error.textContent=''
  setBusy(true)
  let result
  try{
   const response=await fetch('/api/garage',{
    credentials:'same-origin',cache:'no-store',signal:controller.signal,
    ...(payload?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}:{})
   })
   result=await response.json()
   if(!response.ok||result?.ok!==true){
    result={error:result?.error,retryAfter:result?.retryAfter}
   }
  }catch{
   result={}
  }
  if(controller.signal.aborted||!root.isConnected||!dialog.open)return
  setBusy(false)
  if(result.ok)return onSuccess(result)
  onFailure?.(Number(result.retryAfter)||0)
  error.textContent=typeof result.error==='string'&&result.error
   ?result.error:'Spojení se nezdařilo. Zkuste to prosím znovu.'
 }

 function start(mode,email){
  request({action:'start',mode,email},({requestId,expiresIn,retryAfter})=>{
   const now=Date.now()
   pending={mode,email,requestId,expires:now+expiresIn*1000,resend:now+retryAfter*1000}
   verification(pending)
  },seconds=>{
   if(seconds>0){
    const until=Date.now()+seconds*1000
    if(pending)pending.resend=until
    countdown(find('[data-resend]')||find('[type=submit]'),until)
   }
  })
 }

 function entry(mode='register',email=''){
  pending=undefined
  render(`<div class="switch" role="group" aria-label="Přístup do garáže">
    <button type="button" data-mode="register">Registrace</button>
    <button type="button" data-mode="login">Přihlášení</button>
   </div>
   <p class="copy" id="authHelp"></p>
   <form method="post">
    <label for="garageEmail">E-mail</label>
    <input id="garageEmail" type="email" placeholder="vas@email.cz" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="254" aria-describedby="authHelp" required>
    <button type="submit" class="button solid">Poslat ověřovací kód</button>
   </form>
   <a class="auth-privacy" href="/cookies.html#moje-garaz" target="_blank" rel="noopener">Ochrana osobních údajů</a>`)
  const input=find('input')
  input.value=email
  function select(next){
   mode=next
   error.textContent=''
   for(const button of step.querySelectorAll('[data-mode]')){
    button.setAttribute('aria-pressed',String(button.dataset.mode===mode))
   }
   find('#authHelp').textContent=mode==='register'
    ?'Účet si založíte bez hesla. Pokud už účet máte, kód vás rovnou přihlásí.'
    :'Přihlaste se kódem z e-mailu. Pokud účet ještě nemáte, po ověření vám ho založíme.'
  }
  select(mode)
  for(const button of step.querySelectorAll('[data-mode]')){
   button.onclick=()=>select(button.dataset.mode)
  }
  find('form').onsubmit=event=>{
   event.preventDefault()
   if(!find('[type=submit]').disabled)start(mode,input.value.trim())
  }
 }

 function verification(challenge){
  const {email,mode,requestId,expires,resend}=challenge
  render(`<p class="copy" id="authHelp">Na adresu <strong dir="auto"></strong> jsme poslali šestimístný kód. Platí do <time></time>.</p>
   <form method="post">
    <label for="garageCode">Ověřovací kód</label>
    <input id="garageCode" type="text" inputmode="numeric" pattern="[0-9]{6}" title="Zadejte šest číslic" autocomplete="one-time-code" aria-describedby="authHelp" required>
    <button type="submit" class="button solid">Ověřit kód</button>
   </form>
   <div class="auth-links">
    <button type="button" class="under" data-resend>Poslat znovu</button>
    <button type="button" class="under" data-edit>Jiný e-mail</button>
   </div>`)
  find('strong').textContent=email
  find('time').textContent=new Date(expires).toLocaleTimeString('cs-CZ',{hour:'2-digit',minute:'2-digit'})
  const input=find('input')
  input.oninput=()=>{
   input.value=input.value.replace(/[\s-]/g,'').slice(0,6)
   input.removeAttribute('aria-invalid')
   error.textContent=''
  }
  find('form').onsubmit=event=>{
   event.preventDefault()
   request({action:'verify',requestId,code:input.value},({user})=>signedIn(user),()=>{
    input.setAttribute('aria-invalid','true')
    input.focus()
    input.select()
   })
  }
  const resendButton=find('[data-resend]')
  resendButton.onclick=()=>start(mode,email)
  countdown(resendButton,resend)
  find('[data-edit]').onclick=()=>{
   entry(mode,email)
   find('input').focus()
   find('input').select()
  }
  input.focus()
 }

 function signedIn(user){
  pending=undefined
  render(`<p class="auth-identity">Přihlášeni jako <strong dir="auto"></strong></p>
   <h3>Vaše garáž je zatím prázdná</h3>
   <p class="copy">Propojení účtu s vozidly a servisní historií připravujeme. Už teď nám můžete poslat poptávku.</p>
   <button type="button" class="button solid">Poptat servis</button>
   <button type="button" class="under">Odhlásit se</button>`)
  find('strong').textContent=user.email
  find('.solid').onclick=()=>{
   dialog.close()
   openInquiry()
  }
  find('.under').onclick=()=>request({action:'logout'},()=>{
   entry('login')
   find('input').focus()
  })
  root.querySelector('h2').focus({preventScroll:true})
 }

 function session(){
  render('<p class="copy" role="status">Ověřujeme přihlášení…</p>')
  request(null,({user})=>{
   if(user)return signedIn(user)
   if(pending&&pending.expires>Date.now())return verification(pending)
   entry()
  },()=>{
   render('<button type="button" class="button solid">Zkusit znovu</button>')
   find('button').onclick=session
  })
 }
 session()
}
