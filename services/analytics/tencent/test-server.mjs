import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash,randomUUID,createHmac} from 'node:crypto';
import {once} from 'node:events';
import {createServer,database,loadCountries,ipv6Number} from './server.mjs';
import bridge from './legacy-bridge.mjs';
test('SQLite adapter preserves identity, deduplicates, authenticates and serves prefixed admin routes',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'gallery-stats-test-')),DB=database(join(dir,'events.sqlite'));
 const password='local-test-only',origin='https://analysis.topconf-paper-figure-gallery.cn',site='https://topconf-paper-figure-gallery.cn';
 const secrets={ADMIN_PASSWORD_HASH:createHash('sha256').update(password).digest('hex'),SESSION_SECRET:'a'.repeat(64),VISITOR_SECRET:'b'.repeat(64),BRIDGE_TOKEN:'c'.repeat(64),SITE_ORIGINS:site+',https://qwdwqfwq.github.io'};
 const server=createServer({secrets,DB,countryFor:()=> 'CN',origin});server.listen(0,'127.0.0.1');await once(server,'listening');
 const local='http://127.0.0.1:'+server.address().port;
 const request=(path,init={})=>fetch(local+'/stats'+path,{...init,redirect:'manual'});
 try{
  const event={id:randomUUID(),visitor:randomUUID(),kind:'pageview',path:'/',mode:''};
  const send=(body,extra={})=>request('/collect',{method:'POST',headers:{origin:site,'content-type':'application/json','user-agent':'Normal Browser',...extra},body:JSON.stringify(body)});
  assert.equal((await send(event)).status,204);assert.equal((await send(event)).status,204);
  assert.equal(DB.raw.prepare('SELECT COUNT(*) n FROM events').get().n,1);
  assert.equal(DB.raw.prepare('SELECT visitor FROM events').get().visitor,createHmac('sha256',secrets.VISITOR_SECRET).update('visitor:'+event.visitor).digest('hex'));
  assert.equal((await send({...event,id:randomUUID()},{origin:'https://evil.example'})).status,403);
  assert.equal((await send({...event,id:randomUUID(),kind:'generate',path:'/forge/',mode:'image'},{'X-Gallery-Bridge':secrets.BRIDGE_TOKEN,'X-Gallery-Country':'US'})).status,204);
  assert.equal(DB.raw.prepare("SELECT region FROM events WHERE kind='generate'").get().region,'美国');
  await send({...event,id:randomUUID()},{'X-Gallery-Bridge':'wrong','X-Gallery-Country':'US'});
  assert.equal(DB.raw.prepare("SELECT COUNT(*) n FROM events WHERE region='中国'").get().n,2);
  const preflight=await request('/collect',{method:'OPTIONS',headers:{origin:site}});assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),site);
  assert.equal((await request('/api/stats')).status,401);
  assert.match(await (await request('/admin')).text(),/action="\/stats\/login"/);
  assert.equal((await request('/login',{method:'POST',headers:{origin:'https://evil.example'},body:'password='+password})).status,403);
  const login=await request('/login',{method:'POST',headers:{origin},body:'password='+password});
  assert.equal(login.status,303);assert.equal(login.headers.get('location'),'/stats/admin');
  const cookie=login.headers.get('set-cookie');assert.match(cookie,/^__Host-gallery_stats=/);assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
  const headers={cookie:cookie.split(';')[0]};
  assert.match(await (await request('/admin',{headers})).text(),/src="\/stats\/admin.js"/);
  assert.match(await (await request('/admin.js',{headers})).text(),/\/stats\/api\/stats/);
  for(const period of ['day','week','month']){
   const response=await request('/api/stats?period='+period,{headers});assert.equal(response.status,200);
   const data=await response.json();assert.equal(data.totals.pv,2);assert.equal(data.totals.uv,1);assert.equal(data.totals.uses,1);assert.equal(data.totals.users,1);
  }
  const logout=await request('/logout',{method:'POST',headers:{...headers,origin}});assert.equal(logout.status,303);assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
 }finally{await new Promise(r=>server.close(r));DB.raw.close();rmSync(dir,{recursive:true,force:true});}
});
test('country lookup covers range boundaries, IPv4-mapped IPv6 and IPv6 compression',()=>{
 const dir=mkdtempSync(join(tmpdir(),'gallery-country-test-'));
 try{
  writeFileSync(join(dir,'ip2country-v4-u32.tsv.gz'),gzipSync('0\t16777215\tXX\n16777216\t16777471\tCN\n134744064\t134744319\tUS\n'));
  writeFileSync(join(dir,'ip2country-v6.tsv.gz'),gzipSync('2001:4860::\t2001:4860:ffff:ffff:ffff:ffff:ffff:ffff\tUS\n'));
  const country=loadCountries(dir);
  assert.equal(country('1.0.0.0'),'CN');assert.equal(country('1.0.0.255'),'CN');assert.equal(country('1.0.1.0'),'');assert.equal(country('::ffff:8.8.8.8'),'US');assert.equal(country('2001:4860::8888'),'US');assert.equal(country('not-ip'),'');
  assert.equal(ipv6Number('::ffff:8.8.8.8'),ipv6Number('0:0:0:0:0:ffff:808:808'));
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('legacy admin redirects and unsupported collector methods stay bounded',async()=>{
 const response=await bridge.fetch(new Request('https://old.example/admin'),{});assert.equal(response.status,301);assert.equal(response.headers.get('location'),'https://analysis.topconf-paper-figure-gallery.cn/stats/admin');
 assert.equal((await bridge.fetch(new Request('https://old.example/collect'),{})).status,405);
 assert.equal((await bridge.fetch(new Request('https://old.example/login',{method:'POST',body:'password=test'}),{})).status,303);
});

test('legacy collector forwards only to Tencent without following redirects',async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async(url,init)=>{
   assert.equal(url,'https://analysis.topconf-paper-figure-gallery.cn/stats/collect');
   assert.equal(init.redirect,'manual');assert.equal(init.headers.get('X-Gallery-Bridge'),'test-token');
   assert.equal(init.headers.get('cookie'),null);assert.equal(init.body,'{}');
   return new Response(null,{status:204});
  };
  const req=()=>new Request('https://old.example/collect',{method:'POST',body:'{}',headers:{cookie:'private=ignored'}});
  assert.equal((await bridge.fetch(req(),{BRIDGE_TOKEN:'test-token'})).status,204);
  globalThis.fetch=async()=>new Response(null,{status:302,headers:{location:'https://other.example'}});
  assert.equal((await bridge.fetch(req(),{BRIDGE_TOKEN:'test-token'})).status,503);
 }finally{globalThis.fetch=original;}
});
