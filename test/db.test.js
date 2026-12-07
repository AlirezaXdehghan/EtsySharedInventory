import test from 'node:test';
import assert from 'node:assert/strict';
import { sqliteDriver,repository } from '../src/db.js';
import { approveMapping,applyReceipt,adjustGroup } from '../src/domain.js';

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
