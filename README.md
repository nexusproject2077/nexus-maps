# Nexus Maps

Carte locale de Troyes, privée et sans compte : recherche de lieux, catégories proches, itinéraires piéton, vélo, voiture et bus, réseau TCAT en temps réel, favoris locaux et mode hors ligne.

## Points forts

- Carte MapLibre avec fonds plan, satellite et relief
- Recherche française biaisée vers Troyes avec la Base Adresse Nationale et Photon
- Catégories OpenStreetMap autour de Troyes avec Overpass, triées par distance
- Itinéraires OSRM gratuits, sans clé, avec étapes en français
- Bus en direct : positions GPS TCAT et prochains passages temps réel, clic sur un bus pour le suivre, filtres par ligne
- Arrêts, lignes et prochains passages du réseau TCAT
- Favoris, statistiques et signalements conservés uniquement dans le navigateur
- Thème clair ou sombre, interface responsive et PWA installable
- Sources et vie privée visibles dans le panneau Couches

## Lancer en local

Le projet est statique : servez simplement le dossier avec un serveur HTTP local, puis ouvrez `index.html` depuis ce serveur.

```bash
python -m http.server 4173
```

L’application sera disponible sur `http://localhost:4173`.

## Tests

```bash
npm test
npm run check
```

## Configuration et données

Les options cartographiques, le point de départ et les flux TCAT sont regroupés dans `config.js`. Aucune clé API ne doit être ajoutée au navigateur.

Services ouverts utilisés :

- OpenStreetMap et OpenFreeMap pour la carte et les lieux
- Base Adresse Nationale pour les adresses françaises
- Photon pour la recherche de lieux
- Overpass pour les catégories locales
- OSRM FOSSGIS pour les itinéraires
- Flux officiels TCAT GTFS-RT publiés sur data.gouv.fr, licence ODbL, attribution CA Troyes Champagne Métropole / TCAT
- Relais gratuit `workers/tcat-relay` : le producteur TCAT redirige vers HTTP sans CORS, bloqué depuis une page HTTPS. Déployer le Worker Cloudflare gratuit puis renseigner `TCAT_RT_RELAY_BASE` dans `config.js`. Sans relais, les bus affichés sont estimés depuis les horaires et libellés comme tels, jamais comme du GPS

Les services publics gratuits ont des limites d’usage raisonnable. Si Nexus Maps grandit, prévoir un cache, un relais ou une instance auto-hébergée plutôt qu’un service payant par défaut.
