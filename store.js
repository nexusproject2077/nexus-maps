/* ============================================================
   Nexus Maps — Stockage local (favoris + signalements)
   Tout reste dans le navigateur, sans compte ni serveur.
   ============================================================ */
const NexusStore = (() => {
  const KEY_FAV = "nexus_favorites_v1";
  const KEY_REP = "nexus_reports_v1";

  function read(key) {
    try {
      const value = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }
  function validPoint(item) {
    return item && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lon));
  }
  function samePlace(a, b) {
    return validPoint(a) && validPoint(b) &&
      Math.abs(Number(a.lat) - Number(b.lat)) < 1e-5 &&
      Math.abs(Number(a.lon) - Number(b.lon)) < 1e-5;
  }
  function emit(name, detail) {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    }
  }

  function getFavorites() { return read(KEY_FAV).filter(validPoint); }
  function findFavorite(place) {
    return getFavorites().find(favorite => samePlace(favorite, place)) || null;
  }
  function addFavorite(fav) {
    if (!validPoint(fav)) return getFavorites();
    const list = getFavorites();
    if (list.some(item => samePlace(item, fav))) return list;
    list.push({
      name: String(fav.name || "Lieu").slice(0, 160),
      lat: Number(fav.lat),
      lon: Number(fav.lon),
      id: Date.now()
    });
    write(KEY_FAV, list);
    emit("nexus:favorites-changed", { favorites: list });
    return list;
  }
  function removeFavorite(id) {
    const list = getFavorites().filter(item => item.id !== id);
    write(KEY_FAV, list);
    emit("nexus:favorites-changed", { favorites: list });
    return list;
  }
  function removeFavoriteAt(place) {
    const found = findFavorite(place);
    return found ? removeFavorite(found.id) : getFavorites();
  }
  function toggleFavorite(place) {
    const found = findFavorite(place);
    if (found) {
      removeFavorite(found.id);
      return { saved: false, favorites: getFavorites() };
    }
    addFavorite(place);
    return { saved: true, favorites: getFavorites() };
  }

  function getReports() { return read(KEY_REP).filter(validPoint); }
  function addReport(rep) {
    if (!validPoint(rep)) return getReports();
    const list = getReports();
    list.push({
      lat: Number(rep.lat),
      lon: Number(rep.lon),
      comment: String(rep.comment || "").slice(0, 240),
      date: rep.date || Date.now(),
      id: Date.now()
    });
    write(KEY_REP, list);
    emit("nexus:reports-changed", { reports: list });
    return list;
  }
  function removeReport(id) {
    const list = getReports().filter(item => item.id !== id);
    write(KEY_REP, list);
    emit("nexus:reports-changed", { reports: list });
    return list;
  }

  return {
    getFavorites,
    findFavorite,
    addFavorite,
    removeFavorite,
    removeFavoriteAt,
    toggleFavorite,
    getReports,
    addReport,
    removeReport
  };
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = NexusStore;
}
