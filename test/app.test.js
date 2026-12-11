import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {sqliteDriver,repository} from '../src/db.js';
import {createApp} from '../src/app.js';
import {approveMapping,applyReceipt,buildInventoryUpdate} from '../src/domain.js';
import {verifyWebhook} from '../src/security.js';
const key='x'.repeat(32);
const webhookKey=Buffer.from('a'.repeat(32));
const env={APP_PRESHARED_KEY:key,ETSY_SHOP_ID:'7',ETSY_WEBHOOK_SECRET:'whsec_'+webhookKey.toString('base64')};
const input={pools:[{key:'black',quantity:10}],mappings:[{listingId:1,productId:2,pool:'black',units:1},{listingId:3,productId:4,pool:'black',units:2}]};
const receipt={receipt_id:8,shop_id:7,is_paid:true,transactions:[{listing_id:1,product_id:2,quantity:2},{listing_id:3,product_id:4,quantity:1}]};
const inventory={products:[{product_id:2,sku:'ABC',property_values:[],offerings:[{quantity:10,is_enabled:true,price:{amount:1234,divisor:100},readiness_state_id:5}]}],quantity_on_property:[]};
function signed(body,id='evt1'){
  const stamp=String(Math.floor(Date.now()/1000));
  return {'webhook-id':id,'webhook-timestamp':stamp,'webhook-signature':'v1,'+createHmac('sha256',webhookKey).update(id+'.'+stamp+'.'+body).digest('base64')};
}
const event=JSON.stringify({event_type:'order.paid',shop_id:7,resource_url:'https://api.etsy.com/v3/application/shops/7/receipts/8'});
const request=(path,body,auth=true,extra={})=>new Request('https://inventory.dehghan.it'+path,{method:body===undefined?'GET':'POST',headers:{...(auth?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json',...extra},...(body===undefined?{}:{body:typeof body==='string'?body:JSON.stringify(body)})});
async function fixture(){
  const driver=sqliteDriver();const repo=await repository(driver);
  const app=await createApp(env,{repo,etsy:{receipt:async()=>receipt,inventory:async listing=>String(listing)==='3'?{products:[{product_id:4}]}:inventory,update:async()=>{throw Error('unexpected write')}}});
  return {app,repo,driver};
}
test('protected routes and dry run',async()=>{
  const {app,driver}=await fixture();
  for(const path of ['/','/api/status','/api/catalog','/api/oauth/start','/not-found']) assert.equal((await app(request(path,undefined,false))).status,401);
  assert.equal((await app(request('/api/status'))).status,200);
  assert.equal((await app(request('/api/mapping',input))).status,400);
  assert.equal((await app(request('/api/mapping',{...input,confirm:true}))).status,200);
  assert.equal((await app(request('/api/sync',{confirm:true}))).status,400);
  assert.equal((await app(request('/api/stock',{pool:'black',quantity:8},true,{origin:'https://evil.invalid'}))).status,403);
  await driver.close();
});
test('signed order decrements one shared pool once, duplicate delivery safe',async()=>{
  const {app,repo,driver}=await fixture();await repo.mutate(d=>approveMapping(d,input));
  assert.equal((await app(request('/api/webhooks/etsy',event,false,signed(event)))).status,200);
  assert.equal((await app(request('/api/webhooks/etsy',event,false,signed(event,'evt2')))).status,200);
  assert.equal((await repo.read()).data.pools.black.quantity,6);
  assert.equal((await app(request('/api/webhooks/etsy',event,false))).status,401);
  assert.equal((await app(request('/api/webhooks/etsy',event+' ',false,signed(event)))).status,401);
  await driver.close();
});
test('incomplete mapping and insufficient stock do not partially consume',async()=>{
  const {repo,driver}=await fixture();await repo.mutate(d=>approveMapping(d,input));
  await repo.mutate(d=>{d.pools.black.quantity=3;assert.deepEqual(applyReceipt(d,receipt,'e'),{review:true})});
  assert.equal((await repo.read()).data.pools.black.quantity,3);await driver.close();
});
test('inventory plan preserves price, SKU, readiness and fails unmapped',async()=>{
  const {repo,driver}=await fixture();await repo.mutate(d=>approveMapping(d,input));
  const {data}=await repo.read();const plan=buildInventoryUpdate(inventory,1,data);
  assert.equal(plan.products[0].sku,'ABC');assert.equal(plan.products[0].offerings[0].price,12.34);assert.equal(plan.products[0].offerings[0].quantity,10);assert.equal(plan.products[0].offerings[0].readiness_state_id,5);
  assert.throws(()=>buildInventoryUpdate(inventory,999,data),/Unmapped/);await driver.close();
});
test('stale webhook rejected',()=>{
  assert.equal(verifyWebhook(new Headers(signed(event)),Buffer.from(event),env.ETSY_WEBHOOK_SECRET,Date.now()+600000),false)
});
test('interface is served behind the key and deliveries add to a pile',async()=>{
  const {app,repo,driver}=await fixture();
  for(const path of ['/','/app.js','/app.css','/grouping.js'])assert.equal((await app(request(path))).status,200);
  assert.equal((await app(request('/app.js',undefined,false))).status,401);
  await repo.mutate(d=>approveMapping(d,input));
  assert.equal((await app(request('/api/receive',{changes:[{pool:'black',add:5}]}))).status,200);
  assert.equal((await app(request('/api/receive',{changes:[{pool:'black',add:-99}]}))).status,400);
  assert.equal((await repo.read()).data.pools.black.quantity,15);
  assert.deepEqual((await repo.history()).map(e=>e.delta),[5,10]);
  await driver.close();
});
test('a sale outside Etsy takes stock once and never below zero',async()=>{
  const {app,repo,driver}=await fixture();await repo.mutate(d=>approveMapping(d,input));
  const sell=add=>app(request('/api/receive',{reason:'sale',note:'market',changes:[{pool:'black',add}]}));
  assert.equal((await sell(-3)).status,200);
  assert.equal((await sell(-8)).status,400);
  assert.equal((await sell(2)).status,400);
  assert.equal((await repo.read()).data.pools.black.quantity,7);
  const [last]=await repo.history();
  assert.deepEqual([last.delta,last.reason,last.ref],[-3,'sale','market']);
  await driver.close();
});
test('status counts paid orders, and a redelivered event is accepted again',async()=>{
  const {app,repo,driver}=await fixture();await repo.mutate(d=>approveMapping(d,input));
  const status=async()=>(await app(request('/api/status'))).json();
  assert.equal((await status()).orders,0);
  const deliver=(body,id)=>app(request('/api/webhooks/etsy',body,false,signed(body,id)));
  assert.deepEqual(await (await deliver(event,'evt1')).json(),{accepted:true,allocated:true,demand:{black:4}});
  assert.deepEqual(await (await deliver(event,'evt1')).json(),{accepted:true,duplicate:true});
  const canceled=JSON.stringify({event_type:'order.canceled',shop_id:7,resource_url:'https://api.etsy.com/v3/application/shops/7/receipts/8'});
  assert.equal((await deliver(canceled,'evt3')).status,200);
  assert.equal((await deliver(canceled,'evt3')).status,200);
  const now=await status();
  assert.equal(now.orders,1);assert.equal(now.pools.black.quantity,6);
  assert.deepEqual(now.issues,{'cancel:8':{reason:'Cancellation: verify whether stock can be restored',eventId:'evt3'}});
  assert.equal(await driver.client.webhookEvent.count(),2);
  assert.equal((await app(request('/api/dismiss',{key:'cancel:8'}))).status,200);
  assert.deepEqual((await status()).issues,{});
  await driver.close();
});
