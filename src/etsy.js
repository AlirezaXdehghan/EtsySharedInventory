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
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Starts are spaced by the allowance Etsy reports in x-limit-per-second, so no rate is guessed here.
// Per instance only: two warm functions can still collide, which the 429 retry absorbs.
export function pacedFetch(fetcher,wait=sleep){
  let turn=Promise.resolve(),gap=0;
  return async(url,options)=>{
    for(let attempt=0;;attempt++){
      const mine=turn;turn=mine.then(()=>wait(gap));await mine;
      const response=await fetcher(url,{...options,signal:AbortSignal.timeout(10000)});
      const limit=Number(response.headers?.get('x-limit-per-second'));
      if(limit>0)gap=Math.ceil(1000/limit);
      if(response.status!==429)return response;
      const seconds=Number(response.headers?.get('retry-after'))||attempt+1;
      // A long retry-after is the daily quota; a 60 s function cannot outwait it.
      if(attempt===3||seconds>10)throw Error('Etsy rate limit reached; try again later');
      await wait(seconds*1000);
    }
  };
}
export function etsyClient(env,repo,fetcher=fetch){
  const paced=pacedFetch(fetcher);
  const configured=()=>{if(!env.ETSY_KEYSTRING||!env.ETSY_SHARED_SECRET||!/^\d+$/.test(env.ETSY_SHOP_ID??'')) throw Error('Configure Etsy credentials')};
  const exchange=async params=>{
    configured();
    const response=await fetcher(tokenUrl,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({...params,client_id:env.ETSY_KEYSTRING}),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw Error('Etsy token exchange failed');
    const token=await response.json();
    if(!token.access_token||!token.refresh_token||!token.expires_in)throw Error('Invalid token response');
    const value={...token,expiresAt:Date.now()+token.expires_in*1000};
    const encrypted=tokenCipher(env.ETSY_TOKEN_ENCRYPTION_KEY).seal(value);
    await repo.mutate(data=>{data.token=encrypted},{});
    cached=value;
    return value;
  };
  // One database read per instance, not per Etsy call; concurrent callers share one refresh.
  let cached,loading;
  const fresh=token=>token?.expiresAt>Date.now()+60000;
  const getToken=async()=>{
    if(fresh(cached))return cached;
    loading??=loadToken().finally(()=>{loading=undefined});
    return loading;
  };
  const loadToken=async()=>{
    const {data}=await repo.read({});
    if(!data.token) throw Error('Connect Etsy first');
    const token=tokenCipher(env.ETSY_TOKEN_ENCRYPTION_KEY).open(data.token);
    return fresh(token)?(cached=token):exchange({grant_type:'refresh_token',refresh_token:token.refresh_token});
  };
  const request=async(path,method='GET',body)=>{
    const form=body instanceof URLSearchParams;
    configured();const token=await getToken();
    const response=await paced(base+path,{method,headers:{'x-api-key':env.ETSY_KEYSTRING+':'+env.ETSY_SHARED_SECRET,Authorization:'Bearer '+token.access_token,'Content-Type':form?'application/x-www-form-urlencoded':'application/json'},...(body?{body:form?body:JSON.stringify(body)}:{}),redirect:'error'});
    if(!response.ok){
      // Etsy names the rejected field in `error`; a bare status cannot be acted on. Nothing else of the body is kept.
      const reason=(await response.json().catch(()=>null))?.error;
      throw Error('Etsy API status '+response.status+(typeof reason==='string'?': '+reason.slice(0,200):''));
    }
    return response.json();
  };
  const shop='/shops/'+env.ETSY_SHOP_ID;
  const writeShop=async fields=>{
    for(let retried=false;;retried=true){
      try{return await request(shop,'PUT',new URLSearchParams(fields))}
      catch(error){
        if(!/status 403|insufficient_scope/.test(error.message))throw error;
        // Another instance may have reconnected with the permission while this one kept the older login.
        if(retried)throw Error('Etsy refused. Press Reconnect above to let the app edit your shop, then try again');
        cached=undefined;
      }
    }
  };
  return {exchange,request,
    saleMessage:async()=>(await request(shop)).sale_message,
    setSaleMessage:async text=>(await writeShop({sale_message:text})).sale_message,
    // One request carries 100 listings with inventory and images (getListingsByShop `includes`).
    async catalogPage(state,offset){
      const page=await request(shop+'/listings?state='+state+'&limit=100&offset='+offset+'&includes=Inventory,Images');
      if(!Array.isArray(page.results))throw Error('Invalid catalog');
      const listings=[];
      for(const l of page.results){
        const inventory=l.inventory?.products?l.inventory:await request('/listings/'+l.listing_id+'/inventory?legacy=false');
        listings.push({listingId:String(l.listing_id),title:l.title,state:l.state,image:l.images?.[0]?.url_170x135??null,inventory});
      }
      return {listings,next:page.results.length===100?offset+100:null};
    },
    receipt:receipt=>request(shop+'/receipts/'+receipt),
    inventory:listing=>request('/listings/'+listing+'/inventory?legacy=false'),
    update: (listing,body)=>request('/listings/'+listing+'/inventory?legacy=false','PUT',body)
  };
}
