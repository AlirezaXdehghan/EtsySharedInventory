export const app={status:null,views:{}};

export function h(tag,props={},...children){
  const node=document.createElement(tag);
  for(const [key,value] of Object.entries(props)){
    if(value===undefined||value===false)continue;
    if(key.startsWith('on'))node.addEventListener(key.slice(2),value);
    else if(key in node&&key!=='list')node[key]=value;
    else node.setAttribute(key,value);
  }
  node.append(...children.flat().filter(child=>child||child===0));
  return node;
}
export const icon=name=>h('i',{className:'icon '+name,'aria-hidden':'true'});
export const skeleton=(...shape)=>h('span',{className:['skeleton',...shape].join(' ')});

export async function api(path,body){
  const response=await fetch('/api/'+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json().catch(()=>({error:'The server did not answer properly ('+response.status+')'}));
  if(!response.ok)throw Error(String(data.error??'Request failed').replace(/^Request failed: /,''));
  return data;
}
export function toast(message,failed=false){
  const box=document.getElementById('toast');
  box.replaceChildren(icon(failed?'error':'check'),message);
  if(box.matches(':popover-open'))box.hidePopover();
  box.showPopover();
  box.className=failed?'show failed':'show';
  clearTimeout(box.timer);
  box.timer=setTimeout(()=>box.className='',failed?8000:3000);
}
// The pressed control owns the wait; a second press is absorbed.
export async function act(button,work){
  if(button.getAttribute('aria-busy')==='true')return;
  button.setAttribute('aria-busy','true');
  try{const message=await work();if(message)toast(message)}
  catch(error){toast(error.message,true)}
  finally{button.removeAttribute('aria-busy')}
}
export const button=(label,onclick,{kind='',glyph,...props}={})=>
  h('button',{type:'button',className:kind,onclick:event=>act(event.currentTarget,()=>onclick(event)),...props},glyph&&icon(glyph),label&&h('span',{},label));

export function openSheet(title,...content){
  const sheet=document.getElementById('sheet');
  sheet.replaceChildren(h('header',{},h('h2',{},title),button('',()=>sheet.close(),{kind:'plain',glyph:'close','aria-label':'Close'})),...content.filter(Boolean));
  if(!sheet.open)sheet.showModal();
}
export const closeSheet=()=>document.getElementById('sheet').close();

export async function refresh(){
  app.status=await api('status');
  render();
}
let shown;
export function render(){
  const name=app.views[location.hash.slice(1)]?location.hash.slice(1):'stock';
  for(const link of document.querySelectorAll('nav a')){
    if(link.hash==='#'+name)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');
  }
  const attention=Object.keys(app.status.issues).length+Object.values(app.status.outbox).filter(j=>j.status==='failed').length;
  const badge=document.getElementById('badge');
  badge.hidden=!attention;badge.textContent=attention;
  document.getElementById('mode').textContent=app.status.live?'Live: Etsy quantities update':'Practice mode: Etsy is not changed';
  const main=document.getElementById('view');
  main.removeAttribute('aria-busy');
  // Only arriving on a screen animates; redrawing the one already open does not.
  if(name!==shown){
    shown=name;main.classList.add('enter');
    main.addEventListener('animationend',()=>main.classList.remove('enter'),{once:true});
  }
  main.replaceChildren(...[app.views[name]()].flat().filter(Boolean));
}
function showProgress(done,total,failed){
  const box=document.getElementById('progress');
  box.replaceChildren(
    h('span',{},'Updating Etsy: '+done+' of '+total+(failed?' · '+failed+' failed':'')),
    h('progress',{max:total,value:done,'aria-label':'Listings sent to Etsy'}));
  if(!box.matches(':popover-open'))box.showPopover();
}
// Five listings a request keeps the bar moving every few seconds and each request well inside its time limit.
// Closing the page loses nothing, the rest stays queued.
const BATCH=5;
let sending;
export function sendWaiting(){
  sending??=sendQueue().finally(()=>{sending=undefined;document.getElementById('progress').hidePopover()});
  return sending;
}
async function sendQueue(){
  let queue=Object.keys((await api('status')).outbox);
  const total=queue.length;
  let failed=0;
  while(queue.length){
    showProgress(total-queue.length,total,failed);
    const batch=queue.slice(0,BATCH);
    const result=await api('sync',{confirm:true,listings:batch});
    if(result.busy)return false;
    failed+=result.results.filter(r=>r.status==='failed').length;
    // A listing the request had no time for stays in line; a batch with nothing to report is finished.
    const handled=new Set(result.results.length?result.results.map(r=>r.listing):batch);
    queue=queue.filter(listing=>!handled.has(listing));
  }
  return !Object.keys((await api('status')).outbox).length;
}
export async function synced(){
  if(!app.status.live)return 'Saved.';
  let done=false;
  try{done=await sendWaiting()}catch{/* the queue is intact and Activity shows it */}
  await refresh();
  return done?'Saved and sent to Etsy.':'Saved. Some Etsy updates are still waiting, see Activity.';
}
