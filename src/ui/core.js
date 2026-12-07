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
  main.replaceChildren(...[app.views[name]()].flat().filter(Boolean));
}
export const synced=response=>response.sync?.pending?'Saved. Some Etsy updates are still waiting.':'Saved.';
