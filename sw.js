// Compta-Budget — service worker
//
// Stratégie « réseau d'abord » : en ligne, l'appli récupère toujours la dernière
// version ; le cache ne sert que de repli hors ligne (consultation du code de l'appli ;
// les données, elles, viennent de Supabase).
// Incrémente VERSION à chaque mise en ligne.
const VERSION = "v0.10.0";
const CACHE = `compta-budget-${VERSION}`;

const ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./js/app.js",
  "./js/config.js",
  "./js/supa.js",
  "./js/db.js",
  "./js/router.js",
  "./js/util.js",
  "./js/ui.js",
  "./js/saisie.js",
  "./js/screens/mois.js",
  "./js/ofx.js",
  "./js/csv.js",
  "./js/importer.js",
  "./js/recurrences.js",
  "./js/urssaf.js",
  "./js/screens/urssaf.js",
  "./js/screens/emetteurs.js",
  "./js/screens/recurrences.js",
  "./js/screens/import.js",
  "./js/screens/accueil.js",
  "./js/screens/analyse.js",
  "./js/analyse.js",
  "./js/screens/comptes.js",
  "./js/screens/configuration.js",
  "./js/screens/connexion.js",
  "./js/screens/code.js",
  "./js/screens/motdepasse.js",
  "./js/sauvegarde.js",
  "./js/screens/demarrage.js",
  "./js/screens/parametres.js",
  "./js/screens/placeholder.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.status === 200 && response.type === "basic") {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(async () => {
        const cached = await caches.match(request);
        if (cached) return cached;
        if (request.mode === "navigate") return caches.match("./index.html");
        throw new Error("hors ligne et non mis en cache");
      })
  );
});
