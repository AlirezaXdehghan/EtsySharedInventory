import {app,h,icon,api,button,openSheet,closeSheet,refresh,synced,toast} from './core.js';
import {sizeRank} from './grouping.js';

// mode is null, 'received' (a delivery) or 'sale' (sold outside Etsy); entered holds what was typed.
const view={query:'',filter:'all',mode:null,entered:new Map(),note:''};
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
  if(view.mode){
    const sale=view.mode==='sale';
    return h('label',{className:'cell '+level(g)},
      h('small',{},g.quantity+(sale?' −':' +')),
      h('input',{type:'number',inputMode:'numeric',step:1,min:sale?0:undefined,value:view.entered.get(g.key)??'',placeholder:'0','aria-label':(sale?'Sold ':'Received ')+name,
        oninput:e=>{const typed=Number(e.target.value);if(typed)view.entered.set(g.key,typed);else view.entered.delete(g.key)}}));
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
    h('header',{},h('h2',{},title),h('div',{className:'row'},h('span',{className:'muted'},total+' pieces'),
      // The card edits every pile of the garment, including those the search or filter hides.
      !view.mode&&button('Edit',()=>cardSheet(title),{glyph:'edit','aria-label':'Edit or remove '+title}))),
    h('div',{className:'scroll'},h('table',{},
      h('thead',{},h('tr',{},h('th',{}),sizes.map(s=>h('th',{scope:'col'},s||'One size')))),
      h('tbody',{},colors.map(color=>h('tr',{},h('th',{scope:'row'},color||'Any color'),
        sizes.map(size=>h('td',{},groups.filter(g=>g.color===color&&g.size===size).map(cell))))))
    )));
}
const titleOf=g=>[g.brand,g.garment].filter(Boolean).join(' ')||(g.color||g.size?'Other':g.label);
async function change(body){
  const response=await api('group',{revision:app.status.revision,...body});
  closeSheet();await refresh();return synced(response);
}
function cardSheet(title){
  const members=Object.entries(app.status.pools).filter(([,g])=>titleOf(g)===title);
  const garment=h('input',{type:'text',maxLength:80,value:members[0][1].garment});
  const brand=h('input',{type:'text',maxLength:80,value:members[0][1].brand});
  const remove=(label,keys)=>button('Remove',()=>
    confirm('Remove '+label+'? Its counts are deleted and its variations stop being tracked. Etsy is not changed.')?change({pools:keys,remove:true}):'',
    {kind:'danger',glyph:'delete','aria-label':'Remove '+label});
  const colors=[...new Set(members.map(([,g])=>g.color))].sort();
  openSheet('Edit '+title,
    h('label',{className:'field'},'Garment or item',garment),
    h('label',{className:'field'},'Brand',brand),
    h('footer',{},button('Rename',()=>change({pools:members.map(([key])=>key),garment:garment.value,brand:brand.value}),{kind:'primary'})),
    h('h3',{},'Colors'),
    h('ul',{className:'list'},colors.map(color=>{
      const keys=members.filter(([,g])=>g.color===color).map(([key])=>key);
      const name=color||'Any color';
      return h('li',{},h('span',{},name,h('small',{},keys.length+(keys.length===1?' size':' sizes'))),remove(name+' in '+title,keys));
    })),
    h('footer',{},button('Remove whole grouping',()=>
      confirm('Remove all of '+title+'? Its counts are deleted. Etsy is not changed.')?change({pools:members.map(([key])=>key),remove:true}):'',{kind:'danger',glyph:'delete'})));
}
// The stored signature carries the Etsy option names, so no catalog load is needed to read them.
const optionNames=m=>{
  try{return JSON.parse(m.signature).flatMap(property=>property[3]).join(' / ')||'Single variant'}
  catch{return 'Variation '+m.productId}
};
function variations(key){
  const mine=Object.entries(app.status.mappings).filter(([,m])=>m.pool===key);
  return h('ul',{className:'list'},mine.map(([id,m])=>h('li',{},
    h('span',{},optionNames(m),h('small',{},h('a',{href:'https://www.etsy.com/listing/'+m.listingId,target:'_blank',rel:'noreferrer'},'Listing '+m.listingId))),
    button('Remove',()=>change({unlink:id}),{kind:'danger',glyph:'close','aria-label':'Stop tracking '+optionNames(m)}))));
}
function results(){
  const groups=matching();
  if(!groups.length)return [h('p',{className:'muted'},'Nothing matches.')];
  const cards=new Map();
  for(const g of groups){
    const title=titleOf(g);
    cards.set(title,[...(cards.get(title)??[]),g]);
  }
  return [...cards].sort(([a],[b])=>a.localeCompare(b)).map(([title,list])=>matrix(title,list));
}
export function entry(e){
  const why=({order:'Order '+e.ref,received:'Received',sale:'Sold outside Etsy',count:'Counted',merged:'Merged'}[e.reason]??e.reason)+(e.ref&&e.reason!=='order'?' · '+e.ref:'');
  return h('li',{},h('b',{className:e.delta<0?'down':'up'},(e.delta>0?'+':'')+e.delta),
    h('span',{},e.label,h('small',{},why+' · '+new Date(e.at).toLocaleString())),h('small',{},'now '+e.quantity));
}
// Rename, merge and delete: the three things a pile needs once it exists.
function editor(key,g){
  const field=(name,label)=>{
    const input=h('input',{type:'text',maxLength:80,value:g[name]});
    return {name,input,node:h('label',{className:'field'},label,input)};
  };
  const fields=[field('garment','Garment or item'),field('brand','Brand'),field('color','Color'),field('size','Size')];
  const send=async body=>{
    const response=await api('group',{pool:key,revision:app.status.revision,...body});
    closeSheet();await refresh();return synced(response);
  };
  const into=h('select',{'aria-label':'Merge into'},h('option',{value:''},'Choose a pile'),
    Object.entries(app.status.pools).filter(([other])=>other!==key)
      .sort(([,a],[,b])=>a.label.localeCompare(b.label))
      .map(([other,o])=>h('option',{value:other},o.label+' ('+o.quantity+')')));
  const total=h('input',{type:'number',min:0,step:1,inputMode:'numeric'});
  into.addEventListener('change',()=>{total.value=into.value?app.status.pools[into.value].quantity+g.quantity:''});
  return h('details',{},h('summary',{},'Edit, merge or delete'),
    h('div',{className:'editor'},
      fields.map(f=>f.node),
      h('footer',{},button('Rename',()=>send(Object.fromEntries(fields.map(f=>[f.name,f.input.value]))))),
      h('label',{className:'field'},'Same physical stock as another pile? Merge into',into),
      h('label',{className:'field'},'Pieces after merging',total),
      h('footer',{},button('Merge',()=>{
        if(!into.value||total.value==='')throw Error('Choose a pile and its count');
        return send({into:into.value,quantity:Number(total.value)});
      })),
      h('footer',{},button('Delete pile',()=>
        confirm('Delete this pile? Its variations stop being tracked.')?send({remove:true}):'',{kind:'danger'}))));
}
async function details(key){
  const g=app.status.pools[key],revision=app.status.revision;
  const count=h('input',{type:'number',min:0,step:1,inputMode:'numeric',value:g.quantity,'aria-label':'Counted stock'});
  const lowAt=h('input',{type:'number',min:0,step:1,inputMode:'numeric',value:g.lowAt});
  const step=by=>{count.value=Math.max(0,Number(count.value)+by)};
  const history=h('ul',{className:'list'},h('li',{className:'muted'},'Loading history…'));
  openSheet(g.label||key,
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
    h('h3',{},linked(key)+' Etsy variations share this pile'),
    variations(key),
    editor(key,g),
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
  const start=mode=>{view.mode=mode;return refresh()};
  const stop=()=>{view.entered.clear();view.note='';return start(null)};
  const save=async()=>{
    const sale=view.mode==='sale';
    if(!view.entered.size)throw Error(sale?'Type how many you sold':'Type how many arrived');
    const changes=[...view.entered].map(([pool,typed])=>({pool,add:sale?-typed:typed}));
    const response=await api('receive',{changes,reason:view.mode,note:view.note});
    await stop();toast(synced(response));
  };
  const actions=h('div',{className:'row'},view.mode
    ?[button('Cancel',stop),button(view.mode==='sale'?'Take from stock':'Add to stock',save,{kind:'primary',glyph:'check'})]
    :[button('Record sale',()=>start('sale'),{glyph:'remove'}),button('Receive delivery',()=>start('received'),{kind:'primary',glyph:'add_box'})]);
  const note=view.mode==='sale'&&h('label',{className:'field'},'Note (optional)',
    h('input',{type:'text',maxLength:80,value:view.note,placeholder:'Market stall, friend…',oninput:e=>{view.note=e.target.value}}));
  return [
    h('div',{className:'title'},h('h1',{},'Stock'),actions),
    note,
    h('div',{className:'toolbar'},
      h('label',{className:'searchbox'},icon('search'),h('input',{type:'search',value:view.query,placeholder:'Black M, hoodie…','aria-label':'Search stock',oninput:e=>{view.query=e.target.value;draw()}})),
      h('div',{className:'segmented'},filter('all','All '+all.length),filter('low','Low '+tally('low'),'warning'),filter('out','Out '+tally('out'),'error'))),
    box];
}
