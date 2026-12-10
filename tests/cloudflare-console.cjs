'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const root=require('node:path').resolve(__dirname,'..');

async function test() {
 execFileSync(process.execPath,['scripts/build-cloudflare-console.cjs'],{cwd:root});
 const output=root+'/cloudflare-dist';
 assert(!fs.existsSync(output+'/.env'));
 assert(!fs.existsSync(output+'/backend'));
 assert(!fs.existsSync(output+'/research-data'));
 assert.deepEqual(JSON.parse(fs.readFileSync(output+'/_routes.json')).include,
  ['/api/*','/paper/keltner-h4.json','/admin/*','/rest/*','/_worker.js']);
 const code=fs.readFileSync(output+'/_worker.js','utf8');
 const {default:worker}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
 const env={ASSETS:{fetch(request){return new Response(new URL(request.url).pathname);}}};
 const request=(route,method='GET')=>worker.fetch(new Request('https://unit.test'+route,{method}),env);
 const cases=[
  ['/api/data?op=unknown','GET',400],
  ['/api/data?op=history&symbol=%2Fetc','GET',400],
  ['/api/data?op=stats','POST',405],
  ['/api/data?op=canary','POST',403],
  ['/admin/export','GET',404],
  ['/_worker.js','GET',404],
  ['/rest/v1/mtf_state','GET',404],
  ['/api/crypto-data?path=https%3A%2F%2Fexample.test','GET',400],
 ];
 for(const [route,method,status] of cases) assert.equal((await request(route,method)).status,status,route);
 assert.equal(await (await request('/')).text(),'/');
 assert.equal((await (await request('/api/data?op=health')).json()).backend_provider,'cloudflare-sqlite');
 let requested='';
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async (url,options)=>{
   assert.equal(options.redirect,'manual');
   requested=String(url);
   return Response.json({mode:'SIMULATION',approvedForLive:false,automaticOrders:false,updatedAt:Date.now(),equity:10000});
  };
  assert.equal((await request('/paper/keltner-h4.json?path=untrusted')).status,200);
  assert.equal(requested,'https://raw.githubusercontent.com/augustogjmm/mtf-live-monitor/main/paper/keltner-h4.json');
  globalThis.fetch=async ()=>Response.json({mode:'LIVE',approvedForLive:true,automaticOrders:true});
  assert.equal((await request('/paper/keltner-h4.json')).status,502);
  const quoteSymbols='BTC ETH BNB XRP SOL TRX ZEC DOGE LINK ADA NEAR XLM BCH LTC UNI AVAX SUI HBAR QNT TAO'.split(' ');
  const gateRows=quoteSymbols.map(x=>({currency_pair:x+'_USDT',last:'1.25'}));
  globalThis.fetch=async (u,opts)=>{
   assert.equal(u,'https://api.gateio.ws/api/v4/spot/tickers');
   assert.equal(opts.redirect,'manual');
   return Response.json(gateRows,{headers:{Date:new Date().toUTCString()}});
  };
  const quotes=await request('/api/spot-quotes');
  assert.equal(quotes.status,200);
  const q=await quotes.json();
  assert.equal(q.mode,'quotes_only');
  assert.equal(q.source,'Gate Spot');
  assert.deepEqual(q.quotes.map(x=>x.symbol),quoteSymbols);
  assert.match(fs.readFileSync(output+'/index.html','utf8'),/id="ccGateQuotes"/);
  assert.equal((await request('/api/spot-quotes?origin=other')).status,400);
  assert.equal((await request('/api/spot-quotes','POST')).status,405);
  globalThis.fetch=async()=>Response.json(gateRows,{headers:{Date:new Date(Date.now()-120000).toUTCString()}});
  assert.equal((await request('/api/spot-quotes')).status,502);
  globalThis.fetch=async()=>Response.json(gateRows.slice(1),{headers:{Date:new Date().toUTCString()}});
  assert.equal((await request('/api/spot-quotes')).status,502);
 }finally{globalThis.fetch=original;}
 console.log('PASS: Cloudflare Pages allowlist, read-only API, origin binding, snapshot mode, and public-only build');
}
test().catch(err=>{console.error(err.message);process.exitCode=1;});
