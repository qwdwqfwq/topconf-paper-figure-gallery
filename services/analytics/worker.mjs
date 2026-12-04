import {loginPage,dashboard} from './pages.mjs';
const encoder=new TextEncoder();
const EUROPE=new Set('AL AD AT BY BE BA BG HR CY CZ DK EE FO FI FR DE GI GR GG VA HU IS IE IM IT JE XK LV LI LT LU MT MD MC ME NL MK NO PL PT RO RU SM RS SK SI ES SJ SE CH TR UA GB AX'.split(' '));
export function regionFor(country){return country==='CN'?'中国':country==='US'?'美国':EUROPE.has(country)?'欧洲':!country||['XX','T1'].includes(country)?'未知':'其他';}
const noStore={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"};
function reply(body,status=200,headers={}){return new Response(body,{status,headers:{...noStore,...headers}});}
const json=(value,status=200,headers={})=>reply(JSON.stringify(value),status,{'Content-Type':'application/json; charset=utf-8',...headers});
const html=(body,status=200)=>reply(body,status,{'Content-Type':'text/html; charset=utf-8'});
async function hash(text){return [...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(text)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function sign(text,secret){const key=await crypto.subtle.importKey('raw',encoder.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return [...new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(text)))].map(x=>x.toString(16).padStart(2,'0')).join('');}
function equal(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
async function authorized(request,env){const cookie=request.headers.get('Cookie')?.match(/(?:^|;\s*)__Host-gallery_admin=([^;]+)/)?.[1]||'';const [expiry,sig]=cookie.split('.');return /^\d+$/.test(expiry)&&Number(expiry)>Date.now()&&Number(expiry)<=Date.now()+43200000&&equal(sig,await sign('admin:'+expiry,env.SESSION_SECRET));}
export function periodRange(period,offset=0,now=Date.now()){
 const local=new Date(now+8*3600000);let start=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate());let end;
 if(period==='month'){start=Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+offset,1);end=Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+offset+1,1);}
 else if(period==='week'){start-=((local.getUTCDay()+6)%7)*86400000;start+=offset*7*86400000;end=start+7*86400000;}
 else{start+=offset*86400000;end=start+86400000;}
 return {start:Math.floor((start-8*3600000)/1000),end:Math.floor((end-8*3600000)/1000)};
}
const aggregate="COUNT(CASE WHEN kind='pageview' THEN 1 END) AS pv, COUNT(DISTINCT visitor) AS uv, COUNT(CASE WHEN kind='generate' THEN 1 END) AS uses, COUNT(DISTINCT CASE WHEN kind='generate' THEN visitor END) AS users";
export default {async fetch(request,env){
 try{
 const url=new URL(request.url),path=url.pathname;
 if(path==='/collect'){
  const origin=request.headers.get('Origin');
  const allowedOrigins=(env.SITE_ORIGINS||env.SITE_ORIGIN||'').split(',').map(s=>s.trim());
  if(!origin||!allowedOrigins.includes(origin))return json({error:'Forbidden'},403);
  const cors={'Access-Control-Allow-Origin':origin,'Vary':'Origin'};
  if(request.method==='OPTIONS')return reply(null,204,{...cors,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'Content-Type','Access-Control-Max-Age':'86400'});
  if(request.method!=='POST')return json({error:'Method'},405,cors);
  if(!request.headers.get('Content-Type')?.startsWith('application/json'))return json({error:'Content type'},415,cors);
  if(Number(request.headers.get('Content-Length')||0)>1024)return json({error:'Size'},413,cors);
  const text=await request.text();if(text.length>1024)return json({error:'Size'},413,cors);let body;try{body=JSON.parse(text);}catch{return json({error:'JSON'},400,cors);}
  const sitePaths=origin==='https://qwdwqfwq.github.io'?['/topconf-paper-figure-gallery/','/topconf-paper-figure-gallery/forge/']:['/','/forge/'];
  if(!body||!/^[a-f0-9-]{36}$/.test(body.id)||!/^[a-f0-9-]{36}$/.test(body.visitor)||!['pageview','generate'].includes(body.kind)||!sitePaths.includes(body.path)||!['','svg','image'].includes(body.mode||'')||(body.kind==='generate'&&(body.path!==sitePaths[1]||!['svg','image'].includes(body.mode))))return json({error:'Invalid event'},400,cors);
  // No IP, UA, referrer, prompt, model, key, query string or image is retained.
  if(/bot|crawler|spider|headless/i.test(request.headers.get('User-Agent')||''))return reply(null,204,cors);
  const visitor=await sign('visitor:'+body.visitor,env.VISITOR_SECRET),now=Math.floor(Date.now()/1000);
  await env.DB.prepare('INSERT OR IGNORE INTO events(event_id,time,visitor,kind,path,region,mode) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM events WHERE visitor=? AND time>=?)<300').bind(body.id,now,visitor,body.kind,body.path,regionFor(request.cf?.country),body.mode||'',visitor,now-60).run();
  return reply(null,204,cors);
 }
 if(path==='/login'&&request.method==='POST'){
  if(request.headers.get('Origin')!==url.origin)return json({error:'Forbidden'},403);
  if(Number(request.headers.get('Content-Length')||0)>2048)return json({error:'Size'},413);
  const text=await request.text();if(text.length>2048)return json({error:'Size'},413);
  const now=Math.floor(Date.now()/1000),key=await sign('login:'+request.headers.get('CF-Connecting-IP'),env.SESSION_SECRET);
  const limit=await env.DB.prepare('INSERT INTO login_limits(key,attempts,expires) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN expires<? THEN 1 ELSE attempts+1 END, expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END RETURNING attempts').bind(key,now+900,now,now).first();
  if(limit.attempts>10)return html(loginPage('尝试次数过多，请 15 分钟后重试。'),429);
  const form=new URLSearchParams(text),password=form.get('password')||'';
  if(!equal(await hash(password),env.ADMIN_PASSWORD_HASH))return html(loginPage('密码不正确。'),401);
  const expiry=String(Date.now()+43200000),cookie=expiry+'.'+await sign('admin:'+expiry,env.SESSION_SECRET);
  await env.DB.prepare('DELETE FROM login_limits WHERE key=? OR expires<?').bind(key,now).run();
  return reply(null,303,{'Location':'/admin','Set-Cookie':'__Host-gallery_admin='+cookie+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200'});
 }
 if(path==='/logout'&&request.method==='POST'){
  if(request.headers.get('Origin')!==url.origin)return json({error:'Forbidden'},403);
  return reply(null,303,{'Location':'/admin','Set-Cookie':'__Host-gallery_admin=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});
 }
 if(path==='/admin'||path==='/')return await authorized(request,env)?html(dashboard):html(loginPage());
 if(path==='/api/stats'){
  if(!await authorized(request,env))return json({error:'请先登录'},401);
  const period=url.searchParams.get('period')||'day',offset=Number(url.searchParams.get('offset')||0);
  if(!['day','week','month'].includes(period)||!Number.isInteger(offset)||offset>0||offset< -120)return json({error:'日期范围无效'},400);
  const range=periodRange(period,offset),{start,end}=range;
  const results=await env.DB.batch([
   env.DB.prepare('SELECT '+aggregate+' FROM events WHERE time>=? AND time<?').bind(start,end),
   env.DB.prepare('SELECT region, '+aggregate+' FROM events WHERE time>=? AND time<? GROUP BY region').bind(start,end),
   env.DB.prepare("SELECT date(time,'unixepoch','+8 hours') AS day, "+aggregate+" FROM events WHERE time>=? AND time<? GROUP BY day ORDER BY day").bind(start,end),
   env.DB.prepare('SELECT MIN(time) AS first_event FROM events')
  ]);
  return json({period,offset,...range,timezone:'Asia/Shanghai',totals:results[0].results[0],regions:results[1].results,days:results[2].results,firstEvent:results[3].results[0].first_event});
 }
 if(path==='/admin.js'&&request.method==='GET'){
  if(!await authorized(request,env))return json({error:'Unauthorized'},401);
  const {adminJS}=await import('./pages.mjs');return reply(adminJS,200,{'Content-Type':'application/javascript; charset=utf-8'});
 }
 return json({error:'Not found'},404);
 }catch{return json({error:'服务暂时不可用，请稍后重试'},503);}
}};
