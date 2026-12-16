import test from 'node:test';
import assert from 'node:assert/strict';
import {sqliteDriver,repository} from '../src/db.js';
import {createApp} from '../src/app.js';
import {etsyClient,tokenCipher} from '../src/etsy.js';
import {DEFAULT_MESSAGE} from '../src/message.js';
const key='x'.repeat(32);
async function fixture(live='true',current='Ciao &amp; grazie, it&#39;s packed!'){
  const driver=sqliteDriver(),repo=await repository(driver);
  const shop={message:current,writes:[],fail:false};
  const etsy={saleMessage:async()=>shop.message,setSaleMessage:async text=>{if(shop.fail)throw Error('Etsy down');shop.writes.push(text);return shop.message=text}};
  const app=await createApp({APP_PRESHARED_KEY:key,ETSY_SHOP_ID:'7',ETSY_LIVE_WRITES:live},{repo,etsy});
  const call=async(path,body)=>{
    const response=await app(new Request('https://inventory.dehghan.it/api/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})}));
    return {status:response.status,body:await response.json()};
  };
  return {driver,shop,call,message:async()=>(await call('status')).body.message};
}
test('the message starts off with a default text, and saving it while off leaves Etsy alone',async()=>{
  const {driver,shop,call,message}=await fixture('false');
  assert.deepEqual(await message(),{text:DEFAULT_MESSAGE,on:false});
  assert.equal((await call('message',{text:' Hello & thanks &amp; ',on:false})).status,200);
  assert.deepEqual(await message(),{text:'Hello & thanks &amp;',on:false});
  assert.equal((await call('message',{text:'Hello',on:true})).status,400);
  assert.equal((await call('message',{text:'  ',on:false})).status,400);
  assert.deepEqual(shop.writes,[]);
  await driver.close();
});
test('on sends the text, an edit follows, and off puts the earlier message back unescaped',async()=>{
  const {driver,shop,call,message}=await fixture();
  for(const [text,on] of [['One',true],['One',true],['Two',true],['Three',false]])assert.equal((await call('message',{text,on})).status,200);
  assert.deepEqual(shop.writes,['One','Two',"Ciao & grazie, it's packed!"]);
  assert.deepEqual(await message(),{text:'Three',on:false});
  await driver.close();
});
test('a failed write leaves the switch where it was and keeps the earlier message',async()=>{
  const {driver,shop,call,message}=await fixture();
  shop.fail=true;
  assert.equal((await call('message',{text:'One',on:true})).status,400);
  assert.equal((await message()).on,false);
  // Etsy took the text although the answer was lost.
  shop.fail=false;shop.message='One';
  await call('message',{text:'One',on:true});
  shop.fail=true;
  assert.equal((await call('message',{text:'One',on:false})).status,400);
  assert.equal((await message()).on,true);
  shop.fail=false;
  await call('message',{text:'One',on:false});
  assert.equal(shop.message,"Ciao & grazie, it's packed!");
  await driver.close();
});
test('the shop is written as a form, and a login without the permission asks to reconnect',async()=>{
  const env={ETSY_KEYSTRING:'k',ETSY_SHARED_SECRET:'s',ETSY_SHOP_ID:'7',ETSY_TOKEN_ENCRYPTION_KEY:key};
  const token=name=>tokenCipher(key).seal({access_token:name,expiresAt:Date.now()+3600000});
  let stored=token('old');const sent=[];
  const client=etsyClient(env,{read:async()=>({data:{token:stored}})},async(url,options)=>{
    sent.push([url,options.method,options.headers['Content-Type'],String(options.body)]);
    return options.headers.Authorization==='Bearer new'?new Response('{"sale_message":"a b"}'):new Response('{"error":"insufficient_scope"}',{status:403});
  });
  await assert.rejects(client.setSaleMessage('a b'),/Reconnect/);
  stored=token('new');
  assert.equal(await client.setSaleMessage('a b'),'a b');
  assert.deepEqual(sent.at(-1),['https://api.etsy.com/v3/application/shops/7','PUT','application/x-www-form-urlencoded','sale_message=a+b']);
});
