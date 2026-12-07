import {createServer} from 'node:http';
import {createApp} from './app.js';
export async function adapt(req,res,app){
  try{
    const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>1000000){res.writeHead(413);res.end();return}chunks.push(chunk)}
    const request=new Request('https://inventory.dehghan.it'+req.url,{method:req.method,headers:req.headers,...(['GET','HEAD'].includes(req.method)?{}:{body:Buffer.concat(chunks)})});
    const response=await app(request);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500,{'Cache-Control':'no-store'});res.end('Server error')}
}
if(import.meta.url===new URL(process.argv[1],'file:').href){
  const app=await createApp();createServer((req,res)=>adapt(req,res,app)).listen(Number(process.env.PORT??3000),()=>console.log('Inventory listening'));
}
