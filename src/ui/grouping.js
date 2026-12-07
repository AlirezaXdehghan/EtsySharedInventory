// Turns listing variations into physical groups: brand + garment + color + size is one pile on a shelf.
const SIZES=['XXS','XS','S','M','L','XL','2XL','3XL','4XL','5XL','6XL'];
export const sizeRank=size=>{
  const name=String(size).trim().toUpperCase().replace(/^XXL$/,'2XL').replace(/^XXXL$/,'3XL');
  const rank=SIZES.indexOf(name);
  return rank<0?SIZES.length:rank;
};
const property=(product,pattern)=>(product.property_values??[]).find(v=>pattern.test(v.property_name??''))?.values?.join(' / ')??'';
export const variantOf=product=>({
  color:property(product,/colou?r/i),
  size:property(product,/size/i),
  name:(product.property_values??[]).flatMap(v=>v.values??[]).join(' / ')||'Single variant'
});
const identity=g=>[g.brand,g.garment,g.color,g.size].map(v=>String(v??'').trim().toLowerCase()).join('|');

export function untrack(draft,listingIds){
  return {...draft,mappings:draft.mappings.filter(m=>!listingIds.has(m.listingId))};
}

// Links the not-yet-linked variants of the chosen listings; `move` regroups the linked ones too.
export function groupListings(draft,listings,{brand,garment,move=false},newKey){
  const kept=move?untrack(draft,new Set(listings.map(l=>l.listingId))):draft;
  const pools=[...kept.pools],mappings=[...kept.mappings];
  const byIdentity=new Map(pools.map(g=>[identity(g),g.key]));
  const linked=new Set(mappings.map(m=>m.listingId+':'+m.productId));
  for(const listing of listings){
    for(const product of listing.inventory.products){
      const productId=String(product.product_id);
      if(product.is_deleted||linked.has(listing.listingId+':'+productId))continue;
      const {color,size}=variantOf(product);
      const group={brand,garment,color,size};
      let pool=byIdentity.get(identity(group));
      if(!pool){
        pool=newKey();
        byIdentity.set(identity(group),pool);
        pools.push({key:pool,label:[brand,garment,color,size].filter(Boolean).join(' · '),...group,quantity:0});
      }
      mappings.push({listingId:listing.listingId,productId,pool,units:1});
    }
  }
  return {...draft,pools,mappings};
}

const plain=value=>String(value??'').trim().toLowerCase();
const cardOf=pool=>plain(pool.brand)+'|'+plain(pool.garment);
const names=(title,garment)=>garment!==''&&new RegExp('(^|[^a-z0-9])'+garment.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'s?($|[^a-z0-9])').test(plain(title));
// Color and size must be the only things that tell variations apart, or they do not identify a pile.
const onlyColorAndSize=product=>(product.property_values??[]).every(v=>/colou?r|size/i.test(v.property_name??''));

// The one garment a listing is printed on: what its tracked variations already use, else the only one its title names.
function garmentOf(listing,pools,mappings){
  const used=new Set(mappings.filter(m=>m.listingId===listing.listingId).map(m=>pools.find(g=>g.key===m.pool)).filter(Boolean).map(cardOf));
  if(used.size)return used.size===1?[...used][0]:null;
  const named=new Set(pools.filter(g=>names(listing.title,plain(g.garment))).map(cardOf));
  return named.size===1?[...named][0]:null;
}

// Proposes links only where nothing has to be guessed; the rest is left for the person.
export function autoMatch(draft,listings,known=draft.mappings){
  const mappings=[...draft.mappings];
  const linked=new Set(mappings.map(m=>m.listingId+':'+m.productId));
  for(const listing of listings){
    const card=garmentOf(listing,draft.pools,known);
    if(card===null)continue;
    for(const product of listing.inventory.products){
      const productId=String(product.product_id);
      if(product.is_deleted||linked.has(listing.listingId+':'+productId)||!onlyColorAndSize(product))continue;
      const {color,size}=variantOf(product);
      if(!color&&!size)continue;
      const fits=draft.pools.filter(g=>cardOf(g)===card&&plain(g.color)===plain(color)&&plain(g.size)===plain(size));
      if(fits.length===1)mappings.push({listingId:listing.listingId,productId,pool:fits[0].key,units:1});
    }
  }
  return {draft:{...draft,mappings},matched:mappings.length-draft.mappings.length};
}

// Links to variations Etsy no longer lists block every update of their listing, and no row shows them.
export function dropVanished(draft,listings){
  const present=new Map(listings.map(l=>[l.listingId,new Set(l.inventory.products.filter(p=>!p.is_deleted).map(p=>String(p.product_id)))]));
  const mappings=draft.mappings.filter(m=>present.get(m.listingId)?.has(m.productId)??true);
  return {draft:{...draft,mappings},vanished:draft.mappings.length-mappings.length};
}
