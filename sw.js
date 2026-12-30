/* SellBOX+: щоб застосунок і каса відкривались без інтернету.
   Дані з бази сюди не потрапляють (це робить сам застосунок у своєму сховищі). */
const PAGES = "sb-pages-v2";
const STATIC = "sb-static-v1";
const IMAGES = "sb-images-v1";
const SCOPE = self.registration.scope; // напр. https://.../sellbox-site/

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keep = [PAGES, STATIC, IMAGES];
    for (const k of await caches.keys()) if (k.startsWith("sb-") && !keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

// Застосунок просить заздалегідь запам'ятати сторінку каси разом з її файлами
self.addEventListener("message", (e) => {
  const d = e.data || {};
  if (d.type !== "warm" || !Array.isArray(d.urls)) return;
  e.waitUntil((async () => {
    for (const u of d.urls) {
      try {
        const res = await fetch(u, { credentials: "same-origin" });
        if (!res.ok) continue;
        const copy = res.clone();
        await (await caches.open(PAGES)).put(u, copy);
        const html = await res.text();
        const files = new Set(html.match(/\/[A-Za-z0-9_\-./]*_next\/static\/[^"'\\\s<>)]+/g) || []);
        const st = await caches.open(STATIC);
        for (const f of files) {
          const url = new URL(f, SCOPE).href.replace(/([^:])\/\/+/g, "$1/");
          if (await st.match(url)) continue;
          try { const r = await fetch(url); if (r.ok) await st.put(url, r); } catch (_) { /* пропускаємо */ }
        }
      } catch (_) { /* без інтернету нічого не робимо */ }
    }
  })());
});

const timeout = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms));

async function networkFirst(req) {
  const cache = await caches.open(PAGES);
  try {
    const res = await Promise.race([fetch(req, { cache: "no-cache" }), timeout(4000)]);
    if (res && res.ok && (res.headers.get("content-type") || "").includes("text/html")) cache.put(req, res.clone());
    return res;
  } catch (_) {
    const hit = (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
    if (hit) return hit;
    if (req.mode === "navigate") {
      const cash = await cache.match(new URL("cash/", SCOPE).href);
      if (cash) return cash;
    }
    return new Response("Немає інтернету", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  const net = fetch(req).then((res) => { if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone()); return res; }).catch(() => null);
  return hit || (await net) || new Response("", { status: 504 });
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Фото товарів із сховища Supabase: показуємо запам'ятане, оновлюємо у фоні
  if (url.pathname.includes("/storage/v1/object/public/item-photos/")) { e.respondWith(staleWhileRevalidate(req, IMAGES)); return; }
  if (url.origin !== self.location.origin) return; // решту (дані, шрифти) не чіпаємо
  if (url.pathname.includes("/_next/static/")) { e.respondWith(cacheFirst(req, STATIC)); return; }
  if (!url.href.startsWith(SCOPE)) return;
  if (url.pathname.endsWith("/sw.js")) return;
  // Лише відкриття сторінок. Службові запити Next.js (_rsc, .txt) не чіпаємо
  if (req.mode !== "navigate" || url.searchParams.has("_rsc")) return;
  e.respondWith(networkFirst(req));
});
