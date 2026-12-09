const PUBLIC_BACKEND = 'https://mtf-monitor-backend.augusto-garciajm.workers.dev';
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
