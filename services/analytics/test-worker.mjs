import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import vm from 'node:vm';
import worker,{periodRange,regionFor} from './worker.mjs';
export function setup(){
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
 const DB={prepare(sql){let args=[];return {bind(...params){args=params;return this;},async run(){const q=sqlite.prepare(sql);return {results:q.columns().length?q.all(...args):(q.run(...args),[])};},async first(){return sqlite.prepare(sql).get(...args)||null;}};},async batch(list){return Promise.all(list.map(x=>x.run()));}};
 const env={DB,SITE_ORIGIN:'https://qwdwqfwq.github.io',SITE_ORIGINS:'https://qwdwqfwq.github.io,https://topconf-paper-figure-gallery.cn',ADMIN_PASSWORD_HASH:createHash('sha256').update('test-password-long-and-private').digest('hex'),SESSION_SECRET:'test-only-secret-session-long-enough',VISITOR_SECRET:'test-only-visitor-hash-secret'};
 async function req(path,init={},country='US'){const r=new Request('https://analytics.test'+path,init);Object.defineProperty(r,'cf',{value:{country}});return worker.fetch(r,env);}
 const collect=(event,country)=>req('/collect',{method:'POST',headers:{Origin:env.SITE_ORIGIN,'Content-Type':'application/json','User-Agent':'ordinary-browser'},body:JSON.stringify(event)},country);
 const event=(visitor,kind='pageview')=>({id:randomUUID(),visitor,kind,path:'/topconf-paper-figure-gallery/forge/',mode:kind==='generate'?'svg':''});
 return {sqlite,env,req,collect,event};
}
test('admin page and API are private; signed session, CSRF, logout and limits work',async()=>{
 const {req}=setup();assert.equal((await req('/api/stats')).status,401);assert.match(await (await req('/admin')).text(),/管理员登录/);assert.equal((await req('/admin.js')).status,401);
 const init={method:'POST',headers:{Origin:'https://analytics.test','Content-Type':'application/x-www-form-urlencoded','CF-Connecting-IP':'127.0.0.1'},body:'password=test-password-long-and-private'};
 assert.equal((await req('/login',{...init,headers:{Origin:'https://evil.test'}})).status,403);
 assert.equal((await req('/login',{...init,body:'password=wrong'})).status,401);
 const login=await req('/login',init);assert.equal(login.status,303);const cookie=login.headers.get('set-cookie');assert.match(cookie,/Secure; HttpOnly; SameSite=Strict/);
 assert.equal((await req('/api/stats',{headers:{Cookie:cookie.split(';')[0]}})).status,200);
 assert.equal((await req('/api/stats',{headers:{Cookie:cookie.replace(/=./,'=x')}})).status,401);
 assert.equal((await req('/logout',{method:'POST',headers:{Origin:'https://evil.test',Cookie:cookie}})).status,403);
 const logout=await req('/logout',{method:'POST',headers:{Origin:'https://analytics.test',Cookie:cookie}});assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
 assert.equal((await req('/api/stats',{headers:{Cookie:logout.headers.get('set-cookie')}})).status,401);
 for(let i=0;i<10;i++)assert.equal((await req('/login',{...init,body:'password=wrong'})).status,401);
 assert.equal((await req('/login',init)).status,429);
});
test('collection needs no login, deduplicates retries and visitors, groups regions and rejects unsafe payloads',async()=>{
 const {req,collect,event,sqlite}=setup();const a=randomUUID(),b=randomUUID(),pv=event(a);
 assert.equal((await collect(pv,'CN')).status,204);await collect(pv,'CN');await collect(event(a),'CN');await collect(event(a,'generate'),'CN');await collect(event(a,'generate'),'CN');await collect(event(b),'GB');await collect(event(b,'generate'),'GB');
 const raw=sqlite.prepare('SELECT * FROM events').all();assert.equal(raw.length,6);assert.ok(raw.every(x=>x.visitor!==a&&x.visitor!==b));
 const login=await req('/login',{method:'POST',headers:{Origin:'https://analytics.test'},body:'password=test-password-long-and-private'}),cookie=login.headers.get('set-cookie').split(';')[0];
 const stats=await (await req('/api/stats?period=month',{headers:{Cookie:cookie}})).json();assert.deepEqual(stats.totals,{pv:3,uv:2,uses:3,users:2});assert.deepEqual(stats.regions.find(x=>x.region==='中国'),{region:'中国',pv:2,uv:1,uses:2,users:1});assert.equal(stats.regions.find(x=>x.region==='欧洲').uv,1);
 assert.equal((await req('/collect',{method:'POST',headers:{Origin:'https://evil.test'},body:'{}'})).status,403);
 assert.equal((await collect({...event(a),path:'/topconf-paper-figure-gallery/forge/?api_key=secret'})).status,400);
 assert.equal((await collect({...event(a),kind:'other'})).status,400);
 assert.equal((await req('/collect',{method:'OPTIONS',headers:{Origin:'https://qwdwqfwq.github.io'}})).headers.get('access-control-allow-origin'),'https://qwdwqfwq.github.io');
 assert.equal((await req('/api/stats')).headers.get('access-control-allow-origin'),null);
 for(const country of ['CN','US','FR','GB','CH','JP','XX'])assert.equal(regionFor(country),({CN:'中国',US:'美国',FR:'欧洲',GB:'欧洲',CH:'欧洲',JP:'其他',XX:'未知'})[country]);
});
test('period boundaries use Beijing time, Monday weeks and calendar months',()=>{
 const now=Date.parse('2026-11-01T16:30:00Z');
 assert.deepEqual(periodRange('day',0,now),{start:Date.parse('2026-11-01T16:00:00Z')/1000,end:Date.parse('2026-11-02T16:00:00Z')/1000});
 assert.deepEqual(periodRange('week',0,now),{start:Date.parse('2026-11-01T16:00:00Z')/1000,end:Date.parse('2026-11-08T16:00:00Z')/1000});
 assert.deepEqual(periodRange('month',-1,now),{start:Date.parse('2026-09-30T16:00:00Z')/1000,end:Date.parse('2026-10-31T16:00:00Z')/1000});
});
test('tracker shares anonymous identity and sends only an allowlist; failures never throw',async()=>{
 const source=readFileSync(new URL('../../assets/analytics.js',import.meta.url),'utf8').split('/* Public domain registration notice')[0],store=new Map(),requests=[];
 function context(fetchImpl){return {location:{hostname:'qwdwqfwq.github.io',pathname:'/topconf-paper-figure-gallery/forge/'},crypto:{randomUUID},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},fetch:fetchImpl};}
 const c=context(async(url,opts)=>{requests.push(JSON.parse(opts.body));return new Response(null,{status:204});});vm.createContext(c);vm.runInContext(source,c);c.GalleryAnalytics.generation('svg');c.GalleryAnalytics.generation('image');assert.equal(requests.length,3);assert.equal(new Set(requests.map(x=>x.visitor)).size,1);assert.deepEqual(Object.keys(requests[0]).sort(),['id','kind','mode','path','visitor']);
 const broken=context(()=>{throw Error('offline');});broken.localStorage={getItem(){throw Error('blocked');}};vm.createContext(broken);assert.doesNotThrow(()=>vm.runInContext(source,broken));assert.doesNotThrow(()=>broken.GalleryAnalytics.generation('svg'));
 const denied=context(()=>Promise.reject(Error('network denied')));vm.createContext(denied);vm.runInContext(source,denied);denied.GalleryAnalytics.generation('image');await new Promise(resolve=>setTimeout(resolve,0));
});

test('both public origins collect only their own canonical paths; admin remains private',async()=>{
 const {req,event,sqlite}=setup();
 for(const [origin,paths] of [['https://qwdwqfwq.github.io',['/topconf-paper-figure-gallery/','/topconf-paper-figure-gallery/forge/']],['https://topconf-paper-figure-gallery.cn',['/','/forge/']]]){
  const headers={Origin:origin,'Content-Type':'application/json','User-Agent':'ordinary-browser'};
  const pre=await req('/collect',{method:'OPTIONS',headers});assert.equal(pre.status,204);assert.equal(pre.headers.get('Access-Control-Allow-Origin'),origin);assert.equal(pre.headers.get('Vary'),'Origin');
  for(const path of paths){const r=await req('/collect',{method:'POST',headers,body:JSON.stringify({...event(randomUUID()),path})});assert.equal(r.status,204);assert.equal(r.headers.get('Access-Control-Allow-Origin'),origin);}
  assert.equal((await req('/collect',{method:'POST',headers,body:JSON.stringify({...event(randomUUID(),'generate'),path:paths[0]})})).status,400);
  assert.equal((await req('/collect',{method:'POST',headers,body:JSON.stringify({...event(randomUUID()),path:origin.includes('github')?'/forge/':'/topconf-paper-figure-gallery/forge/'})})).status,400);
 }
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM events').get().n,4);
 for(const Origin of ['https://evil.test','null','https://topconf-paper-figure-gallery.cn.evil.test'])assert.equal((await req('/collect',{method:'OPTIONS',headers:{Origin}})).status,403);
 assert.equal((await req('/collect',{method:'OPTIONS'})).status,403);
});
test('new and old tracker routes normalize index.html and exclude keys, query strings and unrelated sites',()=>{
 const source=readFileSync(new URL('../../assets/analytics.js',import.meta.url),'utf8').split('/* Public domain registration notice')[0];
 for(const [hostname,pathname,expected] of [['topconf-paper-figure-gallery.cn','/', '/'],['topconf-paper-figure-gallery.cn','/forge/index.html','/forge/'],['qwdwqfwq.github.io','/topconf-paper-figure-gallery/forge/','/topconf-paper-figure-gallery/forge/'],['localhost','/forge/',null],['evil.test','/forge/',null],['topconf-paper-figure-gallery.cn','/other/',null]]){
  const sent=[],ctx={location:{hostname,pathname,search:'?api_key=secret',hash:'#private'},crypto:{randomUUID},localStorage:{getItem(){throw Error('blocked');}},fetch:(url,options)=>{sent.push(JSON.parse(options.body));return Promise.resolve();}};
  vm.createContext(ctx);assert.doesNotThrow(()=>vm.runInContext(source,ctx));
  if(!expected){assert.equal(sent.length,0);assert.equal(ctx.GalleryAnalytics,undefined);continue;}
  ctx.GalleryAnalytics.generation('svg');ctx.GalleryAnalytics.generation('image');ctx.GalleryAnalytics.generation('invalid');assert.equal(sent.length,3);
  assert.ok(sent.every(x=>x.path===expected));assert.ok(!JSON.stringify(sent).includes('secret'));assert.deepEqual(Object.keys(sent[0]).sort(),['id','kind','mode','path','visitor']);
 }
});
