import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
globalThis.NEXUS_CONFIG = {
  GEOCODE_FOCUS: { lat: 48.2973, lon: 4.0744 },
  GEOCODE_VIEWBOX: [3.82, 48.12, 4.34, 48.48]
};
const routing = require('../routing.js');

const storage = new Map();
globalThis.localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key)
};
const store = require('../store.js');

test('la recherche classe la gare de Troyes avant une rue de la gare', () => {
  const ranked = routing._test.rankPlaces([
    { name: 'Cour de la Gare', label: 'Cour de la Gare, 10000 Troyes', kind: 'street', source: 'ban', lat: 48.296, lon: 4.066 },
    { name: 'Gare de Troyes', label: 'Gare de Troyes, 10000 Troyes', kind: 'railway station', source: 'photon', lat: 48.295, lon: 4.065 }
  ], 'Gare de Troyes');
  assert.equal(ranked[0].name, 'Gare de Troyes');
});

test('les catégories françaises sont reconnues avec ou sans accents', () => {
  assert.equal(routing._test.normalize('Pharmacie'), 'pharmacie');
  assert.ok(routing._test.categories.has('pharmacie'));
  assert.ok(routing._test.categories.has('hotel'));
  assert.ok(routing._test.categories.has('station essence'));
});

test('les instructions OSRM sont traduites en français', () => {
  assert.equal(
    routing._test.maneuverInstruction({ maneuver: { type: 'turn', modifier: 'left' }, name: 'Rue Émile Zola' }, 'walk'),
    'Tourne à gauche sur Rue Émile Zola'
  );
  assert.equal(
    routing._test.maneuverInstruction({ maneuver: { type: 'arrive' } }, 'car'),
    'Arrivée à destination'
  );
});

test('un favori peut être ajouté puis retiré depuis la fiche lieu', () => {
  const place = { name: 'Gare de Troyes', lat: 48.295, lon: 4.065 };
  assert.equal(store.toggleFavorite(place).saved, true);
  assert.equal(store.getFavorites().length, 1);
  assert.equal(store.toggleFavorite(place).saved, false);
  assert.equal(store.getFavorites().length, 0);
});

test('aucune clé OpenRouteService ne reste dans la configuration', async () => {
  const config = await readFile(new URL('../config.js', import.meta.url), 'utf8');
  assert.doesNotMatch(config, /ORS_KEY|openrouteservice/i);
  assert.match(config, /routing\.openstreetmap\.de/);
});

test('les correctifs couvrent mobile, panneaux et suggestions', async () => {
  const css = await readFile(new URL('../improvements.css', import.meta.url), 'utf8');
  assert.match(css, /body\.place-open \.panel-card\.open/);
  assert.match(css, /\.route-field \.geo-results/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /\.nav-btn span/);
  assert.match(css, /100dvh/);
});

// --- Bus en direct TCAT ---
globalThis.NexusGTFSRT = require('../gtfsrt.js');
const realtime = require('../realtime.js');
const relay = await import('../workers/tcat-relay/worker.mjs');

function varint(n) {
  const bytes = [];
  let v = n;
  do { let b = v % 128; v = Math.floor(v / 128); if (v) b += 128; bytes.push(b); } while (v);
  return bytes;
}
function field(num, payload) {
  return [...varint(num * 8 + 2), ...varint(payload.length), ...payload];
}
function textField(num, text) { return field(num, [...new TextEncoder().encode(text)]); }
function floatField(num, value) {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, value, true);
  return [...varint(num * 8 + 5), ...new Uint8Array(buf)];
}
function sampleFeed() {
  const header = [...textField(1, '2.0'), ...varint(3 * 8), ...varint(1798239723)];
  const trip = [...textField(1, 'trip-1'), ...textField(5, 'route-1')];
  const pos = [...floatField(1, 48.2973), ...floatField(2, 4.0744), ...floatField(5, 90), ...floatField(6, 8)];
  const vehicleDesc = [...textField(1, 'bus-42'), ...textField(2, '42')];
  const vp = [...field(1, trip), ...field(2, pos), ...varint(5 * 8), ...varint(1798239720), ...field(8, vehicleDesc)];
  const entity = [...textField(1, 'e1'), ...field(4, vp)];
  return new Uint8Array([...field(1, header), ...field(2, entity)]).buffer;
}

test('le décodeur GTFS-RT lit en-tête, position, vitesse et horodatage', () => {
  const parsed = globalThis.NexusGTFSRT.parse(sampleFeed());
  assert.equal(parsed.header.version, '2.0');
  assert.equal(parsed.header.timestamp, 1798239723);
  assert.equal(parsed.vehicles.length, 1);
  assert.equal(parsed.vehicles[0].id, 'bus-42');
  assert.equal(parsed.vehicles[0].routeId, 'route-1');
  assert.ok(Math.abs(parsed.vehicles[0].lat - 48.2973) < 0.0001);
  assert.equal(parsed.vehicles[0].timestamp, 1798239720);
});

test('seules les positions GPS plausibles et fraîches sont gardées', () => {
  const now = 1798239723 * 1000;
  const cleaned = realtime._test.cleanVehicles([
    { id: 'ok', lat: 48.3, lon: 4.07, timestamp: 1798239700 },
    { id: 'ok', lat: 48.3, lon: 4.07, timestamp: 1798239700 },
    { id: 'loin', lat: 43.3, lon: 5.4, timestamp: 1798239700 },
    { id: 'vieux', lat: 48.3, lon: 4.07, timestamp: 1798239000 }
  ], now);
  assert.deepEqual(cleaned.map(v => v.id), ['ok']);
  assert.equal(cleaned[0].live, true);
});

test('le relais Nexus passe avant les relais publics et le direct', async () => {
  const config = await readFile(new URL('../config.js', import.meta.url), 'utf8');
  assert.match(config, /TCAT_RT_RELAY_BASE/);
  assert.match(config, /81543|98230d13/);
  assert.deepEqual(Object.keys(relay._test.FEEDS), ['/vehicles', '/trips']);
  const res = await relay.default.fetch(new Request('https://relay.example/inconnu'));
  assert.equal(res.status, 404);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});
