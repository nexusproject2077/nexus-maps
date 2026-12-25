/* ============================================================
   Nexus Maps — Recherche locale et itinéraires gratuits
   BAN + Photon pour les lieux, Overpass pour les catégories
   autour de Troyes, OSRM FOSSGIS pour pied, vélo et voiture.
   Aucune clé, aucun compte, aucun service payant.
   ============================================================ */
const NexusRouting = (() => {
  const DEFAULTS = {
    focus: { lat: 48.2973, lon: 4.0744 },
    viewbox: [3.82, 48.12, 4.34, 48.48],
    radius: 7000,
    ban: "https://api-adresse.data.gouv.fr",
    photon: "https://photon.komoot.io/api",
    overpass: [
      "https://overpass-api.de/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
      "https://overpass.private.coffee/api/interpreter"
    ],
    osrm: {
      walk: "https://routing.openstreetmap.de/routed-foot/route/v1/driving",
      bike: "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
      car: "https://routing.openstreetmap.de/routed-car/route/v1/driving"
    }
  };

  const CATEGORIES = new Map([
    ["restaurant", { label: "Restaurant", filters: ['["amenity"="restaurant"]'] }],
    ["restaurants", { label: "Restaurant", filters: ['["amenity"="restaurant"]'] }],
    ["cafe", { label: "Café", filters: ['["amenity"="cafe"]'] }],
    ["cafes", { label: "Café", filters: ['["amenity"="cafe"]'] }],
    ["supermarche", { label: "Supermarché", filters: ['["shop"="supermarket"]', '["shop"="convenience"]'] }],
    ["courses", { label: "Supermarché", filters: ['["shop"="supermarket"]', '["shop"="convenience"]'] }],
    ["pharmacie", { label: "Pharmacie", filters: ['["amenity"="pharmacy"]'] }],
    ["pharmacies", { label: "Pharmacie", filters: ['["amenity"="pharmacy"]'] }],
    ["station essence", { label: "Station essence", filters: ['["amenity"="fuel"]'] }],
    ["essence", { label: "Station essence", filters: ['["amenity"="fuel"]'] }],
    ["hotel", { label: "Hôtel", filters: ['["tourism"="hotel"]'] }],
    ["hotels", { label: "Hôtel", filters: ['["tourism"="hotel"]'] }],
    ["parking", { label: "Parking", filters: ['["amenity"="parking"]'] }],
    ["parkings", { label: "Parking", filters: ['["amenity"="parking"]'] }],
    ["hopital", { label: "Santé", filters: ['["amenity"="hospital"]', '["amenity"="clinic"]', '["healthcare"]'] }],
    ["sante", { label: "Santé", filters: ['["amenity"="hospital"]', '["amenity"="clinic"]', '["healthcare"]'] }]
  ]);

  const cache = new Map();

  function cfg() {
    return typeof NEXUS_CONFIG !== "undefined" ? NEXUS_CONFIG : {};
  }
  function focus() {
    const f = cfg().GEOCODE_FOCUS || DEFAULTS.focus;
    return { lat: Number(f.lat), lon: Number(f.lon) };
  }
  function normalize(text) {
    return String(text || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }
  function distanceM(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;
    const x = Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function formatDistance(m) {
    return m >= 1000 ? (m / 1000).toFixed(1).replace(".", ",") + " km" : Math.round(m) + " m";
  }
  async function fetchJSON(url, options = {}, timeoutMs = 12000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.json();
    } catch (error) {
      if (error && error.name === "AbortError") {
        throw new Error("Le service met trop de temps à répondre. Réessaie dans quelques secondes.");
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  function cleanPlace(place) {
    const lat = Number(place.lat);
    const lon = Number(place.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const name = String(place.name || place.label || "Lieu").trim();
    const sub = String(place.sub || "").trim();
    return {
      ...place,
      name,
      label: String(place.label || [name, sub].filter(Boolean).join(", ")).trim(),
      sub,
      lat,
      lon
    };
  }
  function rankPlaces(places, query) {
    const q = normalize(query);
    const centre = focus();
    const seen = new Set();
    return places
      .map(cleanPlace)
      .filter(Boolean)
      .filter(place => {
        const key = normalize(place.name) + "|" + place.lat.toFixed(4) + "|" + place.lon.toFixed(4);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map(place => {
        const name = normalize(place.name);
        const label = normalize(place.label);
        const dist = distanceM(centre, place);
        let score = Math.min(90, dist / 1000);
        if (name === q) score -= 80;
        else if (name.startsWith(q)) score -= 55;
        else if (name.includes(q)) score -= 35;
        else if (label.includes(q)) score -= 18;
        if (q.includes("gare") && /gare|station|railway/.test(normalize(place.kind + " " + place.name))) score -= 70;
        if (place.source === "photon") score -= 6;
        if (place.source === "ban" && /^\d/.test(q)) score -= 12;
        return { ...place, distance: dist, _score: score };
      })
      .sort((a, b) => a._score - b._score)
      .slice(0, 8)
      .map(({ _score, ...place }) => place);
  }

  async function banSearch(text) {
    const f = focus();
    const url = new URL((cfg().BAN_URL || DEFAULTS.ban) + "/search/");
    url.searchParams.set("q", text);
    url.searchParams.set("limit", "8");
    url.searchParams.set("autocomplete", "1");
    url.searchParams.set("lat", String(f.lat));
    url.searchParams.set("lon", String(f.lon));
    const data = await fetchJSON(url);
    return (data.features || []).map(feature => {
      const p = feature.properties || {};
      return {
        label: p.label,
        name: p.name || p.label,
        sub: [p.postcode, p.city].filter(Boolean).join(" ") || p.context || "",
        kind: p.type || "address",
        source: "ban",
        lat: feature.geometry.coordinates[1],
        lon: feature.geometry.coordinates[0]
      };
    });
  }

  async function photonSearch(text) {
    const f = focus();
    const url = new URL(cfg().PHOTON_URL || DEFAULTS.photon);
    url.searchParams.set("q", text);
    url.searchParams.set("limit", "10");
    url.searchParams.set("lang", "fr");
    url.searchParams.set("lat", String(f.lat));
    url.searchParams.set("lon", String(f.lon));
    const box = cfg().GEOCODE_VIEWBOX || DEFAULTS.viewbox;
    if (Array.isArray(box) && box.length === 4) url.searchParams.set("bbox", box.join(","));
    const data = await fetchJSON(url);
    return (data.features || []).map(feature => {
      const p = feature.properties || {};
      const name = p.name || [p.housenumber, p.street].filter(Boolean).join(" ") || p.city || "Lieu";
      const sub = [p.postcode, p.city || p.locality || p.state].filter(Boolean).join(" ");
      return {
        label: [name, sub].filter(Boolean).join(", "),
        name,
        sub,
        kind: [p.osm_key, p.osm_value, p.type].filter(Boolean).join(" "),
        source: "photon",
        lat: feature.geometry.coordinates[1],
        lon: feature.geometry.coordinates[0]
      };
    });
  }

  async function categorySearch(text) {
    const category = CATEGORIES.get(normalize(text));
    if (!category) return null;
    const f = focus();
    const radius = Number(cfg().CATEGORY_RADIUS_M || DEFAULTS.radius);
    const clauses = category.filters
      .map(filter => `nwr${filter}(around:${radius},${f.lat},${f.lon});`)
      .join("");
    const query = `[out:json][timeout:20];(${clauses});out center tags 80;`;
    const endpoints = cfg().OVERPASS_URLS || DEFAULTS.overpass;
    let lastError = null;
    for (const endpoint of endpoints) {
      try {
        const data = await fetchJSON(endpoint + "?data=" + encodeURIComponent(query), {
          headers: { Accept: "application/json" }
        }, 20000);
        const places = (data.elements || []).map(element => {
          const tags = element.tags || {};
          const lat = element.lat ?? element.center?.lat;
          const lon = element.lon ?? element.center?.lon;
          const name = tags.name || tags.brand || tags.operator || category.label;
          const address = [
            [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" "),
            tags["addr:postcode"],
            tags["addr:city"]
          ].filter(Boolean).join(" ");
          const place = cleanPlace({
            label: [name, address].filter(Boolean).join(", "),
            name,
            sub: address,
            kind: category.label,
            source: "overpass",
            openingHours: tags.opening_hours || "",
            lat,
            lon
          });
          if (!place) return null;
          place.distance = distanceM(f, place);
          place.sub = [formatDistance(place.distance) + " de Troyes", address, place.openingHours]
            .filter(Boolean).join(" · ");
          return place;
        }).filter(Boolean);
        return places.sort((a, b) => a.distance - b.distance).slice(0, 12);
      } catch (error) {
        lastError = error;
      }
    }
    throw new Error("Catégories indisponibles pour le moment. Réessaie dans quelques secondes." +
      (lastError ? "" : ""));
  }

  async function geocode(text) {
    const query = String(text || "").trim();
    if (query.length < 2) return [];
    const key = normalize(query);
    if (cache.has(key)) return cache.get(key);

    const categoryPlaces = await categorySearch(query).catch(error => {
      if (CATEGORIES.has(key)) throw error;
      return null;
    });
    if (categoryPlaces) {
      cache.set(key, categoryPlaces);
      return categoryPlaces;
    }

    const settled = await Promise.allSettled([banSearch(query), photonSearch(query)]);
    const places = settled.flatMap(result => result.status === "fulfilled" ? result.value : []);
    if (!places.length) {
      throw new Error("Recherche indisponible pour le moment. Vérifie ta connexion puis réessaie.");
    }
    const ranked = rankPlaces(places, query);
    cache.set(key, ranked);
    if (cache.size > 60) cache.delete(cache.keys().next().value);
    return ranked;
  }

  async function reverse(lat, lon) {
    try {
      const url = new URL((cfg().BAN_URL || DEFAULTS.ban) + "/reverse/");
      url.searchParams.set("lat", String(lat));
      url.searchParams.set("lon", String(lon));
      const data = await fetchJSON(url, {}, 8000);
      const feature = (data.features || [])[0];
      if (feature) {
        const p = feature.properties || {};
        return {
          name: p.name || p.label || "Lieu sélectionné",
          label: p.label || "",
          sub: [p.postcode, p.city].filter(Boolean).join(" ") || p.context || "",
          lat,
          lon
        };
      }
    } catch (error) {
      // Repli silencieux : le point reste utilisable sans adresse.
    }
    return { name: "Lieu sélectionné", label: "", sub: "", lat, lon };
  }

  function maneuverInstruction(step, mode) {
    const maneuver = step.maneuver || {};
    const type = maneuver.type || "continue";
    const modifier = maneuver.modifier || "";
    const road = step.name ? " sur " + step.name : "";
    const direction = {
      left: "à gauche",
      right: "à droite",
      "slight left": "légèrement à gauche",
      "slight right": "légèrement à droite",
      "sharp left": "fortement à gauche",
      "sharp right": "fortement à droite",
      straight: "tout droit",
      uturn: "demi-tour"
    }[modifier] || "";
    if (type === "depart") return (mode === "car" ? "Pars" : "Commence") + road;
    if (type === "arrive") return "Arrivée à destination";
    if (type === "roundabout" || type === "rotary") {
      const exit = maneuver.exit ? ", sortie " + maneuver.exit : "";
      return "Prends le rond-point" + exit + road;
    }
    if (type === "merge") return "Rejoins la voie" + road;
    if (type === "fork") return "Reste " + (direction || "sur la voie") + road;
    if (type === "end of road") return "Au bout de la rue, tourne " + direction + road;
    if (type === "new name") return "Continue" + road;
    if (type === "continue") return "Continue " + (direction || "tout droit") + road;
    if (type === "turn") return "Tourne " + (direction || "à l’intersection") + road;
    return "Continue" + road;
  }
  function maneuverType(step) {
    const type = step.maneuver?.type || "";
    const modifier = step.maneuver?.modifier || "";
    if (type === "depart") return 11;
    if (type === "arrive") return 10;
    if (type === "roundabout" || type === "rotary") return 7;
    if (modifier.includes("left")) return 0;
    if (modifier.includes("right")) return 1;
    return 6;
  }
  function nearestCoordIndex(coords, point, start) {
    let best = start;
    let bestDistance = Infinity;
    for (let i = start; i < coords.length; i++) {
      const d = distanceM(point, { lat: coords[i][0], lon: coords[i][1] });
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
      if (d < 5) break;
    }
    return best;
  }

  async function route(from, to, mode) {
    const endpoints = cfg().OSRM_URLS || DEFAULTS.osrm;
    const base = endpoints[mode];
    if (!base) throw new Error("Ce mode de transport n’est pas géré ici.");
    const coordsParam = `${from.lon},${from.lat};${to.lon},${to.lat}`;
    const url = new URL(base + "/" + coordsParam);
    url.searchParams.set("overview", "full");
    url.searchParams.set("geometries", "geojson");
    url.searchParams.set("steps", "true");
    url.searchParams.set("alternatives", "2");

    let data;
    try {
      data = await fetchJSON(url, { headers: { Accept: "application/json" } }, 15000);
    } catch (error) {
      throw new Error("Itinéraire indisponible pour le moment. Vérifie ta connexion puis réessaie.");
    }
    if (data.code !== "Ok" || !data.routes?.length) {
      throw new Error("Aucun itinéraire trouvé entre ces deux points. Essaie un départ ou une arrivée plus proche d’une rue.");
    }
    const chosen = data.routes[0];
    const coords = (chosen.geometry?.coordinates || []).map(coord => [coord[1], coord[0]]);
    if (coords.length < 2) throw new Error("Le tracé reçu est incomplet. Réessaie dans quelques secondes.");

    let cursor = 0;
    const steps = (chosen.legs || []).flatMap(leg => leg.steps || []).map(step => {
      const location = step.maneuver?.location || [from.lon, from.lat];
      const point = { lat: location[1], lon: location[0] };
      cursor = nearestCoordIndex(coords, point, cursor);
      return {
        instruction: maneuverInstruction(step, mode),
        distance: step.distance || 0,
        duration: step.duration || 0,
        type: maneuverType(step),
        lat: point.lat,
        lon: point.lon,
        wp: [cursor, cursor]
      };
    });

    return {
      coords,
      distance: chosen.distance || 0,
      duration: chosen.duration || 0,
      steps,
      alternatives: data.routes.slice(1).map(item => ({
        distance: item.distance || 0,
        duration: item.duration || 0
      })),
      source: "OSRM · OpenStreetMap"
    };
  }

  // Charge les finitions responsive et accessibilité sans modifier le HTML.
  if (typeof document !== "undefined" && !document.querySelector('link[data-nexus-improvements]')) {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = "improvements.css?v=21";
    link.dataset.nexusImprovements = "true";
    document.head.appendChild(link);
    const script = document.createElement("script");
    script.src = "improvements.js?v=21";
    script.async = false;
    document.head.appendChild(script);
  }

  return {
    geocode,
    reverse,
    route,
    _test: { normalize, rankPlaces, maneuverInstruction, categories: CATEGORIES }
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = NexusRouting;
}
