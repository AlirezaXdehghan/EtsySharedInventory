import {app,h,icon,skeleton,api,button,openSheet,refresh,sendWaiting} from './core.js';
import {entry} from './stock.js';

const listingLink=id=>h('a',{href:'https://www.etsy.com/listing/'+id,target:'_blank',rel:'noreferrer'},'Listing '+id);

async function preview(){
  const rows=[];
  for(let offset=0;offset!==null;){
    const page=await api('preview',{offset});
    rows.push(...page.plan);offset=page.next;
  }
  const different=rows.filter(r=>r.error||r.changes.length);
  openSheet('What a sync would change',
    h('p',{className:'muted'},different.length?'Nothing has been sent to Etsy.':'Etsy already matches your stock.'),
    h('ul',{className:'list'},different.map(r=>h('li',{},h('span',{},listingLink(r.listing),
      r.error?h('small',{className:'down'},r.error):r.changes.map(c=>h('small',{},(c.variant||'Single variant')+': '+c.from+' → '+c.to)))))));
}
async function sync(all){
  if(all)await api('sync',{confirm:true,all});
  const done=await sendWaiting();
  await refresh();
  return done?'Etsy is up to date.':'Some updates are still waiting, see the errors here.';
}
export function activityView(){
  const {issues,outbox,live,approved}=app.status;
  const waiting=Object.entries(outbox),review=Object.entries(issues),failed=waiting.filter(([,j])=>j.error);
  const history=h('ul',{className:'list','aria-busy':'true','aria-label':'Loading stock history'},[1,2,3].map(()=>h('li',{},skeleton('line'))));
  const loaded=()=>{history.removeAttribute('aria-busy');history.removeAttribute('aria-label')};
  api('history').then(
    list=>{loaded();history.replaceChildren(...(list.length?list.map(entry):[h('li',{className:'muted'},'Counts, deliveries and orders will appear here.')]))},
    error=>{loaded();history.replaceChildren(h('li',{},error.message))});
  return [
    h('div',{className:'title'},h('h1',{},'Activity')),
    review.length>0&&h('section',{className:'card'},h('header',{},h('h2',{},icon('warning'),'Needs you')),
      h('ul',{className:'list'},review.map(([key,issue])=>h('li',{},
        h('span',{},issue.reason,h('small',{},'Order '+key.replace(/^(cancel|sync):/,''))),
        button('Done',async()=>{await api('dismiss',{key});await refresh()},{glyph:'check'}))))),
    h('section',{className:'card'},
      h('header',{},h('h2',{},icon('sync'),'Etsy sync'),h('span',{className:'muted'},waiting.length+' waiting')),
      !live&&h('p',{className:'muted'},'Practice mode: you can preview, and nothing is sent. Set ETSY_LIVE_WRITES to true in Vercel to go live.'),
      failed.length>0&&h('ul',{className:'list'},failed.map(([id,j])=>h('li',{},h('span',{},listingLink(id),h('small',{className:'down'},j.error))))),
      h('div',{className:'row'},
        button('Preview',preview,{glyph:'visibility',disabled:!approved}),
        live&&button('Send waiting',()=>sync(false),{kind:'primary',glyph:'sync',disabled:!waiting.length}),
        live&&button('Resend everything',()=>confirm('Overwrite the quantity of every tracked Etsy variation?')?sync(true):''))),
    h('section',{className:'card'},h('header',{},h('h2',{},icon('history'),'Stock history')),history)];
}
