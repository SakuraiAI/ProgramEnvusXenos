import {duration, proposalRows, rate} from './estimate.mjs'
import {money} from './prices.mjs'

const engineering = [
  {
    key:'engine', title:'Motor', alt:'Řez motorem s písty a klikovým hřídelem',
    lead:'Co se děje uvnitř motoru při dlouhém stoupání?',
    body:'Při delší jízdě pod zátěží musí motor odvést teplo z míst, kam se chladicí kapalina přímo nedostane. Důležitou úlohu tu má i olej, který odvádí teplo a odděluje pohyblivé kovové plochy.',
    test:'U různých návrhů mazací soustavy chceme porovnat, jak se po zahřátí mění tlak a teplota oleje při stejných otáčkách.'
  },
  {
    key:'transmission', title:'Převodovka', alt:'Ozubená kola a hřídele v řezu převodovky',
    lead:'Na kolik klesnou otáčky motoru po přeřazení?',
    body:'Každý převod mění poměr mezi otáčkami motoru a kol. Kratší převod pomáhá při zrychlení, delší může při ustálené jízdě snížit otáčky. O výsledku rozhoduje také průběh točivého momentu motoru.',
    test:'Pro stejný motor a rozměr pneumatik chceme porovnat několik sad převodů. Zajímá nás tah na kolech před přeřazením i po něm.'
  },
  {
    key:'performance', title:'Výkon a chlazení', alt:'Ilustrace proudění vzduchu kolem karoserie a chladiče',
    lead:'Kam proudí vzduch po průchodu chladičem?',
    body:'Přívod vzduchu do přídě je jen část cesty. Vzduch ohřátý v chladiči potřebuje prostor i na výstupu. Tvar kanálů přitom ovlivňuje odpor vozu i množství vzduchu, které chladičem projde.',
    test:'Chceme porovnat varianty vedení vzduchu při nízké rychlosti ve městě a při trvalém zatížení na okruhu.'
  },
  {
    key:'engineering', title:'Konstrukce vozu', alt:'Průhled karoserií na nosnou strukturu a uložení agregátů',
    lead:'Jak se změní chování vozu, když přesuneme motor?',
    body:'Posun těžkého celku změní zatížení přední a zadní nápravy. Zároveň zasáhne do prostoru pro posádku, vedení výfuku i míst, kde se pohonná jednotka opírá o nosnou konstrukci.',
    test:'V prostorovém modelu chceme porovnat rozložení hmotnosti, polohu těžiště a přístup k dílům, které vyžadují pravidelný servis.'
  },
  {
    key:'chassis', title:'Podvozek', alt:'Koncepční podvozek se zavěšením kol a tlumiči',
    lead:'Jak udržet kolo v kontaktu s nerovnou silnicí?',
    body:'Pružina umožní kolu ustoupit před nerovností. Tlumič zklidní následný pohyb a geometrie zavěšení určí, jak se při propružení změní poloha kola vůči vozovce.',
    test:'Na stejném profilu vozovky chceme sledovat pohyb karoserie i změny zatížení pneumatiky při různých nastaveních tlumení.'
  },
  {
    key:'components', title:'Vlastní díly', alt:'Kovový držák s upevňovacími prvky a obrysy technického výkresu',
    lead:'Kde může být držák lehčí a kde potřebuje materiál?',
    body:'U držáku začíná návrh u místa montáže. Záleží na směru zatížení, vibracích, teplotě v okolí i prostoru pro nástroj při výměně. Teprve podle toho lze vybrat tvar a materiál.',
    test:'U návrhu bychom nejdřív porovnali namáhání v okolí otvorů. Dalším krokem by byla zkouška montáže a opakovaného zatížení vzorku.'
  },
  {
    key:'electronics', title:'Elektronika a řízení', alt:'Snímače propojené s řídicí jednotkou vozu',
    lead:'Jak řídicí jednotka pozná, že údaji ze snímače nemůže věřit?',
    body:'Samotná hodnota teploty nestačí. Důležitá je i rychlost, s jakou se mění, a souvislost s dalšími údaji. Náhlý skok může ukazovat na problém s měřením.',
    test:'Do záznamu z modelové jízdy chceme vložit výpadek signálu a porovnat, jak ho různé způsoby vyhodnocení odliší od skutečné změny teploty.'
  }
]
const concept = [
  {
    key:'shape',title:'Silueta',lead:'Nízká příď, široká ramena a tenká zlatá linka.',
    body:'Revenant je naše představa vlastního supersportu. Od špičky přídě vede zlatá linka podél prahu. Na tmavé karoserii tak vynikne délka vozu a přechod od předního kola k bočnímu vstupu vzduchu.',
    test:'Další návrh musí spojit proporce karoserie s polohou kol, výškou podlahy a prostorem pro posádku.'
  },
  {
    key:'air',title:'Přívod vzduchu',lead:'Každý otvor v karoserii potřebuje svůj účel.',
    body:'Spodní část přídě naznačuje možné vstupy vzduchu. Jejich velikost a směr budou záviset na tom, kde budou chladiče, brzdy a další části pohonu.',
    test:'Nejdřív potřebujeme stanovit požadavky na chlazení. Až podle nich bude možné navrhnout průřezy kanálů i místa, kudy ohřátý vzduch odejde.'
  },
  {
    key:'cockpit',title:'Pozice řidiče',lead:'Jaký bude výhled přes nízkou příď?',
    body:'Kabina na vizualizaci plynule navazuje na přední blatníky. Sklon čelního skla a výška střechy ale vymezují prostor, do kterého se musí vejít sedadlo i řidič.',
    test:'V návrhu interiéru chceme ověřit výhled k předním rohům auta a dosah na volant a pedály pro řidiče různých výšek.'
  }
]
const software = [
  {key:'intake',title:'Příjem vozu',lead:'Porsche 911 Carrera GTS',body:'Při brzdění se z přední nápravy ozývá pískání. Technik má do zakázky zapsat projev závady, stav tachometru a rozsah kontroly domluvený se zákazníkem.',test:'Po prohlídce technik navrhuje výměnu předních destiček. V dalším kroku si můžete upravit čas potřebný na práci.'},
  {key:'estimate',title:'Kalkulace práce',lead:'Servis předních brzd',body:'Změňte odhad času mechanika. Cena práce se přepočítá po čtvrthodinách podle hodinové sazby v ceníku PGEX.'},
  {key:'approval',title:'Schválení ceny',lead:'Zákazník rozhodne před začátkem opravy.',body:'V Mojí garáži si zákazník prohlédne rozpis dílů a práce z připravené nabídky. V ukázce ji můžete schválit a potom zkontrolovat stav v mobilním zobrazení.',test:'Odhad z kalkulace se do ukázkové zakázky přenese až po kliknutí na tlačítko. Údaje zůstávají v tomto prohlížeči.'},
  {key:'handover',title:'Předání a historie',lead:'Při příští návštěvě bude na co navázat.',body:'Po předání vozu se má k jeho historii uložit soupis dokončených prací, použitých dílů a stav tachometru. Zákazník by měl najít doklad přímo u konkrétní návštěvy.',test:'V ukázkové garáži si můžete otevřít předchozí výměnu oleje a stáhnout vzorovou fakturu. Schválením ceny brzd se oprava neoznačí za dokončenou.'}
]
const chapters={
  vyvoj:{
    name:'Automotive Engineering', label:'Plánovaný výzkum',
    intro:'Jak spolu souvisejí motor, podvozek a elektronika? Projděte si sedm oblastí, které chceme při návrhu vozu zkoumat společně.',
    photo:'/technology/pgex-engineering.webp', alt:engineering[3].alt,
    action:'Prozkoumat všech 7 oblastí', list:engineering, start:'engine',
    pins:[['engine',25,58],['chassis',39,77],['engineering',56,31],['electronics',79,33]]
  },
  revenant:{
    name:'Revenant', label:'Koncept supersportu',
    intro:'Černá karoserie, zlaté detaily a nízká silueta. Kde přivést vzduch k chladičům a jak vysoko posadit řidiče? Podívejte se na první návrh vlastního vozu PGEX.',
    photo:'/vehicles/xenos-x2.jpg',alt:'Černozlatý koncept supersportu PGEX Revenant v dílně',
    action:'Prohlédnout koncept', list:concept, start:'shape',
    pins:[['air',26,63],['cockpit',55,38],['shape',84,41]]
  },
  'pgex-core':{
    name:'PGEX Core',label:'Servisní software ve vývoji',
    intro:'Od převzetí klíčů po předání vozu. Na příkladu výměny brzd si vyzkoušejte, jak mechanik připraví nabídku a zákazník schválí cenu.',
    photo:'/technology/development-workspace.jpg',alt:'Pracovní stůl se dvěma monitory při vývoji softwaru',
    action:'Vyzkoušet kalkulaci', list:software, start:'estimate',pins:[]
  }
}

export function setupDevelopment({openPanel,body,bill,decision,openGarage}){
  const scene=document.querySelector('#rd-stage')
  const links=[...document.querySelectorAll('.rd-nav a')]
  let current,openedChapter,topic,minutes=decision().minutes

  function selectChapter(){
    const hash=location.hash.slice(1)
    if(current&&!Object.hasOwn(chapters,hash))return
    const id=Object.hasOwn(chapters,hash)?hash:'vyvoj'
    if(current===id)return
    current=id
    const project=chapters[id]
    for(const link of links){
      if(link.hash==='#'+id)link.setAttribute('aria-current','location')
      else link.removeAttribute('aria-current')
    }
    const pins=project.pins.map(([key,x,y])=>{
      const label=project.list.find(t=>t.key===key).title
      return `<button class="rd-pin" style="left:${x}%;top:${y}%" data-topic="${key}" aria-label="${label}" aria-haspopup="dialog"><svg aria-hidden="true"><use href="#plus"/></svg><span>${label}</span></button>`
    }).join('')
    scene.innerHTML=`<article class="rd-scene" data-chapter="${id}">
      <div class="rd-art"><img width="1600" height="${id==='vyvoj'?900:1067}" src="${project.photo}" alt="${project.alt}" loading="lazy">${pins}</div>
      <div class="rd-copy">
        <p class="rd-status">${project.label}</p>
        <h3>${project.name}<span>.</span></h3>
        <p>${project.intro}</p>
        <button class="button solid" data-topic="${project.start}" aria-haspopup="dialog">${project.action}</button>
      </div>
    </article>`
  }
  // Switch in place. A second smooth anchor scroll can move a hotspot mid-click.
  for(const link of links)link.addEventListener('click',event=>{
    if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return
    event.preventDefault()
    if(location.hash!==link.hash)window.history.pushState(null,'',link.hash)
    selectChapter()
    const section=scene.closest('section')
    const top=section.getBoundingClientRect().top+window.scrollY-document.querySelector('#masthead').offsetHeight
    window.scrollTo({top,behavior:'instant'})
  })
  window.addEventListener('hashchange',selectChapter)
  selectChapter()
  scene.addEventListener('click',e=>{
    const button=e.target.closest('[data-topic]')
    if(!button)return
    openedChapter=current
    topic=button.dataset.topic
    if(current==='pgex-core')minutes=decision().minutes
    const top=window.scrollY, hash=location.hash
    openPanel('development')
    body.closest('dialog').addEventListener('close',()=>{
      if(location.hash===hash)window.scrollTo({top,behavior:'instant'})
    },{once:true})
  })

  function priceControls(){
    const chosen=decision()
    if(chosen.approved)minutes=chosen.minutes
    return `<div class="rd-price">
      <div class="rd-price-head"><label for="work-time">Čas mechanika</label><output id="work-duration" for="work-time">${duration(minutes)}</output></div>
      <input type="range" id="work-time" min="30" max="240" step="15" value="${minutes}" aria-valuetext="${duration(minutes)}" ${chosen.approved?'disabled':''}>
      <div class="rd-scale"><span>30 min</span><span>${money(rate)}/h</span><span>4 h</span></div>
      <div id="work-cost" aria-live="polite" aria-atomic="true">${bill(proposalRows(minutes))}</div>
    </div>`
  }
  function garageButton(){
    const approved=decision().approved
    return `<button class="button solid" id="rd-send">${approved?'Otevřít schválenou nabídku':'Přenést odhad do ukázkové garáže'}</button>
      <p class="fine">${approved?'Cena už je schválená. Pro nový odhad vraťte ukázku v garáži před schválení.':'Ukázka pracuje jen s údaji v tomto prohlížeči. Do servisu nic neodešle.'}</p>`
  }
  function render(){
    const project=chapters[openedChapter]
    const item=project.list.find(t=>t.key===topic)
    const core=project.list===software
    const auto=project.list===engineering
    const calc=topic==='estimate'
    const picture=auto?'/technology/pgex-'+item.key+'.webp':project.photo
    const visual=calc?'':`<div class="rd-photo" data-photo="${topic}"><img src="${picture}" alt="${auto?item.alt:project.alt}"></div>`
    const prefix=auto?'Oblast vývoje':core?'Krok zakázky':'Detail konceptu'
    const explain=core?'V ukázce':auto?'Co chceme ověřit':'Další krok'
    const extra=calc?priceControls():`<div class="rd-test"><h4>${explain}</h4><p>${item.test}</p></div>`
    const sub=core?'Ukázkový provoz dílny':auto?project.label:'Studie vzhledu · Parametry vozu zatím nejsou stanovené'
    body.innerHTML=`<div class="rd-detail">
      <div class="rd-index"><p class="eyebrow">Vývoj PGEX</p><h2 id="panelTitle">${project.name}</h2>
       <div class="rd-options" role="group" aria-label="${prefix}">
        ${project.list.map(t=>`<button data-area="${t.key}" aria-pressed="${topic===t.key}">
          ${auto?`<img alt="" src="/technology/pgex-${t.key}.webp">`:''}<span>${t.title}</span></button>`).join('')}
       </div>
       <label class="select"><span class="sr">${prefix}</span><select id="rd-picker">
        ${project.list.map(t=>`<option value="${t.key}" ${topic===t.key?'selected':''}>${t.title}</option>`).join('')}
       </select></label>
       <p class="fine rd-note">${sub}</p>
      </div>
      <article class="rd-info ${calc?'rd-calc':''}" aria-labelledby="rd-head">
       ${visual}
       <div class="rd-info-text">
        <p class="rd-status">${core?'Ukázka zakázky PG-128':auto?item.title:'Designová studie · '+item.title}</p>
        <h3 id="rd-head">${item.lead}</h3>
        <p class="copy">${item.body}</p>
        ${extra}
        ${core&&(calc||topic==='approval')?garageButton():''}
        ${core&&topic==='handover'?'<button class="button glass" id="rd-history">Ukázat historii v garáži</button>':''}
       </div>
      </article>
    </div>`
    for(const button of body.querySelectorAll('[data-area]'))button.onclick=()=>{
      topic=button.dataset.area
      render()
      body.scrollTop=0
      const active=body.querySelector('[aria-pressed=true]')
      active.focus({preventScroll:true})
      const overflow=active.getBoundingClientRect().bottom-body.getBoundingClientRect().bottom
      if(overflow>0)body.scrollTop+=overflow+10
    }
    const picker=body.querySelector('#rd-picker')
    picker.onchange=()=>{
      topic=picker.value
      render()
      body.scrollTop=0
      body.querySelector('#rd-picker').focus({preventScroll:true})
    }
    const input=body.querySelector('#work-time')
    if(input)input.oninput=()=>{
      minutes=input.valueAsNumber
      const time=duration(minutes)
      body.querySelector('#work-duration').value=time
      input.setAttribute('aria-valuetext',time)
      body.querySelector('#work-cost').innerHTML=bill(proposalRows(minutes))
    }
    const send=body.querySelector('#rd-send')
    if(send)send.onclick=()=>openGarage('overview',minutes)
    const past=body.querySelector('#rd-history')
    if(past)past.onclick=()=>openGarage('past')
  }
  return render
}
