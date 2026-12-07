import {createApp} from '../src/app.js';
import {adapt} from '../src/server.js';
let app;
export default async function handler(req,res){
  try{app??=createApp();await adapt(req,res,await app)}catch{app=undefined;res.writeHead(503,{'Cache-Control':'no-store'});res.end('Service configuration unavailable')}
}
