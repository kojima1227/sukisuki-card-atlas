(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const supported='serviceWorker' in navigator&&window.isSecureContext&&location.protocol!=='file:';
  let registration=null,installPrompt=null,saving=false,progress=null,downloadPort=null,downloadTimeout=null;
  let needsReload=false,applyingUpdate=false,cacheCheckSerial=0;
  const lang=()=>({'zh-CN':'zh','zh-Hant':'zh-Hant','ja':'ja','en':'en'}[document.documentElement.lang]||'ja');
  const t=(key,params={})=>String(window.ATLAS_I18N?.[lang()]?.[key]??window.ATLAS_I18N?.ja?.[key]??key)
    .replace(/\{(\w+)\}/g,(_,name)=>String(params[name]??''));
  const standalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
  function previewUrls(){
    const D=window.ATLAS_DATA||{},C=window.ATLAS_CATALOGUE||{};
    const urls=(D.cards||[]).map(c=>c.thumb);
    for(const key of ['groups','members','packs']){
      for(const item of Object.values(C[key]||{})){
        if(item.image)urls.push(item.image);if(item.banner)urls.push(item.banner);
      }
    }
    return [...new Set(urls)];
  }

  function refresh(){
    document.documentElement.classList.toggle('standalone',standalone());
    if($('pwa-status'))$('pwa-status').textContent=!supported?t('pwaUnsupported'):!navigator.onLine?t('pwaOffline'):t('pwaOnline');
    if($('pwa-offline-save'))$('pwa-offline-save').disabled=!supported||!navigator.onLine||saving||!registration?.active;
    if($('pwa-install-button')){
      $('pwa-install-button').hidden=!installPrompt||standalone();
      $('pwa-install-button').textContent=t('pwaInstall');
    }
    if($('pwa-update-button')){
      $('pwa-update-button').hidden=!registration?.waiting;
      $('pwa-update-button').textContent=t(applyingUpdate?'pwaReloading':'pwaUpdate');
    }
    if($('pwa-offline-progress')){
      if(!progress)$('pwa-offline-progress').textContent='';
      else if(progress.kind==='saving')$('pwa-offline-progress').textContent=t('pwaOfflineSaving',{done:progress.done,total:progress.total});
      else $('pwa-offline-progress').textContent=t(progress.kind==='done'?'pwaOfflineReady':'pwaOfflineError');
    }
  }
  function checkOffline(){
    if(saving)return;
    const serial=++cacheCheckSerial;
    progress=null;refresh();
    if(!registration?.active)return;
    const channel=new MessageChannel();
    const timeout=setTimeout(()=>channel.port1.close(),10000);
    channel.port1.onmessage=event=>{
      clearTimeout(timeout);channel.port1.close();
      if(serial!==cacheCheckSerial||saving)return;
      progress=event.data?.type==='STATUS'&&event.data.complete?{kind:'done'}:null;
      refresh();
    };
    registration.active.postMessage({type:'OFFLINE_STATUS',urls:previewUrls()},[channel.port2]);
  }
  function markUpdate(){
    if(!registration?.waiting)return;
    refresh();
  }
  async function setup(){
    if(!supported){refresh();return;}
    try{
      registration=await navigator.serviceWorker.register(new URL('sw.js',document.baseURI),{scope:'./',updateViaCache:'none'});
      registration.addEventListener('updatefound',()=>{
        const installing=registration.installing;
        installing?.addEventListener('statechange',()=>{if(installing.state==='installed')markUpdate();});
      });
      navigator.serviceWorker.addEventListener('controllerchange',()=>{
        if(needsReload)location.reload();
        else refresh();
      });
      registration=await navigator.serviceWorker.ready;
      refresh();markUpdate();
      if($('app-install-dialog')?.open)checkOffline();
    }catch{
      if($('pwa-status'))$('pwa-status').textContent=t('pwaNoOffline');
    }
  }
  async function saveOffline(){
    if(saving||!registration?.active||!navigator.onLine)return;
    cacheCheckSerial++;saving=true;progress={kind:'saving',done:0,total:0};refresh();
    // Request persistence only after the explicit offline-save action; Safari may decline.
    try{await navigator.storage?.persist?.();}catch{}
    const unique=previewUrls();
    progress.total=unique.length;refresh();
    const channel=new MessageChannel();downloadPort=channel.port1;
    function stop(failed){
      saving=false;progress={kind:failed?'error':'done'};clearTimeout(downloadTimeout);
      downloadPort?.close();downloadPort=null;refresh();
    }
    function keepAlive(){
      clearTimeout(downloadTimeout);downloadTimeout=setTimeout(()=>stop(true),120000);
    }
    channel.port1.onmessage=event=>{
      const data=event.data||{};keepAlive();
      if(data.type==='PROGRESS'){progress={kind:'saving',done:data.done,total:data.total};refresh();}
      else if(data.type==='DONE')stop(!!data.failed);
      else if(data.type==='ERROR')stop(true);
    };
    keepAlive();
    registration.active.postMessage({type:'CACHE_PREVIEWS',urls:unique},[channel.port2]);
  }
  function open(){
    if(!$('app-install-dialog')?.open)$('app-install-dialog')?.showModal();
    checkOffline();refresh();
  }
  $('app-install-open')?.addEventListener('click',open);
  $('app-install-close')?.addEventListener('click',()=>$('app-install-dialog')?.close());
  $('app-install-dialog')?.addEventListener('click',event=>{if(event.target===$('app-install-dialog'))event.target.close();});
  $('pwa-offline-save')?.addEventListener('click',saveOffline);
  $('pwa-install-button')?.addEventListener('click',async()=>{
    if(!installPrompt)return;
    const prompt=installPrompt;installPrompt=null;
    try{await prompt.prompt();await prompt.userChoice;}catch{}refresh();
  });
  $('pwa-update-button')?.addEventListener('click',()=>{
    if(!registration?.waiting)return;
    applyingUpdate=true;needsReload=true;registration.waiting.postMessage({type:'SKIP_WAITING'});refresh();
  });
  addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;refresh();});
  addEventListener('appinstalled',()=>{installPrompt=null;refresh();});
  addEventListener('online',()=>{refresh();registration?.update().catch(()=>{});});
  addEventListener('offline',refresh);
  addEventListener('atlaslanguagechange',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){refresh();if($('app-install-dialog')?.open)checkOffline();registration?.update().catch(()=>{});}});
  new MutationObserver(refresh).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  setup();refresh();
})();
