/* ============================================================
   ShopNoz — visual similarity search (client-side only)
   ------------------------------------------------------------
   আপলোড করা ছবির dHash (8x8 = 64 bit) বের করে
   data/image-hashes.json-এর ক্যাটালগ হ্যাশের সাথে Hamming distance
   মিলিয়ে মিলে যাওয়া প্রোডাক্ট দেখায়। কোনো API লাগে না।

   হ্যাশ ফাইল না থাকলে আগের demo alert-ই ফলব্যাক।
   ============================================================ */

const HASH_URL = "data/image-hashes.json";
const MIN_SIMILARITY = 70;
const CLOSE_SIMILARITY = 50;   /* নিখুঁত মিল না পেলে যতটা কাছাকাছি দেখানো হবে */
const MAX_RESULTS = 6;

/* filterproducts-2.js যা দিয়েছিল — fallback হিসেবে রাখা */
const legacyDemoSearch = typeof window.demoImageSearch === "function" ? window.demoImageSearch : null;

let hashMap = null;
let hashAttempt = null;
let lastObjectUrl = "";

/* ---------- helpers ---------- */
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
function fileOf(url) {
  const clean = String(url || "").split("?")[0].split("#")[0];
  const base = clean.substring(clean.lastIndexOf("/") + 1);
  try {
    return decodeURIComponent(base).toLowerCase();
  } catch (e) {
    return base.toLowerCase();
  }
}

/* ---------- hash ---------- */
async function loadHashes() {
  if (hashMap) return hashMap;
  if (hashAttempt) return hashAttempt;
  hashAttempt = fetch(HASH_URL, { cache: "force-cache" })
    .then((res) => {
      if (!res || !res.ok) throw new Error("missing");
      return res.json();
    })
    .then((doc) => {
      const images = doc && doc.images;
      if (!images || typeof images !== "object") throw new Error("bad");
      const clean = {};
      Object.keys(images).forEach((k) => {
        const hex = String(images[k] || "");
        if (/^[0-9a-f]{16}$/i.test(hex)) clean[String(k).toLowerCase()] = hex.toLowerCase();
      });
      hashMap = clean;
      return hashMap;
    })
    .catch(() => {
      hashMap = null;
      return null;
    });
  return hashAttempt;
}

function dhashOf(image) {
  const canvas = document.createElement("canvas");
  canvas.width = 9;
  canvas.height = 8;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return "";
  ctx.imageSmoothingEnabled = true;
  try { ctx.imageSmoothingQuality = "high"; } catch (e) { /* ignore */ }
  ctx.drawImage(image, 0, 0, 9, 8);

  let data;
  try {
    data = ctx.getImageData(0, 0, 9, 8).data;
  } catch (e) {
    return "";
  }
  const gray = new Array(72);
  for (let i = 0; i < 72; i += 1) {
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }
  let hex = "";
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 8; col += 4) {
      const base = row * 9 + col;
      let nibble = 0;
      for (let b = 0; b < 4; b += 1) {
        nibble = (nibble << 1) | (gray[base + b] > gray[base + b + 1] ? 1 : 0);
      }
      hex += nibble.toString(16);
    }
  }
  return hex;
}

function hamming(a, b) {
  try {
    let x = BigInt("0x" + a) ^ BigInt("0x" + b);
    let n = 0;
    while (x > 0n) {
      n += Number(x & 1n);
      x >>= 1n;
    }
    return n;
  } catch (e) {
    return 64;
  }
}


/* ---------- runtime hash (JSON-এ হ্যাশ না থাকলে) ---------- */
const runtimeHashes = new Map();

async function hashImageEl(entry) {
  const file = entry && entry.file;
  if (!file) return "";
  if (runtimeHashes.has(file)) return runtimeHashes.get(file);

  let hex = "";
  try {
    const src = entry.src;
    if (src) {
      const probe = new Image();
      probe.crossOrigin = "anonymous";     /* Supabase bucket ACAO: * */
      probe.decoding = "async";
      probe.src = src;
      if (probe.decode) { try { await probe.decode(); } catch (e) { /* ignore */ } }
      if (probe.naturalWidth) hex = dhashOf(probe);
    }
  } catch (e) {
    hex = "";
  }

  runtimeHashes.set(file, hex);
  return hex;
}

/* ---------- page catalog (DOM-based, DB ছাড়াও কাজ করে) ---------- */
function catalogFromDom() {
  const map = new Map();
  document.querySelectorAll(".product").forEach((card) => {
    const img = card.querySelector(".photo img");
    if (!img) return;
    const file = fileOf(img.getAttribute("src"));
    if (!file || map.has(file)) return;
    const name = String(card.querySelector("h3")?.textContent || "").trim();
    if (!name) return;
    map.set(file, {
      file,
      name,
      price: String(card.querySelector(".price b")?.textContent || "").trim(),
      card,
      img,
      src: img.currentSrc || img.src || img.getAttribute("src") || ""
    });
  });
  return map;
}

/* ---------- results ---------- */
function resultsHost(modal) {
  if (!modal) return null;
  const box = modal.querySelector(".image-box");
  if (!box) return null;
  let host = box.querySelector("#snVsResults");
  if (!host) {
    host = document.createElement("div");
    host.id = "snVsResults";
    host.className = "sn-vs-results";
    box.appendChild(host);
  }
  return host;
}

function renderResults(host, items, mode) {
  if (!items.length) {
    host.innerHTML = '<p class="sn-vs-msg">No close matches found — try another image.</p>';
    return;
  }
  const title = mode === "close"
    ? "Closest Matches (No exact match)"
    : "Matching Products";
  host.innerHTML =
    `<p class="sn-vs-title">${title}</p>` +
    '<div class="sn-vs-grid">' +
    items.map((item) => `
      <button class="sn-vs-item" type="button" data-file="${esc(item.file)}">
        <span class="sn-vs-thumb"><img src="${esc(item.src || ("assets/img/" + item.file))}" alt="${esc(item.name)}" loading="lazy"></span>
        <span class="sn-vs-chip">${item.similarity}% match</span>
        <span class="sn-vs-name">${esc(item.name)}</span>
        <span class="sn-vs-price">${esc(item.price || "")}</span>
      </button>`).join("") +
    "</div>";
}

async function ensureDecoded(img) {
  if (!img) return false;
  if (img.decode) {
    try { await img.decode(); } catch (e) { /* ignore */ }
  }
  return true;
}

/* ---------- reusable ranking (অন্য পেজ থেকেও ব্যবহার হয়) ---------- */
export async function rankAgainst(imgEl) {
  if (!imgEl) return { ok: false, reason: "noimage", items: [] };
  const hashes = (await loadHashes()) || {};
  await ensureDecoded(imgEl);
  const target = dhashOf(imgEl);
  if (!target || target.length !== 16) return { ok: false, reason: "unreadable", items: [] };

  const catalog = catalogFromDom();
  if (!catalog.size) return { ok: false, reason: "nocatalog", items: [] };

  const entries = Array.from(catalog.values());
  const hashesFor = await Promise.all(entries.map(async (entry) => (
    hashes[entry.file] ? hashes[entry.file] : await hashImageEl(entry)
  )));

  const ranked = [];
  entries.forEach((entry, i) => {
    const h = hashesFor[i];
    if (!h || h.length !== 16) return;
    const dist = hamming(target, h);
    const similarity = Math.max(0, Math.round((1 - dist / 64) * 100));
    ranked.push({
      file: entry.file, name: entry.name, price: entry.price,
      src: entry.src, card: entry.card, similarity, dist
    });
  });
  ranked.sort((a, b) => b.similarity - a.similarity || a.dist - b.dist);

  return {
    ok: true,
    items: ranked,
    minSimilarity: MIN_SIMILARITY,
    closeSimilarity: CLOSE_SIMILARITY,
    maxResults: MAX_RESULTS
  };
}

/* ---------- আপলোড করা ছবি পরের পেজে নেওয়া ---------- */
let currentFileName = "";

function downscaleToDataUrl(imgEl, max) {
  const w0 = imgEl.naturalWidth || imgEl.width || 0;
  const h0 = imgEl.naturalHeight || imgEl.height || 0;
  if (!w0 || !h0) return "";
  const scale = Math.min(1, max / Math.max(w0, h0));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w0 * scale));
  canvas.height = Math.max(1, Math.round(h0 * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
  try {
    return canvas.toDataURL("image/jpeg", 0.82);
  } catch (e) {
    return "";
  }
}

export function rememberQueryImage(imgEl) {
  const dataUrl = downscaleToDataUrl(imgEl, 720);
  if (!dataUrl) return false;
  try {
    sessionStorage.setItem("sn_vs_query_image", dataUrl);
    sessionStorage.setItem("sn_vs_query_at", String(Date.now()));
    sessionStorage.setItem("sn_vs_query_name", currentFileName || "");
    return true;
  } catch (e) {
    return false;
  }
}

export function readQueryImage() {
  try {
    const dataUrl = sessionStorage.getItem("sn_vs_query_image") || "";
    const at = Number(sessionStorage.getItem("sn_vs_query_at") || 0);
    const name = sessionStorage.getItem("sn_vs_query_name") || "";
    if (!dataUrl) return null;
    /* ৩০ মিনিটের পুরনো ছবি আর দেখাই না */
    if (at && Date.now() - at > 30 * 60 * 1000) return null;
    return { dataUrl, at, name };
  } catch (e) {
    return null;
  }
}

async function runSearch() {
  const modal = document.getElementById("imageSearchModal");
  const preview = document.getElementById("imagePreview");
  if (!preview || !preview.getAttribute("src")) {
    alert("Please upload an image first.");
    return;
  }
  const host = resultsHost(modal);
  if (host) host.innerHTML = '<p class="sn-vs-msg">Matching your image…</p>';

  const res = await rankAgainst(preview);
  if (!res.ok) {
    const msg = res.reason === "unreadable"
      ? "This image could not be read — try another image."
      : "The catalog did not load — please try again on the products page.";
    if (host) host.innerHTML = '<p class="sn-vs-msg">' + msg + "</p>";
    return;
  }
  const ranked = res.items;

  const strong = ranked.filter((r) => r.similarity >= MIN_SIMILARITY);
  if (strong.length) {
    renderResults(host, strong.slice(0, MAX_RESULTS), "match");
    return;
  }

  /* নিখুঁত মিল না পেলেও অন্ধকারে রেখে দিই না — সবচেয়ে কাছাকাছি কয়েকটা দেখাই */
  const near = ranked.filter((r) => r.similarity >= CLOSE_SIMILARITY).slice(0, 3);
  if (near.length) {
    renderResults(host, near, "close");
    return;
  }

  renderResults(host, []);
}

/* ---------- click a result → page-এ সেই কার্ড দেখানো ---------- */
function jumpToProduct(file) {
  const entry = catalogFromDom().get(file);
  if (!entry) return;
  const modal = document.getElementById("imageSearchModal");
  if (modal) modal.classList.remove("active");
  const card = entry.card;
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.classList.add("sn-flash");
  setTimeout(() => card.classList.remove("sn-flash"), 1800);
}

/* ---------- modal (products page-এ markup না থাকলে নিজেই বানায়) ---------- */
function ensureModal() {
  let modal = document.getElementById("imageSearchModal");
  if (modal) return modal;
  modal = document.createElement("div");
  modal.className = "image-modal";
  modal.id = "imageSearchModal";
  modal.innerHTML = `
    <div class="image-box">
      <div class="image-head">
        <h3>Search by Image</h3>
        <button class="close-image" type="button" onclick="closeImageSearch(event)">×</button>
      </div>
      <label class="upload-area" for="dressImageInput">
        <b>📸 Upload Dress Image</b>
        <span>Upload a dress photo to find similar products.</span>
      </label>
      <input id="dressImageInput" type="file" accept="image/*" hidden onchange="previewDressImage(event)">
      <img id="imagePreview" alt="Dress preview">
      <div style="display:grid;gap:12px;margin-top:16px">
        <button class="btn gold image-search-go" type="button" onclick="demoImageSearch()">Search Similar Products</button>
        <button class="btn dark" type="button" onclick="closeImageSearch(event)">Cancel</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  return modal;
}

/* ---------- upload box ↔ preview state ---------- */
/* ছবি আপলোড হয়ে গেলে বড় "Upload Dress Image" বক্সটা লুকিয়ে যায়,
   বদলে ছোট "অন্য ছবি দিন" বাটন আসে — যাতে আবার ছবি বদলানো যায়। */
function ensureChangeStyle() {
  if (document.getElementById("sn-vs-change-style")) return;
  const style = document.createElement("style");
  style.id = "sn-vs-change-style";
  style.textContent =
    "#imageSearchModal .upload-area[data-sn-hidden='1']{display:none!important}" +
    "#imageSearchModal .sn-vs-change{display:none;align-items:center;justify-content:center;gap:.4rem;" +
    "width:100%;margin:12px 0 0;padding:11px 14px;border-radius:16px;cursor:pointer;" +
    "border:1px dashed rgba(216,178,92,.45);background:rgba(216,178,92,.07);" +
    "color:#f2d27a;font:800 .86rem/1.4 Inter,'Noto Sans Bengali',Arial,sans-serif}" +
    "#imageSearchModal .sn-vs-change:hover{background:rgba(216,178,92,.13)}" +
    "#imageSearchModal .sn-vs-change[data-sn-show='1']{display:flex}";
  (document.head || document.documentElement).appendChild(style);
}

function syncUploadBox() {
  const modal = document.getElementById("imageSearchModal");
  if (!modal) return;
  ensureChangeStyle();

  const preview = modal.querySelector("#imagePreview");
  const drop = modal.querySelector(".upload-area");
  const hasImage = Boolean(preview && preview.getAttribute("src"));
  const showChange = hasImage;

  if (drop) {
    if (showChange) drop.setAttribute("data-sn-hidden", "1");
    else drop.removeAttribute("data-sn-hidden");
  }

  let change = modal.querySelector(".sn-vs-change");
  if (!change && showChange) {
    change = document.createElement("button");
    change.type = "button";
    change.className = "sn-vs-change";
    change.innerHTML = '<span aria-hidden="true">🔄</span><span>Change Image</span>';
    change.addEventListener("click", function () {
      const input = document.getElementById("dressImageInput");
      if (input) input.click();
    });
    const box = modal.querySelector(".image-box") || modal;
    if (preview && preview.parentNode === box) box.insertBefore(change, preview.nextSibling);
    else box.appendChild(change);
  }
  if (change) {
    if (showChange) change.setAttribute("data-sn-show", "1");
    else change.removeAttribute("data-sn-show");
  }
}

window.SHOPNOZ_VS_SYNC = syncUploadBox;

/* ---------- global wiring ---------- */
window.SHOPNOZ_VS_RANK = rankAgainst;
window.SHOPNOZ_VS_REMEMBER = rememberQueryImage;
window.SHOPNOZ_VISUAL_SEARCH = {
  search: runSearch,
  load: loadHashes,
  hasHash: () => Boolean(hashMap)
};

/* index.html-এ filterproducts-2.js আগেই openImageSearch বসায় —
   তাই guard না রেখে override করি, যাতে বক্স-সিঙ্ক সব পেজেই চলে। */
window.openImageSearch = function openImageSearch(event) {
  if (event && event.preventDefault) event.preventDefault();
  const modal = ensureModal();
  modal.classList.add("active");
  if (window.SHOPNOZ_VISUAL_SEARCH && typeof window.SHOPNOZ_VISUAL_SEARCH.load === "function") {
    try { window.SHOPNOZ_VISUAL_SEARCH.load(); } catch (e) { /* ignore */ }
  }
  /* আগেই ছবি দেওয়া থাকলে বক্স লুকানোই থাকে */
  syncUploadBox();
  return false;
};

if (typeof window.closeImageSearch !== "function") {
  window.closeImageSearch = function closeImageSearch(event) {
    if (event && event.preventDefault) event.preventDefault();
    const modal = document.getElementById("imageSearchModal");
    if (modal) modal.classList.remove("active");
    return false;
  };
}

window.previewDressImage = function previewDressImage(event) {
  const file = event && event.target && event.target.files && event.target.files[0];
  const preview = document.getElementById("imagePreview");
  if (!file || !preview) return;
  if (lastObjectUrl) {
    try { URL.revokeObjectURL(lastObjectUrl); } catch (e) { /* ignore */ }
  }
  lastObjectUrl = URL.createObjectURL(file);
  currentFileName = file.name || "";
  preview.src = lastObjectUrl;
  preview.style.display = "block";
  const host = document.getElementById("snVsResults");
  if (host) host.innerHTML = "";
  /* ছবি এসে গেছে — আপলোড বক্স লুকাও, "অন্য ছবি দিন" দেখাও */
  syncUploadBox();
};

window.demoImageSearch = function demoImageSearch() {
  const preview = document.getElementById("imagePreview");
  if (!preview || !preview.getAttribute("src")) {
    alert("Please upload an image first.");
    return false;
  }
  /* ছবিটা সাথে নিয়ে আলাদা রেজাল্ট পেজে যাই (একই পেজে ইনলাইন না) */
  if (rememberQueryImage(preview)) {
    window.location.href = "image-search.html";
    return false;
  }
  return runSearch();
};

/* ফলাফলে ট্যাপ করলে কার্ডে স্ক্রল */
document.addEventListener("click", (event) => {
  const item = event.target && event.target.closest ? event.target.closest(".sn-vs-item") : null;
  if (!item) return;
  const file = item.getAttribute("data-file");
  if (file) jumpToProduct(file);
});

window.addEventListener("load", () => {
  /* হ্যাশ ফাইল থাকলে আগেই লোড করে রাখি — ক্লিকের সময় দেরি হয় না */
  loadHashes();
});
