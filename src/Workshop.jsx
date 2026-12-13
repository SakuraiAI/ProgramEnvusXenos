import "./workshop.css";
import "./documents.css";
import WorkshopPrices from "./WorkshopPrices";
import priceGroups from "./workshop-prices.json";
import { GoogleMapEmbed, CookieSettingsButton } from "./CookiePreferences";

const hourlyWork = priceGroups.flatMap(group => group.items).find(item => item.unit === "hour");
const formatRate = new Intl.NumberFormat("cs-CZ");

const services = [
  ["01", "Diagnostika", "Svítí kontrolka nebo se auto chová jinak než obvykle? Začneme zjištěním příčiny a domluvíme další postup."],
  ["02", "Brzdy", "Kontrola brzdových destiček, kotoučů a dalších částí brzdové soustavy. Rozsah opravy podle stavu vozidla."],
  ["03", "Olej a filtry", "Pravidelná výměna motorového oleje a filtrů podle potřeb a servisních intervalů vašeho vozu."],
  ["04", "Podvozek", "Kontrola tlumičů, zavěšení kol a vůlí. Pomůžeme najít příčinu klepání nebo neobvyklého chování auta."],
  ["05", "Elektroinstalace", "Hledání elektrických závad, kontrola baterie a dobíjení. Další práce po domluvě podle výsledku kontroly."],
  ["06", "Tuning a individuální úpravy", "Chcete své auto upravit podle vlastních představ? Poznejte postup domluvy úprav a prohlédněte si samostatný ceník tuningu.", "/tuning", "Prohlédnout tuning"],
];
const steps = [
  ["Popíšete problém", "Zavolejte nebo napište. Pomůže značka, model a stručný popis toho, co potřebujete vyřešit."],
  ["Domluvíme kontrolu", "Společně vybereme termín a prohlédneme vozidlo."],
  ["Odsouhlasíte cenu", "Vysvětlíme navržené práce a domluvíme cenu i rozsah opravy před jejím zahájením."],
  ["Provedeme opravu", "Po dokončení vám předáme vůz a přehled provedených prací."],
];

export function WorkshopVisual() {
 return <div className="workshop-visual" aria-hidden="true"><span className="workshop-visual-label">PGEX / AUTOSERVIS</span><svg viewBox="0 0 600 270" fill="none"><g stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M62 177 80 134l91-18 62-61h147l70 63 71 22 21 37v30h-45m-80 0H205m-80 0H62v-30Z"/><path d="m187 117 56-48h53v48h-109Zm123-48h60l52 48H310V69ZM88 145h61l-13 19H76m410-21h32l11 21h-47M225 137h28m77 0h28"/><circle cx="165" cy="199" r="40"/><circle cx="165" cy="199" r="19"/><circle cx="457" cy="199" r="40"/><circle cx="457" cy="199" r="19"/><path opacity=".4" d="M40 247h520M300 14v22M30 199h18m507 0h18"/></g></svg><div className="workshop-visual-tags"><span>DIAGNOSTIKA</span><span>ÚDRŽBA</span><span>OPRAVY</span></div></div>;
}

export function WorkshopLocation() {
 const address = "Suchdolská 710, Horoměřice, Česko";
 const query = encodeURIComponent(address);
 return <section id="kde-nas-najdete" className="workshop-section workshop-location" aria-labelledby="location-title">
   <div><p className="portal-eyebrow">KDE NÁS NAJDETE</p><h2 id="location-title">Cesta do servisu.</h2><address>Suchdolská 710<br/>Horoměřice</address><p>Návštěvu si prosím domluvte předem telefonicky.</p><a className="gateway-button" href={`https://www.google.com/maps/dir/?api=1&destination=${query}`} target="_blank" rel="noopener noreferrer">Navigovat do servisu ↗</a></div>
   <GoogleMapEmbed query={query}/>
 </section>;
}
function DownloadLinks({ file, label }) {
 return <div className="file-actions">
   {["pdf", "docx"].map(ext => <a key={ext} download href={`/dokumenty/${file}.${ext}`} aria-label={`Stáhnout ${label} jako ${ext.toUpperCase()}`}>
     {ext.toUpperCase()}<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>
   </a>)}
 </div>;
}

export function WorkshopDocuments() {
 return <section className="portal-document workshop-documents" aria-labelledby="documents-title">
   <header>
     <p className="portal-eyebrow">Autoservis PGEX</p>
     <h1 id="documents-title">Dokumenty ke stažení</h1>
     <a className="claims-link" href="#reklamace">Jak podat reklamaci <span aria-hidden="true">↓</span></a>
   </header>
   <div className="file-list">
     <div id="obchodni-podminky" className="file-row">
       <div><h2>Obchodní podmínky autoservisu</h2><p>Pro nové zakázky od 13. 12. 2026</p></div>
       <DownloadLinks file="obchodni-podminky-autoservis" label="obchodní podmínky"/>
     </div>
     <div id="protokol" className="file-row">
       <div><h2>Protokol o přijetí reklamace</h2><p>PDF pro tisk nebo upravitelný dokument ve Wordu.</p></div>
       <DownloadLinks file="protokol-prijeti-reklamace" label="reklamační protokol"/>
     </div>
   </div>
   <details className="service-rules">
     <summary>Jak funguje parkovné a péče o vůz zdarma?</summary>
     <p><strong>Parkovné.</strong> Pouze při výslovném sjednání před uzavřením zakázky. Prvních 48 hodin od prokazatelného oznámení, že je vůz připraven k převzetí, je zdarma. Poté účtujeme 150 Kč za každých dalších započatých 24 hodin. Dobu, kdy převzetí znemožní servis, neúčtujeme.</p>
     <p><strong>Péče o vůz.</strong> U dokončené a uhrazené zakázky od 5 000 Kč včetně nabízíme základní vnější mytí v automyčce a vysátí přístupných míst interiéru zdarma. Vůz umyjeme jen s vaším souhlasem a pokud to jeho stav dovolí.</p>
   </details>
   <section id="reklamace" className="claims" aria-labelledby="claims-title">
     <h2 id="claims-title">Jak podat reklamaci</h2>
     <ol>
       <li><h3>Popište závadu</h3><p>Napište nám, jak se závada projevuje, jaké řešení požadujete a jak vás můžeme kontaktovat. Číslo zakázky, doklad nebo fotky nám pomohou. Náš formulář je dobrovolný.</p></li>
       <li><h3>Ozvěte se servisu</h3><p>Reklamaci můžete poslat na <a href="mailto:programenvus@gmail.com?subject=Reklamace%20opravy">programenvus@gmail.com</a> nebo ji uplatnit osobně v provozovně Suchdolská 710, 252 62 Horoměřice. Pokud bude třeba vůz prohlédnout, domluvíme se na předání. Pro domluvu volejte <a href="tel:+420737781046">+420 737 781 046</a>.</p></li>
       <li><h3>Dostanete písemné potvrzení</h3><p>Potvrdíme vám datum přijetí, obsah reklamace, požadované řešení a kontakt pro vyrozumění. Po vyřízení dostanete potvrzení o datu a způsobu vyřízení, včetně případné opravy a její délky. Zamítnutí písemně zdůvodníme.</p></li>
     </ol>
     <h3>Do kdy se vám ozveme?</h3>
     <p>U spotřebitelů reklamaci včetně odstranění vady vyřídíme a o výsledku vás informujeme <strong>do 30 dnů od uplatnění</strong>, pokud se s vámi v konkrétním případě nedohodneme na delší lhůtě. Po marném uplynutí lhůty můžete od smlouvy odstoupit nebo požadovat přiměřenou slevu.</p>
     <h3>Co když se nedohodneme?</h3>
     <p>Pokud se spor nepodaří vyřešit přímo s námi, můžete jako spotřebitel podat návrh na <a href="https://coi.gov.cz/informace-o-adr/">mimosoudní řešení sporu u České obchodní inspekce</a>. Obrátit se můžete také na soud.</p>
   </section>
   <nav className="document-privacy" aria-label="Soukromí zákazníků">
     <a href="/ochrana-osobnich-udaju.html">Ochrana osobních údajů</a>
     <CookieSettingsButton/>
   </nav>
 </section>;
}

export default function Workshop() {
 return <div className="workshop-page">
   <section className="workshop-hero" aria-labelledby="workshop-title">
     <div><p className="portal-eyebrow">PGEX AUTOSERVIS</p><h1 id="workshop-title">Péče o auto.<br/><span>Jasná domluva.</span></h1><p className="workshop-lead">Diagnostika, údržba, opravy a tuning vašeho vozu.</p><p className="workshop-intro">Řekněte nám, co vaše auto potřebuje. Domluvíme kontrolu a další postup — cenu i rozsah prací si domluvíme před jejich zahájením.</p><div className="contact-actions"><a className="gateway-button" href="/poptavka">Servisní poptávka <span aria-hidden="true">→</span></a><a className="gateway-button outline" href="tel:+420737781046">Zavolat</a></div><a className="workshop-text-link" href="#sluzby">Prohlédnout služby ↓</a></div>
     <figure className="workshop-photo workshop-hero-photo"><img src="/workshop/workshop-hero.jpg" width="1536" height="1024" alt="Ilustrace auta s otevřenou kapotou v dílně" fetchpriority="high"/></figure>
   </section>
   <section id="sluzby" className="workshop-section" aria-labelledby="services-title"><p className="portal-eyebrow">S ČÍM POMŮŽEME</p><h2 id="services-title">Servis podle potřeb vašeho vozu.</h2><div className="workshop-services">{services.map(([number,title,text,href,label = "Poptat službu"]) => <article key={number}><span className="workshop-number">{number}</span><h3>{title}</h3><p>{text}</p><a href={href || `/poptavka?sluzba=${encodeURIComponent(title)}`}>{label} <span aria-hidden="true">↗</span><span className="workshop-sr-only">: {title}</span></a></article>)}<article className="workshop-service-help"><div><h3>Nevíte, čím začít?</h3><p>Popište závadu nebo zamýšlenou úpravu. Společně domluvíme další postup.</p></div><a href="tel:+420737781046">Probrat to po telefonu ↗</a></article></div></section>
   <section id="cenik" className="workshop-section workshop-pricing" aria-labelledby="pricing-title">
     <div><p className="portal-eyebrow">PŘEHLED CEN PRÁCE</p><h2 id="pricing-title">Ceník servisu.</h2><p className="workshop-price-intro">Orientační ceny práce od uvedené částky. Materiál a díly se účtují zvlášť; výsledná cena závisí na typu vozu a rozsahu opravy.</p>
       <WorkshopPrices/>
       <a className="workshop-tuning-price-link" href="/tuning#cenik">Ceník tuningu a individuálních úprav →</a>
       <p className="workshop-price-note">Diagnostiku navíc a případné komplikace naceníme samostatně. Odhad ceny a případné navýšení si s vámi předem odsouhlasíme.</p><a className="gateway-button" href="/poptavka">Servisní poptávka →</a></div>
     <div className="workshop-pricing-sidebar">
       {hourlyWork && <aside className="workshop-rate-card" aria-labelledby="workshop-rate-title">
         <p className="portal-eyebrow" id="workshop-rate-title">MECHANICKÁ PRÁCE</p>
         <p className="workshop-hourly-rate">{formatRate.format(hourlyWork.price)} <span>Kč/h</span></p>
         <p className="workshop-rate-description">Hodinová sazba pro běžné servisní práce podle dohodnutého času. Práci naceněnou samostatnou položkou neúčtujeme znovu hodinově.</p>
         <h3>Co ovlivňuje cenu?</h3>
         <dl>
           <div><dt>Konkrétní vozidlo</dt><dd>Model, motorizace, technický stav a přístup k opravovaným částem.</dd></div>
           <div><dt>Rozsah opravy</dt><dd>Dohodnuté práce, jejich náročnost a čas potřebný k provedení.</dd></div>
           <div><dt>Díly a materiál</dt><dd>Náhradní díly, kapaliny a další materiál podle domluveného výběru.</dd></div>
         </dl>
         <p className="workshop-rate-note">Cenu a případné vícepráce si předem odsouhlasíme.</p>
       </aside>}
       <figure className="workshop-photo workshop-detail-photo"><img src="/workshop/brake-service.jpg" width="1536" height="1024" alt="Ilustrace kontroly brzdového kotouče a třmenu" loading="lazy"/></figure>
     </div>
   </section>
   <section className="workshop-section" aria-labelledby="process-title"><p className="portal-eyebrow">OD PRVNÍHO KONTAKTU K OPRAVĚ</p><h2 id="process-title">Jak to u nás probíhá.</h2><ol className="workshop-steps">{steps.map(([title,text],i)=><li key={title}><span className="workshop-number">0{i+1}</span><h3>{title}</h3><p>{text}</p></li>)}</ol></section>
   <section id="servis-kontakt" className="workshop-contact workshop-section" aria-labelledby="contact-title"><div><p className="portal-eyebrow">DOMLUVME SE</p><h2 id="contact-title">Co potřebuje vaše auto?</h2><p>Termín návštěvy si prosím domluvte předem.</p><a className="workshop-phone" href="tel:+420737781046">+420 737 781 046</a><a className="workshop-email" href="mailto:programenvus@gmail.com?subject=Popt%C3%A1vka%20autoservisu">programenvus@gmail.com</a></div><div className="workshop-hours"><h3>Otevírací doba</h3><dl><div><dt>Pondělí–pátek</dt><dd>7:00–20:00</dd></div><div><dt>Sobota–neděle</dt><dd>9:00–18:30</dd></div></dl><a className="gateway-button" href="/poptavka">Servisní poptávka →</a></div></section>
   <WorkshopLocation/>
   <nav className="workshop-mobile-contact" aria-label="Rychlý kontakt na servis"><a href="/poptavka">Servisní poptávka →</a><a href="tel:+420737781046">Zavolat</a></nav>
 </div>;
}
