# PGEX — Program Envus Xenos

Veřejný web PGEX odděluje autoservis a tuning od automobilových technologií, výzkumných záměrů a projektů. Používá React, Vite a CSS s Tailwindem. Servisní poptávky obsluhuje samostatné serverové API.

## Spuštění

```bash
npm ci
npm run dev
```

## Kontroly a sestavení

```bash
npm run test:technology
npm run test:inquiry
npm run test:garage
node --test test-cookie-preferences.mjs
npm run build
```

## Struktura webu

- `/` obsahuje hlavní stránku PGEX a vstup do Mojí garáže.
- `/autoservis`, `/tuning`: služby a samostatné ceníky; `/autoservis/dokumenty` obsahuje dokumenty ke stažení.
- `/poptavka`: servisní poptávka přes `/api/inquiry`; přijetí zprávy není rezervací termínu.
- `/technologie`: přehled zaměření PGEX a technického přístupu.
- `/vyvoj`: sedm výzkumných oblastí ve skupinách Pohonné systémy, Konstrukce a podvozek, Elektronika a řízení. Detailní stránky mají zachované adresy `/technologie/...`.
- `/projekty`: PGEX Core, Revenant a samostatný záměr Sakura Corporation s uvedeným stavem.
- `/novinky`: články a aktualizace. Historická oznámení mají archivní upozornění.
- `/sakura-corporation`, `/luna`, `/xeno`, `/marika`: samostatný výzkumný záměr a koncepty asistentek. Původní veřejná aplikace PGEX AI byla ukončena.
- `/o-nas`, `/kontakt`: společné informace a kontakty; parametr `oblast` zachovává kontext části webu.

Vstup `src/main.jsx` vykresluje `src/Portal.jsx`. Obsah Technologií, Vývoje a projektů je rozdělený do samostatných komponent. Servis a tuning používají vlastní obsah, styly a data ceníků. Odkazy na sociální sítě jsou v `src/Portal.jsx`.

Původní HTML adresy a starší odkazy zůstávají kompatibilní. Směrování obsluhují `vite.config.js` při vývoji i preview a `vercel.json` při nasazení. Animace respektují omezení pohybu.

## Nasazení a lokální soubory

Produkční web používá Vercel se serverovou funkcí `api/inquiry.js`. Samotný statický hosting funkci nenahradí. Vite používá `base: "/"`; u jiného hostingu je potřeba zajistit odpovídající přepisy adres a backend.

Tajné klíče patří do serverového prostředí. Lokální konfigurace `.env*`, zdrojové obrázky v `assets-source/`, pracovní zprávy v `reports/` a výstupy sestavení se neukládají do Gitu. Publikované obrázky a dokumenty jsou v `public/`.

## Servisní poptávky a omezení opakování

Server potřebuje `RESEND_API_KEY` v prostředí Production na Vercelu. Klíč nesmí mít prefix `VITE_`, být v klientském kódu ani v Gitu. Změna prostředí se projeví novým nasazením. Z důvodu kompatibility lze použít i původní `ProgramEnvusXenos`, pokud obsahuje klíč Resendu; standardní název má přednost.

- Maximálně jedna nová poptávka pro servis z jedné veřejné IP v každém pevném 60sekundovém UTC okně. Stejný obsah v témže okně vrací původní úspěch bez dalšího e-mailu.
- Vercel nastavuje `x-vercel-forwarded-for`; ostatní klientské hlavičky ani telefon limit neovlivňují. Lokálně se použije adresa socketu. Chybějící důvěryhodná adresa na Vercelu zastaví odeslání.
- Klíč pro Resend je HMAC adresy a časového okna. IP není v e-mailu ani ve veřejném klíči v čitelné podobě. Resend atomicky uchovává první obsah pod tímto klíčem napříč souběžnými funkcemi. Jiný obsah se stejným klíčem odmítne jako `invalid_idempotent_request`; API vrátí 429 a `Retry-After`.
- Formulář zachová údaje a ukáže odpočet. Současné zpracování vyvolá krátké čekání; tlačítko neposílá více požadavků zároveň. Honeypot a validace zůstávají aktivní.

Toto je limit poptávek pro servis (každá může mít ještě jeden potvrzovací e-mail), nikoliv firewallový limit HTTP požadavků: každý platný pokus stále kontaktuje Resend. Pevné okno dovoluje dva e-maily těsně kolem hranice minuty; po změně okna může vzniknout další e-mail i se stejným obsahem (také při opakování po nejasném výsledku). Sdílená veřejná IP sdílí limit, změna IP nebo rotace klíče vytváří nový limit. Nejde o ochranu proti distribuovanému spamu. Při větším provozu doplnit skutečné počítání požadavků ve Vercel WAF nebo sdíleném úložišti.

Ověření bez skutečných e-mailů: `npm run test:inquiry` a `npm run build`. Testy simulují zdokumentované odpovědi Resendu, včetně opakování, souběhu a jiné instance. Samotný Vite dev server `/api/inquiry` nespouští.

Dokumentace: [Resend idempotency keys](https://resend.com/docs/dashboard/emails/idempotency-keys), [Vercel request headers](https://vercel.com/docs/headers/request-headers).

## Potvrzení přijetí

- E-mail je nepovinný. Zůstává povinný telefon pro domluvu termínu. U zprávy pro servis je `reply_to` zákazníkův ověřený formát adresy (jinak servisní schránka).
- Ostrý web i aplikace používají stejný příjem. Zpráva pro dílnu odchází první. Odpověď s příznakem `queued: true` a kopii pro zákazníka lze odeslat až po ověřeném zápisu do soukromé fronty. Převzetí dílnou a potvrzení termínu jsou samostatné kroky.
- Při poruše se stejným ID zprávy opakujeme jen zápis do fronty. Proběhnou nejvýše tři pokusy, další nezačne po překročení časového limitu. Při ztrátě odpovědi porovnáme obsah existujícího záznamu. Pokud uložení nelze potvrdit, vrátíme 503 bez potvrzovacího e-mailu a zákazník má přijetí ověřit telefonicky. Dílna při výpadku zkontroluje i e-mail. Opakování celého formuláře po přechodu do další minuty může vytvořit novou poptávku.
- Kopie zákazníkovi má vlastní klíč odvozený z ID zprávy pro servis. API rozlišuje `confirmation: accepted / unavailable / not_requested`. Selhání této kopie neruší uloženou poptávku. Přijetí poskytovatelem nedokládá doručení do schránky.
- Mimo produkční prostředí je běžné odesílání vypnuté. Přístup kontrolora má vlastní oddělený postup. Příkaz `npm run test:inquiry` zkouší tyto stavy s místním úložištěm v paměti a náhradou e-mailové služby.

Formulář přijímá pouze textové údaje (JSON nejvýše 16 000 B). Fotky lze poslat samostatně e-mailem. Starší otevřený formulář s přílohami dostane vysvětlení, aby nedošlo k jejich tichému zahození.

## Moje garáž

Na `/#moje-garaz` otevřete zákaznický účet. Registrace a přihlášení ověřují e-mail stejným postupem, aby web před ověřením neprozrazoval existenci účtu. Po prvním ověření vznikne účet. Další ověření vrací stejný účet. Data jsou oddělená od lokální ukázky. Propojení s PGEX Core zatím není aktivní.

- V projektu webu na Vercelu připojte pro Production samostatný **Private** Vercel Blob. Funkce `api/garage.js` podporuje připojení pomocí `BLOB_STORE_ID` a OIDC nebo `BLOB_READ_WRITE_TOKEN`. Používá stejnou službu Resend a adresu odesílatele jako poptávky. Po změně prostředí je třeba nové nasazení.
- První otevření vytvoří ve stejném soukromém úložišti náhodný serverový klíč. Uchovejte ho společně s účty, bez něj nelze dohledat účet podle e-mailu. Produkční data jsou pod `moje-garaz/v1/live/`. Náhledy mají oddělený prostor a neodesílají kódy. Nikdy nezveřejňujte obsah úložiště ani nepoužívejte proměnné s prefixem `VITE_` pro přihlašovací údaje.
- Kód platí 10 minut a má pět pokusů. Další lze vyžádat za minutu, nejvýš pětkrát za hodinu na adresu a patnáctkrát za hodinu na IP nebo síť IPv6 /64. Limit se týká i neúspěšných pokusů. Nový kód ruší předchozí. Přihlášení platí nejvýše sedm dní, na účtu je nejvýše osm souběžných relací. Odhlášení zneplatní konkrétní relaci na serveru.
- `npm run test:garage` testuje server s dočasným úložištěm a zachytává zprávy lokálně. Vite samotný serverové funkce nespouští. Před spuštěním pro zákazníky ověřte v produkci doručení zprávy na vlastní adresu, přihlášení po obnovení stránky a odhlášení.

### Moje garáž pro Android

Ve výchozím stavu je doručení přes FCM vypnuté. Na Vercelu ho zapínají pouze produkční proměnné `PGEX_FCM_ENABLED=1`, `PGEX_FCM_PROJECT_ID` a `PGEX_FCM_PROJECT_NUMBER`. K vypnutí stačí nastavit první proměnnou na 0 a nasadit změnu prostředí. Doručení přes Apple je nezávislé.

Autorizace probíhá přes OIDC a Workload Identity Federation. V projektu Google Cloud se používá fond `garaz-vercel` a poskytovatel `vercel`. Vydavatele a publikum omezte na tým Vercelu, podmínku na projekt a produkční prostředí. Konkrétní produkční identitě povolte `roles/iam.workloadIdentityUser` pouze u účtu služby `garaz-push`. Účtu služby přidělte jen `cloudmessaging.messages.create` na projektu Firebase. Nepoužívají se žádné uložené soukromé klíče.

Zpráva pro Android obsahuje jen signál pro opětovné načtení. Po přihlášení a zapnutí oznámení načte ověřená relace za poslední hodinu nejvýše 64 událostí. Pořadí se řídí jejich uložením. Přihlášení, instalace i platnost vazby se kontrolují při čtení. Telefon vyřadí opakované signály. Při výpadku přímého doručení pomáhá pravidelná kontrola. Před nasazením spusťte `node --test test-*.mjs shared/*.test.mjs` a `npm run build`.
