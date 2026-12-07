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
