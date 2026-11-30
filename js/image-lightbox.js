/* ============================================================
   ShopNoz — full-screen image viewer (Quick Details)
   ------------------------------------------------------------
   Quick Details মডালের প্রোডাক্ট ছবিতে ক্লিক করলে পুরো স্ক্রিনে
   ছবিটা খোলে। গ্যালারি থাকলে বাম/ডান তীর বা স্বাইপে বদলানো যায়,
   ছবিতে ট্যাপ করলে জুম হয়, Esc/ব্যাকগ্রাউন্ডে বন্ধ হয়।

   Public API: window.ShopNozLightbox.open(urls, startIndex) / close()
   ============================================================ */
(function () {
  "use strict";

  var overlay = null;
  var imgEl = null;
  var counterEl = null;
  var prevBtn = null;
  var nextBtn = null;
  var list = [];
  var index = 0;
  var zoomed = false;
  var lastFocus = null;

  function validate(url) {
    var u = String(url || "").trim();
    if (!u) return "";
    if (/^(https?:|data:image\/|blob:|\/|assets\/|\.{0,2}\/)/i.test(u)) return u;
    return "";
  }

  function dedupe(urls) {
    var out = [];
    (urls || []).forEach(function (u) {
      var v = validate(u);
      if (v && out.indexOf(v) === -1) out.push(v);
    });
    return out;
  }

  function build() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "sn-lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Product image");
    overlay.innerHTML =
      '<button class="sn-lb-close" type="button" aria-label="Close image">&times;</button>' +
      '<button class="sn-lb-nav sn-lb-prev" type="button" aria-label="Previous image">&#8249;</button>' +
      '<button class="sn-lb-nav sn-lb-next" type="button" aria-label="Next image">&#8250;</button>' +
      '<div class="sn-lb-stage"><img class="sn-lb-img" alt="" decoding="async"></div>' +
      '<div class="sn-lb-count" aria-live="polite"></div>';

    document.body.appendChild(overlay);
    imgEl = overlay.querySelector(".sn-lb-img");
    counterEl = overlay.querySelector(".sn-lb-count");
    prevBtn = overlay.querySelector(".sn-lb-prev");
    nextBtn = overlay.querySelector(".sn-lb-next");

    overlay.querySelector(".sn-lb-close").addEventListener("click", close);
    prevBtn.addEventListener("click", function (e) { e.stopPropagation(); step(-1); });
    nextBtn.addEventListener("click", function (e) { e.stopPropagation(); step(1); });

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay || e.target.classList.contains("sn-lb-stage")) close();
    });

    imgEl.addEventListener("click", function (e) {
      e.stopPropagation();
      zoomed = !zoomed;
      imgEl.classList.toggle("is-zoomed", zoomed);
    });

    /* স্পর্শে সোয়াইপ */
    var startX = 0, startY = 0, moved = false;
    overlay.addEventListener("touchstart", function (e) {
      if (!e.touches || !e.touches.length) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      moved = false;
    }, { passive: true });
    overlay.addEventListener("touchmove", function () {
      moved = true;
    }, { passive: true });
    overlay.addEventListener("touchend", function (e) {
      if (!moved || !e.changedTouches || !e.changedTouches.length) return;
      var dx = e.changedTouches[0].clientX - startX;
      var dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
    }, { passive: true });
  }

  function paint() {
    if (!imgEl || !list.length) return;
    zoomed = false;
    imgEl.classList.remove("is-zoomed");
    imgEl.src = list[index];
    imgEl.alt = "Product image " + (index + 1);
    if (counterEl) counterEl.textContent = list.length > 1 ? (index + 1) + " / " + list.length : "";
    if (prevBtn) prevBtn.hidden = list.length < 2;
    if (nextBtn) nextBtn.hidden = list.length < 2;
  }

  function step(dir) {
    if (list.length < 2) return;
    index = (index + dir + list.length) % list.length;
    paint();
  }

  function open(urls, startIndex) {
    build();
    var items = dedupe(urls);
    if (!items.length) return false;
    list = items;
    index = Math.max(0, Math.min(Number(startIndex) || 0, items.length - 1));
    lastFocus = document.activeElement;
    paint();
    overlay.classList.add("is-open");
    document.body.classList.add("sn-lb-open");
    return true;
  }

  function close() {
    if (!overlay) return;
    overlay.classList.remove("is-open");
    document.body.classList.remove("sn-lb-open");
    imgEl.removeAttribute("src");
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch (e) { /* ignore */ } }
  }

  document.addEventListener("keydown", function (e) {
    if (!overlay || !overlay.classList.contains("is-open")) return;
    if (e.key === "Escape") { e.stopPropagation(); close(); }
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "ArrowRight") step(1);
  }, true);

  window.ShopNozLightbox = { open: open, close: close };

  /* ---------- Quick Details ছবিতে ক্লিক ধরা ---------- */
  function imagesForCurrentProduct() {
    var urls = [];

    /* ১) মডালের নিজের গ্যালারি স্ট্রিপ — এখানেই প্রোডাক্টের সব ছবি
       (data-images থেকে) থাকে। তাই লাইটবক্সে সব ছবিই আসবে। */
    var strip = document.querySelectorAll(".shopnoz-modal-gallery-thumb");
    if (strip.length) {
      Array.prototype.forEach.call(strip, function (t) {
        var s = t.getAttribute("src");
        if (s) urls.push(s);
      });
    }

    /* ২) বড় (মেইন) ছবিটা — কোনো কারণে স্ট্রিপে না থাকলে যোগ হবে */
    var main = document.getElementById("shopnozGalleryMainImage") ||
               document.getElementById("demoModalImg");
    if (main && main.getAttribute("src")) urls.push(main.getAttribute("src"));

    /* ৩) পুরোনো পথ: state.row-এর image_url + gallery (থাকলে) */
    if (!urls.length) {
      try {
        var st = window.ShopNozProductExtras && window.ShopNozProductExtras.state
          ? window.ShopNozProductExtras.state()
          : null;
        var row = st && st.row;
        if (row) {
          if (row.image_url) urls.push(row.image_url);
          if (Array.isArray(row.gallery)) urls = urls.concat(row.gallery);
        }
      } catch (e) { /* ignore */ }
    }

    return dedupe(urls);
  }

  document.addEventListener("click", function (event) {
    var target = event.target;
    if (!target || !target.closest) return;

    /* থাম্বনেইল স্ট্রিপের ছোট ছবি: ক্লিকে শুধু বড় মেইন ছবি বদলাবে
       (নিজস্ব gallery handler সামলায়) — লাইটবক্স খুলবে না। */
    if (target.closest(".shopnoz-modal-gallery-thumb, .sn-thumb")) return;

    var img = target.closest("#demoModalImg, .demo-modal-img img, #demoModalModalImg, .px-gallery img");
    if (!img) return;
    /* গ্যালারি থাম্বনেইলে থাকা ছবিগুলোও ক্লিকযোগ্য */
    event.preventDefault();
    event.stopPropagation();

    var urls = imagesForCurrentProduct();
    var start = 0;
    var clicked = img.getAttribute("src");
    var at = clicked ? urls.indexOf(clicked) : -1;
    if (at > -1) start = at;
    open(urls, start);
  }, true);

  /* মোডাল বন্ধ হলে লাইটবক্সও বন্ধ */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest(".demo-close") && overlay && overlay.classList.contains("is-open")) close();
  }, true);
})();
