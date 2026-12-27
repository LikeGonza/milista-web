// Service worker minimo: la app abre al instante y muestra lo ultimo visto si no hay conexion.
const CACHE = "milista-v2";
const SHELL = ["./", "./manifest.json", "./icon.svg", "./config.js", "./logica.js", "./nube.js"];
self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) {
      const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy));
    }
    return r;
  }).catch(async () => {
    const vista = await caches.match(e.request);
    if (!vista) return Response.error();
    const cabeceras = new Headers(vista.headers); cabeceras.set("X-Guardado", "1");  // la página avisa de que no es de ahora
    return new Response(vista.body, { status: vista.status, headers: cabeceras });
  }));
});
