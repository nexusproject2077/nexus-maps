/* Relais gratuit Nexus Maps pour les flux GTFS-RT officiels TCAT.
   Le producteur TCAT redirige vers HTTP sans CORS, bloqué depuis
   une page HTTPS. Ce Worker récupère seulement les deux flux
   officiels en liste blanche et les renvoie en HTTPS avec CORS.
   Aucune clé, aucun secret, aucune donnée personnelle. */
const FEEDS = {
  '/vehicles': [
    // Producteur officiel TCAT (la redirection data.gouv.fr y mène).
    // Les portails data.gouv.fr renvoient 403 aux IP Cloudflare :
    // ils restent en secours si l'adresse du producteur change.
    'http://94.143.218.42:13486/ProfilGtfsRt2_0RSProducer-TCAT/VehiclePosition.pb',
    'https://transport.data.gouv.fr/resources/81543/download',
    'https://www.data.gouv.fr/api/1/datasets/r/98230d13-cccb-4c27-b0bc-d1b9341ca77b'
  ],
  '/trips': [
    'http://94.143.218.42:13486/ProfilGtfsRt2_0RSProducer-TCAT/TripUpdate.pb',
    'https://transport.data.gouv.fr/resources/81544/download',
    'https://www.data.gouv.fr/api/1/datasets/r/8dc66569-b744-4d22-95df-f8496e8eddb6'
  ]
};
const ATTRIBUTION = 'CA Troyes Champagne Metropole / TCAT - transport.data.gouv.fr (ODbL)';

function corsHeaders(extra = {}) {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Accept',
    ...extra
  };
}

async function handle(request) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }
  if (url.pathname === '/' || url.pathname === '/healthz') {
    return Response.json(
      { ok: true, service: 'nexus-tcat-relay', feeds: Object.keys(FEEDS), attribution: ATTRIBUTION },
      { headers: corsHeaders({ 'Cache-Control': 'no-store' }) }
    );
  }
  const upstreams = FEEDS[url.pathname];
  if (!upstreams) {
    return Response.json(
      { error: 'Flux inconnu. Utiliser /vehicles ou /trips.' },
      { status: 404, headers: corsHeaders() }
    );
  }
  if (!['GET', 'HEAD'].includes(request.method)) {
    return Response.json(
      { error: 'Méthode non autorisée.' },
      { status: 405, headers: corsHeaders() }
    );
  }
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(url.origin + url.pathname, { method: 'GET' });
  if (cache && request.method === 'GET') {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }
  let res = null;
  const upstreamStatuses = [];
  for (const upstream of upstreams) {
    try {
      const candidate = await fetch(upstream, {
        redirect: 'follow',
        headers: { 'Accept': 'application/x-protobuf, application/octet-stream, */*' }
      });
      upstreamStatuses.push(candidate.status);
      if (candidate.ok) { res = candidate; break; }
    } catch {
      upstreamStatuses.push('network');
    }
  }
  if (!res) {
    return Response.json(
      { error: 'Flux TCAT temporairement indisponible.', upstreamStatuses },
      { status: 502, headers: corsHeaders({ 'Cache-Control': 'no-store' }) }
    );
  }
  const body = await res.arrayBuffer();
  const response = new Response(request.method === 'HEAD' ? null : body, {
    status: 200,
    headers: corsHeaders({
      'Content-Type': 'application/x-protobuf',
      'Cache-Control': 'public, max-age=10, s-maxage=10',
      'X-Nexus-Source': 'TCAT GTFS-RT officiel via data.gouv.fr',
      'X-Attribution': ATTRIBUTION
    })
  });
  if (cache && request.method === 'GET') {
    await cache.put(cacheKey, response.clone()).catch(() => {});
  }
  return response;
}

export default { fetch: handle };
export const _test = { FEEDS, ATTRIBUTION };
