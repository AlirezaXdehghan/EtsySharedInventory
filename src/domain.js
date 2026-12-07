const id = value => String(value ?? '');
const safeId = value => /^\d+$/.test(id(value));
const validKey = key => typeof key==='string'&&/^[a-zA-Z0-9_-]{1,80}$/.test(key)&&!['__proto__','constructor','prototype'].includes(key);
export const listingMembers = (data,listing) => Object.entries(data.mappings).filter(([key])=>key.split(':')[0]===String(listing));
export function variantSignature(product){
  return JSON.stringify((product.property_values??[]).map(v=>[String(v.property_id),v.scale_id??null,(v.value_ids??[]).map(String).sort(),(v.values??[]).map(String).sort()]).sort((a,b)=>a[0].localeCompare(b[0])));
}
export function catalogMembers(catalog){
  return new Map(catalog.flatMap(l=>l.inventory.products.filter(p=>!p.is_deleted).map(p=>[id(l.listingId)+':'+id(p.product_id),{listingId:id(l.listingId),productId:id(p.product_id),title:l.title??'',sku:p.sku??'',signature:variantSignature(p),variations:(p.property_values??[]).map(v=>({name:v.property_name??String(v.property_id),values:v.values??[]}))}])));
}
export function queueListings(data,listings){
  data.stockRevision=(data.stockRevision??0)+1;
  data.outbox??={};
  for(const listing of new Set(listings))data.outbox[listing]={revision:data.stockRevision,status:'pending',attempts:0};
}
const count=value=>Number.isSafeInteger(value)&&value>=0&&value<=99999;
export function logStock(data,pool,delta,reason,ref=''){
  if(!delta)return;
  const g=data.pools[pool];
  (data.log??=[]).push({pool,label:g.label||pool,delta,quantity:g.quantity,reason,ref});
}
const listingsOf=(data,pools)=>Object.entries(data.mappings).filter(([,m])=>pools.has(m.pool)).map(([k])=>k.split(':')[0]);
export function receiveStock(data,input){
  if(!Array.isArray(input.changes)||!input.changes.length)throw Error('Nothing to receive');
  // A sale made outside Etsy is a delivery in reverse: it can only take stock away.
  const sale=input.reason==='sale';
  const note=String(input.note??'').trim().slice(0,80);
  for(const {pool,add} of input.changes){
    if(!Object.hasOwn(data.pools,pool))throw Error('Unknown group');
    const next=data.pools[pool].quantity+add;
    if(sale&&next<0)throw Error('Not enough in stock: '+(data.pools[pool].label||pool));
    if(!Number.isSafeInteger(add)||(sale&&add>=0)||!count(next))throw Error('Invalid count');
    data.pools[pool].quantity=next;
    logStock(data,pool,add,sale?'sale':'received',note);
  }
  queueListings(data,listingsOf(data,new Set(input.changes.map(c=>c.pool))));
}
export function setLowAt(data,input){
  if(!Object.hasOwn(data.pools,input.pool))throw Error('Unknown group');
  if(!count(input.lowAt))throw Error('Invalid count');
  data.pools[input.pool].lowAt=input.lowAt;
}
// One edit to one pile: delete it, fold it into another, or rename it.
export function editGroup(data,input){
  if(input.revision!==(data.stockRevision??0))throw Error('Inventory changed; refresh and review before saving');
  const {pool,into}=input;
  if(!Object.hasOwn(data.pools,pool))throw Error('Unknown group');
  const members=Object.entries(data.mappings).filter(([,m])=>m.pool===pool);
  const group=data.pools[pool];
  if(input.remove===true){
    for(const [key] of members)delete data.mappings[key];
    delete data.pools[pool];
    // The Etsy quantity of an untracked variation is left as it is.
    return queueListings(data,[]);
  }
  if(into!==undefined){
    if(into===pool||!Object.hasOwn(data.pools,into))throw Error('Choose another group');
    if(!count(input.quantity))throw Error('Invalid count');
    const delta=input.quantity-data.pools[into].quantity;
    data.pools[into].quantity=input.quantity;
    logStock(data,into,delta,'merged');
    for(const [,m] of members)m.pool=into;
    delete data.pools[pool];
    return queueListings(data,listingsOf(data,new Set([into])));
  }
  for(const field of ['brand','garment','color','size'])group[field]=String(input[field]??'').trim().slice(0,80);
  group.label=[group.brand,group.garment,group.color,group.size].filter(Boolean).join(' · ').slice(0,100);
  if(!group.label)throw Error('Give the pile a name');
  // Bumps the revision so another open screen cannot save over the new name.
  queueListings(data,[]);
}
// A whole card at once (delete, or rename garment and brand), or one variation off its pile.
export function editGrouping(data,input){
  if(input.unlink!==undefined){
    if(input.revision!==(data.stockRevision??0))throw Error('Inventory changed; refresh and review before saving');
    if(!Object.hasOwn(data.mappings,input.unlink))throw Error('Unknown variation');
    delete data.mappings[input.unlink];
    return queueListings(data,[]);
  }
  if(!Array.isArray(input.pools))return editGroup(data,input);
  let {revision}=input;
  for(const pool of input.pools){
    const g=data.pools[pool];
    editGroup(data,input.remove===true?{pool,revision,remove:true}:{pool,revision,brand:input.brand,garment:input.garment,color:g?.color,size:g?.size});
    revision=data.stockRevision;
  }
}
export function approveMapping(data,input,catalog=null){
  if(!Array.isArray(input.pools)||!Array.isArray(input.mappings)||!input.pools.length||!input.mappings.length)throw Error('Groups and members required');
  if(input.revision!==undefined&&input.revision!==(data.stockRevision??0))throw Error('Inventory changed; refresh and review before saving');
  const pools={},mappings={};
  for(const p of input.pools){
    if(!validKey(p.key)||Object.hasOwn(pools,p.key)||!Number.isSafeInteger(p.quantity)||p.quantity<0||p.quantity>99999)throw Error('Invalid group');
    pools[p.key]={quantity:p.quantity,label:String(p.label??p.key).slice(0,100),brand:String(p.brand??'').slice(0,80),garment:String(p.garment??'').slice(0,80),color:String(p.color??'').slice(0,80),size:String(p.size??'').slice(0,80),lowAt:count(p.lowAt)?p.lowAt:data.pools[p.key]?.lowAt??0};
  }
  const seen=new Set();
  for(const m of input.mappings){
    const key=id(m.listingId)+':'+id(m.productId);
    if(!safeId(m.listingId)||!safeId(m.productId)||Object.hasOwn(mappings,key)||!Object.hasOwn(pools,m.pool)||!Number.isSafeInteger(m.units)||m.units<1||m.units>99999)throw Error('Invalid mapping');
    const member=catalog?.get(key);
    if(catalog&&!member)throw Error('Mapping contains unknown product');
    const stable=member?member.listingId+':'+member.signature:key;
    if(seen.has(stable))throw Error('Ambiguous duplicate variation in listing');
    seen.add(stable);
    const previous=Object.entries(data.mappings).find(([oldKey,old])=>oldKey===key||(member&&old.listingId===member.listingId&&old.signature===member.signature));
    const aliases=[...new Set([...(previous?.[1].aliases??[]),...(previous?[previous[0].split(':')[1]]:[]),id(m.productId)])];
    // Historical receipt IDs remain reserved; moving an alias across groups is explicit.
    mappings[key]={pool:m.pool,units:m.units,listingId:id(m.listingId),productId:id(m.productId),...(member?{signature:member.signature,sku:member.sku}:{}),aliases};
  }
  const newListings=Object.keys(mappings).map(k=>k.split(':')[0]);
  // Removing a last member leaves its Etsy quantity unmanaged; the administrator has to acknowledge that.
  if(Object.entries(data.mappings).some(([key,old])=>!Object.entries(mappings).some(([nextKey,m])=>nextKey===key||(old.signature!==undefined&&old.listingId===m.listingId&&old.signature===m.signature)))&&input.confirmRemoval!==true)throw Error('Confirm removal of managed listings');
  const previousPools=data.pools;
  data.pools=pools;data.mappings=mappings;data.approved=true;
  for(const [key,g] of Object.entries(pools))logStock(data,key,g.quantity-(previousPools[key]?.quantity??0),'count');
  queueListings(data,newListings);
}
export function adjustGroup(data,input){
  if(!Number.isSafeInteger(input.quantity)||input.quantity<0||input.quantity>99999)throw Error('Invalid count');
  if(input.revision!==undefined&&input.revision!==(data.stockRevision??0))throw Error('Inventory changed; refresh and review before saving');
  if(!Object.hasOwn(data.pools,input.pool))throw Error('Unknown group');
  const delta=input.quantity-data.pools[input.pool].quantity;
  data.pools[input.pool].quantity=input.quantity;
  logStock(data,input.pool,delta,'count');
  queueListings(data,listingsOf(data,new Set([input.pool])));
}
export function applyReceipt(data,receipt,eventId){
  if(!safeId(receipt.receipt_id)||!Array.isArray(receipt.transactions)||!receipt.transactions.length||receipt.is_paid!==true)throw Error('Invalid paid receipt');
  const receiptId=id(receipt.receipt_id);
  if(Object.hasOwn(data.orders,receiptId))return {duplicate:true};
  const demand={};
  for(const t of receipt.transactions){
    const key=id(t.listing_id)+':'+id(t.product_id);
    const candidates=listingMembers(data,t.listing_id).filter(([k,m])=>k===key||m.aliases?.includes(id(t.product_id)));
    const m=candidates.length===1?candidates[0][1]:null;
    if(!m||!Number.isSafeInteger(t.quantity)||t.quantity<1||!data.approved){
      data.issues[receiptId]={reason:'Unmapped or ambiguous transaction',eventId};return {review:true};
    }
    const total=(demand[m.pool]??0)+t.quantity*m.units;
    if(!Number.isSafeInteger(total))throw Error('Invalid demand');
    demand[m.pool]=total;
  }
  for(const [pool,qty] of Object.entries(demand)){
    if(data.pools[pool].quantity<qty){data.issues[receiptId]={reason:'Insufficient stock',eventId};return {review:true}}
  }
  for(const [pool,qty] of Object.entries(demand)){data.pools[pool].quantity-=qty;logStock(data,pool,-qty,'order',receiptId)}
  data.orders[receiptId]={demand,eventId};delete data.issues[receiptId];
  queueListings(data,listingsOf(data,new Set(Object.keys(demand))));
  return {allocated:true,demand};
}
export function matchProduct(data,listingId,p){
  const members=listingMembers(data,listingId);
  const exact=members.find(([key])=>key===id(listingId)+':'+id(p.product_id));
  if(exact&&exact[1].signature!==undefined&&exact[1].signature!==variantSignature(p))throw Error('Etsy product identity changed; review group');
  const matches=members.filter(([,m])=>m.signature!==undefined&&m.signature===variantSignature(p));
  if(matches.length>1)throw Error('Ambiguous Etsy variant; review group');
  const found=exact??matches[0];
  if(found&&found[1].sku!==undefined&&found[1].sku!==(p.sku??''))throw Error('Etsy SKU changed; review group');
  return found;
}
export function rememberAliases(data,listingId,inventory){
  for(const p of inventory.products??[]){
    if(p.is_deleted)continue;
    const found=matchProduct(data,listingId,p);
    if(found){
      found[1].aliases=[...new Set([...(found[1].aliases??[]),id(p.product_id)])];
      found[1].productId=id(p.product_id);
    }
  }
}
export function buildInventoryUpdate(inventory,listingId,data){
  if(!data.approved||!Array.isArray(inventory.products))throw Error('Unapproved inventory');
  const members=listingMembers(data,listingId);
  if(!members.length)throw Error('Unmapped listing '+listingId);
  const products=[],seen=new Set();
  for(const p of inventory.products.filter(p=>!p.is_deleted)){
    const found=matchProduct(data,listingId,p),mapping=found?.[1];
    if(found)seen.add(found[0]);
    const quantity=mapping?Math.min(999,Math.floor(data.pools[mapping.pool].quantity/mapping.units)):null;
    products.push({sku:p.sku??'',property_values:(p.property_values??[]).map(({property_id,property_name,scale_id,value_ids,values})=>({property_id,property_name,scale_id,value_ids,values})),offerings:p.offerings.filter(o=>!o.is_deleted).map(o=>{
      if(!Number.isSafeInteger(o.quantity)||o.quantity<0||!Number.isFinite(o.price?.amount)||!Number.isFinite(o.price?.divisor)||o.price.divisor<=0)throw Error('Invalid Etsy offering');
      return {quantity:o.is_enabled&&quantity!==null?quantity:o.quantity,is_enabled:o.is_enabled,price:o.price.amount/o.price.divisor,...(o.readiness_state_id?{readiness_state_id:o.readiness_state_id}:{})};
    })});
  }
  if(seen.size!==members.length)throw Error('Mapped Etsy member missing; reload catalog and review');
  if(!products.length||products.some(p=>!p.offerings.length))throw Error('No active offerings');
  const quantityProperties=inventory.quantity_on_property??[];
  const groups=new Map();
  for(const p of products){
    const group=JSON.stringify(p.property_values.filter(v=>quantityProperties.includes(v.property_id)).sort((a,b)=>a.property_id-b.property_id).map(v=>v.value_ids));
    const quantities=JSON.stringify(p.offerings.map(o=>o.quantity));
    if(groups.has(group)&&groups.get(group)!==quantities)throw Error('Etsy quantity variation configuration conflicts with shared groups');
    groups.set(group,quantities);
  }
  return {products,price_on_property:inventory.price_on_property??[],quantity_on_property:quantityProperties,sku_on_property:inventory.sku_on_property??[],...(inventory.readiness_state_on_property?{readiness_state_on_property:inventory.readiness_state_on_property}:{})};
}

// Names the first field that disagrees, so a refused verification can be acted on.
function firstDifference(sent,got){
  if(sent.length!==got.length)return 'sent '+sent.length+' variations, got '+got.length;
  const i=sent.findIndex((p,n)=>JSON.stringify(p)!==JSON.stringify(got[n]));
  const a=sent[i],b=got[i];
  if(a.signature!==b.signature)return 'options sent '+a.signature+', got '+b.signature;
  if(a.sku!==b.sku)return 'SKU sent "'+a.sku+'", got "'+b.sku+'"';
  if(a.offerings.length!==b.offerings.length)return 'offering count differs';
  for(const [n,offering] of a.offerings.entries()){
    for(const field of Object.keys(offering)){
      if(offering[field]!==b.offerings[n][field])return field+' sent '+offering[field]+', got '+b.offerings[n][field];
    }
  }
  return 'unknown field';
}
export function verifyInventoryUpdate(expected,actual){
  if(!Array.isArray(actual?.products))throw Error('Etsy write could not be verified');
  const canonical=products=>products.filter(p=>!p.is_deleted).map(p=>({
    signature:variantSignature(p),sku:p.sku??'',offerings:p.offerings.filter(o=>!o.is_deleted).map(o=>({
      quantity:o.quantity,is_enabled:o.is_enabled,price:typeof o.price==='number'?o.price:o.price?.amount/o.price?.divisor,readiness_state_id:o.readiness_state_id??null
    })).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))
  })).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const sent=canonical(expected.products),got=canonical(actual.products);
  if(JSON.stringify(sent)!==JSON.stringify(got))throw Error('Etsy returned different inventory: '+firstDifference(sent,got));
}

export function quantityChanges(inventory,body){
  const before=inventory.products.filter(p=>!p.is_deleted);
  return body.products.flatMap((p,i)=>{
    const from=before[i].offerings.filter(o=>!o.is_deleted);
    const variant=p.property_values.flatMap(v=>v.values??[]).join(' / ');
    return p.offerings.flatMap((o,j)=>o.quantity===from[j].quantity?[]:[{variant,from:from[j].quantity,to:o.quantity}]);
  });
}
