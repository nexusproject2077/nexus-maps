# Relais TCAT gratuit pour Nexus Maps

Pourquoi : les flux GTFS-RT officiels TCAT publiés sur data.gouv.fr
redirigent vers un serveur HTTP sans en-têtes CORS. Depuis GitHub
Pages en HTTPS, le navigateur bloque donc les positions GPS et les
prochains passages, même si les données sont publiques et gratuites
(licence ODbL, CA Troyes Champagne Métropole / TCAT).

Ce Worker Cloudflare, sur l'offre gratuite, récupère seulement les
deux flux officiels en liste blanche et les renvoie en HTTPS :

- `GET /vehicles` : positions GPS des véhicules (ressource 81543)
- `GET /trips` : mises à jour des trajets et passages (ressource 81544)
- `GET /healthz` : état du relais

Aucune clé, aucun secret, aucune donnée personnelle. Cache de
10 secondes pour rester raisonnable envers la source.

## Déployer

```bash
cd workers/tcat-relay
npx wrangler deploy
```

Puis mettre l'URL obtenue dans `config.js` :

```js
TCAT_RT_RELAY_BASE: "https://nexus-tcat-relay.<compte>.workers.dev",
```

Sans relais déployé, Nexus Maps essaie les relais publics de secours
puis l'accès direct, et affiche les bus estimés depuis les horaires
en les libellant comme tels. Il ne fabrique jamais de position GPS.
