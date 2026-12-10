const PUBLIC_BACKEND = 'https://mtf-monitor-backend.augusto-garciajm.workers.dev';
const GATE_QUOTE_ORIGIN='https://api.gateio.ws/api/v4/spot/tickers';
const GATE_SYMBOLS='BTC ETH BNB XRP SOL TRX ZEC DOGE LINK ADA NEAR XLM BCH LTC UNI AVAX SUI HBAR QNT TAO'.split(' ');
const KELTNER_SNAPSHOT = 'https://raw.githubusercontent.com/augustogjmm/mtf-live-monitor/main/paper/keltner-h4.json';

function failure(error, status=400) {
  return Response.json({error}, {status, headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
}

async function invoke(handler, url, method) {
  const headers = new Headers({'x-content-type-options':'nosniff'});
  let status = 200, response;
  const res = {
    setHeader(name, value) {
      if (name.toLowerCase() !== 'vercel-cdn-cache-control') headers.set(name,value);
    },
    status(value) { status=value; return this; },
    json(value) { response=Response.json(value,{status,headers}); return response; },
  };
  await handler({method,query:Object.fromEntries(url.searchParams)},res);
  return response || failure('No response',502);
}

async function gateQuoteSnapshot() {
  try {
    const r=await fetch(GATE_QUOTE_ORIGIN,{
      headers:{accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(7500),
      cf:{cacheEverything:true,cacheTtlByStatus:{'200':25,'300-599':0}}
    });
    const at=Date.parse(r.headers.get('date')||''), elapsed=Date.now()-at;
    if(!r.ok||!Number.isFinite(at)||elapsed>90000||elapsed< -5000)
      return failure('Cotizaciones Gate Spot no verificadas',502);
    const content=await r.text();
    if(content.length>2000000)return failure('Cotizaciones Gate Spot no verificadas',502);
    const rows=JSON.parse(content);
    if(!Array.isArray(rows))return failure('Cotizaciones Gate Spot no verificadas',502);
    const pending=new Set(GATE_SYMBOLS.map(x=>x+'_USDT')), bySymbol=new Map();
    for(const row of rows){
      const symbol=row?.currency_pair;
      if(!pending.has(symbol))continue;
      const price=Number(row.last);
      if(!Number.isFinite(price)||price<=0||bySymbol.has(symbol))
        return failure('Cotizaciones Gate Spot no verificadas',502);
      bySymbol.set(symbol,price);
    }
    if(bySymbol.size!==GATE_SYMBOLS.length)return failure('Cobertura incompleta de Gate Spot',502);
    return Response.json({source:'Gate Spot',quoteCurrency:'USDT',mode:'quotes_only',
      upstreamAt:new Date(at).toISOString(),
      quotes:GATE_SYMBOLS.map(symbol=>({symbol,price:bySymbol.get(symbol+'_USDT')}))},
      {headers:{'cache-control':'no-store','x-content-type-options':'nosniff'}});
  }catch{return failure('Cotizaciones Gate Spot no disponibles',502);}
}

async function paperSnapshot() {
  try {
    const upstream = await fetch(KELTNER_SNAPSHOT,{
      headers:{accept:'application/json'},redirect:'manual',signal:AbortSignal.timeout(8000),
      cf:{cacheEverything:true,cacheTtlByStatus:{'200':30,'300-599':0}}
    });
    if (!upstream.ok) return failure('Paper snapshot unavailable',502);
    const content = await upstream.text();
    if (content.length > 256_000) return failure('Invalid paper snapshot',502);
    const s = JSON.parse(content);
    if (s.mode !== 'SIMULATION' || s.approvedForLive !== false || s.automaticOrders !== false ||
        !Number.isFinite(s.updatedAt) || !Number.isFinite(s.equity)) {
      return failure('Invalid paper snapshot',502);
    }
    return new Response(content,{headers:{
      'content-type':'application/json; charset=UTF-8',
      'cache-control':'no-store',
      'x-content-type-options':'nosniff',
    }});
  } catch { return failure('Paper snapshot unavailable',502); }
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url), method = request.method;
    if (url.pathname === '/api/data' && url.searchParams.get('op') === 'canary') {
      return failure('Canary público deshabilitado en producción',403);
    }
    if (method !== 'GET' && method !== 'HEAD') return failure('Read-only endpoint',405);
    if (url.search.length > 4096) return failure('Query too long',414);
    let response;
    if (url.pathname === '/api/data') {
      const q = url.searchParams;
      if (q.has('symbol') && !/^[a-zA-Z0-9.^=_-]{1,24}$/.test(q.get('symbol'))) {
        return failure('symbol inválido');
      }
      response = await invoke(createDataHandler(PUBLIC_BACKEND),url,'GET');
    } else if (url.pathname === '/api/spot-quotes') {
      if(url.search)return failure('La ruta no recibe parámetros');
      response=await gateQuoteSnapshot();
    } else if (url.pathname === '/api/crypto-data') {
      response = await invoke(createCryptoHandler(),url,'GET');
    } else if (url.pathname === '/paper/keltner-h4.json') {
      response = await paperSnapshot();
    } else if (url.pathname.startsWith('/admin/') || url.pathname.startsWith('/rest/') ||
        url.pathname === '/_worker.js') {
      return failure('Not found',404);
    } else {
      return env.ASSETS.fetch(request);
    }
    return method==='HEAD'?new Response(null,{status:response.status,headers:response.headers}):response;
  }
};
