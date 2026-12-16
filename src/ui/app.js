import {app,h,icon,button,api,render,refresh} from './core.js';
import {stockView} from './stock.js';
import {listingsView} from './listings.js';
import {activityView} from './activity.js';

function messageCard(){
  const {text,on}=app.status.message;
  const field=h('textarea',{value:text,rows:5,maxLength:5000,'aria-label':'Message after purchase'});
  const save=async next=>{
    await api('message',{text:field.value,on:next});
    await refresh();
    return next===on?'Saved.':next?'On. New orders will carry this message.':'Off. New orders no longer carry this message.';
  };
  return h('section',{className:'card'},
    h('header',{},
      h('div',{className:'grow'},h('h2',{},'Message after purchase'),h('small',{},'On the receipt page and in the confirmation email')),
      button(on?'On':'Off',()=>save(!on),{kind:'switch',role:'switch','aria-checked':String(on),'aria-label':'Message after purchase'})),
    field,
    h('div',{className:'actions'},button('Save',()=>save(on),{kind:'primary'})));
}
function settingsView(){
  const s=app.status;
  const row=(ok,label,detail,action)=>h('li',{},
    h('i',{className:'icon '+(ok?'check up':'warning warn'),role:'img','aria-label':ok?'Ready':'Not set'}),
    h('span',{},label,h('small',{},detail)),action);
  return [
    h('div',{className:'title'},h('h1',{},'Settings')),
    h('section',{className:'card'},h('ul',{className:'list'},
      row(s.connected,'Etsy shop',s.connected?'Connected':'Not connected',h('a',{className:'button',href:'/api/oauth/start'},icon('link'),s.connected?'Reconnect':'Connect')),
      row(s.webhooks,'Order notifications',s.webhooks?'Signing secret set: paid orders deduct stock':'Add the Etsy webhook signing secret in Vercel'),
      row(s.live,'Live quantity updates',s.live?'On':'Off. Set ETSY_LIVE_WRITES to true in Vercel after checking the preview'))),
    messageCard()];
}
app.views={stock:stockView,listings:listingsView,activity:activityView,settings:settingsView};
addEventListener('hashchange',render);
refresh().catch(error=>document.getElementById('view').replaceChildren(h('p',{},error.message),h('button',{onclick:()=>location.reload()},'Try again')));
