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
