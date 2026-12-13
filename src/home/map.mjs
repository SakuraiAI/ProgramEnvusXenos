import {COOKIE_PREFERENCES_KEY,canLoadGoogleMap,createCookiePreferences,readCookiePreferences,saveCookiePreferences} from '../cookiePreferencesModel.js'

export function setupMap({body,title,bottom,dialog}){
 const get=id=>document.getElementById(id)
 let storage
 try{storage=localStorage}catch{}
 let choice=readCookiePreferences(storage)
 let dismissed=false

 function sync(){
  const allowed=canLoadGoogleMap(choice)
  get('map-consent').hidden=Boolean(choice)||dismissed
  get('map-cover').hidden=allowed
  get('map-target').hidden=!allowed
  get('map-off').hidden=!allowed
  if(!allowed){
   get('map-target').replaceChildren()
  }else if(!get('map-target').firstChild){
   const map=document.createElement('iframe')
   map.title='Google mapa — Suchdolská 710, Horoměřice'
   map.referrerPolicy='no-referrer'
   map.allowFullscreen=true
   map.loading='lazy'
   map.src='https://maps.google.com/maps?q=Suchdolsk%C3%A1%20710%2C%20Horom%C4%9B%C5%99ice%2C%20%C4%8Cesko&z=16&output=embed'
   get('map-target').append(map)
  }
  if(get('map-choice'))get('map-choice').textContent=allowed?'Vložená mapa je povolená.':'Vložená mapa je vypnutá.'
 }
 function choose(allow,fromMap=false){
  choice=createCookiePreferences(allow)
  const saved=saveCookiePreferences(storage,choice)
  sync()
  if(dialog.open){
   if(saved)dialog.close()
   else get('map-choice').textContent+=' Změna platí jen na otevřené stránce. Prohlížeč nedovolil volbu uložit.'
  }else if(fromMap)get(allow?'map-off':'map-on').focus({preventScroll:true})
 }
 get('map-decline').onclick=()=>choose(false)
 get('map-accept').onclick=()=>choose(true)
 get('map-later').onclick=()=>{dismissed=true;sync()}
 get('map-on').onclick=()=>choose(true,true)
 get('map-off').onclick=()=>choose(false,true)
 window.addEventListener('storage',e=>{
  if(e.key===COOKIE_PREFERENCES_KEY||e.key===null){
   choice=readCookiePreferences(storage)
   sync()
  }
 })
 const expire=()=>{if(choice&&choice.expiresAt<=Date.now()){choice=null;sync()}}
 window.addEventListener('focus',expire)
 window.setInterval(expire,60000)
 sync()
 return function showPrivacy(){
  body.innerHTML=title('Nastavení cookies','Soukromí')+
   '<p class="lead" id="map-choice" role="status"></p><p class="copy">Po povolení mapy získá Google vaši IP adresu a údaje o prohlížeči a může používat vlastní cookies. Volbu ukládáme na 180 dní. Změnit ji můžete kdykoli tady nebo v patičce webu.</p><p class="copy">Poptávku můžete odeslat i bez mapy. Pro přihlášení do Mojí garáže používáme nezbytnou cookie.</p><a class="under" href="/cookies.html">Podrobnosti o cookies a místním úložišti</a>'
  bottom('<button class="button glass" id="denyMaps">Pouze nezbytné</button><button class="button glass" id="allowMaps">Povolit Google mapu</button>')
  get('denyMaps').onclick=()=>choose(false)
  get('allowMaps').onclick=()=>choose(true)
  sync()
 }
}
