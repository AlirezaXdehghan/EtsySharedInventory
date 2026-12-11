// Copies the self-hosted face (Roboto) and the Material Symbols in use into public/.
import {cpSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const icons=['inventory_2','sell','history','settings','search','add','remove','close','check','warning','error','sync','link','refresh','add_box','chevron_right','visibility','edit','delete','progress_activity'];
mkdirSync(root+'public/icons',{recursive:true});
mkdirSync(root+'public/fonts',{recursive:true});
for(const name of icons)cpSync(root+'node_modules/@material-symbols/svg-400/rounded/'+name+'.svg',root+'public/icons/'+name+'.svg');
for(const weight of [400,500,600,700])cpSync(root+'node_modules/@fontsource/roboto/files/roboto-latin-'+weight+'-normal.woff2',root+'public/fonts/roboto-'+weight+'.woff2');
