import { createCipheriv,createDecipheriv,randomBytes,createHash } from 'node:crypto';
const base='https://api.etsy.com/v3/application';
const tokenUrl='https://api.etsy.com/v3/public/oauth/token';
export function tokenCipher(secret){
  if(!secret||secret.length<32) throw Error('Configure token encryption key');
  const key=createHash('sha256').update(secret).digest();
  return {
    seal(value){const iv=randomBytes(12);const cipher=createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,cipher.update(JSON.stringify(value)),cipher.final(),cipher.getAuthTag()]).toString('base64url')},
    open(value){const bytes=Buffer.from(value,'base64url');const decipher=createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));decipher.setAuthTag(bytes.subarray(-16));return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(12,-16)),decipher.final()]).toString())}
  };
}
export function etsyClient(env,repo,fetcher=fetch){
  const configured=()=>{if(!env.ETSY_KEYSTRING||!env.ETSY_SHARED_SECRET||!/^\d+$/.test(env.ETSY_SHOP_ID??'')) throw Error('Configure Etsy credentials')};
  const exchange=async params=>{
    configured();
    const response=await fetcher(tokenUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...params,client_id:env.ETSY_KEYSTRING}),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('Etsy token exchange failed');
    const token=await response.json();
    if(!token.access_token||!token.refresh_token||!token.expires_in)throw Error('Invalid token response');
    const value={...token,expiresAt:Date.now()+token.expires_in*1000};
    const encrypted=tokenCipher(env.ETSY_TOKEN_ENCRYPTION_KEY).seal(value);
    await repo.mutate(data=>{data.token=encrypted});
    return value;
  };
  const getToken=async()=>{
    const {data}=await repo.read();
    if(!data.token) throw Error('Connect Etsy first');
    const token=tokenCipher(env.ETSY_TOKEN_ENCRYPTION_KEY).open(data.token);
    return token.expiresAt>Date.now()+60000?token:exchange({grant_type:'refresh_token',refresh_token:token.refresh_token});
  };
  const request=async(path,method='GET',body)=>{
    configured();const token=await getToken();
    const response=await fetcher(base+path,{method,headers:{'x-api-key':env.ETSY_KEYSTRING+':'+env.ETSY_SHARED_SECRET,Authorization:'Bearer '+token.access_token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('Etsy API status '+response.status);
    return response.json();
  };
  const shop='/shops/'+env.ETSY_SHOP_ID;
  return {exchange,request,
    async catalog(){
      const listings=[];
      for(const state of ['active','sold_out'])for(let offset=0;offset<10000;offset+=100){
        const page=await request(shop+'/listings?state='+state+'&limit=100&offset='+offset);
        if(!Array.isArray(page.results))throw Error('Invalid catalog');
        listings.push(...page.results);
        if(page.results.length<100)break;
      }
      const results=[];
      // Limit parallel inventory reads to avoid a burst of dozens of calls and OAuth refresh races.
      for(let i=0;i<listings.length;i+=6)results.push(...await Promise.all(listings.slice(i,i+6).map(async l=>({listingId:l.listing_id,title:l.title,state:l.state,inventory:await request('/listings/'+l.listing_id+'/inventory?legacy=false')}))));
      return results;
    },
    receipt:receipt=>request(shop+'/receipts/'+receipt),
    inventory:listing=>request('/listings/'+listing+'/inventory?legacy=false'),
    update: (listing,body)=>request('/listings/'+listing+'/inventory?legacy=false','PUT',body)
  };
}
