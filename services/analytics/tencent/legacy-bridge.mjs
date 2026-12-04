// Compatibility only for previously cached pages. New pages collect directly on Tencent.
const target='https://analysis.topconf-paper-figure-gallery.cn/stats';
export default {async fetch(request,env){
 const path=new URL(request.url).pathname;
 if(path==='/collect'){
  if(!['POST','OPTIONS'].includes(request.method))return new Response(null,{status:405});
  if(Number(request.headers.get('content-length')||0)>1024)return new Response(null,{status:413});
  const body=request.method==='POST'?await request.text():undefined;
  if(body&&body.length>1024)return new Response(null,{status:413});
  const headers=new Headers();
  for(const key of ['origin','content-type','user-agent'])if(request.headers.has(key))headers.set(key,request.headers.get(key));
  headers.set('X-Gallery-Bridge',env.BRIDGE_TOKEN);
  headers.set('X-Gallery-Country',request.cf?.country||'XX');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
  try{
   const response=await fetch(target+'/collect',{method:request.method,headers,body,redirect:'manual',signal:controller.signal});
   return response.status>=300&&response.status<400?new Response(null,{status:503}):response;
  }
  catch{return new Response(null,{status:503,headers:{'Cache-Control':'no-store'}});}
  finally{clearTimeout(timer);}
 }
 if(['GET','HEAD'].includes(request.method)&&['/','/admin','/admin/','/admin.js','/api/stats'].includes(path))return Response.redirect(target+'/admin',301);
 if(['POST'].includes(request.method)&&['/login','/logout'].includes(path))return Response.redirect(target+'/admin',303);
 return new Response(null,{status:404});
}};
