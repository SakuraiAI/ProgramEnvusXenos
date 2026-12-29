import { garagePush } from "./shared/garage-push.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createGarageHandler } from "./shared/garage.js";

const email = "owner@example.test";
const other = "driver@example.test";
const secondAddress = { "x-vercel-forwarded-for": "203.0.113.8" };
const start = (address = email, mode = "register") => ({ action: "start", mode, email: address });
const verify = (requestId, code) => ({ action: "verify", requestId, code });
const logout = { action: "logout" };

function fixture() {
 let time = Date.UTC(2026, 11, 12, 12, 0, 0);
 const messages = [];
 const rows = new Map();
 // Each function instance gets a detached snapshot. Only the matching ETag wins.
 const store = {
  async remove(key,etag){
   assert.equal(rows.get(key)?.etag,etag)
   rows.delete(key)
  },
  async read(key) { return structuredClone(rows.get(key) ?? null); },
  async write(key, value, etag) {
   const current = rows.get(key)?.etag ?? null;
   if (current !== etag) return false;
   rows.set(key, { value: structuredClone(value), etag: String(Number(current) + 1) });
   return true;
  }
 };
 const config = {
  store,
  secret: "test-only-placeholder-not-a-credential".repeat(2),
  now: () => time,
  async sendCode(to, code,purpose) { messages.push({ to, code, purpose }); }
 };
 async function call(body = undefined, headers = {}, overrides = {}) {
  const request = {
   method: body === undefined ? "GET" : "POST", body,
   headers: {
    origin: "https://programenvusxenos.com", host: "programenvusxenos.com",
    "content-type": "application/json", "x-vercel-forwarded-for": "203.0.113.7",
    ...headers
   }
  };
  const response = {
   headers: {},
   setHeader(key, value) { this.headers[key.toLowerCase()] = String(value); },
   status(status) { this.code = status; return this; },
   json(data) { this.data = data; return this; }
  };
  // No dependence on process memory surviving a serverless cold start.
  await createGarageHandler({ ...config, ...overrides })(request, response);
  assert.match(response.headers["cache-control"], /no-store/i);
  assert.equal(response.data.ok, response.code === 200);
  if (!response.data.ok) assert.ok(response.data.error);
  return response;
 }
 async function challenge(to = email, mode) {
  const { code, data, headers } = await call(start(to, mode));
  assert.equal(code, 200);
  assert.equal(data.expiresIn, 600);
  assert.equal(data.retryAfter, 60);
  assert.ok(data.requestId);
  assert.equal(data.code, undefined);
  assert.equal(data.user, undefined);
  assert.equal(headers["set-cookie"], undefined);
  const sent = messages.at(-1);
  assert.equal(sent.to, to.trim().toLowerCase());
  assert.match(sent.code, /^\d{6}$/);
  return verify(data.requestId, sent.code);
 }
 const accounts = () => [...rows].filter(([key]) => key.startsWith("accounts/")).map(([, row]) => row.value);
 return { call, challenge, messages, accounts, store, now:config.now, advance(seconds) { time += seconds * 1000; } };
}

function session(result, expected = email) {
 assert.equal(result.code, 200);
 assert.deepEqual(result.data.user, { email: expected });
 const header = result.headers["set-cookie"];
 assert.match(header, /^__Host-pgex-garage=.+;/);
 assert.doesNotMatch(header, /Domain=/i);
 for (const attr of ["HttpOnly", "Secure", "SameSite=(?:Strict|Lax)", "Path=/", "Max-Age=604800"]) {
  assert.match(header, new RegExp(`(?:^|;\\s*)${attr}(?:;|$)`, "i"));
 }
 return { cookie: header.split(";")[0] };
}

test("registration requires mailbox confirmation, then the session survives a cold start", async () => {
 const { call, challenge, accounts, advance } = fixture();
 assert.equal((await call()).data.user, null);
 const confirmation = await challenge(" Owner@Example.Test ");
 assert.equal((await call()).data.user, null);
 assert.equal(accounts().length, 0, "a pending challenge is not an account");
 const first = session(await call(confirmation));
 const [account] = accounts();
 assert.ok(account.id);
 assert.equal(account.email, email);
 assert.ok(!JSON.stringify(account).includes(first.cookie.split("=")[1]));
 assert.deepEqual((await call(undefined, first)).data.user, { email });
 assert.equal((await call()).data.user, null);
 assert.equal((await call(confirmation)).data.ok, false);
 const exited = await call(logout, first);
 assert.equal(exited.code, 200);
 assert.match(exited.headers["set-cookie"], /Max-Age=0(?:;|$)/i);
 assert.equal((await call(undefined, first)).data.user, null);
 advance(61);
 const next = session(await call(await challenge(email, "login")));
 assert.notEqual(first.cookie, next.cookie);
 assert.deepEqual(accounts().map(row => row.id), [account.id], "login reuses the verified account");
 advance(7 * 86400 + 1);
 assert.equal((await call(undefined, next)).data.user, null);
});

test("customer sessions and logout are independent", async () => {
 const { call, challenge } = fixture();
 const owner = session(await call(await challenge()));
 const driver = session(await call(await challenge(other, "login")), other);
 assert.notEqual(owner.cookie, driver.cookie);
 assert.equal((await call(undefined, owner)).data.user.email, email);
 assert.equal((await call(undefined, driver)).data.user.email, other);
 await call(logout, driver);
 assert.equal((await call(undefined, driver)).data.user, null);
 assert.equal((await call(undefined, owner)).data.user.email, email);
});

test("concurrent confirmations can create only one session", async () => {
 const { call, challenge } = fixture();
 const input = await challenge();
 const results = await Promise.all([call(input), call(input)]);
 assert.equal(results.filter(r => r.data.ok).length, 1);
 assert.equal(results.filter(r => r.headers["set-cookie"]).length, 1);
});

test("the resend cooldown applies across tabs and a newer request replaces the old one", async () => {
 const { call, challenge, advance, messages } = fixture();
 const old = await challenge();
 advance(59);
 const early = await call(start(email, "login"), secondAddress);
 assert.equal(early.code, 429);
 assert.ok(early.data.retryAfter > 0);
 assert.equal(messages.length, 1);
 advance(2);
 const fresh = await challenge();
 assert.notEqual(fresh.requestId, old.requestId);
 assert.equal((await call(old)).data.ok, false);
 session(await call(fresh));
});

test("a code expires after ten minutes", async () => {
 const { call, challenge, advance } = fixture();
 const input = await challenge();
 advance(601);
 const expired = await call(input);
 assert.equal(expired.data.ok, false);
 assert.equal(expired.headers["set-cookie"], undefined);
});

test("five failed attempts exhaust a challenge and a fresh code can be used later", async () => {
 const { call, challenge, advance } = fixture();
 const input = await challenge();
 const wrong = { ...input, code: input.code === "000000" ? "000001" : "000000" };
 for (let i = 0; i < 5; i++) assert.equal((await call(wrong)).data.ok, false);
 assert.equal((await call(input)).data.ok, false);
 advance(601);
 session(await call(await challenge()));
});

test("hourly mailbox limit covers both modes and several IP addresses", async () => {
 const { call, challenge, messages, advance } = fixture();
 for (let i = 0; i < 5; i++) { await challenge(); advance(61); }
 assert.equal((await call(start(email, "login"), secondAddress)).code, 429);
 assert.equal(messages.length, 5);
 advance(3601);
 await challenge();
});

test("hourly IP limit does not block another network", async () => {
 const { call, challenge, messages, advance } = fixture();
 for (let i = 0; i < 15; i++) { await challenge(`car${i}@example.test`); advance(61); }
 assert.equal((await call(start())).code, 429);
 assert.equal(messages.length, 15);
 assert.equal((await call(start(other), secondAddress)).code, 200);
});

test("invalid form data and foreign origins do not dispatch mail", async () => {
 const { call, messages } = fixture();
 assert.equal((await call(start(), { origin: "https://other.invalid" })).code, 403);
 assert.equal((await call(start(), { "content-type": "text/plain" })).code, 415);
 for (const body of [start("invalid"), start([email]), start(email, "unknown"), {}, "{invalid"]) {
  assert.equal((await call(body)).code, 400);
 }
 assert.equal(messages.length, 0);
});

test("a mail service outage does not open a session or disclose internal errors", async () => {
 const { call, challenge, advance } = fixture();
 const failure = await call(start(), {}, {
  async sendCode() { throw new Error("internal provider details"); }
 });
 assert.ok(failure.code >= 500);
 assert.doesNotMatch(JSON.stringify(failure.data), /internal provider details/);
 assert.equal(failure.data.requestId, undefined);
 assert.equal(failure.headers["set-cookie"], undefined);
 assert.equal((await call()).data.user, null);
 advance(61);
 session(await call(await challenge()));
});

test("two simultaneous requests for one address dispatch just one code", async () => {
 const { call, messages } = fixture();
 const results = await Promise.all([call(start()), call(start(), secondAddress)]);
 assert.equal(results.filter(r => r.data.ok).length, 1);
 assert.equal(messages.length, 1);
});

test("an unavailable private store blocks mail and session creation", async () => {
 const { call, messages } = fixture();
 const unavailable = async () => { throw new Error("storage details"); };
 const failure = await call(start(), {}, { store: { read: unavailable, write: unavailable } });
 assert.ok(failure.code >= 500);
 assert.doesNotMatch(JSON.stringify(failure.data), /storage details/);
 assert.equal(failure.headers["set-cookie"], undefined);
 assert.equal(messages.length, 0);
});

test("tracking is scoped to the verified session and never to a supplied contact email", async () => {
 const {call,challenge}=fixture();
 const one=session(await call(await challenge(email)));
 const two=session(await call(await challenge(other)),other);
 const id="00000000-0000-4000-aaaa-000000000001";
 const request={action:"follow",account:email,ids:[id,id]};
 let owner;
 const config={follow:async (who,ids)=>{
  assert.match(who,/^[a-f0-9]{64}$/);
  assert.deepEqual(ids,[id]);
  owner??=who;
  return who===owner ? [{id,revision:1,stage:"accepted",appointment:null}] : [];
 }};
 assert.equal((await call(request,{},config)).code,401);
 assert.equal((await call(request,two,config)).code,401);
 assert.equal((await call(request,one,config)).data.updates.length,1);
 assert.deepEqual((await call({...request,account:other},two,config)).data.updates,[]);
 assert.equal((await call({...request,ids:["invalid"]},one,config)).code,400);
 await call(logout,one);
 assert.equal((await call(request,one,config)).code,401);
});

test('history follows only a verified account and accepts no client-selected owner',async()=>{
 const {call,challenge}=fixture()
 const a=session(await call(await challenge(email)))
 const b=session(await call(await challenge(other)),other)
 const req={action:'history',account:email,cursor:null}
 const owners=new Set()
 const cfg={history:async (owner,cursor)=>{
  assert.match(owner,/^[a-f0-9]{64}$/)
  assert.equal(cursor,null)
  owners.add(owner)
  return {items:[],next:null}
 }}
 assert.equal((await call(req,{},cfg)).code,401)
 assert.equal((await call(req,b,cfg)).code,401)
 assert.equal((await call({...req,owner:'x'},a,cfg)).code,400)
 assert.equal((await call({...req,cursor:'invalid'},a,cfg)).code,400)
 assert.equal(owners.size,0)
 assert.deepEqual((await call(req,a,cfg)).data,{ok:true,items:[],next:null})
 assert.equal((await call({...req,account:other},b,cfg)).code,200)
 assert.equal(owners.size,2)
 await call(logout,a)
 assert.equal((await call(req,a,cfg)).code,401)
})

test('only the requesting session and a separate fresh code can remove an account',async()=>{
 const {call,challenge,advance,messages,accounts}=fixture()
 const a=session(await call(await challenge()))
 const b=session(await call(await challenge(other)),other)
 advance(61)
 const second=session(await call(await challenge()))
 const old=accounts().find(v=>v.email===email)
 const retired=[]
 const cfg={eraseHistory:async owner=>retired.push(owner)}
 const start={action:'deleteStart',account:email}
 assert.equal((await call(start,{},cfg)).code,401)
 assert.equal((await call(start,b,cfg)).code,401)
 const ticket=await call(start,a,cfg)
 assert.equal(ticket.code,200)
 assert.equal(messages.at(-1).purpose,'delete')
 assert.equal(messages.at(-1).to,email)
 assert.equal((await call(start,a,cfg)).code,429)
 const input={action:'deleteConfirm',account:email,requestId:ticket.data.requestId,code:messages.at(-1).code}
 assert.equal((await call({...input,account:other},a,cfg)).code,401)
 assert.equal((await call(input,second,cfg)).code,400)
 assert.equal((await call(input,b,cfg)).code,401)
 assert.equal((await call({...input,owner:old.owner},a,cfg)).code,400)
 assert.equal((await call(verify(input.requestId,input.code),a,cfg)).code,400)
 assert.equal(accounts().length,2)
 advance(61)
 const staleLogin=await challenge()
 const result=await call(input,a,cfg)
 assert.equal(result.data.deleted,true)
 assert.match(result.headers['set-cookie'],/Max-Age=0/)
 assert.deepEqual(retired,[old.owner])
 assert.equal((await call(input,a,cfg)).code,401)
 assert.deepEqual(accounts().map(u=>u.email),[other])
 assert.equal((await call(undefined,second)).data.user,null)
 assert.equal((await call(undefined,b)).data.user.email,other)
 assert.equal((await call(staleLogin)).code,400)
 advance(61)
 const fresh=await call(await challenge())
 session(fresh)
 assert.notEqual(fresh.data.profileId,old.id)
 assert.notEqual(accounts().find(u=>u.email===email).owner,old.owner)
})

test('wrong, exhausted and expired removal codes keep the account untouched',async()=>{
 const {call,challenge,advance,messages}=fixture()
 const a=session(await call(await challenge()))
 const cfg={eraseHistory:async()=>assert.fail('never erase')}
 const begin=async()=>{
  const res=await call({action:'deleteStart',account:email},a,cfg)
  return {action:'deleteConfirm',account:email,requestId:res.data.requestId,code:messages.at(-1).code}
 }
 const input=await begin()
 for(let i=0;i<5;i++)assert.equal((await call({...input,code:input.code==='000000'?'999999':'000000'},a,cfg)).code,400)
 assert.equal((await call(input,a,cfg)).code,400)
 advance(61)
 const stale=await begin()
 advance(601)
 assert.equal((await call(stale,a,cfg)).code,400)
 assert.equal((await call(undefined,a)).data.user.email,email)
})

test('failure during cleanup blocks access until recovery without recycling the identity',async()=>{
 const {call,challenge,advance,messages,accounts}=fixture()
 const a=session(await call(await challenge()))
 const old=accounts()[0]
 let retry=false
 const cfg={eraseHistory:async owner=>{assert.equal(owner,old.owner);if(!retry)throw Error('offline')}}
 const start=await call({action:'deleteStart',account:email},a,cfg)
 const confirm={action:'deleteConfirm',account:email,requestId:start.data.requestId,code:messages.at(-1).code}
 assert.equal((await call(confirm,a,cfg)).code,503)
 assert.deepEqual(accounts(),[{retiring:old.owner}])
 assert.equal((await call(undefined,a)).data.user,null)
 retry=true
 advance(61)
 const next=await call({action:'start',mode:'login',email}, {},cfg)
 assert.equal(accounts().length,0)
 const fresh=await call(verify(next.data.requestId,messages.at(-1).code))
 session(fresh)
 assert.notEqual(fresh.data.profileId,old.id)
})

test('Android subscriptions stay on the authenticated session and cannot leak into APNs',async()=>{
 const {call,challenge,accounts}=fixture()
 const auth=await call(await challenge()), headers=session(auth)
 const body={action:'notifications',mode:'enable',account:email,profileId:auth.data.profileId,platform:'android',token:'fcm:'+'a'.repeat(65)}
 const push={enabled:true,supports:p=>p==='android',bind:async(o,p,token)=>({token,lease:'test'})}
 const send=(changes={},h=headers)=>call({...body,...changes},h,{push})
 assert.equal((await send({},{})).code,401)
 assert.equal((await send({profileId:'wrong'})).code,401)
 assert.equal((await send({platform:'bad'})).code,400)
 assert.equal((await send({token:'a'.repeat(64)})).code,400)
 assert.equal((await send({platform:undefined})).code,400)
 assert.equal((await send()).data.enabled,true)
 const state=(await send({mode:'state',token:undefined})).data
 assert.equal(state.available,true)
 assert.equal(state.enabled,true)
 assert.equal(state.token,undefined)
 assert.equal(accounts()[0].sessions[0].push.token,body.token)
 assert.equal((await send({mode:'disable',token:undefined})).data.enabled,false)
 assert.equal(accounts()[0].sessions[0].push,undefined)
})

test('Android sync collects rapid events once, for one authenticated subscription only', async()=>{
 const {call,challenge,accounts,store,now,advance}=fixture()
 const auth=await call(await challenge()), headers=session(auth)
 const owner=accounts()[0].owner
 const watch='00000000-0000-4000-8000-000000000001'
 const token='fcm:'+'a'.repeat(65)
 const signals=[]
 const push=garagePush(store,null,now,async value=>{signals.push(value);return 'accepted'})
 const send=(mode,changes={},h=headers)=>call({action:'notifications',platform:'android',profileId:auth.data.profileId,account:email,watch,mode,...changes},h,{push})
 assert.equal((await send('events')).data.enabled,false)
 assert.equal((await send('enable',{token})).data.enabled,true)
 const leases=(await push.recipients(owner)).map(r=>r.lease)
 assert.equal(leases.length,1)
 const event={id:'private-workshop-id',stage:'ready',revision:2}
 for(const e of [event,{id:'paid-private',stage:'invoicePaid'},{...event,revision:3,stage:'handed'},event])
  assert.deepEqual(await push.deliver(owner,e,leases),[])
 assert.equal(signals.length,4)
 const {data}=await send('events')
 assert.equal(data.enabled,true)
 assert.deepEqual(data.events.map(e=>e.stage),['ready','invoicePaid','handed'])
 assert.equal(new Set(data.events.map(e=>e.key)).size,3)
 for(const e of data.events){
  assert.deepEqual(Object.keys(e).sort(),['key','stage'])
  assert.match(e.key,/^[a-f0-9]{32}$/)
 }
 assert.equal((await send('events',{token})).code,400)
 assert.equal((await send('events',{watch:'wrong'})).code,400)
 assert.equal((await send('events',{account:other})).code,401)
 assert.equal((await send('events',{},{})).code,401)
 assert.deepEqual((await send('events',{watch:watch.slice(0,-1)+'2'})).data.events,[])
 assert.equal((await send('enable',{token})).data.enabled,true)
 assert.deepEqual((await push.recipients(owner)).map(r=>r.lease),leases)
 assert.equal((await send('enable',{token:'fcm:'+'b'.repeat(60)})).data.enabled,true)
 assert.deepEqual((await send('events')).data.events,data.events)
 await push.deliver(owner,{...event,revision:4,stage:'working'},leases)
 assert.equal(signals.length,4)
 advance(3601)
 assert.deepEqual((await send('events')).data.events,[])
 assert.equal((await send('disable')).data.enabled,false)
 assert.equal((await send('events')).data.enabled,false)
 assert.deepEqual(await push.recipients(owner),[])
 await call(logout,headers,{push})
 assert.equal((await send('events')).code,401)
})
