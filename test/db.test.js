import test from 'node:test';
import assert from 'node:assert/strict';
import { sqliteDriver,repository } from '../src/db.js';
import { approveMapping,applyReceipt,adjustGroup,receiveStock } from '../src/domain.js';

const approval={pools:[{key:'a',quantity:8}],mappings:[{listingId:'1',productId:'2',pool:'a',units:1}]};
const paid=receipt_id=>({receipt_id,is_paid:true,transactions:[{listing_id:1,product_id:2,quantity:1}]});
// Every Prisma call the repository makes is listed, so a test can say which tables a path touched.
function counted(driver){
  const calls=[];
  const client=driver.client.$extends({query:{$allModels:{$allOperations({model,operation,args,query}){calls.push({model,operation,args});return query(args)}}}});
  return {client,calls,tables:()=>[...new Set(calls.map(c=>c.model))].sort()};
}

test('normalized Prisma rows preserve ledger and roll back a failed mutation',async()=>{
  const driver=sqliteDriver(),repo=await repository(driver);
  try{
    await repo.mutate(d=>approveMapping(d,{pools:[{key:'a',quantity:8}],mappings:[{listingId:'1',productId:'2',pool:'a',units:1}]}));
    await repo.mutate(d=>applyReceipt(d,{receipt_id:1,is_paid:true,transactions:[{listing_id:1,product_id:2,quantity:3}]},'event1'));
    assert.equal(await driver.client.inventoryGroup.count(),1);
    assert.equal(await driver.client.inventoryMember.count(),1);
    assert.equal(await driver.client.productAlias.count(),1);
    assert.equal(await driver.client.paidOrder.count(),1);
    assert.deepEqual(await driver.client.orderDemand.findMany(),[{receiptId:'1',poolKey:'a',quantity:3}]);
    await assert.rejects(repo.mutate(d=>{d.pools.a.quantity=99;delete d.orders['1']}),/immutable/);
    assert.equal((await repo.read()).data.pools.a.quantity,5);
    assert.equal(await driver.client.paidOrder.count(),1);
  }finally{await driver.close()}
});
test('group/member/alias inserts scale beyond one JSON row',async()=>{
  const driver=sqliteDriver(),repo=await repository(driver);
  try{
    const mappings=Array.from({length:2300},(_,i)=>({listingId:String(1+Math.floor(i/50)),productId:String(i+1),pool:'a',units:1}));
    await repo.mutate(d=>approveMapping(d,{pools:[{key:'a',quantity:12}],mappings}));
    assert.equal(await driver.client.inventoryMember.count(),2300);
    assert.equal(await driver.client.productAlias.count(),2300);
    await repo.mutate(d=>adjustGroup(d,{pool:'a',quantity:11,revision:d.stockRevision}));
    assert.equal((await repo.read()).data.pools.a.quantity,11);
  }finally{await driver.close()}
});
test('concurrent Prisma mutations cannot double-allocate a receipt',async()=>{
  const driver=sqliteDriver(),repo=await repository(driver);
  try{
    await repo.mutate(d=>approveMapping(d,{pools:[{key:'a',quantity:8}],mappings:[{listingId:'1',productId:'2',pool:'a',units:1}]}));
    const receipt={receipt_id:1,is_paid:true,transactions:[{listing_id:1,product_id:2,quantity:3}]};
    const result=await Promise.all([repo.mutate(d=>applyReceipt(d,receipt,'e1')),repo.mutate(d=>applyReceipt(d,receipt,'e2'))]);
    assert.equal(result.filter(r=>r.allocated).length,1);
    assert.equal(result.filter(r=>r.duplicate).length,1);
    assert.equal((await repo.read()).data.pools.a.quantity,5);
  }finally{await driver.close()}
});
test('a replayed receipt is a duplicate though the ledger is never loaded in bulk',async()=>{
  const driver=sqliteDriver(),spy=counted(driver),repo=await repository(spy);
  try{
    await repo.mutate(d=>approveMapping(d,approval));
    for(const receiptId of [1,2,3])assert.equal((await repo.mutate(d=>applyReceipt(d,paid(receiptId),'e'+receiptId))).allocated,true);
    spy.calls.length=0;
    assert.deepEqual(await repo.mutate(d=>applyReceipt(d,paid(2),'again')),{duplicate:true});
    const lookups=spy.calls.filter(c=>c.model==='PaidOrder');
    assert.deepEqual(lookups.map(c=>[c.operation,c.args.where]),[['findMany',{receiptId:{in:['2']}}]]);
    assert.equal(spy.calls.some(c=>c.model==='WebhookEvent'),false);
    const {data}=await repo.read();
    assert.equal(data.pools.a.quantity,5);
    assert.equal(data.orders,undefined);assert.equal(data.events,undefined);
    assert.equal(await repo.orderCount(),3);
    assert.deepEqual(await driver.client.paidOrder.findUnique({where:{receiptId:'2'}}),{receiptId:'2',eventId:'e2'});
    await assert.rejects(repo.mutate(d=>{d.orders['2']={eventId:'forged',demand:{a:1}}}),/immutable/);
  }finally{await driver.close()}
});
test('a repeated webhook event id keeps one row with its last outcome',async()=>{
  const driver=sqliteDriver(),repo=await repository(driver);
  try{
    await repo.mutate(d=>{d.events.evt={receiptId:'1',status:'review'}},{});
    await repo.mutate(d=>{d.events.evt={receiptId:'1',status:'allocated'}},{});
    assert.deepEqual(await driver.client.webhookEvent.findMany(),[{eventId:'evt',receiptId:'1',status:'allocated'}]);
  }finally{await driver.close()}
});
test('scoped reads and mutations touch only the rows they name',async()=>{
  const driver=sqliteDriver(),spy=counted(driver),repo=await repository(spy);
  try{
    await repo.mutate(d=>approveMapping(d,approval));
    spy.calls.length=0;
    await repo.mutate(d=>{d.token='sealed'},{});
    assert.equal((await repo.read({})).data.token,'sealed');
    assert.deepEqual(spy.tables(),['InventoryState']);
    spy.calls.length=0;
    assert.deepEqual((await repo.read({job:'1'})).data.outbox,{'1':{revision:1,status:'pending',attempts:0}});
    assert.deepEqual(spy.calls.map(c=>[c.model,c.args.where]),[['InventoryState',{id:1}],['SyncJob',{listingId:'1'}]]);
    spy.calls.length=0;
    const flag=d=>{d.issues.note={reason:'look',eventId:'e'}};
    await repo.mutate(flag,{issue:'note'});await repo.mutate(flag,{issue:'note'});
    await repo.mutate(d=>{d.issues.note.reason='looked'},{issue:'note'});
    assert.deepEqual(spy.tables(),['InventoryState','ReviewIssue']);
    assert.deepEqual((await repo.read()).data.issues,{note:{reason:'looked',eventId:'e'}});
    await repo.mutate(d=>{delete d.issues.note},{issue:'note'});
    const {data}=await repo.read();
    assert.deepEqual(data.issues,{});assert.equal(data.pools.a.quantity,8);assert.equal(data.token,'sealed');
  }finally{await driver.close()}
});
test('a state-only mutation and a concurrent stock mutation both land',async()=>{
  const driver=sqliteDriver(),repo=await repository(driver);
  try{
    await repo.mutate(d=>approveMapping(d,approval));
    const before=await repo.read({});
    const rounds=[1,2];
    await Promise.all(rounds.flatMap(n=>[
      repo.mutate(d=>{d.token='sealed'+n},{}),
      repo.mutate(d=>receiveStock(d,{changes:[{pool:'a',add:1}]}))
    ]));
    const after=await repo.read();
    // A state write from a stale snapshot would put an old stock revision back.
    assert.equal(after.data.stockRevision,before.data.stockRevision+rounds.length);
    assert.equal(after.version,before.version+2*rounds.length);
    assert.equal(after.data.pools.a.quantity,8+rounds.length);
    assert.match(after.data.token,/^sealed[12]$/);
  }finally{await driver.close()}
});
test('a state-only mutation that read a stale state row writes nothing and runs again',async()=>{
  const driver=sqliteDriver(),repo=await repository(driver);
  try{
    await repo.mutate(d=>approveMapping(d,approval));
    const before=await repo.read({});
    // SQLite runs transactions one at a time, so the commit another instance lands between
    // this mutation's read and its write is played by handing it the row as it was one commit ago.
    let stale=true;
    const client=driver.client.$extends({query:{inventoryState:{async findUniqueOrThrow({args,query}){
      const row=await query(args);
      if(!stale)return row;
      stale=false;
      return {...row,version:row.version-1,stockRevision:row.stockRevision-1};
    }}}});
    const seen=[];
    await (await repository({client})).mutate(d=>{seen.push(d.stockRevision);d.token='kept'},{});
    const after=await repo.read({});
    assert.deepEqual(seen,[before.data.stockRevision-1,before.data.stockRevision]);
    assert.equal(after.data.stockRevision,before.data.stockRevision);
    assert.equal(after.data.token,'kept');
    assert.equal(after.version,before.version+1);
  }finally{await driver.close()}
});
