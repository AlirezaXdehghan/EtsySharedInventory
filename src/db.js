import { PrismaClient as SQLiteClient } from '../generated/sqlite/index.js';
import { PrismaClient as PostgresClient } from '../generated/postgres/index.js';
import { cpSync,mkdtempSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot=fileURLToPath(new URL('../',import.meta.url));
const sqliteSchemaDir=join(packageRoot,'prisma','sqlite');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const indexed=(rows,key,project)=>Object.fromEntries(rows.map(row=>[row[key],project(row)]));
const nullable=value=>value??null;
const integer=value=>value==null?null:BigInt(value);
const retryable=error=>['P2034','P2028','P1008','P2024'].includes(error?.code)||error?.message==='Concurrent update; retry';

export function sqliteDriver(path=':memory:'){
  // SQLite has a real migrated database for every test, not an in-memory mock.
  let directory;
  if(path===':memory:'){
    directory=mkdtempSync(join(tmpdir(),'etsy-prisma-'));
    path=join(directory,'inventory.db');
    cpSync(join(packageRoot,'.test-template.db'),path);
  }
  const url=path.startsWith('file:')?path:'file:'+resolve(path);
  const client=new SQLiteClient({datasourceUrl:url});
  return {client,async close(){await client.$disconnect();if(directory)rmSync(directory,{recursive:true,force:true})}};
}
export function postgresDriver(url){
  if(!url||!/^postgres(?:ql)?:\/\//.test(url))throw Error('Configure PostgreSQL DATABASE_URL');
  const client=new PostgresClient({datasourceUrl:url});
  return {client,close:()=>client.$disconnect()};
}
export function driverFromEnvironment(env){
  const provider=env.DB_DRIVER??'sqlite';
  if(env.VERCEL&&provider!=='postgres')throw Error('Persistent PostgreSQL database required on Vercel');
  if(provider==='postgres')return postgresDriver(env.DATABASE_URL);
  if(provider==='sqlite')return sqliteDriver(env.DATABASE_URL??join(sqliteSchemaDir,'inventory.db'));
  throw Error('Unsupported database provider');
}

// A scope names the only rows wanted beside the state row: {} for none, {issue:key}, {job:listingId}.
// Without one, groups, members, issues and jobs are all loaded. Paid orders and webhook events never are.
async function snapshot(db,scope){
  const one=(table,keyField,key)=>key===undefined?[]:table.findMany({where:{[keyField]:key}});
  const [state,groups,members,issues,jobs]=await Promise.all([
    db.inventoryState.findUniqueOrThrow({where:{id:1}}),
    scope?[]:db.inventoryGroup.findMany(),
    scope?[]:db.inventoryMember.findMany({include:{aliases:true}}),
    scope?one(db.reviewIssue,'key',scope.issue):db.reviewIssue.findMany(),
    scope?one(db.syncJob,'listingId',scope.job):db.syncJob.findMany()
  ]);
  return {version:state.version,data:{
    stockRevision:state.stockRevision,approved:state.approved,
    ...(state.token?{token:state.token}:{}),
    ...(state.oauthState?{oauth:{state:state.oauthState,verifier:state.oauthVerifier,expires:Number(state.oauthExpires)}}:{}),
    ...(state.syncLock?{syncLock:{lock:state.syncLock,started:Number(state.syncStarted)}}:{}),
    ...(state.saleMessage===null?{}:{saleMessage:state.saleMessage}),saleMessageOn:state.saleMessageOn,
    ...(state.saleMessageBefore===null?{}:{saleMessageBefore:state.saleMessageBefore}),
    pools:indexed(groups,'key',({key,...g})=>g),
    mappings:indexed(members,'key',({key,signature,sku,aliases,...m})=>({...m,...(signature===null?{}:{signature}),...(sku===null?{}:{sku}),aliases:aliases.map(a=>a.productId)})),
    issues:indexed(issues,'key',({key,...i})=>i),
    outbox:indexed(jobs,'listingId',({listingId,error,...j})=>({...j,...(error===null?{}:{error})})),
    // Append-only: mutations add to it, history() reads it.
    log:[]
  }};
}
async function paidOrders(db,receiptIds){
  if(!receiptIds.length)return {};
  const orders=await db.paidOrder.findMany({where:{receiptId:{in:receiptIds}},include:{demands:true}});
  return indexed(orders,'receiptId',o=>({eventId:o.eventId,demand:Object.fromEntries(o.demands.map(d=>[d.poolKey,d.quantity]))}));
}
// The ledger grows with every sale, so a mutation sees only the receipts it asks about.
// Every receipt id it reads, writes or deletes is noted here and looked up afterwards.
function notingAsked(orders,asked){
  const note=key=>{if(typeof key==='string')asked.add(key)};
  return new Proxy(orders,{
    has(target,key){note(key);return Reflect.has(target,key)},
    get(target,key){note(key);return Reflect.get(target,key)},
    // Object.hasOwn and assignment both arrive here.
    getOwnPropertyDescriptor(target,key){note(key);return Reflect.getOwnPropertyDescriptor(target,key)},
    deleteProperty(target,key){note(key);return Reflect.deleteProperty(target,key)}
  });
}
const groupRow=(key,g)=>({key,quantity:g.quantity,label:g.label,brand:g.brand??'',garment:g.garment??'',color:g.color??'',size:g.size??'',lowAt:g.lowAt??0});
const memberRow=(key,m)=>({key,listingId:m.listingId??key.split(':')[0],productId:m.productId??key.split(':')[1],pool:m.pool,units:m.units,signature:nullable(m.signature),sku:nullable(m.sku)});
const jobRow=(listingId,j)=>({listingId,revision:j.revision,status:j.status,attempts:j.attempts,error:nullable(j.error)});
async function upsertChanged(table,keyField,before,after,row){
  const added=[],updated=[];
  for(const [key,value] of Object.entries(after)){
    const next=row(key,value);
    if(!Object.hasOwn(before,key))added.push(next);
    else if(!same(row(key,before[key]),next))updated.push(next);
  }
  // Group changes may be large; batched insertions keep transaction round trips small.
  for(let i=0;i<added.length;i+=250)await table.createMany({data:added.slice(i,i+250)});
  for(const value of updated){const {[keyField]:key,...fields}=value;await table.update({where:{[keyField]:key},data:fields})}
}
async function removeMissing(table,keyField,before,after){
  const removed=Object.keys(before).filter(key=>!Object.hasOwn(after,key));
  for(let i=0;i<removed.length;i+=250)await table.deleteMany({where:{[keyField]:{in:removed.slice(i,i+250)}}});
}
async function persist(db,previous,next,version){
  const lock=await db.inventoryState.updateMany({where:{id:1,version},data:{
    version:{increment:1},stockRevision:next.stockRevision,approved:next.approved,token:nullable(next.token),
    oauthState:nullable(next.oauth?.state),oauthVerifier:nullable(next.oauth?.verifier),oauthExpires:integer(next.oauth?.expires),
    syncLock:nullable(next.syncLock?.lock),syncStarted:integer(next.syncLock?.started),
    saleMessage:nullable(next.saleMessage),saleMessageOn:!!next.saleMessageOn,saleMessageBefore:nullable(next.saleMessageBefore)
  }});
  if(lock.count!==1)throw Error('Concurrent update; retry');
  // Parents first; members removed before obsolete groups. Historical order demands are immutable.
  await upsertChanged(db.inventoryGroup,'key',previous.pools,next.pools,groupRow);
  await removeMissing(db.inventoryMember,'key',previous.mappings,next.mappings);
  await upsertChanged(db.inventoryMember,'key',previous.mappings,next.mappings,memberRow);
  const aliases=[];
  for(const [key,m] of Object.entries(next.mappings)){
    const before=new Set(previous.mappings[key]?.aliases??[]),after=new Set(m.aliases??[]);
    const removed=[...before].filter(alias=>!after.has(alias));
    if(removed.length)await db.productAlias.deleteMany({where:{memberKey:key,productId:{in:removed}}});
    for(const alias of after)if(!before.has(alias))aliases.push({memberKey:key,productId:alias});
  }
  for(let i=0;i<aliases.length;i+=250)await db.productAlias.createMany({data:aliases.slice(i,i+250)});
  await removeMissing(db.inventoryGroup,'key',previous.pools,next.pools);
  for(const [receiptId,order] of Object.entries(next.orders)){
    if(Object.hasOwn(previous.orders,receiptId)){
      const existing=previous.orders[receiptId];
      if(existing.eventId!==order.eventId||Object.keys(existing.demand).length!==Object.keys(order.demand).length||Object.entries(existing.demand).some(([k,v])=>order.demand[k]!==v))throw Error('Paid order ledger is immutable');
      continue;
    }
    await db.paidOrder.create({data:{receiptId,eventId:order.eventId,demands:{create:Object.entries(order.demand).map(([poolKey,quantity])=>({poolKey,quantity}))}}});
  }
  if(Object.keys(previous.orders).some(key=>!Object.hasOwn(next.orders,key)))throw Error('Paid order ledger is immutable');
  // A delivery Etsy repeats carries the same event id; the last outcome wins.
  for(const [eventId,event] of Object.entries(next.events))await db.webhookEvent.upsert({where:{eventId},create:{eventId,...event},update:event});
  for(const [table,keyField,before,after,row] of [
    [db.reviewIssue,'key',previous.issues,next.issues,(key,i)=>({key,...i})],
    [db.syncJob,'listingId',previous.outbox,next.outbox,jobRow]
  ]){
    await upsertChanged(table,keyField,before,after,row);
    await removeMissing(table,keyField,before,after);
  }
  if(next.log.length)await db.stockLog.createMany({data:next.log});
}
export async function repository(driver){
  const db=driver.client;
  await db.inventoryState.upsert({where:{id:1},create:{id:1},update:{}});
  const transaction=fn=>db.$transaction(fn,{isolationLevel:'Serializable',maxWait:5000,timeout:25000});
  return {
    // A scoped read is one or two single-row lookups and needs no transaction.
    read:scope=>scope?snapshot(db,scope):transaction(snapshot),
    history:(take=200)=>db.stockLog.findMany({orderBy:{id:'desc'},take}),
    orderCount:()=>db.paidOrder.count(),
    jobCount:()=>db.syncJob.count(),
    async mutate(fn,scope){
      // Domain logic runs against a consistent snapshot. A serializable transaction plus
      // the state version guards cross-instance edits and commits all affected rows together.
      // Every mutation, whatever its scope, rewrites the state row under that version,
      // so two concurrent ones always collide there and the loser runs again.
      for(let attempt=0;attempt<8;attempt++){
        try{return await transaction(async tx=>{
          const {version,data:previous}=await snapshot(tx,scope);
          previous.orders={};previous.events={};
          for(;;){
            const asked=new Set(),data=structuredClone(previous),orders=data.orders;
            data.orders=notingAsked(orders,asked);
            const result=fn(data);
            data.orders=orders;
            const found=await paidOrders(tx,[...asked].filter(receiptId=>!Object.hasOwn(previous.orders,receiptId)));
            // Nothing it asked about was on record, so what it saw was the truth.
            if(!Object.keys(found).length){
              await persist(tx,previous,data,version);
              return result;
            }
            Object.assign(previous.orders,found);
          }
        })}
        catch(error){
          if(!retryable(error)||attempt===7)throw error;
          await new Promise(resolve=>setTimeout(resolve,10*(attempt+1)));
        }
      }
      throw Error('Concurrent update; retry');
    }
  };
}
