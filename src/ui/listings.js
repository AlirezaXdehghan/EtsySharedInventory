import {app,h,icon,skeleton,api,button,openSheet,closeSheet,render,refresh,synced,toast} from './core.js';
import {groupListings,untrack,autoMatch,dropVanished,variantOf} from './grouping.js';

const view={listings:null,draft:null,selected:new Set(),open:new Set(),query:'',progress:'',unmatched:false,matched:0,vanished:0};
const draftFromStatus=()=>({
  revision:app.status.revision,
  pools:Object.entries(app.status.pools).map(([key,g])=>({key,...g})),
  mappings:Object.entries(app.status.mappings).map(([key,m])=>({listingId:m.listingId??key.split(':')[0],productId:m.productId??key.split(':')[1],pool:m.pool,units:m.units}))
});
const links=draft=>draft.mappings.map(m=>m.listingId+':'+m.productId+':'+m.pool+':'+m.units).sort().join();
// Only links make a draft; counts changed on the Stock screen are not edits made here.
const changed=()=>view.draft!==null&&links(view.draft)!==links(draftFromStatus());
const products=listing=>listing.inventory.products.filter(p=>!p.is_deleted);
const mappingOf=(listingId,productId)=>view.draft.mappings.find(m=>m.listingId===listingId&&m.productId===productId);
const redraw=()=>{if(location.hash==='#listings')render()};
// One standing line takes each new count, so the loading screen is drawn once and its motion never restarts.
const status=h('p',{className:'muted',role:'status'});
const report=text=>{const first=!view.progress;view.progress=status.textContent=text;if(first)redraw()};

async function load(){
  const listings=[];
  report('Asking Etsy…');
  try{
    for(const state of ['active','sold_out']){
      for(let offset=0;offset!==null;){
        const page=await api('catalog?state='+state+'&offset='+offset);
        listings.push(...page.listings);
        offset=page.next;
        report(listings.length+' listings so far…');
      }
    }
    view.listings=listings;
    // Proposed into the draft only: nothing is tracked until it is reviewed and saved.
    if(!changed())view.draft=draftFromStatus();
    const cleaned=dropVanished(view.draft,listings);
    const proposal=autoMatch(cleaned.draft,listings,view.draft.mappings);
    view.draft=proposal.draft;view.matched=proposal.matched;view.vanished=cleaned.vanished;
  }finally{view.progress='';redraw()}
}
function assign(listingId,productId,pool,units){
  // The first pile chosen on a listing says what it is printed on; its other colors and sizes follow.
  const first=!view.draft.mappings.some(m=>m.listingId===listingId);
  view.draft.mappings=view.draft.mappings.filter(m=>!(m.listingId===listingId&&m.productId===productId));
  if(pool)view.draft.mappings.push({listingId,productId,pool,units});
  if(pool&&first){
    const proposal=autoMatch(view.draft,view.listings.filter(l=>l.listingId===listingId));
    view.draft=proposal.draft;
    if(proposal.matched)toast('Filled in '+proposal.matched+' more from the same garment.');
  }
  redraw();
}
function variantRow(listing,product){
  const productId=String(product.product_id),mapping=mappingOf(listing.listingId,productId);
  const {name}=variantOf(product);
  return h('li',{},
    h('span',{},name,h('small',{},product.sku?'SKU '+product.sku:'No SKU')),
    h('select',{'aria-label':'Group for '+name,onchange:e=>assign(listing.listingId,productId,e.target.value,mapping?.units??1)},
      h('option',{value:''},'Not tracked'),
      view.draft.pools.map(g=>h('option',{value:g.key,selected:g.key===mapping?.pool},g.label||g.key))),
    mapping&&h('input',{type:'number',min:1,step:1,value:mapping.units,className:'units',title:'Pieces used per sale','aria-label':'Pieces used per sale',
      onchange:e=>assign(listing.listingId,productId,mapping.pool,Math.max(1,Math.floor(Number(e.target.value))||1))}));
}
function listingCard(listing){
  const id=listing.listingId,total=products(listing).length;
  const done=products(listing).filter(p=>mappingOf(id,String(p.product_id))).length;
  const open=view.open.has(id);
  return h('section',{className:'card listing'},
    h('div',{className:'head'},
      h('input',{type:'checkbox',checked:view.selected.has(id),'aria-label':'Select '+listing.title,onchange:e=>{view.selected[e.target.checked?'add':'delete'](id);redraw()}}),
      listing.image?h('img',{src:listing.image,alt:'',loading:'lazy'}):h('span',{className:'noimage'},icon('sell')),
      h('div',{},h('h3',{},listing.title),
        h('small',{className:done===total?'linked':''},done===total&&icon('check'),done+' of '+total+' variations tracked'+(listing.state==='sold_out'?' · sold out':''))),
      h('button',{type:'button',className:'plain disclose','aria-expanded':String(open),'aria-label':'Show variations',onclick:()=>{view.open[open?'delete':'add'](id);redraw()}},icon('chevron_right'))),
    open&&h('ul',{className:'list variants'},products(listing).map(p=>variantRow(listing,p))));
}
function groupSheet(){
  const brand=h('input',{type:'text',maxLength:80,placeholder:'Gildan'});
  const garment=h('input',{type:'text',maxLength:80,placeholder:'Sweatshirt'});
  const move=h('input',{type:'checkbox'});
  openSheet('What are these printed on?',
    h('p',{className:'muted'},'Listings that use the same blank share its stock. Colors and sizes come from their Etsy variations.'),
    h('label',{className:'field'},'Garment or item',garment),
    h('label',{className:'field'},'Brand or model (optional)',brand),
    h('label',{className:'check'},move,'Also move variations that are already tracked'),
    h('footer',{},button('Group variations',()=>{
      if(!garment.value.trim())throw Error('Name the garment or item');
      const chosen=view.listings.filter(l=>view.selected.has(l.listingId));
      view.draft=groupListings(view.draft,chosen,{brand:brand.value.trim(),garment:garment.value.trim(),move:move.checked},()=>crypto.randomUUID());
      view.selected.clear();closeSheet();redraw();
      return 'Grouped. Review and save when ready.';
    },{kind:'primary',glyph:'check'})));
}
function reviewSheet(){
  const used=new Set(view.draft.mappings.map(m=>m.pool));
  const added=view.draft.pools.filter(g=>used.has(g.key)&&!app.status.pools[g.key]);
  const after=new Set(view.draft.mappings.map(m=>m.listingId+':'+m.productId));
  const removed=draftFromStatus().mappings.filter(m=>!after.has(m.listingId+':'+m.productId)).length;
  const acknowledge=h('input',{type:'checkbox'});
  openSheet('Review and save',
    h('p',{},view.draft.mappings.length+' variations in '+used.size+' groups.'+(app.status.live?' Saving updates quantities on Etsy.':' Etsy is not changed in practice mode.')),
    added.length>0&&h('h3',{},'Count the new piles'),
    added.length>0&&h('ul',{className:'list counts'},added.map(g=>h('li',{},h('span',{},g.label),
      h('input',{type:'number',min:0,step:1,inputMode:'numeric',value:g.quantity,'aria-label':'Count for '+g.label,
        oninput:e=>{g.quantity=Math.max(0,Math.floor(Number(e.target.value))||0)}})))),
    removed>0&&h('label',{className:'check'},acknowledge,removed+' variations stop being tracked. Their Etsy quantity stays as it is.'),
    h('footer',{},button('Save groups',async()=>{
      if(removed&&!acknowledge.checked)throw Error('Tick the box about untracked variations first');
      // Existing piles take their current count, so saving links never rewinds an order.
      const idle=key=>app.status.pools[key]&&!Object.values(app.status.mappings).some(m=>m.pool===key);
      const pools=view.draft.pools.filter(g=>used.has(g.key)||idle(g.key)).map(g=>app.status.pools[g.key]?{key:g.key,...app.status.pools[g.key]}:g);
      await api('mapping',{pools,mappings:view.draft.mappings,revision:app.status.revision,confirm:true,confirmRemoval:acknowledge.checked});
      closeSheet();view.draft=null;await refresh();
      return synced();
    },{kind:'primary',glyph:'check'})));
}
export function listingsView(){
  const title=extra=>h('div',{className:'title'},h('h1',{},'Listings'),extra);
  const card=(...content)=>h('section',{className:'card welcome'},...content);
  if(!app.status.connected)return [title(),card(h('p',{},'Connect your shop to see its listings.'),h('a',{className:'button primary',href:'/api/oauth/start'},icon('link'),'Connect Etsy'))];
  if(view.progress)return [title(),
    h('section',{className:'card'},h('progress',{'aria-label':'Loading listings'}),status),
    h('div',{className:'cards','aria-hidden':'true'},[1,2,3].map(()=>h('section',{className:'card listing'},
      h('div',{className:'head'},skeleton('thumb'),h('div',{},skeleton('line'),skeleton('short'))))))];
  if(!view.listings)return [title(),card(h('p',{},'Fetch your active and sold-out listings. This only reads.'),button('Load from Etsy',load,{kind:'primary',glyph:'refresh'}))];
  if(!changed())view.draft=draftFromStatus();
  const open=l=>products(l).some(p=>!mappingOf(l.listingId,String(p.product_id)));
  const waiting=view.listings.filter(open).length;
  const shown=()=>view.listings.filter(l=>(!view.unmatched||open(l))&&l.title.toLowerCase().includes(view.query.toLowerCase()));
  const box=h('div',{className:'cards'},shown().map(listingCard));
  return [
    title(button('Reload',load,{glyph:'refresh'})),
    h('div',{className:'toolbar'},
      h('label',{className:'searchbox'},icon('search'),h('input',{type:'search',value:view.query,placeholder:'Search listings','aria-label':'Search listings',
        oninput:e=>{view.query=e.target.value;box.replaceChildren(...shown().map(listingCard))}})),
      h('button',{type:'button','aria-pressed':String(view.unmatched),onclick:()=>{view.unmatched=!view.unmatched;redraw()}},icon('warning'),'Needs you '+waiting),
      button('Select shown',()=>{for(const l of shown())view.selected.add(l.listingId);redraw()},{glyph:'check'})),
    (view.matched>0||view.vanished>0)&&changed()&&h('p',{className:'muted',role:'status'},
      [view.matched&&'Exact matches filled in: '+view.matched+'.',view.vanished&&'Links to variations no longer on Etsy removed: '+view.vanished+'.','Review and save to keep this.'].filter(Boolean).join(' ')),
    box,
    (view.selected.size>0||changed())&&h('div',{className:'actionbar'},
      h('span',{},view.selected.size?view.selected.size+' selected':'Unsaved changes'),
      h('div',{className:'row'},
        view.selected.size>0&&button('Untrack selected',()=>{view.draft=untrack(view.draft,view.selected);view.selected.clear();redraw()},{glyph:'remove'}),
        view.selected.size>0&&button('Group selected',groupSheet,{kind:changed()?'':'primary',glyph:'inventory_2'}),
        changed()&&button('Discard',()=>{view.draft=draftFromStatus();redraw()}),
        changed()&&button('Review and save',reviewSheet,{kind:'primary'})))];
}
