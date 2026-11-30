/* ============================================================
   ShopNoz — service worker (PWA offline support)
   ------------------------------------------------------------
   নীতি / Strategy
   • same-origin static (css/js/img/fonts/icons): cache-first
   • navigation (HTML): network-first → cache → offline.html
   • POST/অন্য method: কখনো cache হয় না
   • Supabase / auth endpoint: সম্পূর্ণ bypass (কখনো cache নয়)
   ============================================================ */

/* ⚠️ JS/CSS cache-first — কোড বদলালে এই ভার্সন বাড়াতেই হবে,
   নাহলে পুরনো ফাইলই সার্ভ হয় আর ফিক্স কাজ করে না। */
const CACHE_VERSION = "shopnoz-v247-2026-11-30-popup-keepalive";
const STATIC_CACHE = CACHE_VERSION + "-static";
const PAGE_CACHE = CACHE_VERSION + "-pages";

const PRECACHE_ASSETS = [
  "/offline.html",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/assets/img/shopnoz-logo.png"
];

const IMAGE_CACHE = CACHE_VERSION + "-images";

const STATIC_EXT = /\.(?:css|js|mjs|woff2?|ttf|otf|eot|png|jpe?g|webp|avif|gif|svg|ico)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);
      // একটি ফাইল miss হলেও install fail করবে না
      await Promise.all(
        PRECACHE_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => {})
        )
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith("shopnoz-") && key !== STATIC_CACHE && key !== PAGE_CACHE)
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

/* Supabase স্টোরেজের পাবলিক ছবি ক্যাশ করা হয় — এতে দ্বিতীয়বার
   সাইট খুললে প্রোডাক্টের ছবিগুলো সাথে সাথে আসে। বাকি সব Supabase
   endpoint (rest/auth/realtime) আগের মতোই সম্পূর্ণ bypass। */
function isPublicStorageImage(url) {
  return (
    (url.hostname.endsWith("supabase.co") || url.hostname.endsWith("supabase.in")) &&
    url.pathname.indexOf("/storage/v1/object/public/") === 0 &&
    /\.(?:webp|jpe?g|png|avif|gif|svg)$/i.test(url.pathname)
  );
}

function isSupabaseOrAuth(url) {
  if (isPublicStorageImage(url)) return false;
  return (
    url.hostname.endsWith("supabase.co") ||
    url.hostname.endsWith("supabase.in") ||
    /\/(?:rest|auth|realtime|storage)\/v1\//.test(url.pathname) ||
    url.pathname.indexOf("/auth/") === 0 ||
    url.pathname.indexOf("/supabase/") === 0
  );
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok && (response.type === "basic" || response.type === "cors")) {
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

/* ছবি: সরাসরি ক্যাশ থেকে (mobile data বাঁচে, দ্বিতীয় ভিজিটে ইনস্ট্যান্ট)
   অ্যাডমিন ছবি বদলালে নতুন ফাইলনাম (timestamp) হয়, তাই পুরনো ক্যাশ আটকে যায় না। */
async function imageCacheFirst(request) {
  const cache = await caches.open(IMAGE_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  const cacheable = response && (
    response.type === "opaque" ||
    (response.ok && (response.type === "cors" || response.type === "basic"))
  );
  if (cacheable) cache.put(request, response.clone()).catch(() => {});
  return response;
}

/* কোড ফাইল (js/css) — stale-while-revalidate:
   ক্যাশ থেকে সাথে সাথে চলে, ব্যাকগ্রাউন্ডে নতুন ভার্সন নামে।
   প্রতিটি ফাইলে ?v=N ভার্সন থাকে, তাই কোড আপডেট হলে URL-ই বদলায়
   (নতুন ফাইল সরাসরি নেটওয়ার্ক থেকে আসে) — পুরনো কোড আটকে থাকে না,
   আবার প্রতি ভিজিটে ৯০টা revalidate round-trip-ও লাগে না। */
async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const network = fetch(request).then((response) => {
    if (response && response.ok && response.type === "basic") {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  }).catch(() => null);

  if (cached) return cached;
  const fresh = await network;
  return fresh || Response.error();
}


/* কোড (js/css): network-first — সাইট আপডেট হলে সাথে সাথেই নতুন ফাইল,
   নেট নেই বা timeout হলে ক্যাশ থেকে। ক্যাশে ভাঙা ফাইল আটকে থাকতে পারে না। */
async function networkFirstCode(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await Promise.race([
      fetch(request, { cache: "no-cache" }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 4000))
    ]);
    if (response && response.ok && response.type === "basic") {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (e) {
    const cached = await cache.match(request);
    if (cached) return cached;
    return fetch(request).catch(() => Response.error());
  }
}

async function networkFirstPage(request) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    /* ⚠️ cache:"no-cache" জরুরি — নাহলে ব্রাউজারের HTTP ক্যাশে
       থাকা পুরনো HTML ফিরে আসে, আর SW সেটাই সার্ভ করে দেয়।
       এতে কোড আপডেট হলেও ব্যবহারকারী পুরনো পেজ দেখত। */
    const response = await fetch(request, { cache: "no-cache" });

    /* admin.html কখনো ক্যাশ করি না — অ্যাডমিন সবসময় লাইভ থাকুক */
    const isAdmin = /\.html$/.test(new URL(request.url).pathname) &&
                    /admin\.html$/.test(new URL(request.url).pathname);
    if (!isAdmin && response && response.ok && response.type === "basic") {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (err) {
    const cached = (await cache.match(request)) || (await caches.match(request));
    if (cached) return cached;
    const offline = await caches.match("/offline.html");
    if (offline) return offline;
    return new Response(
      "<!doctype html><meta charset='utf-8'><title>Offline</title><p style='font-family:Inter,Arial,sans-serif;padding:24px'>ইন্টারনেট সংযোগ নেই — আবার চেষ্টা করুন।</p>",
      { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
    );
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;

  // POST / PUT / DELETE ইত্যাদি কখনো intercept বা cache নয়
  if (request.method !== "GET") return;

  let url;
  try {
    url = new URL(request.url);
  } catch (e) {
    return;
  }

  // Supabase স্টোরেজের পাবলিক ছবি → cache (দ্রুত লোড)
  if (isPublicStorageImage(url)) {
    event.respondWith(imageCacheFirst(request));
    return;
  }

  // বাকি third-party + Supabase rest/auth → সম্পূর্ণ bypass
  if (url.origin !== self.location.origin) return;
  if (isSupabaseOrAuth(url)) return;

  // navigation → network-first + offline.html fallback
  if (request.mode === "navigate" || (request.headers.get("accept") || "").includes("text/html")) {
    event.respondWith(networkFirstPage(request));
    return;
  }

  // same-origin static asset
  if (STATIC_EXT.test(url.pathname) || url.pathname === "/manifest.webmanifest") {
    const isCode = /\.(?:js|mjs|css)$/i.test(url.pathname);
    event.respondWith(
      isCode
        ? networkFirstCode(request, STATIC_CACHE)
        : cacheFirst(request, STATIC_CACHE)
    );
  }
});
