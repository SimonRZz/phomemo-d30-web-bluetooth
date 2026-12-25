const CACHE = "phomemo-d30-v2";

// Resolve paths relative to the SW's own location so the app works both on
// localhost (/) and on GitHub Pages (/phomemo-d30-web-bluetooth/).
const BASE = new URL("./", self.location).href;

// Local assets — pre-cached on install so the app works fully offline
const LOCAL_ASSETS = [
	BASE,
	BASE + "index.html",
	BASE + "index.js",
	BASE + "index.css",
	BASE + "src/connection.js",
	BASE + "src/printer.js",
	BASE + "manifest.json",
	BASE + "icon.svg",
	BASE + "icon-maskable.svg",
];

// CDN assets — also pre-cached so the app works without internet access
const CDN_ASSETS = [
	"https://cdnjs.cloudflare.com/ajax/libs/bootstrap/5.3.3/css/bootstrap.min.css",
	"https://cdnjs.cloudflare.com/ajax/libs/bootstrap/5.3.3/js/bootstrap.min.js",
	"https://cdnjs.cloudflare.com/ajax/libs/jsbarcode/3.11.6/JsBarcode.all.min.js",
	"https://cdnjs.cloudflare.com/ajax/libs/qrcode/1.5.1/qrcode.min.js",
	"https://cdn.jsdelivr.net/npm/canvas-txt@4.1.1/+esm",
];

self.addEventListener("install", (event) => {
	event.waitUntil(
		caches.open(CACHE).then((cache) =>
			cache.addAll([
				// Bypass the HTTP cache, so that no outdated files are stored
				...LOCAL_ASSETS.map((url) => new Request(url, { cache: "reload" })),
				...CDN_ASSETS,
			])
		)
	);
	// Activate immediately without waiting for existing tabs to close
	self.skipWaiting();
});

self.addEventListener("activate", (event) => {
	// Remove any caches from older versions
	event.waitUntil(
		caches
			.keys()
			.then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
	);
	self.clients.claim();
});

// Always prefer the deployed version, and only use the cache while offline
const networkFirst = async (request) => {
	try {
		const response = await fetch(request, { cache: "no-cache" });
		if (response.ok) {
			const cache = await caches.open(CACHE);
			await cache.put(request, response.clone());
		}
		return response;
	} catch (err) {
		const cached = await caches.match(request);
		if (cached) return cached;
		throw err;
	}
};

// CDN URLs contain a version, so their content never changes
const cacheFirst = async (request) => (await caches.match(request)) ?? fetch(request);

self.addEventListener("fetch", (event) => {
	// Only handle GET requests
	if (event.request.method !== "GET") return;

	const isLocal = event.request.url.startsWith(BASE);
	event.respondWith(isLocal ? networkFirst(event.request) : cacheFirst(event.request));
});
