import { reviewAddress, reviewSession } from '../shared/garage.js';
import { getReview, verifiedGarage } from './garage.js';
import { enqueueInquiry } from "./workshop.js";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { MAX_REQUEST_BYTES, validEmail } from "../shared/inquiry.js";

const SEND_WINDOW_MS = 60_000;

function clientAddress(req) {
 // Only Vercel's overwritten header is trusted in production, never a form field.
 const raw = process.env.VERCEL === "1" ? req.headers["x-vercel-forwarded-for"] : req.socket?.remoteAddress;
 if (typeof raw !== "string" || !isIP(raw.trim())) return null;
 const ip = raw.trim();
 return isIP(ip) === 6 ? new URL(`http://[${ip}]`).hostname : ip;
}

export default async function handler(req, res) {
 res.setHeader("Cache-Control", "no-store");
 const fail = (code, error) => res.status(code).json({ error });
 if (req.method !== "POST") { res.setHeader("Allow", "POST"); return fail(405, "Použijte formulář poptávky."); }
 const allowed = new Set(["https://programenvusxenos.com", "https://www.programenvusxenos.com", "https://program-envus-xenos.vercel.app"]);
 if (!allowed.has(req.headers.origin)) return fail(403, "Odešlete poptávku z webu PGEX.");
 if (!req.headers["content-type"]?.startsWith("application/json")) return fail(415, "Neplatný formát.");
 if (Number(req.headers["content-length"]) > MAX_REQUEST_BYTES || (typeof req.body === "string" && Buffer.byteLength(req.body) > MAX_REQUEST_BYTES)) return fail(413, "Poptávka je příliš dlouhá. Zkraťte prosím popis a zkuste to znovu.");
 let data;
 try { data = typeof req.body === "string" ? JSON.parse(req.body) : req.body; } catch { return fail(400, "Neplatné údaje."); }
 if (!data || typeof data !== "object" || Array.isArray(data)) return fail(400, "Neplatné údaje.");
 if (Buffer.byteLength(JSON.stringify(data)) > MAX_REQUEST_BYTES) return fail(413, "Poptávka je příliš dlouhá. Zkraťte prosím popis a zkuste to znovu.");
 // Older cached forms may still include photos. Never silently discard them.
 if (data.photos !== undefined && (!Array.isArray(data.photos) || data.photos.length > 0)) return fail(400, "Fotky prosím pošlete samostatným e-mailem. Z formuláře je odeberte nebo obnovte stránku.");
 if (data.website) return fail(400, "Poptávku nelze odeslat.");
 let owner=null;
 // A reserved address or test session must never fall back to a real delivery.
 const testRequest=reviewSession(req)||reviewAddress(data.account);
 if(!testRequest&&Object.hasOwn(data,'account')){
  try { owner=await verifiedGarage(req,data.account); }
  catch { return fail(503,'Účet nelze ověřit. Poptávka nebyla odeslána.'); }
  if(!owner)return fail(401,'Přihlášení vypršelo. Přihlaste se znovu před odesláním.');
 }
 const fields = {};
 for (const [key, max, required] of [["name",100,true],["phone",40,true],["email",254,false],["vehicle",120,true],["service",100,false],["date",10,false],["description",1500,true]]) {
  const value = data[key] ?? "";
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) return fail(400, "Vyplňte správně povinné údaje.");
  fields[key] = value.trim();
 }
 if (!/^[+()\d\s.-]{7,40}$/.test(fields.phone) || fields.phone.replace(/\D/g, "").length < 7) return fail(400, "Zkontrolujte telefonní číslo.");
 if (fields.date && (!/^\d{4}-\d{2}-\d{2}$/.test(fields.date) || (!Number.isFinite(Date.parse(fields.date)) || new Date(fields.date).toISOString().slice(0, 10) !== fields.date))) return fail(400, "Zkontrolujte datum.");
 if (fields.email && !validEmail(fields.email)) return fail(400, "Zkontrolujte e-mailovou adresu.");
 if(testRequest){
  try{
   const review=await getReview();
   const tracking=await review?.inquiry(req,data.account,fields);
   if(!tracking)return fail(401,'Přihlaste se znovu k testovacímu účtu.');
   return res.status(200).json({ok:true,confirmation:'not_requested',tracking,retryAfter:60});
  }catch{return fail(503,'Zkušební poptávku se nepodařilo uložit.');}
 }
 if(reviewAddress(fields.email))return fail(400,'Pro testovací adresu je nutné přihlášení.');
 // A hosted preview must never notify the real workshop.
 if (process.env.VERCEL_ENV!=='production') return fail(503,'Odesílání je dostupné jen na hlavním webu servisu.');
 // Support the existing project variable as well as the standard name.
 const configuredKey = process.env.RESEND_API_KEY?.trim();
 const projectKey = process.env.ProgramEnvusXenos?.trim();
 const apiKey = configuredKey || (/^re_[A-Za-z0-9_-]+$/.test(projectKey || "") ? projectKey : "");
 if (!apiKey) return fail(503, "Odesílání není dostupné. Zavolejte nám nebo napište e-mail.");
 const summary = [`Jméno: ${fields.name}`, `Telefon: ${fields.phone}`, `E-mail: ${fields.email || "Neuveden"}`, `Vozidlo: ${fields.vehicle}`, `Služba: ${fields.service || "Dle popisu"}`, `Požadovaný termín: ${fields.date ? fields.date.split("-").reverse().join(". ") : "Dle domluvy"}`, "", "Popis požadavku:", fields.description].join("\n");
 const text = `${summary}\n\nOdeslání poptávky ani automatické potvrzení není rezervací termínu.`;
 const address = clientAddress(req);
 if (!address) return fail(503, "Odesílání není dostupné. Zavolejte nám nebo napište e-mail.");
 const window = Math.floor(Date.now() / SEND_WINDOW_MS);
 // Resend atomically accepts one payload per key, across all function instances.
 // Replays of that payload succeed without another email; changed payloads get 409.
 // This limits delivered emails, not incoming HTTP traffic (which needs a WAF rule).
 const slot = `inquiry-slot-v1:${address}:${window}`;
 // Identical requests by a guest and an authenticated driver must not share a receipt.
 const key = createHmac("sha256", apiKey).update(owner ? slot + ":" + owner : slot).digest("hex");
 const retryAfter = () => Math.max(1, Math.ceil(((window + 1) * SEND_WINDOW_MS - Date.now()) / 1000));
 const throttled = (seconds, error) => {
  res.setHeader("Retry-After", String(seconds));
  return res.status(429).json({ error, retryAfter: seconds });
 };
 try {
  const result = await fetch("https://api.resend.com/emails", {
   method: "POST", signal: AbortSignal.timeout(15000),
   headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `inquiry-${key}` },
   body: JSON.stringify({ from: "PGEX Autoservis <poptavky@programenvusxenos.com>", to: ["programenvus@gmail.com"], reply_to: fields.email || "programenvus@gmail.com", subject: "Nová servisní poptávka z webu PGEX", text })
  });
  const response = await result.json();
  if (result.status === 409 && response?.name === "invalid_idempotent_request") {
   return throttled(retryAfter(), "Poptávky odesíláte příliš rychle. Počkejte prosím na dokončení odpočtu.");
  }
  if (result.status === 409 && response?.name === "concurrent_idempotent_requests") {
   return throttled(3, "Předchozí odeslání se ještě zpracovává. Za chvíli můžete zkusit znovu.");
  }
  if (!result.ok || !response?.id) { console.error("Inquiry delivery rejected", result.status); return fail(502, "Poptávku se nepodařilo odeslat. Zkuste to znovu nebo nám zavolejte."); }
  // The workshop mail is a fallback. Only durable queuing permits a receipt.
  // Retry only the queue write with the original provider ID, never the mail.
  let tracking;
  const started=Date.now();
  for(let attempt=0;attempt<3;attempt++){
   try{
    const queued=await enqueueInquiry(response.id,fields,undefined,owner);
    if(!queued)throw Error('Missing queue receipt');
    if(owner)tracking=queued;
    break;
   }catch{
    if(attempt===2||Date.now()-started>=6000){
     console.error('Workshop queue unconfirmed. Reconcile from workshop email.');
     return fail(503,'Přijetí poptávky do systému dílny nelze ověřit. Zpráva mohla dorazit e-mailem. Před dalším odesláním nám prosím zavolejte.');
    }
    await new Promise(resolve=>setTimeout(resolve,attempt===0?150:450));
   }
  }
  // Failure of the optional receipt must not make a queued inquiry fail.
  let confirmation = "not_requested";
  if (fields.email) {
   confirmation = "unavailable";
   try {
    const receipt = await fetch("https://api.resend.com/emails", {
     method: "POST", signal: AbortSignal.timeout(8000),
     headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `inquiry-receipt-${response.id}` },
     body: JSON.stringify({
      from: "PGEX Autoservis <poptavky@programenvusxenos.com>", to: [fields.email], reply_to: "programenvus@gmail.com",
      subject: "PGEX Autoservis — uložení poptávky pro servis",
      text: ["Dobrý den,", "", "Vaši poptávku jsme uložili do fronty pro servis. Dílna zatím nepotvrdila převzetí. O termínu se s vámi domluvíme zvlášť.", "", "TOTO NENÍ POTVRZENÍ REZERVACE. Požadovaný termín i rozsah práce s vámi teprve domluvíme. Termín platí až po našem osobním potvrzení.", "", "Přehled údajů z formuláře:", summary, "", "Potřebujete něco upřesnit? Odpovězte na tento e-mail nebo zavolejte +420 737 781 046.", "PGEX Autoservis · Suchdolská 710, Horoměřice", "https://programenvusxenos.com/autoservis", "", "Jde o automatické potvrzení požadavku z našeho webu. Pokud jste jej neodeslali, tuto zprávu ignorujte."].join("\n")
     })
    });
    const accepted = await receipt.json();
    if (receipt.ok && accepted?.id) confirmation = "accepted";
    else console.error("Inquiry receipt rejected", receipt.status);
   } catch { console.error("Inquiry receipt unavailable"); }
  }
  return res.status(200).json({ ok: true, queued: true, confirmation, retryAfter: retryAfter(), ...(tracking?{tracking}:{}) });
 } catch { console.error("Inquiry delivery unavailable"); return fail(502, "Odeslání se nepodařilo potvrdit. Před dalším odesláním nám prosím zavolejte."); }
}
