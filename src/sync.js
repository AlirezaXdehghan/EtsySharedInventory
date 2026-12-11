import {buildInventoryUpdate,rememberAliases,queueListings,listingMembers,verifyInventoryUpdate,quantityChanges} from './domain.js';
const LEASE_MS=125000;
// No new listing starts after this: the 60 s function must still fit its read, write and re-read (10 s timeout each).
const MAX_RUN_MS=25000;
export function syncService(repo,etsy,live){
  async function preview({offset=0}={}){
    const {data}=await repo.read();
    if(!data.approved)throw Error('Approve mappings first');
    const plan=[];
    const listings=[...new Set(Object.keys(data.mappings).map(k=>k.split(':')[0]))];
    // 20 reads per request stays well inside the function's 60 s at Etsy's paced rate.
    for(const listing of listings.slice(offset,offset+20)){
      try{
        const inventory=await etsy.inventory(listing);
        plan.push({listing,changes:quantityChanges(inventory,buildInventoryUpdate(inventory,listing,data))});
      }
      catch(error){plan.push({listing,error:error.message})}
    }
    return {revision:data.stockRevision,plan,next:offset+20<listings.length?offset+20:null};
  }
  async function drain({all=false,only=null}={}){
    if(!live)throw Error('Live writes disabled');
    const start=Date.now(),lock=crypto.randomUUID();
    // Taking the lock touches the state row alone; only queueing every listing needs the mappings.
    const acquired=await repo.mutate(data=>{
      if(!data.approved)throw Error('Approve mappings first');
      if(all)queueListings(data,Object.keys(data.mappings).map(k=>k.split(':')[0]));
      if(data.syncLock&&start-data.syncLock.started<LEASE_MS)return false;
      data.syncLock={lock,started:start};return true;
    },all?undefined:{});
    if(!acquired)return {mode:'live',busy:true,pending:true};
    const attempted=new Set(),results=[];
    // Each mutation below hands back the data it committed, which serves the next listing without another read.
    let data;
    try{
      while(Date.now()-start<MAX_RUN_MS){
        data??=(await repo.read()).data;
        if(data.syncLock?.lock!==lock)throw Error('Sync ownership lost');
        // Untried work goes first, so listings that keep failing cannot starve the rest.
        const next=Object.entries(data.outbox).sort(([,a],[,b])=>(a.status==='failed')-(b.status==='failed'))
          .find(([listing,job])=>(!only||only.includes(listing))&&!attempted.has(listing+':'+job.revision));
        if(!next)break;
        const [listing,job]=next;
        attempted.add(listing+':'+job.revision);
        try{
          // Removed listings are no longer under management and are never written.
          if(!listingMembers(data,listing).length){
            data=await repo.mutate(d=>{if(d.outbox[listing]?.revision===job.revision)delete d.outbox[listing];return d});continue;
          }
          const before=await etsy.inventory(listing);
          const body=buildInventoryUpdate(before,listing,data);
          const current=(await repo.read({job:listing})).data;
          if(current.syncLock?.lock!==lock||current.outbox[listing]?.revision!==job.revision){data=undefined;continue}
          const result=await etsy.update(listing,body);
          // Etsy may replace product IDs after a write; preserve aliases from the returned inventory.
          let after=Array.isArray(result?.products)?result:await etsy.inventory(listing);
          try{verifyInventoryUpdate(body,after)}
          catch{
            // The write response is not guaranteed complete: a fresh read decides before the job fails.
            after=await etsy.inventory(listing);
            verifyInventoryUpdate(body,after);
          }
          data=await repo.mutate(d=>{
            if(d.syncLock?.lock===lock&&d.outbox[listing]?.revision===job.revision){
              rememberAliases(d,listing,after);delete d.outbox[listing];
            }
            return d;
          });
          results.push({listing,status:'synced'});
        }catch(error){
          data=await repo.mutate(d=>{
            const current=d.outbox[listing];
            if(d.syncLock?.lock===lock&&current?.revision===job.revision){
              current.status='failed';current.attempts++;current.error=String(error.message).slice(0,250);
            }
            return d;
          });
          results.push({listing,status:'failed',error:error.message});
        }
      }
    }finally{await repo.mutate(d=>{if(d.syncLock?.lock===lock)delete d.syncLock},{})}
    const remaining=await repo.jobCount();
    return {mode:'live',results,pending:remaining>0,remaining};
  }
  return {preview,drain};
}
