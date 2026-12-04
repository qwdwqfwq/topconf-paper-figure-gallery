// Standalone analytics adapter. No gallery API, model, or export dependencies.
import http from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {isIP} from 'node:net';
import {timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import worker from '../worker.mjs';

export function ipv6Number(ip){
 if(ip.includes('.')){const at=ip.lastIndexOf(':');const v=ip.slice(at+1).split('.').reduce((n,x)=>n*256+Number(x),0);ip=ip.slice(0,at+1)+(v>>>16).toString(16)+':'+(v&65535).toString(16);}
 const halves=ip.split('::'),left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[];
 return [...left,...Array(8-left.length-right.length).fill('0'),...right].reduce((n,x)=>(n<<16n)+BigInt('0x'+x),0n);
}
export function loadCountries(directory){
 const tables=[[],[]];
 for(const [i,name] of ['ip2country-v4-u32.tsv.gz','ip2country-v6.tsv.gz'].entries()){
  const path=directory+'/'+name;if(!existsSync(path))throw Error('Country database missing: '+name);
  for(const line of gunzipSync(readFileSync(path)).toString().trim().split('\n')){
   const [a,b,c]=line.split('\t');if(!/^[A-Z]{2}$/.test(c))continue;
   tables[i].push([i?ipv6Number(a):Number(a),i?ipv6Number(b):Number(b),c]);
  }
 }
 return ip=>{
  if(ip.startsWith('::ffff:')&&isIP(ip.slice(7))===4)ip=ip.slice(7);
  const version=isIP(ip);if(!version)return '';
  const rows=tables[version===4?0:1],n=version===4?ip.split('.').reduce((v,x)=>v*256+Number(x),0):ipv6Number(ip);
  let lo=0,hi=rows.length;while(lo<hi){const m=(lo+hi)>>>1;if(rows[m][0]<=n)lo=m+1;else hi=m;}
  const row=rows[lo-1];return row&&n<=row[1]?row[2]:'';
 };
}
export function database(path){
 const db=new DatabaseSync(path);db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
 db.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
 function prepared(sql,values=[]){return {bind(...args){return prepared(sql,args);},async run(){const r=db.prepare(sql).run(...values);return {success:true,meta:{changes:r.changes}};},async first(){return db.prepare(sql).get(...values)||null;},sql,values};}
 return {raw:db,prepare:prepared,async batch(items){db.exec('BEGIN');try{const results=items.map(x=>({results:db.prepare(x.sql).all(...x.values)}));db.exec('COMMIT');return results;}catch(e){db.exec('ROLLBACK');throw e;}}};
}
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
export function createServer({secrets,DB,countryFor,origin='https://analysis.topconf-paper-figure-gallery.cn'}){
 const prefix='/stats';
 return http.createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,origin);
   if(!url.pathname.startsWith(prefix+'/')){res.writeHead(404);res.end();return;}
   const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>4096){res.writeHead(413);res.end();return;}chunks.push(chunk);}
   const headers=new Headers();for(const key of ['origin','content-type','user-agent','cookie'])if(req.headers[key])headers.set(key,req.headers[key]);
   if(headers.has('cookie'))headers.set('cookie',headers.get('cookie').replaceAll('__Host-gallery_stats=','__Host-gallery_admin='));
   const client=req.headers['x-gallery-client-ip']||req.socket.remoteAddress||'';
   headers.set('CF-Connecting-IP',client);
   const bridged=safeEqual(req.headers['x-gallery-bridge'],secrets.BRIDGE_TOKEN);
   const country=bridged&&/^[A-Z]{2}$/.test(req.headers['x-gallery-country']||'')?req.headers['x-gallery-country']:countryFor(client);
   url.pathname=url.pathname.slice(prefix.length);
   const request=new Request(url,{method:req.method,headers,...(['GET','HEAD'].includes(req.method)?{}:{body:Buffer.concat(chunks)})});
   request.cf={country};
   const response=await worker.fetch(request,{...secrets,DB});
   const outgoing=new Headers(response.headers);
   if(outgoing.has('location'))outgoing.set('location',prefix+outgoing.get('location'));
   if(outgoing.has('set-cookie'))outgoing.set('set-cookie',outgoing.get('set-cookie').replaceAll('__Host-gallery_admin=','__Host-gallery_stats='));
   let body=Buffer.from(await response.arrayBuffer());
   if(/text\/html|javascript/.test(outgoing.get('content-type')||''))body=Buffer.from(body.toString().replaceAll('"/login"','"/stats/login"').replaceAll('"/logout"','"/stats/logout"').replaceAll('"/admin.js"','"/stats/admin.js"').replaceAll("'/api/stats","'/stats/api/stats").replaceAll("'/admin'","'/stats/admin'"));
   outgoing.set('Content-Length',String(body.length));res.writeHead(response.status,Object.fromEntries(outgoing));res.end(body);
  }catch{res.writeHead(503,{'Cache-Control':'no-store'});res.end('Analytics temporarily unavailable');}
 });
}
if(process.argv[1]&&import.meta.url===new URL('file:///'+process.argv[1].replaceAll('\\','/').replace(/^\//,'')).href){
 const secrets=JSON.parse(readFileSync(process.env.ANALYTICS_SECRETS,'utf8'));
 const DB=database(process.env.ANALYTICS_DATABASE);
 const countryFor=loadCountries(process.env.ANALYTICS_GEO_DIR);
 const server=createServer({secrets,DB,countryFor});
 server.requestTimeout=15000;server.headersTimeout=10000;
 server.listen(Number(process.env.PORT||8091),'127.0.0.1',()=>console.log('Independent analytics listening on loopback'));
 for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>server.close(()=>{DB.raw.close();process.exit(0);}));
}
