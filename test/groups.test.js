import test from 'node:test';
import assert from 'node:assert/strict';
import {sqliteDriver,repository} from '../src/db.js';
import {approveMapping,adjustGroup,editGroup,editGrouping,catalogMembers,applyReceipt,buildInventoryUpdate,verifyInventoryUpdate} from '../src/domain.js';
import {syncService} from '../src/sync.js';
const property=(color='Black')=>[{property_id:200,property_name:'Primary color',scale_id:null,value_ids:[color==='Black'?1:2],values:[color]}];
function product(product_id,sku,color='Black',is_enabled=true,quantity=9){return {product_id,sku,property_values:property(color),offerings:[{quantity,is_enabled,price:{amount:1299,divisor:100},readiness_state_id:10}]}}
const inventory=(...products)=>({products,quantity_on_property:[200],price_on_property:[200],sku_on_property:[200]});
const catalog=[{listingId:1,title:'Design A',inventory:inventory(product(11,'SKU_A'),product(12,'DISABLED','Blue',false,0))},{listingId:2,title:'Design B',inventory:inventory(product(21,'SKU_B'))}];
const approval={pools:[{key:'black-m',label:'Black M',brand:'Gildan',garment:'sweatshirt',color:'Black',size:'M',quantity:7}],mappings:[{listingId:1,productId:11,pool:'black-m',units:1},{listingId:2,productId:21,pool:'black-m',units:1}]};
async function fixture(){const driver=sqliteDriver();const repo=await repository(driver);await repo.mutate(d=>approveMapping(d,approval,catalogMembers(catalog)));return {driver,repo}}
test('flexible group preserves distinct SKUs, disabled offering and untouched quantities',async()=>{
  const {driver,repo}=await fixture();const {data}=await repo.read();
  const a=buildInventoryUpdate(catalog[0].inventory,1,data),b=buildInventoryUpdate(catalog[1].inventory,2,data);
  assert.equal(a.products[0].sku,'SKU_A');assert.equal(b.products[0].sku,'SKU_B');
  // Etsy refuses a write whose options come without their names.
  assert.equal(a.products[0].property_values[0].property_name,'Primary color');
  assert.equal(a.products[0].offerings[0].quantity,7);assert.equal(b.products[0].offerings[0].quantity,7);
  assert.equal(a.products[1].offerings[0].is_enabled,false);assert.equal(a.products[1].offerings[0].quantity,0);
  assert.equal(a.products[1].sku,'DISABLED');await driver.close();
});
test('stale edit fails and outbox records all member listings',async()=>{
  const {driver,repo}=await fixture();const {data}=await repo.read();
  await repo.mutate(d=>adjustGroup(d,{pool:'black-m',quantity:6,revision:data.stockRevision}));
  await assert.rejects(repo.mutate(d=>adjustGroup(d,{pool:'black-m',quantity:99,revision:data.stockRevision})),/refresh/);
  const now=(await repo.read()).data;
  assert.equal(now.pools['black-m'].quantity,6);assert.deepEqual(Object.keys(now.outbox),['1','2']);await driver.close();
});
test('partial failure and manual retry only replay pending listings; ID churn remembered',async()=>{
  const {driver,repo}=await fixture();let fail=true;const writes=[];
  const etsy={inventory:async listing=>structuredClone(catalog[Number(listing)-1].inventory),update:async(listing,body)=>{
    writes.push(listing);if(listing==='2'&&fail)throw Error('rate limit');
    return {products:body.products.map((p,i)=>({...p,product_id:Number(listing)*100+i,offerings:p.offerings.map(o=>({...o,price:{amount:Math.round(o.price*100),divisor:100}}))}))};
  }};
  const sync=syncService(repo,etsy,true);
  const first=await sync.drain();assert.equal(first.pending,true);assert.deepEqual(Object.keys((await repo.read()).data.outbox),['2']);
  fail=false;const second=await sync.drain();assert.equal(second.pending,false);assert.deepEqual(writes,['1','2','2']);
  const receipt={receipt_id:999,is_paid:true,transactions:[{listing_id:1,product_id:100,quantity:1}]};
  assert.equal((await repo.mutate(d=>applyReceipt(d,receipt,'e'))).allocated,true);
  assert.equal((await repo.read()).data.pools['black-m'].quantity,6);await driver.close();
});
test('concurrent drain does not launch competing Etsy writes; newer revision stays queued',async()=>{
  const {driver,repo}=await fixture();let release;const gate=new Promise(r=>release=r);let started;const begin=new Promise(r=>started=r);
  const etsy={inventory:async listing=>structuredClone(catalog[Number(listing)-1].inventory),update:async(listing,body)=>{started();await gate;return {products:body.products.map((p,i)=>({...p,product_id:Number(listing)*100+i}))}}};
  const sync=syncService(repo,etsy,true);const first=sync.drain();await begin;
  await repo.mutate(d=>adjustGroup(d,{pool:'black-m',quantity:3,revision:d.stockRevision}));
  assert.equal((await sync.drain()).busy,true);release();await first;
  assert.equal((await repo.read()).data.pools['black-m'].quantity,3);await driver.close();
});
test('quantity dependency mismatch and provider drift fail closed',async()=>{
  const {driver,repo}=await fixture();const {data}=await repo.read();
  assert.throws(()=>buildInventoryUpdate({...catalog[0].inventory,quantity_on_property:[]},1,data),/conflicts/);
  const plan=buildInventoryUpdate(catalog[0].inventory,1,data);
  assert.throws(()=>verifyInventoryUpdate(plan,catalog[0].inventory),/different inventory: quantity sent 7, got 9/);
  await driver.close();
});
test('a pile can be renamed, merged away and deleted',async()=>{
  const {driver,repo}=await fixture();
  const edit=input=>repo.mutate(d=>editGroup(d,{revision:d.stockRevision,...input}));
  await repo.mutate(d=>{d.pools.ash={quantity:2,label:'Ash',brand:'',garment:'',color:'Ash grey',size:'M'}});
  await edit({pool:'ash',garment:'sweatshirt',color:'Ash',size:'M'});
  assert.equal((await repo.read()).data.pools.ash.label,'sweatshirt · Ash · M');
  await edit({pool:'black-m',into:'ash',quantity:9});
  let {data}=await repo.read();
  assert.equal(data.pools.ash.quantity,9);assert.equal(data.pools['black-m'],undefined);
  assert.deepEqual(Object.values(data.mappings).map(m=>m.pool),['ash','ash']);
  await edit({pool:'ash',remove:true});
  ({data}=await repo.read());
  assert.deepEqual(data.pools,{});assert.deepEqual(data.mappings,{});
  await driver.close();
});
test('a card renames or removes its piles together, and one variation can leave its pile',async()=>{
  const {driver,repo}=await fixture();
  const edit=input=>repo.mutate(d=>editGrouping(d,{revision:d.stockRevision,...input}));
  await edit({unlink:'1:11'});
  let {data}=await repo.read();
  assert.deepEqual(Object.keys(data.mappings),['2:21']);assert.equal(data.pools['black-m'].quantity,7);
  await edit({pools:['black-m'],garment:'hoodie',brand:''});
  assert.equal((await repo.read()).data.pools['black-m'].label,'hoodie · Black · M');
  await edit({pools:['black-m'],remove:true});
  ({data}=await repo.read());
  assert.deepEqual(data.pools,{});assert.deepEqual(data.mappings,{});
  await driver.close();
});
test('a batch sends only the listings it names',async()=>{
  const {driver,repo}=await fixture();const writes=[];
  const etsy={inventory:async listing=>structuredClone(catalog[Number(listing)-1].inventory),update:async(listing,body)=>{
    writes.push(listing);
    return {products:body.products.map(p=>({...p,product_id:Number(listing)*100,offerings:p.offerings.map(o=>({...o,price:{amount:Math.round(o.price*100),divisor:100}}))}))};
  }};
  const result=await syncService(repo,etsy,true).drain({only:['2']});
  assert.deepEqual(writes,['2']);assert.equal(result.remaining,1);
  await driver.close();
});
test('each synced listing costs two row lookups and one mutation, and never reads the ledger',async()=>{
  const driver=sqliteDriver();const calls=[],starts=[];
  const client=driver.client.$extends({query:{$allModels:{$allOperations({model,operation,args,query}){calls.push(model+'.'+operation);return query(args)}}}});
  const repo=await repository({client});await repo.mutate(d=>approveMapping(d,approval,catalogMembers(catalog)));
  const etsy={inventory:async listing=>{starts.push(calls.length);return structuredClone(catalog[Number(listing)-1].inventory)},update:async(listing,body)=>({products:body.products.map((p,i)=>({...p,product_id:catalog[Number(listing)-1].inventory.products[i].product_id,offerings:p.offerings.map(o=>({...o,price:{amount:Math.round(o.price*100),divisor:100}}))}))})};
  calls.length=0;
  const result=await syncService(repo,etsy,true).drain();
  assert.equal(result.remaining,0);
  assert.deepEqual(calls.slice(starts[0],starts[1]),['InventoryState.findUniqueOrThrow','SyncJob.findMany',
    'InventoryState.findUniqueOrThrow','InventoryGroup.findMany','InventoryMember.findMany','ReviewIssue.findMany','SyncJob.findMany','InventoryState.updateMany','SyncJob.deleteMany']);
  assert.equal(calls.some(call=>/PaidOrder|OrderDemand|WebhookEvent/.test(call)),false);
  await driver.close();
});
