/* Nexus Maps — finitions fiabilité, responsive et accessibilité. */
(() => {
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];

  function removeLoader() {
    const loader = $('#loader');
    if (!loader) return;
    loader.classList.add('gone');
    loader.setAttribute('aria-hidden', 'true');
    setTimeout(() => loader.remove(), 550);
  }
  function scheduleLoaderRemoval() {
    const canvasReady = () => Boolean($('#map canvas'));
    if (canvasReady()) {
      setTimeout(removeLoader, 350);
      return;
    }
    const observer = new MutationObserver(() => {
      if (!canvasReady()) return;
      observer.disconnect();
      setTimeout(removeLoader, 350);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => {
      observer.disconnect();
      removeLoader();
    }, 4500);
  }

  function requestMapResize() {
    window.dispatchEvent(new Event('resize'));
  }
  window.addEventListener('orientationchange', () => setTimeout(requestMapResize, 120));
  if (window.visualViewport) {
    let timer = null;
    window.visualViewport.addEventListener('resize', () => {
      clearTimeout(timer);
      timer = setTimeout(requestMapResize, 120);
    });
  }
  document.addEventListener('click', event => {
    if (event.target.closest('.base-btn, #themeBtn')) {
      setTimeout(requestMapResize, 250);
      setTimeout(requestMapResize, 1000);
    }
  });

  // Le style initial de la carte doit suivre le thème choisi.
  setTimeout(() => {
    const planActive = $('.base-btn[data-base="plan"]')?.classList.contains('active');
    if (planActive) {
      window.dispatchEvent(new CustomEvent('nexusthemechange', {
        detail: { theme: document.documentElement.dataset.theme || 'dark' }
      }));
      setTimeout(requestMapResize, 350);
    }
  }, 700);

  function toast(message) {
    let element = $('.toast');
    if (!element) {
      element = document.createElement('div');
      element.className = 'toast';
      element.setAttribute('role', 'status');
      element.setAttribute('aria-live', 'polite');
      document.body.appendChild(element);
    }
    element.textContent = message;
    element.classList.add('show');
    clearTimeout(element._nexusTimer);
    element._nexusTimer = setTimeout(() => element.classList.remove('show'), 2600);
  }

  function currentPlace() {
    const coords = $('#placeCoords')?.textContent.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
    if (!coords) return null;
    return {
      name: $('#placeName')?.textContent.trim() || 'Lieu',
      lat: Number(coords[1]),
      lon: Number(coords[2])
    };
  }
  function syncSaveButton() {
    const button = $('#paSave');
    const place = currentPlace();
    if (!button || !place || typeof NexusStore === 'undefined') return;
    const saved = Boolean(NexusStore.findFavorite(place));
    button.classList.toggle('saved', saved);
    button.setAttribute('aria-pressed', String(saved));
    const label = button.querySelector('span:last-child');
    if (label) label.textContent = saved ? 'Retirer' : 'Enregistrer';
  }
  const placeCard = $('#placeCard');
  if (placeCard) {
    new MutationObserver(() => {
      syncSaveButton();
      if (placeCard.classList.contains('open')) {
        const markers = $$('.maplibregl-marker.fav-marker');
        const searchMarker = markers[markers.length - 1];
        if (searchMarker) searchMarker.dataset.searchMarker = 'true';
      }
    }).observe(placeCard, {
      attributes: true,
      childList: true,
      subtree: true,
      characterData: true
    });
  }
  document.addEventListener('click', event => {
    const button = event.target.closest('#paSave');
    if (!button || typeof NexusStore === 'undefined') return;
    const place = currentPlace();
    const existing = place && NexusStore.findFavorite(place);
    if (!existing) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const favorites = NexusStore.getFavorites();
    const index = favorites.findIndex(item => item.id === existing.id);
    NexusStore.removeFavorite(existing.id);
    const rows = $$('#favList .fav-row');
    if (rows[index]) rows[index].remove();
    const markers = $$('.maplibregl-marker.fav-marker:not([data-search-marker])');
    if (markers[index]) markers[index].remove();
    if ($('#statFav')) $('#statFav').textContent = NexusStore.getFavorites().length;
    if (!NexusStore.getFavorites().length && $('#favList')) {
      $('#favList').innerHTML = '<p class="hint">Aucun lieu enregistré.</p>';
    }
    syncSaveButton();
    toast('Lieu retiré des favoris');
  }, true);

  // Recherches récentes : suppression unitaire et effacement complet.
  function decorateRecents() {
    const section = $('#recentSection');
    const list = $('#recentList');
    if (!section || !list) return;
    const heading = section.querySelector('h3');
    if (heading && !heading.querySelector('.recent-clear')) {
      const clear = document.createElement('button');
      clear.type = 'button';
      clear.className = 'recent-clear';
      clear.textContent = 'Tout effacer';
      clear.addEventListener('click', () => {
        try { localStorage.removeItem('nexus_recent_v1'); } catch {}
        list.innerHTML = '';
        section.style.display = 'none';
      });
      heading.appendChild(clear);
    }
    [...list.querySelectorAll('.fav-row')].forEach(row => {
      if (row.querySelector('.recent-delete')) return;
      const name = row.querySelector('.fav-name')?.textContent.trim() || '';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'recent-delete';
      button.setAttribute('aria-label', 'Supprimer la recherche ' + name);
      button.textContent = '×';
      button.addEventListener('click', event => {
        event.stopPropagation();
        try {
          const recents = JSON.parse(localStorage.getItem('nexus_recent_v1') || '[]');
          const index = recents.findIndex(item => item.name === name);
          if (index >= 0) recents.splice(index, 1);
          localStorage.setItem('nexus_recent_v1', JSON.stringify(recents));
          if (!recents.length) section.style.display = 'none';
        } catch {}
        row.remove();
      });
      row.appendChild(button);
    });
  }
  const recentList = $('#recentList');
  if (recentList) {
    new MutationObserver(decorateRecents).observe(recentList, { childList: true });
    decorateRecents();
  }

  // Suggestions : fermeture propre et départ/arrivée jamais périmés.
  const selectedLabels = new Map();
  const staleFields = new Set();
  function syncRouteButton() {
    const button = $('#routeGo');
    if (!button) return;
    button.disabled = staleFields.size > 0;
    button.title = staleFields.size ? 'Choisis le lieu dans les suggestions' : '';
  }
  ['fromInput', 'toInput', 'favInput'].forEach(id => {
    const input = document.getElementById(id);
    const results = document.getElementById(id.replace('Input', 'Results'));
    if (!input || !results) return;
    input.setAttribute('aria-controls', results.id);
    input.setAttribute('aria-expanded', 'false');
    new MutationObserver(() => {
      input.setAttribute('aria-expanded', String(results.classList.contains('show')));
    }).observe(results, { attributes: true, attributeFilter: ['class'] });
    results.addEventListener('click', event => {
      const item = event.target.closest('.geo-item');
      if (!item) return;
      setTimeout(() => {
        selectedLabels.set(id, input.value);
        staleFields.delete(id);
        syncRouteButton();
      }, 0);
    });
    input.addEventListener('input', () => {
      if (id === 'favInput') return;
      if (selectedLabels.has(id) && input.value !== selectedLabels.get(id)) {
        staleFields.add(id);
      } else {
        staleFields.delete(id);
      }
      syncRouteButton();
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') results.classList.remove('show');
    });
    input.addEventListener('blur', () => {
      setTimeout(() => results.classList.remove('show'), 180);
    });
  });

  // Erreur itinéraire : action claire, en français, sans perdre les champs.
  const routeResult = $('#routeResult');
  if (routeResult) {
    new MutationObserver(() => {
      const error = routeResult.querySelector('.route-err');
      if (!error || error.querySelector('.route-retry')) return;
      const text = error.textContent.trim();
      if (!text || /Calcul|Choisis un départ/.test(text)) return;
      error.setAttribute('role', 'alert');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'route-retry';
      retry.textContent = 'Réessayer';
      retry.addEventListener('click', () => $('#routeGo')?.click());
      error.appendChild(document.createElement('br'));
      error.appendChild(retry);
    }).observe(routeResult, { childList: true, subtree: true });
  }

  // Résultats de recherche : rester visibles dans le panneau.
  const searchResults = $('#searchResults');
  if (searchResults) {
    new MutationObserver(() => {
      if (searchResults.children.length) {
        searchResults.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }).observe(searchResults, { childList: true });
  }

  function addSourcesSection() {
    const panel = $('#panelLayers');
    if (!panel || panel.querySelector('.sources-section')) return;
    const section = document.createElement('div');
    section.className = 'layer-section sources-section';
    const title = document.createElement('h3');
    title.textContent = 'Sources et vie privée';
    const intro = document.createElement('p');
    intro.textContent = 'Sans compte. Favoris, signalements et recherches récentes restent sur cet appareil. ' +
      'Les recherches et itinéraires envoient seulement le texte ou les coordonnées nécessaires aux services ouverts ci-dessous.';
    const list = document.createElement('div');
    list.className = 'sources-list';
    [
      ['OpenStreetMap', 'carte et lieux', 'https://www.openstreetmap.org/copyright'],
      ['Base Adresse Nationale', 'adresses françaises', 'https://adresse.data.gouv.fr'],
      ['Photon', 'recherche de lieux', 'https://photon.komoot.io'],
      ['Overpass', 'catégories locales', 'https://overpass-api.de'],
      ['OSRM FOSSGIS', 'itinéraires', 'https://routing.openstreetmap.de'],
      ['TCAT', 'bus et temps réel', 'https://www.data.gouv.fr']
    ].forEach(([name, detail, href]) => {
      const link = document.createElement('a');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const strong = document.createElement('strong');
      strong.textContent = name;
      const span = document.createElement('span');
      span.textContent = detail;
      link.append(strong, span);
      list.appendChild(link);
    });
    section.append(title, intro, list);
    panel.appendChild(section);
  }

  scheduleLoaderRemoval();
  addSourcesSection();
  syncSaveButton();
  requestMapResize();
})();
