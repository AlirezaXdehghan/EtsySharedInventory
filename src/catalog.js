import {catalogMembers} from './domain.js';

// Etsy is asked only about listings that bring a new member or whose last sync failed.
// Everything already approved is vouched for by what was stored then; sync still fails closed on drift.
export async function catalogFor(etsy,data,mappings){
  if(!Array.isArray(mappings))throw Error('Groups and members required');
  const known=new Map();
  for(const [key,m] of Object.entries(data.mappings)){
    if(m.signature===undefined)continue;
    for(const productId of new Set([key.split(':')[1],m.productId])){
      known.set(m.listingId+':'+productId,{listingId:m.listingId,productId,signature:m.signature,sku:m.sku??''});
    }
  }
  const stale=new Set();
  for(const m of mappings){
    const listing=String(m.listingId);
    const failed=data.outbox[listing]?.status==='failed';
    if(failed||!known.has(listing+':'+m.productId))stale.add(listing);
  }
  for(const [key,member] of known)if(stale.has(member.listingId))known.delete(key);
  const wanted=[...stale];
  if(!wanted.every(listingId=>/^\d+$/.test(listingId)))throw Error('Invalid mapping');
  const fresh=[];
  // Five in flight at once; the client still spaces their starts to Etsy's allowance.
  for(let i=0;i<wanted.length;i+=5){
    fresh.push(...await Promise.all(wanted.slice(i,i+5).map(async listingId=>({listingId,inventory:await etsy.inventory(listingId)}))));
  }
  return new Map([...known,...catalogMembers(fresh)]);
}
