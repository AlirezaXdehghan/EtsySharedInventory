import {createHmac,createHash,timingSafeEqual,randomBytes} from 'node:crypto';
export function equal(a,b){
  if(typeof a!=='string'||typeof b!=='string')return false;
  return timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
}
export function authorized(request,key){
  if(!key||key.length<32)return false;
  const auth=request.headers.get('Authorization')??'';
  if(auth.startsWith('Bearer '))return equal(auth.slice(7),key);
  if(auth.startsWith('Basic ')){
    const value=Buffer.from(auth.slice(6),'base64').toString();
    return equal(value,'admin:'+key);
  }
  return false;
}
export function verifyWebhook(headers,raw,secret,now=Date.now()){
  const eventId=headers.get('webhook-id'),timestamp=headers.get('webhook-timestamp'),signature=headers.get('webhook-signature');
  if(!secret?.startsWith('whsec_')||!eventId||!/^[a-zA-Z0-9_-]{1,150}$/.test(eventId)||!timestamp||!signature||!/^\d+$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>300)return false;
  const key=Buffer.from(secret.slice(6),'base64');
  if(key.length<16)return false;
  const expected=createHmac('sha256',key).update(eventId+'.'+timestamp+'.').update(raw).digest('base64');
  return signature.split(/\s+/).some(v=>equal(v.replace(/^v1,/,''),expected));
}
export function oauthState(){const state=randomBytes(32).toString('base64url');const verifier=randomBytes(48).toString('base64url');return {state,verifier,challenge:createHash('sha256').update(verifier).digest('base64url')}}
