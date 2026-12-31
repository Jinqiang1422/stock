import {execFileSync} from 'node:child_process';
import {mkdtemp,rename,rmdir,unlink,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// Use Windows' built-in bsdtar. Include only the function and its imports.
const root=fileURLToPath(new URL('../',import.meta.url));
const files=[
  'src/storage.mjs','src/fundamentals.mjs','src/rules.mjs','src/snapshots.mjs',
  'cloud/index.mjs','cloud/watch.mjs','src/calendar.mjs','src/ledger.mjs','src/holding-journal.mjs','src/signals.mjs',
  'src/runtime.mjs','src/market-data.mjs','src/market.mjs','src/flow.mjs','src/history.mjs','src/risk.mjs','src/research.mjs','src/strategy.mjs','src/policy.mjs','src/model.mjs','src/monitor.mjs','src/notify.mjs'
];
const temp=await mkdtemp(join(root,'cloud','.package-'));
const entry=join(temp,'index.mjs'),archive=join(temp,'stock-feishu.zip');
const output=join(root,'cloud','stock-feishu.zip');
try {
  // Preserve the existing FC handler name (index.handler).
  await writeFile(entry,"export {handler} from './cloud/index.mjs';\n");
  execFileSync('tar.exe',['-a','-cf',archive,...files,'-C',temp,'index.mjs'],
    {cwd:root,windowsHide:true,stdio:'inherit'});
  await rename(archive,output);
  console.log(output);
} finally {
  await unlink(entry).catch(()=>{});
  await unlink(archive).catch(()=>{});
  await rmdir(temp);
}
