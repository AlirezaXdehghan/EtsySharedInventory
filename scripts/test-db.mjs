import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const url='file:'+root+'.test-template.db';
rmSync(root+'.test-template.db',{force:true});
const migration=spawnSync(process.execPath,[root+'node_modules/prisma/build/index.js','migrate','deploy','--schema',root+'prisma/sqlite/schema.prisma'],{stdio:'inherit',env:{...process.env,DATABASE_URL:url}});
if(migration.status!==0)process.exit(migration.status??1);
