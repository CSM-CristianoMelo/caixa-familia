// Guarda o app no aparelho para abrir sem internet.
// Ao publicar uma versão nova: aumente VERSAO aqui, APP_VERSION em app.js e o número em version.json.
const VERSAO = "caixa-v13";
const ARQUIVOS = [
  "./", "./index.html", "./app.js", "./config.js", "./manifest.webmanifest",
  "./vendor/xlsx.full.min.js",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/apple-touch-icon.png"
];
// Arquivos do app em si: busca primeiro na internet (até 3 s) para pegar sempre a versão nova;
// sem internet, usa a cópia guardada. O resto (ícones, gerador de Excel) vem direto da cópia.
const PRIMEIRO_REDE = /\/(|index\.html|app\.js|config\.js|manifest\.webmanifest)$/;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSAO)
    .then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("message", e => { if (e.data === "pular-espera") self.skipWaiting(); });

self.addEventListener("fetch", e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/version.json")) return; // sempre da internet
  e.respondWith((async () => {
    const cache = await caches.open(VERSAO);
    const chave = req.mode === "navigate" ? "./index.html" : req;
    const guardado = await cache.match(chave, { ignoreSearch: true });
    const daRede = fetch(req.mode === "navigate" ? req : new Request(req, { cache: "no-cache" })).then(r => {
      if (r && r.ok) cache.put(chave, r.clone());
      return r;
    }).catch(() => null);
    if (req.mode === "navigate" || PRIMEIRO_REDE.test(url.pathname)) {
      const limite = new Promise(res => setTimeout(() => res(null), 3000));
      const r = await Promise.race([daRede, limite]);
      if (r && r.ok) return r;
      if (guardado) { e.waitUntil(daRede); return guardado; }
      const r2 = await daRede; return r2 || Response.error();
    }
    if (guardado) { e.waitUntil(daRede); return guardado; }
    return (await daRede) || Response.error();
  })());
});
