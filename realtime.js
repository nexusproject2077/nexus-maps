/* ============================================================
   Nexus Maps — Temps réel TCAT (GTFS-RT officiel, ODbL)
   ------------------------------------------------------------
   Sources officielles data.gouv.fr / transport.data.gouv.fr :
   - 81543 : positions GPS des véhicules
   - 81544 : mises à jour des trajets / prochains passages
   Le producteur TCAT redirige vers HTTP sans CORS : depuis une
   page HTTPS, le navigateur bloque l'accès direct. Ordre essayé :
   relais Nexus (Cloudflare Worker gratuit, voir workers/tcat-relay),
   relais publics de secours, puis accès direct. Aucune position
   n'est fabriquée ici : sans flux frais, l'app affiche l'estimation
   horaire en la libellant comme telle.
   ============================================================ */
const NexusRT = (() => {
  let vehicleUrl = null, tripUrl = null, proxy = '', relayBase = '';
  let timer = null, inFlight = null, failures = 0, started = false;
  let intervalMs = 20000, freshnessMs = 90000, timeoutMs = 8000;
  let byStop = {}, vehicles = [];
  let lastOk = 0, lastVehicleOk = 0, lastTripOk = 0;
  let vehicleFeedTs = 0, tripFeedTs = 0;
  let lastError = null, listeners = [];
  let vehicleCandIdx = 0, tripCandIdx = 0;

  function cfg() { return (typeof NEXUS_CONFIG !== 'undefined') ? NEXUS_CONFIG : {}; }

  function candidates(kind, url) {
    if (!url) return [];
    const list = [];
    if (relayBase) list.push(relayBase.replace(/\/$/, '') + '/' + kind);
    if (proxy) list.push(proxy + encodeURIComponent(url));
    const enc = encodeURIComponent(url);
    list.push(
      'https://corsproxy.io/?url=' + enc,
      'https://api.allorigins.win/raw?url=' + enc,
      url
    );
    return [...new Set(list)];
  }

  async function tryFetch(u) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const killer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(u, {
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
        headers: { 'Accept': 'application/x-protobuf, application/octet-stream, */*' }
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const buffer = await res.arrayBuffer();
      if (!buffer.byteLength) throw new Error('Flux TCAT vide');
      return buffer;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('Délai dépassé');
      throw e;
    } finally {
      if (killer) clearTimeout(killer);
    }
  }

  function parseFeed(buffer) {
    const parsed = NexusGTFSRT.parse(buffer);
    if (!parsed || !parsed.header || !parsed.header.version) {
      throw new Error('Réponse TCAT illisible');
    }
    return parsed;
  }

  async function fetchFeed(kind, url, preferredIdx) {
    const cands = candidates(kind, url);
    if (!cands.length) throw new Error('Flux TCAT non configuré');
    const order = [preferredIdx, ...cands.map((_, i) => i).filter(i => i !== preferredIdx)]
      .filter(i => i >= 0 && i < cands.length);
    let lastErr = null;
    for (const i of order) {
      try {
        return { parsed: parseFeed(await tryFetch(cands[i])), index: i };
      } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error('Impossible de récupérer le flux TCAT');
  }

  function indexTrips(tripUpdates) {
    const idx = {};
    for (const tu of (tripUpdates || [])) {
      for (const s of (tu.stops || [])) {
        if (!s.stopId || !s.time) continue;
        (idx[s.stopId] = idx[s.stopId] || []).push({
          route: tu.routeId, tripId: tu.tripId, time: s.time, delay: s.delay
        });
      }
    }
    for (const k in idx) idx[k].sort((a, b) => (a.time || 0) - (b.time || 0));
    return idx;
  }

  function cleanVehicles(list, nowMs) {
    const seen = new Set(), out = [];
    for (const v of (list || [])) {
      if (!Number.isFinite(v.lat) || !Number.isFinite(v.lon)) continue;
      if (v.lat < 48.05 || v.lat > 48.55 || v.lon < 3.75 || v.lon > 4.4) continue;
      if (v.timestamp && nowMs / 1000 - v.timestamp > 300) continue;
      const key = String(v.id || v.tripId || (v.lat + ',' + v.lon));
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...v, live: true });
    }
    return out;
  }

  function notify() {
    listeners.forEach(f => { try { f(); } catch (e) {} });
  }

  async function refresh() {
    if (inFlight) return inFlight;
    if (!vehicleUrl && !tripUrl) return false;
    inFlight = (async () => {
      const results = await Promise.allSettled([
        vehicleUrl ? fetchFeed('vehicles', vehicleUrl, vehicleCandIdx) :
          Promise.reject(new Error('Positions TCAT non configurées')),
        tripUrl ? fetchFeed('trips', tripUrl, tripCandIdx) :
          Promise.reject(new Error('Passages TCAT non configurés'))
      ]);
      let success = false;
      const errors = [];
      if (results[0].status === 'fulfilled') {
        const r = results[0].value;
        vehicleCandIdx = r.index;
        vehicles = cleanVehicles(r.parsed.vehicles, Date.now());
        vehicleFeedTs = r.parsed.header.timestamp || 0;
        lastVehicleOk = Date.now();
        success = true;
      } else {
        errors.push('positions : ' + (results[0].reason?.message || results[0].reason));
        if (lastVehicleOk && Date.now() - lastVehicleOk > freshnessMs) vehicles = [];
      }
      if (results[1].status === 'fulfilled') {
        const r = results[1].value;
        tripCandIdx = r.index;
        byStop = indexTrips(r.parsed.tripUpdates);
        tripFeedTs = r.parsed.header.timestamp || 0;
        lastTripOk = Date.now();
        success = true;
      } else {
        errors.push('passages : ' + (results[1].reason?.message || results[1].reason));
      }
      if (success) {
        lastOk = Date.now();
        failures = errors.length ? failures + 1 : 0;
        lastError = errors.length ? new Error(errors.join(' · ')) : null;
      } else {
        failures += 1;
        lastError = new Error(errors.join(' · ') || 'Flux TCAT indisponibles');
      }
      notify();
      return success;
    })();
    try { return await inFlight; } finally { inFlight = null; }
  }

  function nextDelay() {
    if (!failures) return intervalMs;
    return Math.min(120000, intervalMs * Math.pow(2, Math.min(failures, 3)));
  }
  function schedule() {
    if (!started) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (typeof document === 'undefined' || !document.hidden) await refresh();
      schedule();
    }, nextDelay());
  }
  function onVisible() {
    if (started && typeof document !== 'undefined' && !document.hidden) refresh();
  }
  function onOnline() { if (started) refresh(); }

  function start(opts) {
    opts = opts || {};
    vehicleUrl = opts.vehicleUrl || cfg().TCAT_VEHICLE_URL || null;
    tripUrl = opts.tripUrl || cfg().TCAT_TRIP_URL || opts.url || cfg().TCAT_RT_URL || null;
    proxy = opts.proxy ?? cfg().TCAT_RT_PROXY ?? '';
    relayBase = opts.relayBase ?? cfg().TCAT_RT_RELAY_BASE ?? '';
    intervalMs = opts.intervalMs || cfg().TCAT_RT_INTERVAL || 20000;
    freshnessMs = opts.freshnessMs || cfg().TCAT_RT_FRESHNESS || 90000;
    timeoutMs = opts.timeoutMs || cfg().TCAT_RT_TIMEOUT || 8000;
    stop();
    if (!vehicleUrl && !tripUrl) return;
    started = true;
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
    refresh().then(schedule);
  }

  function stop() {
    started = false;
    if (timer) { clearTimeout(timer); timer = null; }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
  }

  function status() {
    const now = Date.now();
    return {
      vehicleCount: vehicles.length,
      stopCount: Object.keys(byStop).length,
      lastVehicleOk, lastTripOk, vehicleFeedTs, tripFeedTs,
      vehicleAgeMs: lastVehicleOk ? now - lastVehicleOk : null,
      tripAgeMs: lastTripOk ? now - lastTripOk : null,
      vehicleFresh: lastVehicleOk > 0 && now - lastVehicleOk < freshnessMs,
      tripFresh: lastTripOk > 0 && now - lastTripOk < freshnessMs,
      error: lastError ? lastError.message : null,
      relayConfigured: Boolean(relayBase)
    };
  }

  return {
    start, stop, refresh, status,
    arrivals: (stopId) => byStop[stopId] || [],
    vehicles: () => vehicles,
    hasVehicles: () => vehicles.length > 0,
    enabled: () => !!(vehicleUrl || tripUrl),
    isFresh: () => lastOk > 0 && (Date.now() - lastOk) < freshnessMs,
    vehicleIsFresh: () => lastVehicleOk > 0 && (Date.now() - lastVehicleOk) < freshnessMs,
    tripIsFresh: () => lastTripOk > 0 && (Date.now() - lastTripOk) < freshnessMs,
    lastError: () => lastError,
    onUpdate: (f) => { if (typeof f === 'function') listeners.push(f); },
    _test: { candidates, cleanVehicles, indexTrips }
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = NexusRT;
