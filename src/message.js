// Etsy has no endpoint for messaging a buyer. The shop's post-purchase message is the nearest thing an app may
// write: Etsy puts it on the receipt page and in the confirmation email of every order, at a time of its choosing.
export const DEFAULT_MESSAGE='Thank you for your order! If you can, please send us your phone number through Etsy Messages. We will ship your order either way, but we much prefer to give the courier a number to reach you on, as it helps avoid delivery problems.';
// Etsy returns shop text HTML-escaped; written back as it came, the entities would reach buyers.
const entities={quot:'"','#39':"'",'#039':"'",lt:'<',gt:'>',amp:'&'};
const plain=text=>String(text??'').replace(/&(quot|#0?39|lt|gt|amp);/g,(_,name)=>entities[name]).replace(/\r\n/g,'\n').trim();
export const messageSettings=data=>({text:data.saleMessage??DEFAULT_MESSAGE,on:!!data.saleMessageOn});
export async function saveMessage(repo,etsy,live,input){
  const text=typeof input.text==='string'?input.text.replace(/\r\n/g,'\n').trim():'';
  if(!text)throw Error('Write a message first');
  if(text.length>5000)throw Error('Message is too long');
  if(typeof input.on!=='boolean')throw Error('Choose on or off');
  const {data}=await repo.read({});
  const was=messageSettings(data);
  if((input.on||was.on)&&!live)throw Error('Live updates are off. Set ETSY_LIVE_WRITES to true in Vercel first');
  if(input.on&&!was.on){
    // Kept before Etsy is touched, so a failure halfway never loses the shop's own message.
    // Finding our text already there means an earlier attempt got that far: what it kept still stands.
    const current=plain(await etsy.saleMessage());
    if(![was.text,text].includes(current))await repo.mutate(d=>{d.saleMessageBefore=current},{});
  }
  if(input.on&&(!was.on||text!==was.text))await etsy.setSaleMessage(text);
  if(!input.on&&was.on){
    const before=data.saleMessageBefore??'';
    const left=plain(await etsy.setSaleMessage(before));
    if(!before&&left)throw Error('Etsy did not clear the message. Remove it in Shop Manager, under Info & Appearance');
  }
  await repo.mutate(d=>{d.saleMessage=text;d.saleMessageOn=input.on;if(!input.on)delete d.saleMessageBefore},{});
  return {text,on:input.on};
}
