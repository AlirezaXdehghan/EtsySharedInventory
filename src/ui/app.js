import {app,h,icon,render,refresh} from './core.js';
import {stockView} from './stock.js';
import {listingsView} from './listings.js';
import {activityView} from './activity.js';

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
      row(s.live,'Live quantity updates',s.live?'On':'Off. Set ETSY_LIVE_WRITES to true in Vercel after checking the preview')))];
}
app.views={stock:stockView,listings:listingsView,activity:activityView,settings:settingsView};
addEventListener('hashchange',render);
refresh().catch(error=>document.getElementById('view').replaceChildren(h('p',{},error.message),h('button',{onclick:()=>location.reload()},'Try again')));
