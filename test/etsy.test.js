import test from 'node:test';
import assert from 'node:assert/strict';
import {pacedFetch,etsyClient,tokenCipher} from '../src/etsy.js';
import {groupListings} from '../src/ui/grouping.js';
const reply=(status,headers={})=>({status,headers:new Headers(headers)});
test('429 waits as told then retries; a daily-quota wait gives up',async()=>{
  const waits=[],queue=[reply(429,{'retry-after':'2'}),reply(200,{'x-limit-per-second':'5'})];
  const response=await pacedFetch(async()=>queue.shift(),async ms=>waits.push(ms))('https://x.invalid');
  assert.equal(response.status,200);assert.ok(waits.includes(2000));
  await assert.rejects(pacedFetch(async()=>reply(429,{'retry-after':'3600'}),async()=>{})('https://x.invalid'),/rate limit/);
});
test('listings printed on the same blank share one pile per color and size',()=>{
  const product=(id,color,size)=>({product_id:id,property_values:[{property_name:'Primary color',values:[color]},{property_name:'Size',values:[size]}]});
  const listings=[{listingId:'1',inventory:{products:[product(11,'Black','M'),product(12,'Black','L')]}},{listingId:'2',inventory:{products:[product(21,'Black','M')]}}];
  let n=0;
  const key=()=>'g'+(++n);
  const draft=groupListings({pools:[],mappings:[]},listings,{brand:'',garment:'Tee'},key);
  assert.equal(draft.pools.length,2);assert.equal(draft.mappings.length,3);
  assert.equal(draft.mappings[0].pool,draft.mappings[2].pool);
  assert.equal(groupListings(draft,listings,{brand:'',garment:'Hoodie'},key).mappings.length,3);
});
test('a refused request carries the reason Etsy gave',async()=>{
  const secret='s'.repeat(32);
  const env={ETSY_KEYSTRING:'k',ETSY_SHARED_SECRET:'s',ETSY_SHOP_ID:'7',ETSY_TOKEN_ENCRYPTION_KEY:secret};
  const token=tokenCipher(secret).seal({access_token:'a',expiresAt:Date.now()+3600000});
  const client=etsyClient(env,{read:async()=>({data:{token}})},async()=>new Response('{"error":"quantity is invalid"}',{status:400}));
  await assert.rejects(client.inventory('1'),/status 400: quantity is invalid/);
});
