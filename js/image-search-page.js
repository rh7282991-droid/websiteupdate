/* ============================================================
   ShopNoz — image search results page  (image-search.html)
   ------------------------------------------------------------
   • modal-এ আপলোড করা ছবিটা sessionStorage থেকে নেয়
   • প্রতিটা প্রোডাক্ট কার্ডের dHash বানিয়ে মিল বের করে
   • সবচেয়ে বেশি মিল থাকা পণ্য সবার আগে, বাকিগুলো মিলের ক্রমে
     — ঠিক ক্যাটাগরি পেজের মতো গ্রিড, মডালের ভেতরে ছোট লিস্ট নয়
   ============================================================ */

import { rankAgainst, readQueryImage } from "./visual-search.js";

var CARD_WAIT_MS = 12000;
var POLL_MS = 250;

function $(id) { return document.getElementById(id); }

function setStatus(html) {
  var el = $("searchStatus");
  if (!el) return;
  if (!html) { el.hidden = true; el.textContent = ""; return; }
  el.innerHTML = html;
  el.hidden = false;
}

function stopLoading() {
  var el = $("searchLoading");
  if (el) el.hidden = true;
}

function showEmpty(title, text) {
  var empty = $("searchEmpty");
  var t = $("searchEmptyTitle");
  var p = $("searchEmptyText");
  if (t && title) t.textContent = title;
  if (p && text) p.textContent = text;
  if (empty) empty.hidden = false;
}

function waitForCards() {
  var grid = $("isResults");
  var started = Date.now();
  return new Promise(function (resolve) {
    if (grid && grid.querySelector(".product")) return resolve(true);
    var timer = setInterval(function () {
      if (grid && grid.querySelector(".product")) {
        clearInterval(timer);
        return resolve(true);
      }
      if (Date.now() - started > CARD_WAIT_MS) {
        clearInterval(timer);
        return resolve(false);
      }
    }, POLL_MS);
  });
}

/** কার্ডে "% মিল" চিপ ও (সেরা হলে) সোনালি ব্যাজ বসায় */
function decorate(card, similarity, isBest) {
  var body = card.querySelector(".pbody");
  var old = card.querySelector(".is-match-chip");
  if (old) old.parentNode.removeChild(old);
  var chip = document.createElement("span");
  chip.className = "is-match-chip";
  chip.textContent = similarity + "% match";
  if (body && body.firstChild) body.insertBefore(chip, body.firstChild);
  else card.appendChild(chip);

  var oldBadge = card.querySelector(".is-best-badge");
  if (oldBadge) oldBadge.parentNode.removeChild(oldBadge);
  card.classList.toggle("is-top-match", !!isBest);
  if (isBest) {
    var badge = document.createElement("div");
    badge.className = "is-best-badge";
    badge.textContent = "★ Best match";
    card.appendChild(badge);
  }
}

function paint(items, mode, gate) {
  var grid = $("isResults");
  if (!grid) return;

  var cards = Array.prototype.slice.call(grid.querySelectorAll(".product"));
  cards.forEach(function (card) { card.classList.add("hide-product"); });

  var shown = 0;
  var keep = [];

  items.forEach(function (item, index) {
    var card = item.card;
    if (!card) return;
    card.classList.remove("hide-product");
    decorate(card, item.similarity, index === 0);
    keep.push(card);
    shown += 1;
  });

  /* DOM অর্ডার = মিলের ক্রম; না-মেলা কার্ডগুলো সবার নিচে */
  keep.forEach(function (card) { grid.appendChild(card); });
  cards.forEach(function (card) {
    if (keep.indexOf(card) === -1) grid.appendChild(card);
  });

  stopLoading();

  if (!shown) {
    showEmpty(
      "No results found",
      "No dress matching this image was found — try another image, or search by name."
    );
    setStatus("");
    return;
  }

  var best = items[0];
  var note = $("isQueryNote");
  if (note) {
    note.textContent = "Best match: " + best.name + " (" + best.similarity + "%)";
  }

  if (mode === "close") {
    setStatus('Closest matches <span class="sn-search-count">(no exact match — ' +
      shown + " close items)</span>");
  } else {
    setStatus("Matching items: " + shown + ' · Best match <b>' + best.similarity + "%</b>");
  }
}

async function run() {
  var query = readQueryImage();
  var preview = $("isQueryImg");

  if (!query) {
    stopLoading();
    setStatus("No image found — please upload an image to search first.");
    showEmpty(
      "No image",
      "No image was uploaded in the previous step, or the session has expired. Go to the product page and search by image again."
    );
    if (preview) preview.style.display = "none";
    return;
  }

  if (preview) {
    preview.src = query.dataUrl;
    preview.style.display = "block";
  }

  var ready = await waitForCards();
  if (!ready) {
    stopLoading();
    setStatus("Could not load products — please check your internet and try again.");
    showEmpty("Products not loaded", "Please try again in a moment or search by name.");
    return;
  }

  var res = await rankAgainst(preview);
  if (!res.ok) {
    stopLoading();
    if (res.reason === "unreadable") {
      setStatus("This image could not be read — try another image.");
      showEmpty("Image could not be read", "The image may be corrupted or too small. Please try another image.");
    } else {
      setStatus("Product images did not load — please try again in a moment.");
      showEmpty("Image match failed", "Product images are taking too long to load. Please try again.");
    }
    return;
  }

  var strong = res.items.filter(function (item) {
    return item.similarity >= res.minSimilarity;
  });

  if (strong.length) {
    paint(strong.slice(0, res.maxResults), "match", res.minSimilarity);
    return;
  }

  var near = res.items.filter(function (item) {
    return item.similarity >= res.closeSimilarity;
  }).slice(0, res.maxResults);

  if (near.length) {
    paint(near, "close", res.closeSimilarity);
    return;
  }

  paint([], "none", res.closeSimilarity);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", run, { once: true });
} else {
  run();
}
