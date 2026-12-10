import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {SQLiteStore} from '../backend/sqlite-store.mjs';
const db = new DatabaseSync(':memory:');
db.exec(fs.readFileSync(new URL('../backend/schema.sql', import.meta.url), 'utf8'));
let snapshotSelects = 0, rowsReturned = 0, snapshotWrites = 0;
const store = new SQLiteStore({exec(q,...b) {
  const rows=db.prepare(q).all(...b);
  if(b.includes('snapshot:regulated_live')){
    if(q.startsWith('SELECT')){snapshotSelects++;rowsReturned+=rows.length;}
    if(/^(INSERT|UPDATE|DELETE)/.test(q))snapshotWrites++;
  }
  return rows;
}},fn=>{
  db.exec('BEGIN');
  try { const ret=fn(); db.exec('COMMIT'); return ret; }
  catch(e) { db.exec('ROLLBACK'); throw e; }
});
const now=Date.now(), symbols = Array.from({length:329}, (_,i)=>'SYM'+i);
const rows = symbols.map((symbol,i)=>({market:'cedear',symbol,price:i+1,t:now,ready:true,important:i}));
store.write('mtf_state',{market:'regulated_live',meta:{snapshot:rows}});
snapshotSelects=rowsReturned=snapshotWrites=0;
let changed=rows.map(({market,symbol},i)=>i===17?{...rows[i],price:99}:{market,symbol});
const out=await store.rpc('mtf_save_regulated_worker_state',{p_state:{market:'regulated_live',meta:{snapshot:changed}},p_replaced:['cedear:SYM17']});
assert.equal(out.error,null);
assert.equal(snapshotSelects,1,'the entire prior split snapshot is loaded only once');
assert.equal(rowsReturned,329);
assert.equal(snapshotWrites,1,'only the changed instrument is written');
const persisted=store.readState('regulated_live').meta.snapshot;
assert.equal(persisted.length,329);
assert.equal(persisted[17].price,99);
assert.equal(persisted[32].important,32);
assert.deepEqual(persisted.map(x=>x.symbol),symbols);
const shrunk=changed.slice(1,8).reverse();
const compact=await store.rpc('mtf_save_regulated_worker_state',{p_state:{market:'regulated_live',meta:{snapshot:shrunk}},p_replaced:[]});
assert.equal(compact.error,null);
assert.deepEqual(store.readState('regulated_live').meta.snapshot.map(x=>x.symbol),shrunk.map(x=>x.symbol));
assert.equal(db.prepare("SELECT count(*) n FROM mtf_records WHERE bucket='snapshot:regulated_live'").get().n,7);
const invalid=await store.rpc('mtf_save_regulated_worker_state',{p_state:{market:'crypto_live',meta:{snapshot:[]}},p_replaced:[]});
assert.match(invalid.error.message,/Invalid regulated/);
assert.equal(store.readState('crypto_live'),null);
console.log('Regulated snapshot: 329 instruments checked once, 1 changed row written; preserved data and order.');
