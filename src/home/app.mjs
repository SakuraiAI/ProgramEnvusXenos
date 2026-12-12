import {showAccount} from './account.mjs'
import {openInquiry} from './inquiry.jsx'
import {setupMap} from './map.mjs'
import {setupDevelopment} from './development.mjs'
import {proposalRows,readDecision} from './estimate.mjs'
import {catalog} from './data.mjs'
import {findItems,quote,itemPrice} from './prices.mjs'

 const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)]
 const icon=name=>`<svg aria-hidden="true"><use href="#${name}"/></svg>`
 const esc=str=>String(str??'').replace(/[<>&"']/g,s=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[s]))
 const act=(page,txt,cls='solid')=>`<button type="button" class="button ${cls}" data-open="${page}">${txt}</button>`
 const dialog=$('#drawer'), body=$('#body'), dock=$('#dock'), back=$('#backBtn')
 function onSwipe(element,move){
  let start
  element.addEventListener('touchstart',e=>{start=e.touches.length===1?e.touches[0]:null},{passive:true})
  element.addEventListener('touchcancel',()=>{start=null},{passive:true})
  element.addEventListener('touchend',e=>{
   if(!start)return
   const dx=e.changedTouches[0].clientX-start.clientX,dy=e.changedTouches[0].clientY-start.clientY
   if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.6){
    if(e.cancelable)e.preventDefault()
    move(dx>0?-1:1)
   }
   start=null
  },{passive:false})
 }
 const gallery=$('#gallery')
 const frames=[
  ['pgex-engine.webp','Servis motoru','Mechanik s momentovým klíčem při práci na motoru'],
  ['pgex-precision.webp','Brzdová soustava','Detail brzdového třmenu při servisu'],
  ['pgex-scan.webp','Diagnostika','Mechanik čte hodnoty na diagnostickém přístroji'],
  ['tuning-suspension.webp','Úpravy podvozku','Nastavení sportovního podvozku'],
  ['workshop-hero.jpg','Údržba a opravy','Vůz s otevřenou kapotou v dílně']
 ]
 let frame=0
 function setFrame(n){
  frame=(n+frames.length)%frames.length
  const [src,caption,alt]=frames[frame]
  const still=$('#still')
  still.alt=alt
  still.src='/workshop/'+src
  $('#caption').textContent=caption
  $('#frameNumber').textContent='Ilustrační galerie · '+(frame+1)+' / '+frames.length
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
   still.getAnimations().forEach(a=>a.cancel())
   still.animate([{opacity:.1,transform:'scale(.991)'},{opacity:1,transform:'scale(1)'}],{duration:420,easing:'ease-out'})
  }
 }
 document.addEventListener('click',e=>{
  const button=e.target.closest('[data-gallery]')
  if(!button)return
  if(dialog.open)dialog.close()
  setFrame(Number(button.dataset.gallery))
  gallery.showModal()
 })
 $('#exitGallery').onclick=()=>gallery.close()
 $('#next').onclick=()=>setFrame(frame+1)
 $('#prev').onclick=()=>setFrame(frame-1)
 gallery.addEventListener('keydown',e=>{
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
   e.preventDefault()
   setFrame(frame+(e.key==='ArrowRight'?1:-1))
  }
 })
 onSwipe($('.stage'),direction=>setFrame(frame+direction))
 const onScroll=()=>$('#masthead').classList.toggle('scrolled',window.scrollY>35)
 window.addEventListener('scroll',onScroll,{passive:true});onScroll()

 const catalogState={branch:0,query:'',group:-1,onlyPicked:false}
 const liveBasket=new Set(), demoBasket=new Set()
 let basket=liveBasket
 const demoKey='pgex-studio:requests:1'
 let history=[],temporary=false
 try{
  const raw=JSON.parse(localStorage.getItem(demoKey)||'[]')
  if(Array.isArray(raw))history=raw.filter(x=>x&&typeof x.car==='string'&&Array.isArray(x.jobs))
 }catch{temporary=true}
 function persist(){
  try{localStorage.setItem(demoKey,JSON.stringify(history));temporary=false}catch{temporary=true}
 }
 const draft={car:'',date:'',name:'',phone:'',message:''}
 const stack=[]
 let page='',garageCar='',newEntry
 function openPanel(view,replace=false){
  if(dialog.open&&!replace)stack.push({page,top:body.scrollTop})
  if(!dialog.open){stack.length=0}
  if(view==='prices'||view==='parts'||view==='scan'||view==='regular'){
   Object.assign(catalogState,{branch:view==='parts'?1:0,group:view==='scan'?0:view==='regular'?1:-1,query:'',onlyPicked:false})
   view='catalog'
  }
  page=view
  render()
  if(!dialog.open)dialog.showModal()
  body.focus({preventScroll:true})
 }
 function previous(){
  const state=stack.pop()
  if(!state)return dialog.close()
  page=state.page;render();body.scrollTop=state.top;body.focus({preventScroll:true})
 }
 function render(){
  basket=page==='book'||page==='review'||stack.some(entry=>entry.page==='book')?demoBasket:liveBasket
  dialog.dataset.view=page
  back.hidden=stack.length===0
  dock.hidden=true;dock.innerHTML=''
  body.scrollTop=0
  switch(page){
   case 'privacy':showPrivacy();break
   case 'menu':body.innerHTML=$('#navigation').innerHTML;break
   case 'catalog':showCatalog();break
   case 'book':showBooking();break
   case 'garage':showAccount({body,openDemo:()=>openPanel('demo'),openInquiry:()=>openInquiry()});break
   case 'demo':showGarage();break
   case 'development':renderDevelopment();break
   case 'success':showSuccess();break
   case 'review':review();break
   default:describe(page)
  }
 }
 function title(name,sub){return `<p class="eyebrow">${sub}</p><h2 tabindex="-1" id="panelTitle">${name}</h2>`}
 function bottom(content){dock.hidden=false;dock.innerHTML=content}
 $('#dismiss').onclick=()=>dialog.close()
 back.onclick=previous
 dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()})
 document.addEventListener('click',e=>{
  if(e.target.closest('[data-inquiry]')&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey){
   e.preventDefault()
   if(dialog.open)dialog.close()
   openInquiry(quote(liveBasket).selected.map(item=>item.name))
   return
  }
  const action=e.target.closest('[data-open]')
  if(action)openPanel(action.dataset.open)
  if(e.target.closest('#drawer a[href^="#"]'))dialog.close()
 })
 const details={
  diagnostics:['Diagnostika','Autoservis PGEX','pgex-scan.webp','Rozsvítila se kontrolka, motor ztrácí výkon nebo při rozjezdu něco klepe? Popište nám, kdy problém nastává. Podle příznaků zvolíme kontrolu a vysvětlíme vám, co jsme zjistili.','Načtení závad, kontrola dobíjení i prohlídka vozu před koupí. Další zásahy s vámi nejdřív probereme.','scan','Ceny diagnostiky'],
  maintenance:['Servis a opravy','Autoservis PGEX','pgex-precision.webp','Od výměny oleje a filtrů přes kontrolu brzd až po opravy podvozku. Při domluvě nám pomůže nájezd a informace o posledním servisu.','Po prohlídce se dohodneme na rozsahu práce i ceně. Při převzetí vozu vám ukážeme, co jsme opravili.','prices','Ceník servisu'],
  tuning:['Tuning a úpravy','PGEX Performance','tuning-suspension.webp','Na každodenní jízdu, víkendové okresky nebo okruh? Podle využití auta s vámi projdeme možnosti úprav podvozku, brzd i pohonného ústrojí.','Nejdřív ověříme vhodnost dílů pro váš model. V ceníku najdete přesný rozsah montáže nebo počet hodin u zakázkových úprav.','parts','Ceník tuningu'],
  about:['O PGEX','Program Envus Xenos','workshop-hero.jpg','V Horoměřicích se staráme o každodenní údržbu, opravy i individuální úpravy aut. Každou zakázku začínáme rozhovorem o tom, jak vůz používáte.','Vedle dílny rozvíjíme vlastní servisní software PGEX Core a připravujeme koncept sportovního vozu Revenant.']
 }
 function describe(key){
  const [name,sub,pic,p1,p2,price,button]=details[key]
  body.innerHTML=title(name,sub)+`<img class="detail" src="/workshop/${pic}" alt=""><p class="lead">${p1}</p><p class="copy">${p2}</p>`
  if(key==='maintenance')body.innerHTML+='<div class="topics"><button class="text-btn" data-open="diagnostics">Jak probíhá diagnostika?</button></div>'
  if(key==='about')body.innerHTML+='<p class="notice">Obrázky jsou ilustrační. <a class="under" href="/o-nas">Více o PGEX</a></p>'
  bottom(key==='about'?'<a class="button solid" href="#vyvoj">Vývoj PGEX</a><a class="button glass" href="#kontakt">Kontakt</a>':
     act(price,button)+'<button id="serviceBook" class="button glass">Poptat službu</button>')
  if($('#serviceBook'))$('#serviceBook').onclick=()=>{openInquiry([name])}
 }
 function showCatalog(){
  body.innerHTML=title('Ceník služeb','Kalkulace práce')+`
   <p class="copy">Vyberte práce pro svůj vůz. Cena zahrnuje jednu jednotku každé práce. Díly a materiál se účtují zvlášť.</p>
   <div class="filter"><div class="switch" aria-label="Typ služeb" role="group"><button data-branch="0">Autoservis</button><button data-branch="1">Tuning</button></div>
   <label class="find">${icon('search')}<input type="search" placeholder="Hledat práci" aria-label="Hledat práci" value="${esc(catalogState.query)}"></label>
   <label class="select"><select id="group" aria-label="Kategorie prací"></select></label></div>
   <div class="result-meta"><span id="results" role="status"></span><button id="picked"></button></div>
   <div id="rows"></div>`
  const {branch}=catalogState
  $$('.switch button').forEach(b=>{
   b.setAttribute('aria-pressed',+b.dataset.branch===branch)
   b.onclick=()=>{Object.assign(catalogState,{branch:+b.dataset.branch,query:'',group:-1,onlyPicked:false});showCatalog();body.scrollTop=0;$('.switch button[aria-pressed=true]').focus({preventScroll:true})}
  })
  $('#group').innerHTML='<option value="-1">Všechny kategorie</option>'+catalog[branch].map((g,i)=>`<option value="${i}">${esc(g.category)}</option>`).join('')
  $('#group').value=catalogState.group
  $('#group').onchange=e=>{catalogState.group=+e.target.value;catalogState.onlyPicked=false;listRows()}
  $('.find input').oninput=e=>{catalogState.query=e.target.value;catalogState.onlyPicked=false;listRows()}
  $('#picked').onclick=()=>{catalogState.onlyPicked=!catalogState.onlyPicked;listRows()}
  $('#rows').addEventListener('click',e=>{
   const row=e.target.closest('[data-job]')
   if(!row)return
   const id=row.dataset.job
   if(basket.has(id))basket.delete(id);else basket.add(id)
   if(catalogState.onlyPicked){listRows();return}
   row.setAttribute('aria-pressed',basket.has(id));row.querySelector('i').innerHTML=icon(basket.has(id)?'tick':'plus')
   estimate()
  })
  listRows()
 }
 function listRows(){
  const {branch,group,query,onlyPicked}=catalogState
  const filtered=onlyPicked?quote(basket).selected:findItems(branch,query,group)
  $('#results').textContent=(onlyPicked?'Vybrané práce':'Počet prací')+' · '+filtered.length
  let prev=''
  $('#rows').innerHTML=filtered.map(item=>{
   const heading=item.category!==prev?`<h3>${esc(item.category)}</h3>`:''
   prev=item.category
   return heading+`<button class="job" data-job="${item.id}" aria-pressed="${basket.has(item.id)}">
    <span>${esc(item.name)}${item.scope?`<small>${esc(item.scope)}${item.workHours?' · '+item.workHours+' h':''}</small>`:''}</span>
    <strong>${itemPrice(item)}</strong><i>${icon(basket.has(item.id)?'tick':'plus')}</i></button>`
  }).join('') || `<p class="notice">${onlyPicked?'Zatím nemáte vybrané žádné práce.':'Nic jsme nenašli. Zkuste jiný název nebo kategorii.'}</p><button class="text-btn" id="showAll">Zobrazit všechny práce</button>`
  if($('#showAll'))$('#showAll').onclick=()=>{Object.assign(catalogState,{query:'',group:-1,onlyPicked:false});showCatalog();body.scrollTop=0}
  estimate()
 }
 function estimate(){
  const q=quote(basket)
  $('#picked').textContent=catalogState.onlyPicked?'Zpět do ceníku':'Můj výběr ('+basket.size+')'
  $('#picked').setAttribute('aria-pressed',catalogState.onlyPicked)
  bottom(`<div class="total" aria-live="polite"><small>Odhad práce</small><b>${q.label}</b></div><button id="proceed" class="button solid">${stack.at(-1)?.page==='book'?'Hotovo':'Připravit poptávku'}</button>`)
  $('#proceed').onclick=()=>stack.at(-1)?.page==='book'?previous():openInquiry(q.selected.map(item=>item.name))
 }


 function today(){
  return new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())
 }
 function asDate(value){
  if(!value)return 'Dle dohody'
  const [y,m,d]=value.split('-')
  return `${Number(d)}. ${Number(m)}. ${y}`
 }
 function selection(ids,edit=false){
  const q=quote(ids)
  return `<section class="summary"><div class="summary-top"><h3>Vybrané práce</h3>${edit?'<button type="button" class="under" data-open="prices">Upravit výběr</button>':''}</div>
   ${q.selected.map(item=>`<div class="line"><span>${esc(item.name)}</span><strong>${itemPrice(item)}</strong>${edit?`<button type="button" aria-label="Odebrat ${esc(item.name)}" data-remove="${item.id}">${icon('close')}</button>`:''}</div>`).join('')}
   ${q.selected.length?`<div class="line final-line"><span>Odhad práce</span><strong>${q.label}</strong></div><p class="fine">Za jednu jednotku každé práce. Bez dílů, kapalin, licencí a dalších nákladů. Rozsah a konečnou cenu potvrdí servis.</p>`:'<p class="copy">Stačí popsat problém nebo si vybrat práce v ceníku.</p>'}
  </section>`
 }
 function showBooking(){
  body.innerHTML=title('Zkušební poptávka','Moje garáž · Ukázka')+`
   <p class="notice">Vyzkoušejte si postup s fiktivními údaji. Nic neodesíláme a termín zůstane volný.</p>
   <div id="selection">${selection(basket,true)}</div>
   <form id="request" autocomplete="off">
    <div class="fields">
    <label class="wide">Značka a model vozu<input name="car" placeholder="Např. Porsche 911 Carrera GTS" value="${esc(draft.car)}" maxlength="64" required pattern=".*\\S.*"></label>
    <label class="wide">Co potřebujete vyřešit?<textarea rows="3" maxlength="1000" name="message" placeholder="Popište závadu nebo požadovaný servis." required>${esc(draft.message)}</textarea></label>
    <label>Jméno<input name="name" required placeholder="Jan Novák" value="${esc(draft.name)}" maxlength="60" pattern=".*\\S.*"></label>
    <label>Telefon<input type="tel" name="phone" required placeholder="123 456 789" value="${esc(draft.phone)}" maxlength="24"></label>
    <label class="wide">Preferovaný den (volitelné)<input type="date" name="date" min="${today()}" max="2099-12-31" value="${esc(draft.date)}"></label>
    </div>
    <button class="under" type="button" id="sample">Doplnit ukázkové údaje</button>
    <p class="fine">V garáži se v tomto prohlížeči uloží jen vůz, vybrané práce a navržený den. Kontaktní údaje ani popis neukládáme.</p>
   </form>`
  bottom('<button class="button solid" form="request" type="submit">Zkontrolovat poptávku</button>')
  const f=$('#request')
  $('#selection').onclick=e=>{
   const remove=e.target.closest('[data-remove]')
   if(!remove)return
   basket.delete(remove.dataset.remove)
   $('#selection').innerHTML=selection(basket,true)
  }
  f.oninput=e=>{
   draft[e.target.name]=e.target.value;e.target.setCustomValidity('')
  }
  $('#sample').onclick=()=>{
   const examples={car:'Porsche 911 Carrera GTS',message:basket.size?'Prosím o kontrolu vozu a provedení vybraných prací.':'Prosím o kontrolu brzd a výměnu oleje.',name:'Jan Novák',phone:'123 456 789'}
   for(const [key,value] of Object.entries(examples)){
    const field=f.elements.namedItem(key)
    if(!field.value.trim()){field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}))}
   }
   f.querySelector('[name="car"]').focus()
  }
  f.onsubmit=e=>{
   e.preventDefault()
   for(const key of ['car','message','name','phone','date'])draft[key]=f.elements.namedItem(key).value.trim()
   const message=f.elements.namedItem('message'),phone=f.elements.namedItem('phone')
   message.setCustomValidity(draft.message?'':'Popište, co potřebujete vyřešit.')
   phone.setCustomValidity(/^\+?[0-9]{9,15}$/.test(draft.phone.replace(/[ \u00a0()-]/g,''))?'':'Zadejte telefonní číslo s 9 až 15 číslicemi.')
   if(f.reportValidity())openPanel('review')
  }
 }
 function review(){
  body.innerHTML=title('Kontrola poptávky','Pouze ukázka')+`
   <dl class="facts">${[['Vozidlo',draft.car],['Požadavek',draft.message],['Kontakt',draft.name+' · '+draft.phone],['Preferovaný den',asDate(draft.date)]].map(([key,v])=>`<div><dt>${key}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
   ${basket.size?selection(basket):''}
   <p class="notice">Tento krok uloží ukázku do vaší garáže. Servis nic neobdrží a žádný termín se nezarezervuje.</p>`
  bottom('<button id="edit" class="button glass">Upravit</button><button id="save" class="button solid">Uložit do garáže</button>')
  $('#edit').onclick=previous
  $('#save').onclick=()=>{
   $('#save').disabled=true
   newEntry={car:draft.car,jobs:[...basket],date:draft.date,created:today()}
   garageCar=draft.car;history.unshift(newEntry);persist()
   basket.clear()
   for(const key of Object.keys(draft))draft[key]=''
   stack.length=0;openPanel('success',true)
  }
 }
 function showSuccess(){
  body.innerHTML=title('Ukázka je v garáži.','Hotovo')+`<p class="lead">${esc(newEntry.car)}</p>
  <p class="copy">Zkušební poptávku najdete v sekci Moje garáž. Do servisu nic neodešlo. Skutečnou návštěvu si domluvte přímo s PGEX.</p>
  ${temporary?'<p class="notice">Úložiště není dostupné. Záznam zmizí po obnovení stránky.</p>':''}
  ${newEntry.jobs.length?selection(newEntry.jobs):''}`
  bottom('<button class="button solid" id="savedGarage">Otevřít garáž</button><a href="#kontakt" class="button glass">Kontakt</a>')
  $('#savedGarage').onclick=()=>{garageTab='requests';openPanel('demo',true)}
 }

 const showPrivacy=setupMap({body,title,bottom,dialog})

 // These are fictional customer records for the two views of the demo only.
 const exampleCar='Porsche 911 Carrera GTS'
 const secondCar='Mercedes-Benz C 220 d'
 const demoVehicles=new Map([
  [exampleCar,{photo:'interior.webp',km:'32 150',year:'2022',services:[
    {date:'20. 8. 2026',km:'28 400',title:'Výměna oleje a filtru',items:[['Práce',560],['Olej a filtr',3120]],code:'PG-084'},
    {date:'9. 3. 2026',km:'21 100',title:'Kontrola brzd',items:[['Kontrola přední a zadní nápravy',700]],code:'PG-031'}
  ]}],
  [secondCar,{photo:'pgex-scan.webp',km:'81 340',year:'2019',services:[
    {date:'7. 11. 2026',km:'81 340',title:'Diagnostika a výměna baterie',items:[['Diagnostika',350],['Výměna baterie',350],['Baterie',3450]],code:'PG-119'}
  ]}]
 ])
 const currency=n=>n.toLocaleString('cs-CZ')+' Kč'
 const sum=rows=>currency(rows.reduce((total,row)=>total+row[1],0))
 const bill=rows=>'<div class="breakdown">'+rows.map(([t,v])=>`<div><span>${t}</span><b>${currency(v)}</b></div>`).join('')+`<div><strong>Celkem</strong><strong>${sum(rows)}</strong></div></div>`
 const quoteKey='pgex-studio:sample-approval:1'
 let activeDemo=false,garageTab='overview',device='web',demoEstimate=readDecision(null)
 try{demoEstimate=readDecision(localStorage.getItem(quoteKey))}catch{}
 function saveDecision(minutes,approved){
  demoEstimate={minutes,approved}
  try{localStorage.setItem(quoteKey,JSON.stringify(demoEstimate))}catch{}
 }
 const renderDevelopment=setupDevelopment({
  openPanel,body,bill,decision:()=>demoEstimate,
  openGarage(tab,minutes){
   if(tab==='overview'&&!demoEstimate.approved)saveDecision(minutes,false)
   garageCar=exampleCar;garageTab=tab;device='web'
   openPanel('demo')
  }
 })
 function access(){
   body.innerHTML=`<div class="entrance">
    <img class="welcome-photo" alt="" src="/workshop/interior.webp">
    <div class="welcome-copy">
     <p class="eyebrow">Ukázka zákaznického účtu</p>
     <h2 id="panelTitle">Moje garáž</h2>
     <p class="lead">Vaše vozy a servisní zakázky na webu i v mobilu.</p>
     <p class="copy">Jan Novák má v servisu dvě auta. Přihlaste se do jeho ukázkového účtu a vyzkoušejte si schválení opravy.</p>
     <button id="enterDemo" class="button solid">${icon('person')}Přihlásit se jako Jan Novák</button>
     <p class="fine">Fiktivní účet bez hesla. Ukázka je oddělená od skutečného servisu.</p>
     <details><summary>Jak si založím vlastní účet?${icon('plus')}</summary>
      <p class="copy">Zadejte svůj e-mail a potvrďte ho kódem ze zprávy. Ukázková vozidla ani zakázky se do vašeho účtu nepřenesou.</p>
      <button type="button" class="under" id="ownAccount">Registrace a přihlášení</button>
     </details>
    </div>
   </div>`
   $('#ownAccount').onclick=()=>stack.at(-1)?.page==='garage'?previous():openPanel('garage',true)
   $('#enterDemo').onclick=()=>{activeDemo=true;refreshGarage()}
 }
 function refreshGarage(focus){
  showGarage()
  body.scrollTop=0
  ;(focus&&$(focus)||body).focus({preventScroll:true})
 }
 function statusPanel(){
   if(garageCar!==exampleCar)return `<div class="blank-state">${icon('tick')}<h3>Bez otevřených zakázek</h3><p class="copy">Pro tento vůz zatím není rozpracovaná žádná oprava.</p><button class="button solid" data-book-car>Zkusit poptávku</button></div>`
   const {approved,minutes}=demoEstimate
   const proposal=proposalRows(minutes)
   return `<div class="order-head"><span>Zakázka PG-128</span><span class="state">${approved?'Cena schválena':'Čeká na vás'}</span></div>
    <h3>Servis předních brzd</h3>
    <p class="copy">${approved?'Schválili jste cenovou nabídku. Servis nyní může zahájit opravu.':'Technik po kontrole doporučuje vyměnit přední brzdové destičky. Před zahájením práce čeká na váš souhlas.'}</p>
    ${bill(proposal)}
    <div class="decision" aria-live="polite">${approved?`<p class="approved">${icon('tick')}Nabídka schválena za ${sum(proposal)}</p><button class="under" id="undoApproval">Vrátit ukázku před schválení</button>`:`<button class="button solid" id="approve">Schválit v ukázce za ${sum(proposal)}</button>`}</div>
    <p class="fine">${approved?'Přepněte zobrazení a zkontrolujte stejný stav zakázky.':'Jde o zkoušku. Schválením nevznikne objednávka ani platba.'}</p>`
 }
 function pastJobs(car){
   if(!car)return '<p class="copy">Historie je k dispozici až po přiřazení vozu servisem.</p>'
   return car.services.map(job=>`<details class="past"><summary><span><b>${job.title}</b><small>${job.date} · ${job.km} km</small></span>${icon('plus')}</summary>${bill(job.items)}<button class="under" data-report="${job.code}">Zobrazit fakturu ${job.code}</button></details>`).join('')
 }
 function files(car){
   if(!car)return '<p class="copy">K tomuto vozu nejsou k dispozici žádné dokumenty.</p>'
   return car.services.map(job=>`<details class="past invoice" id="invoice-${job.code}"><summary>${icon('file')}<span><b>Faktura ${job.code}</b><small>${job.date} · ${sum(job.items)}</small></span>${icon('plus')}</summary><p class="fine">Vzorový dokument bez účetní platnosti</p><p>${job.title} · ${job.km} km</p>${bill(job.items)}<button type="button" class="under" data-download="${job.code}">Stáhnout ukázku (.txt)</button></details>`).join('')
 }
 function requests(){
   const rows=history.map((entry,i)=>({entry,i})).filter(({entry})=>entry.car===garageCar)
   return (rows.length?rows.map(({entry,i},index)=>`<details class="record" ${index===0?'open':''}><summary>Koncept z ${esc(asDate(entry.created))}${icon('plus')}</summary>
    <p>Navržený termín · ${esc(asDate(entry.date))}</p>${entry.jobs.length?selection(entry.jobs):'<p>Rozsah a cena dle domluvy.</p>'}
    <button data-delete="${i}" class="under">Odstranit koncept</button></details>`).join(''):'<p class="copy">Zatím nemáte uloženou poptávku pro tento vůz.</p>')+
    '<p class="fine">Koncepty zůstávají v tomto prohlížeči. Do servisu nic neodešlo.</p><button class="button solid" data-book-car>Zkusit poptávku</button>'
 }
 const garagePages=[
  ['overview','Zakázka','card',statusPanel],['past','Historie','history',pastJobs],
  ['files','Dokumenty','file',files],['requests','Poptávky','calendar',requests]
 ]
 function showGarage(){
  if(!activeDemo)return access()
  const cars=[...new Set([exampleCar,secondCar,...history.map(x=>x.car)])]
  if(!cars.includes(garageCar))garageCar=exampleCar
  const car=demoVehicles.get(garageCar)
  const [,heading,,view]=garagePages.find(([id])=>id===garageTab)
  body.innerHTML=`<div class="account">
    <div class="account-bar">
     <div><p class="eyebrow">Ukázkový účet</p><h2 id="panelTitle">Moje garáž</h2></div>
     <div class="profile">${icon('person')}<span>Jan Novák</span><button class="under" id="logout">Odhlásit se</button></div>
    </div>
    <div class="device-bar">
     <div role="group" class="devices" aria-label="Zobrazení účtu">${[['web','Web','laptop'],['app','Aplikace','phone']].map(([id,t,s])=>`<button data-device="${id}" aria-pressed="${device===id}">${icon(s)}${t}</button>`).join('')}</div>
     <span>Obě zobrazení sdílejí data jen v tomto prohlížeči.</span>
    </div>
    <div class="portal-layout ${device==='app'?'mobile':''}">
     <section class="car-panel" aria-label="Zvolený vůz">
      <img src="/workshop/${car?.photo||'workshop-hero.jpg'}" alt="">
      <div class="vehicle-data">
       <label class="sr" for="cars">Vybrat vůz</label>
       <div class="select"><select id="cars">${cars.map((c,i)=>`<option value="${i}" ${garageCar===c?'selected':''}>${esc(c)}</option>`).join('')}</select></div>
       <div class="odometer">${car?car.year+' · '+car.km+' km · Přiřazeno servisem':'Místní koncept · Bez ověření servisem'}</div>
       <div class="vehicle-tools"><button class="button glass" data-book-car>Zkusit poptávku</button><button class="under" id="newCar">${icon('plus')}Další vůz</button></div>
      </div>
     </section>
     <section class="garage-content" aria-label="${heading}">
      <div class="garage-tabs" role="group" aria-label="Informace o voze">${garagePages.map(([id,text,s])=>`<button data-page="${id}" aria-pressed="${id===garageTab}">${icon(s)}${text}</button>`).join('')}</div>
      <div class="garage-view">${view(car)}</div>
     </section>
    </div>
    <p class="fine account-note">Další vůz přidáte uložením nové poptávky. V reálném účtu by servis nejdřív ověřil vaše oprávnění k vozu a teprve poté zpřístupnil jeho historii.</p>
   </div>`
  $('#logout').onclick=()=>{
   activeDemo=false;garageTab='overview';garageCar='';device='web';refreshGarage('#enterDemo')
  }
  $('#cars').onchange=e=>{
   garageCar=cars[e.target.selectedIndex]
   garageTab=demoVehicles.has(garageCar)?'overview':'requests'
   refreshGarage('#cars')
  }
  for(const btn of $$('.account [data-device]'))btn.onclick=()=>{
   device=btn.dataset.device;refreshGarage('[data-device="'+device+'"]')
  }
  for(const btn of $$('.account [data-page]'))btn.onclick=()=>{
   garageTab=btn.dataset.page;const top=body.scrollTop
   refreshGarage('[data-page="'+garageTab+'"]')
   body.scrollTop=top
   $('.garage-tabs').scrollIntoView({block:'nearest'})
  }
  for(const btn of $$('.account [data-book-car], #newCar'))btn.onclick=()=>{
   draft.car=btn.id==='newCar'?'':garageCar
   openPanel('book')
   if(btn.id==='newCar')$('[name="car"]').focus()
  }
  const decision=$('#approve')||$('#undoApproval')
  if(decision)decision.onclick=()=>{
   const top=body.scrollTop
   const approved=decision.id==='approve'
   saveDecision(demoEstimate.minutes,approved)
   refreshGarage(approved?'#undoApproval':'#approve')
   body.scrollTop=top
   $('.decision').scrollIntoView({block:'nearest'})
  }
  for(const btn of $$('.account [data-report]'))btn.onclick=()=>{
   garageTab='files';refreshGarage()
   const doc=document.getElementById('invoice-'+btn.dataset.report)
   doc.open=true;doc.querySelector('summary').focus()
   doc.scrollIntoView({block:'nearest'})
  }
  for(const btn of $$('.account [data-download]'))btn.onclick=()=>{
   const job=car.services.find(item=>item.code===btn.dataset.download)
   const lines=['PGEX | Vzorová faktura '+job.code,'Ukázkový dokument bez účetní platnosti','',garageCar,job.date+' · '+job.km+' km',job.title,'',...job.items.map(([t,v])=>t+'  '+currency(v)),'Celkem  '+sum(job.items)]
   const link=document.createElement('a')
   link.href=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/plain;charset=utf-8'}))
   link.download='PGEX-ukazka-'+job.code+'.txt'
   link.click()
   setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  for(const btn of $$('.account [data-delete]'))btn.onclick=()=>{
   const confirm=document.createElement('div')
   confirm.className='delete-confirm'
   confirm.innerHTML='<span>Odstranit tento koncept?</span><button class="under">Zrušit</button><button class="under">Odstranit</button>'
   btn.hidden=true;btn.after(confirm)
   confirm.firstElementChild.nextElementSibling.onclick=()=>{confirm.remove();btn.hidden=false;btn.focus()}
   confirm.lastElementChild.onclick=()=>{
    history.splice(Number(btn.dataset.delete),1);persist()
    refreshGarage('[data-page="requests"]')
   }
   confirm.querySelector('button').focus()
  }
 }
 window.addEventListener('storage',e=>{
  if(e.key!==quoteKey)return
  demoEstimate=readDecision(e.newValue)
  if(dialog.open&&page==='development'&&$('#rd-send'))renderDevelopment()
  if(dialog.open&&page==='demo'&&activeDemo&&garageCar===exampleCar&&garageTab==='overview')refreshGarage()
 })
 function openGarageLink(){
  if(location.hash==='#moje-garaz'&&!dialog.open)openPanel('garage')
 }
 window.addEventListener('hashchange',openGarageLink)
 dialog.addEventListener('close',()=>{
  if(location.hash==='#moje-garaz')window.history.replaceState(null,'',location.pathname+location.search)
 })
 openGarageLink()
