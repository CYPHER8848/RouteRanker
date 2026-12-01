const demoOrigin = 'https://unfixed-camping-foe.ngrok-free.dev';
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const requestHeaders = ['accept', 'authorization', 'content-type', 'origin', 'sec-fetch-site'];
const responseHeaders = ['content-type', 'www-authenticate', 'content-disposition', 'retry-after'];

function failure(status, detail) {
  return Response.json({detail}, {status, headers:{'Cache-Control':'private, no-store'}});
}

export default {
  async fetch(request) {
    if (!methods.has(request.method)) return failure(405, 'Unsupported API method.');

    const incoming = new URL(request.url);
    const route = incoming.pathname === '/api/gateway'
      ? incoming.searchParams.get('__rr_path')
      : incoming.pathname.startsWith('/api/') ? incoming.pathname.slice(5) : null;
    if (!route || /[?#\\\\]/.test(route) || route.split('/').some(part=>part==='.'||part==='..')) {
      return failure(400, 'Invalid API path.');
    }

    const target = new URL(process.env.ROUTER_API_ORIGIN || demoOrigin);
    if (target.protocol !== 'https:' || target.username || target.password) {
      return failure(503, 'The backend requires a valid HTTPS origin.');
    }
    target.pathname = '/api/' + route;
    if (!target.pathname.startsWith('/api/')) return failure(400, 'Invalid API path.');
    incoming.searchParams.delete('__rr_path');
    target.search = incoming.searchParams.toString();
    const headers = new Headers();
    for (const key of requestHeaders) {
      const value = request.headers.get(key);
      if (value) headers.set(key, value);
    }
    if (target.hostname.endsWith('.ngrok-free.dev')) headers.set('ngrok-skip-browser-warning', '1');
    try {
      const upstream = await fetch(target, {
        method: request.method,
        headers,
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(),
        redirect: 'manual',
        signal: AbortSignal.timeout(50_000),
      });
      if (upstream.status >= 300 && upstream.status < 400) return failure(502, 'Unexpected backend redirect.');
      const outgoing = new Headers({'Cache-Control':'private, no-store'});
      for (const key of responseHeaders) {
        const value = upstream.headers.get(key);
        if (value) outgoing.set(key, value);
      }
      return new Response(upstream.body, {status:upstream.status, headers:outgoing});
    } catch {
      return failure(502, 'RouteRanker backend is unavailable. Check the backend connection and retry.');
    }
  },
};
