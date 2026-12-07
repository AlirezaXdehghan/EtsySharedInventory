import {readFileSync} from 'node:fs';

// An explicit list: a request path never reaches the filesystem.
const types={'/':['index.html','text/html'],'/app.css':['app.css','text/css'],'/app.js':['app.js','text/javascript'],
  '/core.js':['core.js','text/javascript'],'/stock.js':['stock.js','text/javascript'],'/listings.js':['listings.js','text/javascript'],
  '/activity.js':['activity.js','text/javascript'],'/grouping.js':['grouping.js','text/javascript']};
export function asset(path){
  if(!Object.hasOwn(types,path))return null;
  const [name,type]=types[path];
  return {body:readFileSync(new URL('./ui/'+name,import.meta.url)),type:type+'; charset=utf-8'};
}
