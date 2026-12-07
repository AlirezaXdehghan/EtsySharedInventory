import {app,h,icon,api,button,openSheet,closeSheet,refresh,synced,toast} from './core.js';
import {sizeRank} from './grouping.js';

const view={query:'',filter:'all',receiving:false,received:new Map()};
const level=g=>g.quantity===0?'out':g.quantity<=g.lowAt?'low':'ok';
const levelName={out:'out of stock',low:'low',ok:'in stock'};
const linked=key=>Object.values(app.status.mappings).filter(m=>m.pool===key).length;

function matching(){
  const words=view.query.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(app.status.pools).map(([key,g])=>({key,...g}))
    .filter(g=>view.filter==='all'||level(g)===view.filter)
    .filter(g=>{
      const parts=[g.label,g.brand,g.garment,g.color,g.size].join(' ').toLowerCase().split(/[\s·]+/);
      return words.every(w=>parts.some(part=>part.startsWith(w)));
    });
}
function cell(g){
  const name=[g.color,g.size].filter(Boolean).join(' ')||g.label;
  if(view.receiving){
    return h('label',{className:'cell '+level(g)},
      h('small',{},g.quantity+' +'),
      h('input',{type:'number',inputMode:'numeric',step:1,value:view.received.get(g.key)??'',placeholder:'0','aria-label':'Received '+name,
        oninput:e=>{const add=Number(e.target.value);if(add)view.received.set(g.key,add);else view.received.delete(g.key)}}));
  }
  return h('button',{type:'button',className:'cell '+level(g),title:g.label,'aria-label':name+': '+g.quantity+', '+levelName[level(g)],onclick:()=>details(g.key)},
    level(g)!=='ok'&&icon(level(g)==='out'?'error':'warning'),h('b',{},g.quantity));
}
// One card per garment: colors down, sizes across, the way the shelf is read.
function matrix(title,groups){
  const sizes=[...new Set(groups.map(g=>g.size))].sort((a,b)=>sizeRank(a)-sizeRank(b)||a.localeCompare(b,undefined,{numeric:true}));
  const colors=[...new Set(groups.map(g=>g.color))].sort();
  const total=groups.reduce((sum,g)=>sum+g.quantity,0);
  return h('section',{className:'card'},
    h('header',{},h('h2',{},title),h('span',{className:'muted'},total+' pieces')),
    h('div',{className:'scroll'},h('table',{},
      h('thead',{},h('tr',{},h('th',{}),sizes.map(s=>h('th',{scope:'col'},s||'One size')))),
      h('tbody',{},colors.map(color=>h('tr',{},h('th',{scope:'row'},color||'Any color'),
        sizes.map(size=>h('td',{},groups.filter(g=>g.color===color&&g.size===size).map(cell))))))
    )));
}
function results(){
  const groups=matching();
  if(!groups.length)return [h('p',{className:'muted'},'Nothing matches.')];
  const cards=new Map();
  for(const g of groups){
    const title=[g.brand,g.garment].filter(Boolean).join(' ')||(g.color||g.size?'Other':g.label);
    cards.set(title,[...(cards.get(title)??[]),g]);
  }
  return [...cards].sort(([a],[b])=>a.localeCompare(b)).map(([title,list])=>matrix(title,list));
}
export function entry(e){
  const why={order:'Order '+e.ref,received:'Received',count:'Counted'}[e.reason]??e.reason;
  return h('li',{},h('b',{className:e.delta<0?'down':'up'},(e.delta>0?'+':'')+e.delta),
    h('span',{},e.label,h('small',{},why+' · '+new Date(e.at).toLocaleString())),h('small',{},'now '+e.quantity));
}
async function details(key){
  const g=app.status.pools[key],revision=app.status.revision;
  const count=h('input',{type:'number',min:0,step:1,inputMode:'numeric',value:g.quantity,'aria-label':'Counted stock'});
  const lowAt=h('input',{type:'number',min:0,step:1,inputMode:'numeric',value:g.lowAt});
  const step=by=>{count.value=Math.max(0,Number(count.value)+by)};
  const history=h('ul',{className:'list'},h('li',{className:'muted'},'Loading history…'));
  openSheet(g.label||key,
    h('p',{className:'muted'},linked(key)+' Etsy variations share this pile.'),
    h('div',{className:'stepper'},
      button('',()=>step(-1),{glyph:'remove','aria-label':'One less'}),count,button('',()=>step(1),{glyph:'add','aria-label':'One more'})),
    h('label',{className:'field'},'Warn me at or below',lowAt),
    h('footer',{},button('Save',async()=>{
      if(count.value===''||lowAt.value==='')throw Error('Enter a number');
      let response={};
      if(Number(lowAt.value)!==g.lowAt)await api('threshold',{pool:key,lowAt:Number(lowAt.value)});
      if(Number(count.value)!==g.quantity)response=await api('stock',{pool:key,quantity:Number(count.value),revision});
      closeSheet();await refresh();return synced(response);
    },{kind:'primary'})),
    h('h3',{},'History'),history);
  try{
    const entries=(await api('history')).filter(e=>e.pool===key);
    history.replaceChildren(...(entries.length?entries.map(entry):[h('li',{className:'muted'},'No recent changes.')]));
  }catch(error){history.replaceChildren(h('li',{},error.message))}
}
function welcome(){
  const connected=app.status.connected;
  return h('section',{className:'card welcome'},
    h('h2',{},'One pile of blanks, every listing in step'),
    h('p',{},connected?'Pick your listings and the app builds the color × size groups from their variations.':'Connect your shop first. Nothing on Etsy changes while you set up.'),
    h('a',{className:'button primary',href:connected?'#listings':'/api/oauth/start'},icon(connected?'sell':'link'),connected?'Choose listings':'Connect Etsy'));
}
export function stockView(){
  const all=Object.entries(app.status.pools).map(([key,g])=>({key,...g}));
  if(!all.length)return [h('div',{className:'title'},h('h1',{},'Stock')),welcome()];
  const box=h('div',{className:'cards'},results());
  const draw=()=>box.replaceChildren(...results());
  const tally=name=>all.filter(g=>level(g)===name).length;
  const filter=(id,label,glyph)=>h('button',{type:'button','aria-pressed':String(view.filter===id),onclick:e=>{
    view.filter=id;
    for(const other of e.currentTarget.parentNode.children)other.setAttribute('aria-pressed',String(other===e.currentTarget));
    draw();
  }},glyph&&icon(glyph),label);
  const stop=()=>{view.receiving=false;view.received.clear();return refresh()};
  const actions=view.receiving
    ?h('div',{className:'row'},button('Cancel',stop),button('Add to stock',async()=>{
        if(!view.received.size)throw Error('Type how many arrived');
        const response=await api('receive',{changes:[...view.received].map(([pool,add])=>({pool,add}))});
        await stop();toast(synced(response));
      },{kind:'primary',glyph:'check'}))
    :button('Receive delivery',()=>{view.receiving=true;return refresh()},{kind:'primary',glyph:'add_box'});
  return [
    h('div',{className:'title'},h('h1',{},'Stock'),actions),
    h('div',{className:'toolbar'},
      h('label',{className:'searchbox'},icon('search'),h('input',{type:'search',value:view.query,placeholder:'Black M, hoodie…','aria-label':'Search stock',oninput:e=>{view.query=e.target.value;draw()}})),
      h('div',{className:'segmented'},filter('all','All '+all.length),filter('low','Low '+tally('low'),'warning'),filter('out','Out '+tally('out'),'error'))),
    box];
}
