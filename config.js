/* ============================================================
   Nexus Maps — Configuration
   Aucune clé API dans le navigateur. Recherche, catégories et
   itinéraires utilisent des services publics gratuits et ouverts.
   ============================================================ */
const NEXUS_CONFIG = {
  CENTER: [4.0744, 48.2973], // MapLibre = [lon, lat]
  ZOOM: 12.5,
  PITCH: 45,

  // Géocodage : France entière, résultats près de Troyes priorisés.
  GEOCODE_COUNTRY: "FR",
  GEOCODE_FOCUS: { lat: 48.2973, lon: 4.0744 },
  // Boîte de biais local : ouest, sud, est, nord.
  GEOCODE_VIEWBOX: [3.82, 48.12, 4.34, 48.48],
  CATEGORY_RADIUS_M: 7000,

  // Services publics gratuits, sans compte ni clé.
  BAN_URL: "https://api-adresse.data.gouv.fr",
  PHOTON_URL: "https://photon.komoot.io/api",
  OVERPASS_URLS: [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter"
  ],
  OSRM_URLS: {
    walk: "https://routing.openstreetmap.de/routed-foot/route/v1/driving",
    bike: "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
    car: "https://routing.openstreetmap.de/routed-car/route/v1/driving"
  },

  // ---- Temps réel TCAT (GTFS-RT) ----
  // Flux officiels : positions GPS (81543) et passages aux arrêts (81544).
  TCAT_VEHICLE_URL: "https://www.data.gouv.fr/api/1/datasets/r/98230d13-cccb-4c27-b0bc-d1b9341ca77b",
  TCAT_TRIP_URL: "https://www.data.gouv.fr/api/1/datasets/r/8dc66569-b744-4d22-95df-f8496e8eddb6",
  TCAT_RT_URL: "https://www.data.gouv.fr/api/1/datasets/r/8dc66569-b744-4d22-95df-f8496e8eddb6",
  // Le producteur TCAT redirige vers HTTP sans CORS : bloqué depuis
  // GitHub Pages (HTTPS). Relais Cloudflare gratuit déployé le
  // 26 décembre 2026, liste blanche /vehicles et /trips seulement.
  TCAT_RT_RELAY_BASE: "https://nexus-tcat-relay.merickoken54.workers.dev",
  TCAT_RT_PROXY: "",
  TCAT_RT_INTERVAL: 20000,
  TCAT_RT_FRESHNESS: 90000,
  TCAT_RT_TIMEOUT: 8000,
};
