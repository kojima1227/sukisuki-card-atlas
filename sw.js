'use strict';
// Scope is derived from this file, so project Pages and local previews are isolated.
const APP_VERSION='pwa-v6';
const BASE=new URL('./',self.location.href);
const CACHE_PREFIX='sukisuki-'+encodeURIComponent(BASE.pathname)+'-';
const SHELL_CACHE=CACHE_PREFIX+'shell-'+APP_VERSION;
const IMAGE_CACHE=CACHE_PREFIX+'images-v1';
const SHELL_FILES=['./','index.html','atlas.css','atlas.js','i18n.js','data.js','catalogue.js','pwa.js',
  'manifest.webmanifest','icons/apple-touch-icon.png','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png','social-preview.jpg'];
const CORE=new Set(SHELL_FILES.filter(x=>x!=='./'));
let downloadActive=false;
const cleanRequest=url=>new Request(new URL(url,BASE).href,{credentials:'same-origin'});
const relativePath=url=>url.origin===BASE.origin&&url.pathname.startsWith(BASE.pathname)?url.pathname.slice(BASE.pathname.length):null;
const isPreview=path=>/^(?:previews\/k_[0-9a-f]{24}|catalogue\/[gmp]_[0-9a-f]{24})\.webp$/.test(path);
const isIcon=path=>/^icons\/(?:apple-touch-icon|icon-192|icon-512|icon-maskable-512)\.png$/.test(path);

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(SHELL_CACHE);
    await Promise.all(SHELL_FILES.map(async file=>{
      const request=cleanRequest(file);
      const response=await fetch(request,{cache:'reload'});
      if(!response.ok||response.type==='opaque')throw new Error('App shell unavailable');
      await cache.put(request,response);
    }));
    // First install may become active immediately; later installs wait for the user's update button.
    if(!self.registration.active)await self.skipWaiting();
  })());
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    for(const name of await caches.keys()){
      if(name.startsWith(CACHE_PREFIX)&&name!==SHELL_CACHE&&name!==IMAGE_CACHE)await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

async function networkFirst(request,url,path){
  const cache=await caches.open(SHELL_CACHE);
  const key=cleanRequest(path===''?'./':path);
  try{
    const response=await fetch(request);
    if(response.ok&&response.type!=='opaque'){
      try{await cache.put(key,response.clone());}catch{/* Online use remains available if storage is full. */}
    }
    if(response.ok)return response;
    const old=await cache.match(key);
    return old||response;
  }catch(error){
    const old=await cache.match(key);
    if(old)return old;
    throw error;
  }
}

async function imageFirst(request,url){
  const cache=await caches.open(IMAGE_CACHE);
  // Keep preview version queries: a future watermark revision must never reuse an old image.
  const key=cleanRequest(url.href);
  const cached=await cache.match(key);
  if(cached)return cached;
  try{
    const response=await fetch(request);
    if(response.ok&&response.type!=='opaque'){
      try{await cache.put(key,response.clone());}catch{/* A missing cache entry is retried online. */}
    }
    return response;
  }catch{
    return new Response('',{status:504,statusText:'Preview not saved for offline use'});
  }
}

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url),path=relativePath(url);
  if(path===null)return;
  if(request.mode==='navigate'){
    event.respondWith(networkFirst(request,url,'./').catch(()=>new Response('Offline. Please open the atlas online once.',{status:503,headers:{'Content-Type':'text/plain;charset=utf-8'}})));
  }else if(CORE.has(path)||isIcon(path)){
    event.respondWith(networkFirst(request,url,path));
  }else if(isPreview(path)){
    event.respondWith(imageFirst(request,url));
  }
});

async function cacheImages(urls,port){
  if(downloadActive){port?.postMessage({type:'ERROR',code:'busy'});return;}
  downloadActive=true;
  try{
    const unique=[...new Set(urls)];
    if(unique.length>12000)throw new Error('invalid');
    const parsed=unique.map(value=>{
      if(typeof value!=='string')throw new Error('invalid');
      const url=new URL(value,BASE),path=relativePath(url);
      if(path===null||!isPreview(path))throw new Error('invalid');
      return url.href;
    });
    const cache=await caches.open(IMAGE_CACHE);
    let done=0,failed=0,cursor=0;
    port?.postMessage({type:'PROGRESS',done,total:parsed.length,failed});
    async function worker(){
      while(cursor<parsed.length){
        const value=parsed[cursor++],key=cleanRequest(value);
        try{
          if(!await cache.match(key)){
            let response;
            for(let attempt=0;attempt<2;attempt++){
              try{response=await fetch(key);if(response.ok)break;}catch{}
            }
            if(!response?.ok||response.type==='opaque')throw new Error('network');
            await cache.put(key,response);
          }
        }catch{failed++;}
        done++;
        if(done%10===0||done===parsed.length)port?.postMessage({type:'PROGRESS',done,total:parsed.length,failed});
      }
    }
    await Promise.all(Array.from({length:3},worker));
    port?.postMessage({type:'DONE',done,total:parsed.length,failed});
  }catch{
    port?.postMessage({type:'ERROR',code:'invalid'});
  }finally{
    downloadActive=false;
  }
}

self.addEventListener('message',event=>{
  const data=event.data||{};
  if(data.type==='SKIP_WAITING'){self.skipWaiting();return;}
  if(data.type==='CACHE_PREVIEWS'&&Array.isArray(data.urls)){
    event.waitUntil(cacheImages(data.urls,event.ports[0]));
  }
  if(data.type==='OFFLINE_STATUS'){
    event.waitUntil((async()=>{
      const shell=await caches.open(SHELL_CACHE),images=await caches.open(IMAGE_CACHE);
      const keys=new Set((await images.keys()).map(request=>request.url));
      const urls=Array.isArray(data.urls)&&data.urls.length<=12000?[...new Set(data.urls)]:[];
      let present=0,valid=urls.length>0;
      for(const value of urls){
        if(typeof value!=='string'){valid=false;break;}
        const url=new URL(value,BASE),path=relativePath(url);
        if(path===null||!isPreview(path)){valid=false;break;}
        if(keys.has(url.href))present++;
      }
      const hasShell=!!await shell.match(cleanRequest('./'));
      event.ports[0]?.postMessage({type:'STATUS',shell:hasShell,images:keys.size,total:urls.length,present,
        complete:hasShell&&valid&&present===urls.length});
    })().catch(()=>event.ports[0]?.postMessage({type:'STATUS',complete:false})));
  }
});
