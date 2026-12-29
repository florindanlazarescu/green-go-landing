// Build the CI Worker config from wrangler.example.toml. Cloudflare stays the source of
// truth for the dashboard's variables and domains: the [vars] table and the [[routes]]
// blocks are removed, so with keep_vars = true and no routes a deploy keeps the values
// and custom domains configured in the Cloudflare dashboard. Secrets are never touched.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const dropped=new Set(['[vars]','[[routes]]']);

export function renderConfig(example){
  const lines=example.replaceAll('\r\n','\n').split('\n'),out=[];
  let skip=false;
  for(const line of lines){
    const header=line.trim();
    if(/^\[\[?[^\]]+\]\]?$/.test(header))skip=dropped.has(header);
    if(!skip)out.push(line);
  }
  const config=out.join('\n').replace(/\n{3,}/g,'\n\n');
  for(const required of ['keep_vars = true','workers_dev = false'])
    if(!config.split('\n').includes(required))throw Error('wrangler.example.toml must contain '+required);
  if(/^\s*\[(?:\[routes\]|vars)\]|^\s*routes?\s*=|example\.invalid|^\s*[A-Z_]+\s*=/m.test(config))
    throw Error('The CI config must not set variables or routes');
  return config;
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
  const target=new URL('wrangler.toml',import.meta.url);
  // Never replace a developer's hand-maintained local config.
  if(existsSync(target)&&!process.argv.includes('--force')){
    console.error('cloud/wrangler.toml already exists; pass --force to overwrite it.');
    process.exit(1);
  }
  try{
    writeFileSync(target,renderConfig(readFileSync(new URL('wrangler.example.toml',import.meta.url),'utf8')));
    console.log('Wrote cloud/wrangler.toml without vars or routes');
  }catch(error){
    console.error(error.message);
    process.exit(1);
  }
}
