import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
export const pathTo=(file)=>resolve(root,file);
export const clock=()=>new Date(Date.now()+8*3600000).toISOString();
