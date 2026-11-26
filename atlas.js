(() => {
  'use strict';
  const D = window.ATLAS_DATA;
  const $ = id => document.getElementById(id);
  if (!D || !Array.isArray(D.cards)) {
    $('result-count').textContent = '图鉴数据未载入，请刷新页面或联系维护者。';
    return;
  }
  const cards = D.cards;
  const byId = new Map(cards.map(c => [c.id, c]));
  const nameCollator = new Intl.Collator('ja', {sensitivity:'variant'});
  const persons = [...D.persons].sort((a,b)=>nameCollator.compare(a.reading||a.name,b.reading||b.name));
  const collator = new Intl.Collator('ja', {numeric:true, sensitivity:'base'});
  const fmt = n => n.toLocaleString({zh:'zh-CN','zh-Hant':'zh-TW',ja:'ja-JP',en:'en'}[language]);
  const esc = text => String(text ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safeStore = {
    get(key) {try{return localStorage.getItem(key);}catch{return null;}},
    set(key,value) {try{localStorage.setItem(key,value);return true;}catch{return false;}}
  };
  const dictionaries=window.ATLAS_I18N||{};
  const supported=code=>['zh','zh-Hant','ja','en'].includes(code);
  const urlLanguage=new URLSearchParams(location.hash.slice(1)).get('lang');
  let language=supported(urlLanguage)?urlLanguage:(supported(safeStore.get('sukisuki-atlas-language-v2'))?safeStore.get('sukisuki-atlas-language-v2'):'ja');
  const t=(key,params={})=>String(dictionaries[language]?.[key]??dictionaries.ja?.[key]??key).replace(/\{(\w+)\}/g,(_,name)=>String(params[name]??''));
  const th=(key,params={})=>t(key,Object.fromEntries(Object.entries(params).map(([key,value])=>[key,esc(value)])));
  const packName=c=>c.pack;
  const packOption=p=>p.name;
  let favorites;
  try {favorites = new Set(JSON.parse(safeStore.get('sukisuki-atlas-favorites') || '[]').filter(id => byId.has(id)));}
  catch {favorites = new Set();}
  const defaults = {view:'cards',q:'',group:'',member:'',pack:'',rarity:'',sort:'rarity',size:24,page:1};
  let state = {...defaults};
  let results = [];
  let listing = [];
  let detailIndex = -1;
  let returnFocus = null;
  let toastTimer;
  const controlMap = {q:'search',group:'group-filter',member:'member-filter',pack:'pack-filter',rarity:'rarity-filter',sort:'sort-order',size:'page-size'};
  const views = {
    cards:{label:'全部卡片',title:'每一份心动，都在这里',description:'从喜欢的人开始，翻开属于你的卡片收藏。'},
    members:{label:'人物索引',title:'从喜欢的人开始',description:'选择一位人物，浏览所有相关卡片；双人卡也会一同收录。'},
    packs:{label:'卡包索引',title:'一包一段，珍藏时光',description:'从卡包出发，重温舞台、纪念日与那些特别的相遇。'},
    favorites:{label:'我的心选',title:'把最喜欢的，留在这里',description:'点击卡片上的爱心，把喜欢的瞬间放进你的心选。'}
  };

  function option(select,value,label){const el=document.createElement('option');el.value=value;el.textContent=label;select.append(el);}
  function fillSelect(id,items){const select=$(id);select.replaceChildren();for(const [value,label]of items)option(select,value,label);}
  function applyLanguage(){
    document.documentElement.lang={zh:'zh-CN','zh-Hant':'zh-Hant',ja:'ja',en:'en'}[language];document.title=t('docTitle');$('language-select').value=language;
    document.querySelectorAll('[data-i18n]').forEach(el=>el.textContent=t(el.dataset.i18n));
    document.querySelectorAll('[data-i18n-aria]').forEach(el=>el.setAttribute('aria-label',t(el.dataset.i18nAria)));
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el=>el.setAttribute('placeholder',t(el.dataset.i18nPlaceholder)));
    $('hero-main').innerHTML=t('heroMain');
    fillSelect('group-filter',[['',t('allGroups')],...D.groups.map(g=>[g.id,g.name+' ('+fmt(g.count)+')'])]);
    fillSelect('member-filter',[['',t('allPeople')],...persons.map(p=>[p.id,p.name+' ('+fmt(p.count)+')'])]);
    fillSelect('pack-filter',[['',t('allPacks')],...D.packs.map(p=>[p.name,packOption(p)+' ('+fmt(p.count)+')'])]);
    const rarities=[['',t('allRarities')]];
    for(const n of [5,4,3,2,1])if(cards.some(c=>c.rarity===n&&!c.hidden))rarities.push([String(n),'★'.repeat(n)]);
    if(cards.some(c=>c.kind==='promo'))rarities.push(['promo',t('promoOption')]);
    fillSelect('rarity-filter',rarities);
    fillSelect('sort-order',[['rarity',t('sortRarity')],['pack',t('sortPack')],['member',t('sortMember')]]);
    fillSelect('page-size',[24,48,96].map(n=>[String(n),t('perPage',{n})]));
    const total=cards.length,packs=D.packs.length;
    for(const [id,n]of [['nav-total',total],['nav-members',persons.length],['nav-packs',packs],['stat-total',total],['stat-members',persons.length],['stat-packs',packs],['stat-groups',D.groups.length]])$(id).textContent=fmt(n);
    $('library-count').textContent=t('libraryCount',{n:fmt(total)});$('updated-at').textContent=t('updated',{updated:D.updated});$('data-note').textContent=t('dataNote',{n:fmt(total)});
  }

  function readHash(){
    const params=new URLSearchParams(location.hash.slice(1));
    const next={...defaults};
    for(const key of ['view','q','group','member','pack','rarity','sort']) if(params.has(key))next[key]=params.get(key);
    for(const key of ['page','size']) if(params.has(key))next[key]=Number(params.get(key));
    if(!views[next.view])next.view='cards';
    if(next.group&&!D.groups.some(g=>g.id===next.group))next.group='';
    if(![24,48,96].includes(next.size))next.size=24;
    if(!Number.isInteger(next.page)||next.page<1)next.page=1;
    if(next.member&&!persons.some(p=>p.id===next.member))next.member='';
    if(next.pack&&!D.packs.some(p=>p.name===next.pack))next.pack='';
    if(next.group&&next.member&&!persons.find(p=>p.id===next.member)?.groups.includes(next.group))next.member='';
    if(next.group&&next.pack&&!cards.some(c=>c.pack===next.pack&&c.groups.includes(next.group)))next.pack='';
    if(!['member','rarity','pack'].includes(next.sort))next.sort='rarity';
    if(!Array.from($('rarity-filter').options).some(o=>o.value===next.rarity))next.rarity='';
    return next;
  }
  function saveHash(){
    const params=new URLSearchParams();if(language!=='ja')params.set('lang',language);
    for(const key of Object.keys(defaults))if(state[key]!==defaults[key])params.set(key,String(state[key]));
    const next=location.pathname+location.search+(params.size?'#'+params.toString():'');
    try{history.replaceState(null,'',next);}catch{/* File viewer may disable history. */}
  }
  function syncControls(){
    const availablePersons=state.group?persons.filter(p=>p.groups.includes(state.group)):persons;
    fillSelect('member-filter',[['',t('allPeople')],...availablePersons.map(p=>[p.id,p.name+' ('+fmt(state.group?cards.filter(c=>c.persons.includes(p.id)&&c.groups.includes(state.group)).length:p.count)+')'])]);
    const availablePacks=state.group?D.packs.filter(p=>cards.some(c=>c.pack===p.name&&c.groups.includes(state.group))):D.packs;
    fillSelect('pack-filter',[['',t('allPacks')],...availablePacks.map(p=>[p.name,p.name+' ('+fmt(state.group?cards.filter(c=>c.pack===p.name&&c.groups.includes(state.group)).length:p.count)+')'])]);
    for(const [key,id]of Object.entries(controlMap))$(id).value=String(state[key]);
    $('group-tabs').innerHTML=[{id:'',name:t('allGroups'),count:cards.length},...D.groups].map(g=>'<button class="group-tab'+(state.group===g.id?' active':'')+'" type="button" data-group="'+esc(g.id)+'" aria-pressed="'+String(state.group===g.id)+'">'+esc(g.name)+'<span>'+fmt(g.count)+'</span></button>').join('');
  }
  function compare(a,b){
    const rating=c=>c.rarity||0;
    const byName=()=>nameCollator.compare(a.nameSort||a.title,b.nameSort||b.title)||collator.compare(a.title,b.title);
    if(state.sort==='rarity')return rating(b)-rating(a)||collator.compare(a.pack,b.pack)||byName()||collator.compare(a.id,b.id);
    if(state.sort==='pack')return collator.compare(a.pack,b.pack)||rating(b)-rating(a)||byName()||collator.compare(a.id,b.id);
    return Number(a.kind==='promo')-Number(b.kind==='promo')||byName()||collator.compare(a.pack,b.pack)||rating(b)-rating(a)||collator.compare(a.id,b.id);
  }
  function filtered(){
    const words=state.q.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return cards.filter(c=>{
      if(state.group&&!c.groups.includes(state.group))return false;
      if(state.view==='favorites'&&!favorites.has(c.id))return false;
      if(state.member&&!c.persons.includes(state.member))return false;
      if(state.pack&&c.pack!==state.pack)return false;
      if(state.rarity){
        if(state.rarity==='promo'){if(c.kind!=='promo')return false;}
        else if(String(c.rarity)!==state.rarity)return false;
      }
      const hay=(c.title+' '+c.pack+' '+packName(c)+' '+c.groups.join(' ')+' '+(c.kind==='promo'?'宣传 纪念 プロモーション promo promotional commemorative':'')).toLocaleLowerCase();
      return words.every(w=>hay.includes(w));
    }).sort(compare);
  }
  function stars(c){return c.rarity?'★'.repeat(c.rarity):(c.kind==='promo'?t('promoTag'):t('unknownStars'));}
  function toast(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),2200);}
  function toggleFavorite(id){
    if(favorites.has(id)){favorites.delete(id);toast(t('favoriteRemoved'));}else{favorites.add(id);toast(t('favoriteAdded'));}
    const saved=safeStore.set('sukisuki-atlas-favorites',JSON.stringify([...favorites]));
    if(!saved)toast(t('favoriteStorageError'));
    const active=state.view==='favorites';
    const openId=$('card-dialog').open&&detailIndex>=0?listing[detailIndex]?.id:null;
    if(active)render();else updateFavoriteButtons();
    if(openId){if(listing.some(c=>c.id===openId))showDetail(openId);else if(listing.length)showDetail(listing[Math.min(detailIndex,listing.length-1)].id);else closeDetail();}
  }
  function updateFavoriteButtons(){
    $('nav-favorites').textContent=fmt(favorites.size);
    document.querySelectorAll('.favorite-card').forEach(button=>{
      const selected=favorites.has(button.dataset.favorite);button.classList.toggle('selected',selected);
      button.textContent=selected?'♥':'♡';button.setAttribute('aria-pressed',String(selected));
      button.setAttribute('aria-label',t(selected?'favoriteRemove':'favoriteAdd')+': '+byId.get(button.dataset.favorite).title);
    });
  }
  function cardMarkup(c){return '<article class="card-item" data-id="'+esc(c.id)+'">'+
    '<button class="card-image-button" data-open="'+esc(c.id)+'" aria-label="'+esc(t('openCard',{name:c.title}))+'">'+
    '<img src="'+esc(c.thumb)+'" alt="'+esc(c.title)+'" loading="lazy" decoding="async" draggable="false" width="360" height="502">'+
    '</button>'+
    '<button class="favorite-card" data-favorite="'+esc(c.id)+'" aria-label="'+esc(t('favoriteAdd'))+'" aria-pressed="false">♡</button>'+
    '<div class="card-caption"><div class="card-title-row"><h2 class="card-title">'+esc(c.title)+'</h2><span class="card-stars'+(!c.rarity?' unrated':'')+'">'+esc(stars(c))+'</span></div>'+
    '<p class="card-pack" title="'+esc(packName(c))+'">'+esc(packName(c))+'</p></div></article>';}

  function createIndex(){
    if(state.view==='members')return persons.map(p=>{
      const related=results.filter(c=>c.persons.includes(p.id));
      return {...p,count:related.length,cover:related.find(c=>c.persons.length===1)||related[0],indexType:'member'};
    }).filter(p=>p.count>0).sort((a,b)=>nameCollator.compare(a.reading||a.name,b.reading||b.name)||collator.compare(a.name,b.name));
    return D.packs.map(p=>{
      const related=results.filter(c=>c.pack===p.name);
      return {...p,count:related.length,cover:related.find(c=>c.rarity===5)||related[0],indexType:'pack'};
    }).filter(p=>p.count>0).sort((a,b)=>Number(a.pending)-Number(b.pending)||collator.compare(a.name,b.name));
  }
  function indexMarkup(item){return '<button class="index-item'+(item.indexType==='pack'?' pack-index':'')+'" data-index-type="'+item.indexType+'" data-index-value="'+esc(item.indexType==='member'?item.id:item.name)+'">'+
    '<img class="index-avatar" src="'+esc(item.cover.thumb)+'" alt="" loading="lazy" draggable="false"><span class="index-copy"><h3>'+esc(item.indexType==='pack'?packOption(item):item.name)+'</h3><p>'+esc(t('indexCards',{n:fmt(item.count)}))+(item.pending?' · '+esc(t('pendingShort')):'')+'</p></span><span class="index-arrow" aria-hidden="true">›</span></button>';}
  function renderChips(){
    const chips=[];
    if(state.q)chips.push(['q',t('searchChip',{label:state.q})]);
    if(state.group)chips.push(['group',D.groups.find(g=>g.id===state.group)?.name||state.group]);
    if(state.member)chips.push(['member',persons.find(p=>p.id===state.member)?.name||state.member]);
    if(state.pack)chips.push(['pack',packOption(D.packs.find(p=>p.name===state.pack))]);
    if(state.rarity)chips.push(['rarity',$('rarity-filter').selectedOptions[0]?.textContent||state.rarity]);
    $('active-filters').hidden=!chips.length;
    $('active-filters').innerHTML=chips.map(([key,label])=>'<button class="filter-chip" data-clear="'+key+'" aria-label="'+esc(t('clearChip',{label}))+'"><span>'+esc(label)+'</span><b aria-hidden="true">×</b></button>').join('');
  }
  function pageNumbers(current,total){
    if(total<=7)return Array.from({length:total},(_,i)=>i+1);
    const set=new Set([1,total,current-1,current,current+1]);
    if(current<=3){set.add(2);set.add(3);set.add(4);}if(current>=total-2){set.add(total-1);set.add(total-2);set.add(total-3);}
    const nums=[...set].filter(n=>n>=1&&n<=total).sort((a,b)=>a-b),out=[];
    nums.forEach((n,i)=>{if(i&&n-nums[i-1]>1)out.push('…');out.push(n);});return out;
  }
  function renderPagination(total){
    const pages=Math.max(1,Math.ceil(total/state.size));
    $('pagination').hidden=total===0;
    const button=(label,page,disabled=false,current=false)=>'<button class="page-button'+(current?' current':'')+'" data-page="'+page+'"'+(disabled?' disabled':'')+(current?' aria-current="page"':'')+' aria-label="'+esc(t(current?'pageCurrent':label==='‹'?'pagePrev':label==='›'?'pageNext':'pageGo',{page:fmt(page)}))+'">'+label+'</button>';
    $('pagination').innerHTML=button('‹',state.page-1,state.page===1)+pageNumbers(state.page,pages).map(n=>n==='…'?'<span class="page-ellipsis" aria-hidden="true">…</span>':button(n,n,false,n===state.page)).join('')+button('›',state.page+1,state.page===pages)+'<label class="page-label">'+esc(t('pageSummary',{pages:fmt(pages)}))+' · '+esc(t('pageJump'))+' <input id="page-jump" type="number" min="1" max="'+pages+'" value="'+state.page+'" aria-label="'+esc(t('pageJump'))+'">'+esc(t('pageSuffix'))+'</label>';
  }
  function render(scroll=false){
    const key='view'+({cards:'Cards',members:'Members',packs:'Packs',favorites:'Favorites'}[state.view]);const view={label:t(key+'Label'),title:t(key+'Title'),description:t(key+'Description')};
    $('breadcrumb-view').textContent=view.label;
    $('page-title').textContent=view.title;if(language!=='en')$('page-title').append(Object.assign(document.createElement('span'),{textContent:'。'}));
    $('page-description').textContent=view.description;
    document.querySelectorAll('[data-view]').forEach(button=>{const active=button.dataset.view===state.view;button.classList.toggle('active',active);if(button.getAttribute('role')==='tab')button.setAttribute('aria-selected',String(active));});
    syncControls();renderChips();results=filtered();listing=results;
    const isIndex=state.view==='members'||state.view==='packs';
    const items=isIndex?createIndex():results;
    const pages=Math.max(1,Math.ceil(items.length/state.size));state.page=Math.min(state.page,pages);
    const start=(state.page-1)*state.size;const visible=items.slice(start,start+state.size);
    $('card-grid').hidden=isIndex;$('index-grid').hidden=!isIndex;
    $('card-grid').innerHTML=isIndex?'':visible.map(cardMarkup).join('');
    $('index-grid').innerHTML=isIndex?visible.map(indexMarkup).join(''):'';
    $('result-count').innerHTML=th(isIndex?(state.view==='members'?'resultsPeople':'resultsPacks'):'resultsCards',{n:fmt(items.length),start:fmt(items.length?start+1:0),end:fmt(Math.min(start+state.size,items.length)),total:fmt(items.length)})+(isIndex?' · '+esc(t('relatedCards',{n:fmt(results.length)})):'');
    $('empty-state').hidden=items.length!==0;
    $('empty-message').textContent=t(state.view==='favorites'&&!favorites.size?'emptyFavorites':'emptyMessage');
    renderPagination(items.length);updateFavoriteButtons();saveHash();
    if(scroll)document.querySelector('.browser-section').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
  }
  function changeView(view){state.view=view;state.page=1;render();}
  function reset(){state={...defaults,size:state.size};syncControls();render();}
  function updateDetailFavorite(c){const selected=favorites.has(c.id);$('detail-favorite').textContent=(selected?'♥ ':'♡ ')+t(selected?'favoriteSaved':'favoriteAdd');$('detail-favorite').setAttribute('aria-pressed',String(selected));}
  function showDetail(id){
    detailIndex=listing.findIndex(c=>c.id===id);if(detailIndex<0)return;
    const c=listing[detailIndex];
    $('detail-image').src=c.thumb;$('detail-image').alt=c.title;
    $('detail-title').textContent=c.title;
    $('detail-version').textContent=t(c.kind==='promo'?'promoBadge':'standardBadge');
    
    $('detail-stars').textContent=stars(c);
    $('detail-stars').classList.toggle('unrated',!c.rarity);
    $('detail-pack').textContent=packName(c);
    $('detail-note').textContent=t(c.kind==='promo'?'promoNote':'standardNote');
    $('detail-warning').hidden=!c.note;$('detail-warning').textContent=c.note?t('pendingShort'):'';
    $('detail-position').textContent=t('detailPosition',{n:fmt(detailIndex+1),total:fmt(listing.length)});
    $('detail-prev').disabled=detailIndex===0;$('detail-next').disabled=detailIndex===listing.length-1;
    updateDetailFavorite(c);
    if(!$('card-dialog').open){returnFocus=document.activeElement;$('card-dialog').showModal();}
  }
  function closeDetail(){$('card-dialog').close();if(returnFocus?.isConnected)returnFocus.focus();}
  document.querySelectorAll('[data-view]').forEach(button=>button.addEventListener('click',()=>changeView(button.dataset.view)));
  $('brand-link').addEventListener('click',event=>{event.preventDefault();reset();});
  $('filters').addEventListener('submit',event=>event.preventDefault());
  for(const [key,id]of Object.entries(controlMap)){
    if(key==='q')continue;
    $(id).addEventListener('change',()=>{if(key==='group'){setGroup($(id).value);return;}state[key]=['size'].includes(key)?Number($(id).value):$(id).value;state.page=1;render();});
  }
  let searchTimer;
  $('search').addEventListener('input',()=>{state.q=$('search').value;state.page=1;clearTimeout(searchTimer);searchTimer=setTimeout(()=>render(),150);});
  $('reset-filters').addEventListener('click',reset);$('empty-reset').addEventListener('click',reset);
  $('active-filters').addEventListener('click',event=>{const button=event.target.closest('[data-clear]');if(button){state[button.dataset.clear]='';state.page=1;render();}});
  $('card-grid').addEventListener('click',event=>{const favorite=event.target.closest('[data-favorite]');if(favorite){toggleFavorite(favorite.dataset.favorite);return;}const open=event.target.closest('[data-open]');if(open)showDetail(open.dataset.open);});
  $('index-grid').addEventListener('click',event=>{const button=event.target.closest('[data-index-type]');if(!button)return;state[button.dataset.indexType==='member'?'member':'pack']=button.dataset.indexValue;state.view='cards';state.page=1;render(true);});
  $('pagination').addEventListener('click',event=>{const button=event.target.closest('[data-page]');if(button&&!button.disabled){state.page=Number(button.dataset.page);render(true);}});
  $('pagination').addEventListener('change',event=>{if(event.target.id==='page-jump'){const page=Number(event.target.value);if(Number.isInteger(page)&&page>0){state.page=page;render(true);}}});
  $('pagination').addEventListener('keydown',event=>{if(event.target.id==='page-jump'&&event.key==='Enter'){event.preventDefault();event.target.dispatchEvent(new Event('change',{bubbles:true}));}});
  $('detail-close').addEventListener('click',closeDetail);
  $('detail-prev').addEventListener('click',()=>{if(detailIndex>0)showDetail(listing[detailIndex-1].id);});
  $('detail-next').addEventListener('click',()=>{if(detailIndex<listing.length-1)showDetail(listing[detailIndex+1].id);});
  $('detail-favorite').addEventListener('click',()=>{const c=listing[detailIndex];if(c)toggleFavorite(c.id);});
  $('card-dialog').addEventListener('click',event=>{if(event.target===$('card-dialog'))closeDetail();});
  $('card-dialog').addEventListener('keydown',event=>{if(event.key==='ArrowLeft'&&detailIndex>0){event.preventDefault();showDetail(listing[detailIndex-1].id);}if(event.key==='ArrowRight'&&detailIndex<listing.length-1){event.preventDefault();showDetail(listing[detailIndex+1].id);}});
  $('help-open').addEventListener('click',()=>$('help-dialog').showModal());$('help-close').addEventListener('click',()=>$('help-dialog').close());
  $('help-dialog').addEventListener('click',event=>{if(event.target===$('help-dialog'))$('help-dialog').close();});
  function setGroup(group){
    state.group=group;state.page=1;
    if(group&&state.member&&!persons.find(p=>p.id===state.member)?.groups.includes(group))state.member='';
    if(group&&state.pack&&!cards.some(c=>c.pack===state.pack&&c.groups.includes(group)))state.pack='';
    render();
  }
  $('group-tabs').addEventListener('click',event=>{const button=event.target.closest('[data-group]');if(button)setGroup(button.dataset.group);});
  function setLanguage(next){
    if(!supported(next))return;
    const openId=$('card-dialog').open?listing[detailIndex]?.id:null;
    language=next;safeStore.set('sukisuki-atlas-language-v2',next);applyLanguage();render();if(openId)showDetail(openId);
  }
  $('language-select').addEventListener('change',()=>setLanguage($('language-select').value));
  addEventListener('hashchange',()=>{const lang=new URLSearchParams(location.hash.slice(1)).get('lang');if(supported(lang)){language=lang;safeStore.set('sukisuki-atlas-language-v2',lang);applyLanguage();}state=readHash();render();});
  applyLanguage();state=readHash();render();
})();
