import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fetchGateSpot} from '../backend/gate-spot.mjs';
import {SQLiteStore} from '../backend/sqlite-store.mjs';
execFileSync(process.execPath,['scripts/build-cloudflare.cjs'],{stdio:'pipe'});
const {createEngine}=await import('../artifacts/cloudflare/crypto.mjs');
const db=new DatabaseSync(':memory:');
db.exec(fs.readFileSync('backend/schema.sql','utf8'));
const store=new SQLiteStore({exec:(q,...v)=>db.prepare(q).all(...v)});
const baseline={market:'crypto',symbol:'BTC',timeframe:'1h',state:{provider:'binance',sentinel:'leave this intact'}};
assert.equal((await store.from('mtf_analyzer_state').upsert(baseline)).error,null);
store.write('mtf_state',{market:'crypto_live',meta:{snapshot:[{symbol:'BTC',price:1}]}});
const readReal=process.argv.includes('--live');
const now=Date.now();
let calls=0, quoteSymbol='BTC';
const pending=new Set();
const fetchData=(input,opts={})=>{
 const u=new URL(input);
 if(u.pathname.endsWith('/ticker/price'))u.searchParams.set('symbols',JSON.stringify([quoteSymbol+'USDT']));
 calls++;pending.add(u.pathname);
 return fetchGateSpot(u,{signal:opts.signal, ...(readReal?{}:{fetch:fakeGate,clock:()=>now})});
};
async function fakeGate(url){
 const u=new URL(url);
 assert.equal(u.hostname,'api.gateio.ws');
 if(u.pathname.endsWith('/tickers'))return Response.json([{currency_pair:quoteSymbol+'_USDT',last:'52200'}]);
 const frame={'1h':3600000,'4h':14400000,'1d':86400000,'15m':900000}[u.searchParams.get('interval')], size=Number(u.searchParams.get('limit')), t=Math.floor(now/frame)*frame;
 assert.ok(frame&&size);
 return Response.json(Array.from({length:size},(_,i)=>{
   const open=i+1===size, price=55e3+(i%25)*71;
   return [String((t-frame*(size-i-1))/1000),'1',String(price),String(price+1e3),String(price-1e3),String(price+1),String(i%37+1),String(!open)];
 }));
}
const engine=createEngine(store,{fetch:fetchData,variables:{MTF_CRYPTO_SHADOW:'gate-spot'}});
const symbolList=readReal?['BTC','QNT']:['BTC'];
const snapshots=[];
for(const symbol of symbolList){
 const snapshot=await engine.snapshotOne(symbol);
 assert.ok(snapshot.historyProcessed>=210);
 assert.ok(Number(snapshot.price)>0,'a price is available even if a 3x3 ladder is not yet present');
 if(snapshot.lastClosed1h)assert.ok(Date.now()-snapshot.lastClosed1h.closeTime < 7200000);
 snapshots.push(snapshot);
 console.log(symbol,snapshot.ready,snapshot.reason,snapshot.historyProcessed);
}
store.write('mtf_state',{market:'crypto_gate_structure',meta:{snapshot:snapshots}});
if(!readReal){
 // When all structure fixtures lack a 3x3 ladder, live still records no analysis
 // and a requested trade run must remain explicitly baseline.
 const runtime=await engine.live(true);
 assert.equal(runtime.created,0);
 assert.equal(runtime.baseline,true);
 assert.equal(store.readState('crypto_gate_live').meta.signal_mode,'read_only');
}
const legacy=(await store.from('mtf_analyzer_state').select('*').eq('market','crypto').maybeSingle()).data;
assert.deepEqual(legacy.state,baseline.state);
assert.equal(store.readState('crypto_live').meta.snapshot[0].price,1);
assert.equal(db.prepare("SELECT count(*) AS n FROM mtf_records WHERE bucket IN ('mtf_signals','mtf_alert_events','mtf_alert_delivery_ledger')").get().n,0);
assert.equal((await store.from('mtf_analyzer_state').select('*').eq('market','crypto_gate_spot')).data.length,symbolList.length);
assert.ok(calls<=3*symbolList.length+1);
console.log('Gate shadow: provider-separated detector, legacy preservation, read-only engine, bounded calls.');
