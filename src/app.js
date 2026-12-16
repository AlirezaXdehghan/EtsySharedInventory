import { driverFromEnvironment,repository } from './db.js';
import { approveMapping,applyReceipt,adjustGroup,receiveStock,setLowAt,editGrouping } from './domain.js';
import { catalogFor } from './catalog.js';
import { asset } from './assets.js';
import { messageSettings,saveMessage } from './message.js';
import { syncService } from './sync.js';
import { etsyClient } from './etsy.js';
import { authorized,verifyWebhook,oauthState,equal } from './security.js';
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' https://i.etsystatic.com; base-uri 'none'; frame-ancestors 'none'"};
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json',...extra}});
const redirect=location=>new Response(null,{status:303,headers:{...headers,Location:location}});
const digits=value=>/^\d+$/.test(String(value));
export async function createApp(env=process.env,options={}){
  if(!env.APP_PRESHARED_KEY||env.APP_PRESHARED_KEY.length<8)throw Error('Configure a 8-character minimum admin key');
  const repo=options.repo??await repository(driverFromEnvironment(env));
  const etsy=options.etsy??etsyClient(env,repo);
  const origin=env.APP_ORIGIN??'https://inventory.dehghan.it';
  const live=env.ETSY_LIVE_WRITES==='true';
  const sync=syncService(repo,etsy,live);
  return async request=>{
    const url=new URL(request.url),path=url.pathname,method=request.method;
    try{
      if(path==='/api/webhooks/etsy'&&method==='POST'){
        const raw=Buffer.from(await request.arrayBuffer());
        if(raw.length>65536||![env.ETSY_WEBHOOK_SECRET,env.ETSY_PAID_WEBHOOK_SECRET,env.ETSY_CANCELED_WEBHOOK_SECRET].some(secret=>verifyWebhook(request.headers,raw,secret)))return json({error:'Invalid webhook'},401);
        const event=JSON.parse(raw.toString()),eventId=request.headers.get('webhook-id');
        const signingSecret=event.event_type==='order.canceled'?(env.ETSY_CANCELED_WEBHOOK_SECRET||env.ETSY_WEBHOOK_SECRET):(env.ETSY_PAID_WEBHOOK_SECRET||env.ETSY_WEBHOOK_SECRET);
        if(!verifyWebhook(request.headers,raw,signingSecret))return json({error:'Invalid webhook'},401);
        if(String(event.shop_id)!==String(env.ETSY_SHOP_ID)||!['order.paid','order.canceled'].includes(event.event_type))return json({error:'Unexpected event'},400);
        const match=/^https:\/\/(?:api|openapi)\.etsy\.com\/v3\/application\/shops\/(\d+)\/receipts\/(\d+)$/.exec(event.resource_url??'');
        if(!match||match[1]!==String(env.ETSY_SHOP_ID))return json({error:'Unexpected receipt URL'},400);
        const receiptId=match[2];
        if(event.event_type==='order.canceled'){
          await repo.mutate(d=>{d.issues['cancel:'+receiptId]={reason:'Cancellation: verify whether stock can be restored',eventId};d.events[eventId]={receiptId,status:'review'}},{issue:'cancel:'+receiptId});
          return json({accepted:true});
        }
        const receipt=await etsy.receipt(receiptId);
        if(String(receipt.receipt_id)!==receiptId||(receipt.shop_id!=null&&String(receipt.shop_id)!==String(env.ETSY_SHOP_ID)))throw Error('Receipt mismatch');
        const result=await repo.mutate(d=>{const r=applyReceipt(d,receipt,eventId);d.events[eventId]={receiptId,status:r.review?'review':'allocated'};return r});
        if(live&&!result.review){
          try{const result=await sync.drain();if(result.pending)return json({error:'Sync pending; retry'},503);await repo.mutate(d=>{delete d.issues['sync:'+receiptId]},{issue:'sync:'+receiptId})}
          catch{await repo.mutate(d=>{d.issues['sync:'+receiptId]={reason:'Sync failed; use dashboard to retry',eventId}},{issue:'sync:'+receiptId});return json({error:'Sync failed; retry'},503)}
        }
        return json({accepted:true,...result});
      }
      // The OAuth callback is independently authenticated by a one-use, expiring state.
      if(path==='/api/oauth/callback'&&method==='GET'){
        const state=url.searchParams.get('state'),code=url.searchParams.get('code');
        if(!state||!code)return json({error:'Invalid OAuth callback'},401);
        const verifier=await repo.mutate(d=>{if(!d.oauth||d.oauth.expires<Date.now()||!equal(state,d.oauth.state))throw Error('Invalid OAuth state');const v=d.oauth.verifier;delete d.oauth;return v},{});
        await etsy.exchange({grant_type:'authorization_code',code,redirect_uri:origin+'/api/oauth/callback',code_verifier:verifier});
        return redirect('/');
      }
      if(!authorized(request,env.APP_PRESHARED_KEY))return json({error:'Authentication required'},401,{'WWW-Authenticate':'Basic realm="Inventory", charset="UTF-8"'});
      if(method==='POST'&&request.headers.get('origin')&&request.headers.get('origin')!==origin)return json({error:'Origin mismatch'},403);
      const file=method==='GET'&&asset(path);
      if(file)return new Response(file.body,{headers:{...headers,'Content-Type':file.type}});
      if(path==='/api/oauth/start'&&method==='GET'){
        if(!env.ETSY_KEYSTRING)throw Error('Configure Etsy credentials');
        const value=oauthState();await repo.mutate(d=>{d.oauth={state:value.state,verifier:value.verifier,expires:Date.now()+600000}},{});
        return redirect('https://www.etsy.com/oauth/connect?'+new URLSearchParams({response_type:'code',redirect_uri:origin+'/api/oauth/callback',scope:'listings_r listings_w transactions_r shops_r shops_w',client_id:env.ETSY_KEYSTRING,state:value.state,code_challenge:value.challenge,code_challenge_method:'S256'}));
      }
      if(path==='/api/status'&&method==='GET'){
        const [{data},orders]=await Promise.all([repo.read(),repo.orderCount()]);
        return json({live,connected:!!data.token,approved:data.approved,pools:data.pools,mappings:data.mappings,issues:data.issues,outbox:data.outbox,revision:data.stockRevision,syncing:!!data.syncLock,orders,message:messageSettings(data),
          webhooks:[env.ETSY_WEBHOOK_SECRET,env.ETSY_PAID_WEBHOOK_SECRET,env.ETSY_CANCELED_WEBHOOK_SECRET].some(Boolean)});
      }
      if(path==='/api/history'&&method==='GET')return json(await repo.history());
      if(path==='/api/catalog'&&method==='GET'){
        const state=url.searchParams.get('state')??'active',offset=url.searchParams.get('offset')??'0';
        if(!['active','sold_out'].includes(state)||!digits(offset))throw Error('Invalid catalog page');
        return json(await etsy.catalogPage(state,Number(offset)));
      }
      if(method==='POST'){
        if(!request.headers.get('content-type')?.startsWith('application/json'))return json({error:'JSON required'},415);
        const raw=await request.text();if(raw.length>1000000)return json({error:'Payload too large'},413);
        const input=JSON.parse(raw);
        if(path==='/api/mapping'){
          if(input.confirm!==true)throw Error('Explicit approval required');
          const {data}=await repo.read();
          if(data.approved&&!Number.isSafeInteger(input.revision))throw Error('Refresh before editing existing groups');
          const catalog=await catalogFor(etsy,data,input.mappings);
          await repo.mutate(d=>approveMapping(d,input,catalog));
          return json({approved:true});
        }
        if(path==='/api/stock'){
          if(!Number.isSafeInteger(input.revision))throw Error('Refresh before editing stock');
          await repo.mutate(d=>adjustGroup(d,input));
          return json({updated:true});
        }
        if(path==='/api/preview')return json(await sync.preview({offset:Number.isSafeInteger(input.offset)?input.offset:0}));
        if(path==='/api/receive'){
          await repo.mutate(d=>receiveStock(d,input));
          return json({updated:true});
        }
        if(path==='/api/group'){
          await repo.mutate(d=>editGrouping(d,input));
          return json({updated:true});
        }
        if(path==='/api/threshold'){await repo.mutate(d=>setLowAt(d,input));return json({updated:true})}
        if(path==='/api/message')return json(await saveMessage(repo,etsy,live,input));
        if(path==='/api/dismiss'){await repo.mutate(d=>{delete d.issues[String(input.key)]},{issue:String(input.key)});return json({updated:true})}
        if(path==='/api/sync'){if(input.confirm!==true)throw Error('Confirmation required');return json(await sync.drain({all:input.all===true,only:Array.isArray(input.listings)?input.listings.map(String):null}))}
      }
      return json({error:'Not found'},404);
    }catch(error){
      // Errors intentionally omit upstream response bodies and credentials.
      const safeMessage=error?.name?.startsWith('Prisma')?'Database request failed; retry or check configuration':(error.message??'Unknown error');
      console.error('Request failed:',path,safeMessage);
      return json({error:'Request failed: '+safeMessage},path==='/api/webhooks/etsy'?503:400);
    }
  };
}
