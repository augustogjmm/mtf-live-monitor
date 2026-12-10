// Gate Spot public data. No Binance fallback and no storage or trading calls.
const BASE = 'https://api.gateio.ws/api/v4/spot/';
const FRAME = Object.freeze({'1m':60e3,'15m':900e3,'1h':3600e3,'4h':14400e3,'1d':86400e3});
const ALLOWED_HOST = new Set(['api.binance.com','data-api.binance.vision']);
const MAX_ROWS = 1000, MAX_PAIRS = 50;
const fail = message => { throw new Error('Gate Spot: '+message); };
const pair = symbol => {
  if (typeof symbol !== 'string' || !/^[A-Z0-9]{1,20}USDT$/.test(symbol)) fail('expected exact USDT spot symbol');
  return symbol.slice(0,-4)+'_USDT';
};
function uint(value,max,label) {
  if (typeof value!=='string'||!/^[0-9]+$/.test(value)) fail('invalid '+label);
  const result=Number(value);
  if (!Number.isSafeInteger(result)||result<1||result>max) fail('invalid '+label);
  return result;
}
const decimal = value => (typeof value==='string'||typeof value==='number')&&/^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(String(value))&&Number.isFinite(Number(value));
const closedFlag = flag => {
  if (flag==='true'||flag===true) return true;
  if (flag==='false'||flag===false) return false;
  fail('missing or invalid candle closure flag');
};
function validateParams(params, allowed) {
  const seen=new Set();
  for (const k of params.keys()) {
    if (!allowed.includes(k)||seen.has(k)) fail('invalid or repeated parameter '+k);
    seen.add(k);
  }
}
function normalizeCandles(payload,{frame,now,limit,first,last}) {
  if (!Array.isArray(payload)||payload.length===0||payload.length>MAX_ROWS) fail('invalid candle count');
  const rows=[], seen=new Set(), current=Math.floor(now/frame)*frame;
  for (const r of payload) {
    if (!Array.isArray(r)||r.length<8) fail('invalid candle row');
    const [s,,c,h,l,o,v,flag]=r, t=1000*uint(s,Math.floor(now/1000),'candle timestamp');
    const end=t+frame-1, closed=closedFlag(flag);
    if (t%frame!==0||seen.has(t)||t>current) fail('misaligned or duplicate candle');
    seen.add(t);
    if (![o,h,l,c,v].every(decimal)||Number(o)<=0||Number(l)<=0||Number(c)<=0||Number(v)<0||
        Number(h)<Math.max(Number(o),Number(c),Number(l))||Number(l)>Math.min(Number(o),Number(c))) fail('invalid OHLC/volume');
    if (closed&&end>=now) fail('closed candle has not elapsed');
    // Without a positive exchange closure a completed time bucket cannot be used as history.
    // Drop a stale unfinished row; preserve only the actual open bin with a future closeTime.
    if (!closed&&t!==current) continue;
    if ((first!==null&&t<first)||(last!==null&&t>last)) continue;
    rows.push([t,String(o),String(h),String(l),String(c),String(v),end]);
  }
  rows.sort((a,b)=>a[0]-b[0]);
  if (!rows.length) fail('no usable candles');
  if (rows.some((r,i)=>i>0&&r[0]-rows[i-1][0]!==frame)) fail('non-contiguous candles');
  if (first===null&&last===null&&current-rows.at(-1)[0]>frame) fail('stale latest candle');
  return first===null&&last===null?rows.slice(-limit):rows.slice(0,limit);
}
function normalizeTickers(payload,symbols) {
  if (!Array.isArray(payload)) fail('invalid ticker payload');
  const expected=new Map(symbols.map(s=>[pair(s),s])), matches=new Map();
  for (const row of payload) {
    const symbol=expected.get(row?.currency_pair);
    if (!symbol) continue;
    if (matches.has(symbol)||!decimal(row.last)||Number(row.last)<=0) fail('invalid or duplicate ticker '+symbol);
    matches.set(symbol,String(row.last));
  }
  const missing=symbols.filter(s=>!matches.has(s));
  if (missing.length) fail('missing spot tickers: '+missing.join(', '));
  return symbols.map(symbol=>({symbol,price:matches.get(symbol)}));
}
/** Convert a bounded legacy engine market-data URL into one official public Gate GET. */
export function gateSpotRequest(input,{now=Date.now()}={}) {
  if (!Number.isSafeInteger(now)||now<=0) fail('invalid clock');
  const original=new URL(input), params=original.searchParams;
  if (original.protocol!=='https:'||!ALLOWED_HOST.has(original.hostname)||original.port||original.username||original.password||original.hash)
    fail('unexpected engine URL');
  if (original.pathname==='/api/v3/ticker/price') {
    validateParams(params,['symbols']);
    let symbols;
    try {symbols=JSON.parse(params.get('symbols'));} catch {fail('invalid symbols list');}
    if (!Array.isArray(symbols)||symbols.length<1||symbols.length>MAX_PAIRS||new Set(symbols).size!==symbols.length)
      fail('provide 1–50 distinct USDT spot symbols');
    for (const s of symbols) pair(s);
    return {url:new URL('tickers',BASE),normalize:payload=>normalizeTickers(payload,symbols)};
  }
  if (original.pathname!=='/api/v3/klines') fail('unsupported market route');
  validateParams(params,['symbol','interval','limit','startTime','endTime']);
  const symbol=params.get('symbol'), interval=params.get('interval'), frame=FRAME[interval];
  if (!Object.hasOwn(FRAME,interval)) fail('unsupported interval');
  const url=new URL('candlesticks',BASE), limit=uint(params.get('limit')??String(MAX_ROWS),MAX_ROWS,'candle limit');
  url.searchParams.set('currency_pair',pair(symbol));
  url.searchParams.set('interval',interval);
  let first=null,last=null;
  if (params.has('startTime')||params.has('endTime')) {
    const nowBucket=Math.floor(now/frame)*frame;
    const start=params.has('startTime')?uint(params.get('startTime'),now,'startTime'):null;
    const end=params.has('endTime')?uint(params.get('endTime'),now,'endTime'):now;
    const endBucket=Math.floor(end/frame)*frame;
    if (start!==null&&start>end) fail('inverted candle range');
    first=start===null?Math.max(0,endBucket-(limit-1)*frame):Math.ceil(start/frame)*frame;
    last=Math.min(endBucket, nowBucket, first+(limit-1)*frame);
    if (first>last) fail('no bucket in requested candle range');
    url.searchParams.set('from',String(first/1000));
    url.searchParams.set('to',String(Math.floor(Math.min(now,last+frame-1)/1000)));
  } else url.searchParams.set('limit',String(limit));
  return {url,normalize:(payload,{receivedAt=now}={})=>normalizeCandles(payload,{frame,now:Math.max(now,receivedAt),limit,first,last})};
}
/** Exactly one injected upstream call; surrounding engine owns timeout and budget. */
export async function fetchGateSpot(input,{fetch:upstream=globalThis.fetch,signal,clock=Date.now}={}) {
  const req=gateSpotRequest(input,{now:clock()});
  const answer=await upstream(req.url.toString(),{method:'GET',headers:{accept:'application/json'},redirect:'error',signal});
  if (!answer.ok) fail('upstream HTTP '+answer.status);
  return Response.json(req.normalize(await answer.json(),{receivedAt:clock()}),{headers:{'cache-control':'no-store','x-market-source':'Gate Spot'}});
}
