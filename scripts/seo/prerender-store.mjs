import {createRequire} from 'node:module';
import {createHash} from 'node:crypto';
import {mkdir, realpath, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';

const [outputArg, ...selected] = process.argv.slice(2);
if (!outputArg) throw new Error('Usage: node prerender-store.mjs NEW_OUTPUT_DIRECTORY [URL_PATH ...]');
const base = new URL(process.env.STORE_SEO_ORIGIN || 'http://127.0.0.1:54308');
if (base.origin !== base.href.slice(0,-1) || base.hostname !== '127.0.0.1' || base.protocol !== 'http:') throw new Error('Prerender must run against a loopback stage');
const tools = process.env.STORE_SEO_PPTR_ROOT;
if (!tools || !process.env.CHROME_PATH) throw new Error('Set STORE_SEO_PPTR_ROOT and CHROME_PATH');
const {launch} = createRequire(resolve(tools,'package.json'))('puppeteer-core');
const expectedHash = process.env.STORE_SEO_HTML_SHA256;
if (!/^[a-f0-9]{64}$/.test(expectedHash || '')) throw new Error('Pin the exact storefront HTML using STORE_SEO_HTML_SHA256');
const sha = data => createHash('sha256').update(data).digest('hex');
const readLocal = async path => {
  const r = await fetch(new URL(path,base),{redirect:'error', signal:AbortSignal.timeout(12000)});
  if (!r.ok) throw new Error(`Stage ${r.status}: ${path}`);
  return r;
};
const [html,catalogBody,contentBody] = await Promise.all(['/', '/store/catalog.json', '/store/content.json'].map(path=>readLocal(path).then(r=>r.text())));
if (sha(html)!==expectedHash) throw new Error('Stage HTML differs from the approved SPA');
const catalog=JSON.parse(catalogBody);
const dataSHA256=sha(catalogBody+'\0'+contentBody);
const slug=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const legal=['privacy','consent','cookie','terms','offer','marketing','requisites'];
const routes = new Map([['/',{type:'home',selector:'#stage[data-ready] h1'}],['/catalog',{type:'catalog',selector:'.catalog-page h1'}],['/about',{type:'about',selector:'.about-page h1'}]]);
function add(path, route) {
  if (routes.has(path)) throw new Error('Duplicate prerender route: '+path);
  routes.set(path, route);
}
for (const row of catalog.categories) {
  if (!slug.test(row.id)) throw new Error('Invalid category URL');
  add(`/catalog/${row.id}`,{type:'catalog',selector:'.catalog-page h1',heading:row.name});
}
for (const row of catalog.items) {
  if (!slug.test(row.id) || !routes.has(`/catalog/${row.category}`)) throw new Error('Invalid model URL');
  add(`/catalog/${row.category}/${row.id}`,{type:'product',selector:'.product-page h1',heading:row.name});
}
for (const doc of legal) add(`/legal/${doc}`,{type:'legal',selector:'.legal-page h1'});
const paths = selected.length ? [...new Set(selected)] : [...routes.keys()];
if (paths.some(path=>!routes.has(path))) throw new Error('Requested path is not in the public Stage A route list');
const output = resolve(outputArg);
const parent = await realpath(dirname(output));
if (dirname(output) !== parent) throw new Error('Use a real output parent, not a symbolic link');
await mkdir(output,{recursive:false});
const browser = await launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--enable-webgl','--enable-unsafe-swiftshader','--disable-gpu-rasterization']});
const results = {};
let offset=0;

async function capture(path) {
  const config=routes.get(path);
  const context=await browser.createBrowserContext();
  try {
    const page=await context.newPage();
    await page.setViewport({width:1440,height:900,deviceScaleFactor:1});
    await page.setBypassServiceWorker(true);
    const response=await page.goto(new URL(path,base).href,{waitUntil:'domcontentloaded',timeout:45_000});
    if (response?.status()!==200 || new URL(page.url()).pathname!==path || sha(await response.text())!==expectedHash) throw new Error(`Did not receive the approved SPA at ${path}`);
    await page.waitForSelector('#root:not([inert]) '+config.selector,{visible:true,timeout:45_000});
    if (config.type==='catalog' || config.type==='product') {
      await page.waitForSelector(config.type==='catalog'?'.catalog-page .product-card':'.product-page .product-main-photo',{timeout:25_000});
    }
    await page.waitForFunction(()=>document.fonts.status==='loaded',{timeout:15_000});
    if (config.type==='home') {
      await page.waitForFunction(()=>document.querySelector('.machine-hero-line')?.style.transform==='',{timeout:10000});
    }
    const snapshot=await page.evaluate(async ({selector,heading,type})=>{
      await document.fonts.ready;
      const target=document.querySelector(selector);
      const clean=value=>value.replace(/\s+/g,' ').trim();
      const actual=clean(target?.textContent||'');
      if (!actual || (heading && type==='product' && actual!==clean(heading)) || (heading && type==='catalog' && !actual.startsWith(clean(heading)))) throw new Error('Unexpected route heading');
      const root=document.getElementById('root');
      if (root.inert || root.querySelector('.customer-screen') || document.querySelector('#prime-loader:not([hidden])')) throw new Error('Private or unready storefront state');
      const dom=document.documentElement.cloneNode(true);
      // Do not promote browser extension/service-worker state into a public snapshot.
      dom.removeAttribute('data-motion');
      return {html:'<!doctype html>\n'+dom.outerHTML,heading:actual,scene:document.querySelector('#stage')?.getAttribute('data-ready')||null};
    },config);
    // The exact user SPA is retained, not rebuilt or rewritten; robots without JS still get the rendered DOM.
    const file=path==='/'?'home.html':path.slice(1)+'/index.html';
    await mkdir(dirname(resolve(output,file)),{recursive:true});
    await writeFile(resolve(output,file),snapshot.html,{flag:'wx'});
    results[path]={file,sha256:sha(snapshot.html),heading:snapshot.heading,scene:snapshot.scene};
    console.log(path,snapshot.heading);
  } finally { await context.close(); }
}

try {
  const workers=Math.min(3,paths.length);
  const attempts=await Promise.allSettled(Array.from({length:workers},async()=>{
    while (offset<paths.length) await capture(paths[offset++]);
  }));
  const failed=attempts.find(x=>x.status==='rejected');
  if (failed) throw failed.reason;
  const [finalHTML,finalCatalog,finalContent]=await Promise.all(['/', '/store/catalog.json', '/store/content.json'].map(path=>readLocal(path).then(r=>r.text())));
  if (Object.keys(results).length!==paths.length || sha(finalHTML)!==expectedHash || sha(finalCatalog+'\0'+finalContent)!==dataSHA256) throw new Error('Incomplete snapshot set or changed public stage');
  const manifest={version:1,spaSHA256:expectedHash,dataSHA256,routes:Object.fromEntries(paths.map(p=>[p,results[p]]))};
  await writeFile(resolve(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  console.log(`Verified ${paths.length} of ${routes.size} public routes.`);
} finally { await browser.close(); }
