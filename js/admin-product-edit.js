/* ============================================================
   ShopNoz — নির্ভরযোগ্য Product Edit ফিল
   পুরনো enterEditMode ব্লক-স্কোপে থাকায় ফর্ম খালি থেকে যেত।
   এই মডিউল নিজেই Supabase থেকে প্রোডাক্ট এনে সব ফিল্ড ভরে,
   ছবি/কালারও বসায় — কোনো ভেতরের ফাংশনের উপর নির্ভর করে না।
   ============================================================ */
(function () {
  "use strict";

  var FIELDS = {
    name: "pname",
    sku: "psku",
    price: "pprice",
    old_price: "pold",
    stock: "pstock",
    badge: "pbadge",
    image: "pimg",
    description: "pdesc",
    sort_order: "psort",
    video_url: "pvideo",
    fabric: "pfabric",
    size_guide: "psizeguide",
    fit_note: "pfitnote",
    stretch: "pstretch",
    measurements: "pmeasure"
  };

  function el(id) { return document.getElementById(id); }

  function setVal(id, value) {
    var node = el(id);
    if (!node) return;
    node.value = value == null ? "" : String(value);
  }

  function toList(v) {
    if (Array.isArray(v)) return v.filter(Boolean);
    if (typeof v === "string") return v.split(",").map(function (s) { return s.trim(); }).filter(Boolean);
    return [];
  }

  function specMap(specs) {
    var map = {};
    if (specs && typeof specs === "object" && !Array.isArray(specs)) {
      Object.keys(specs).forEach(function (k) { map[String(k).toLowerCase()] = specs[k]; });
    }
    return map;
  }

  function pick(map, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (map[keys[i]] != null && map[keys[i]] !== "") return map[keys[i]];
    }
    return "";
  }

  function waitDb(timeout) {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function poll() {
        var db = window.shopnozSupabase;
        if (db && typeof db.from === "function") return resolve(db);
        if (Date.now() - started > (timeout || 6000)) return resolve(null);
        setTimeout(poll, 120);
      })();
    });
  }


  /* ------------------------------------------------------------
     কালার চিপস — নিজস্ব রেন্ডারার (admin.js-এর ফাংশন ব্লক-স্কোপে
     থাকায় বাইরে থেকে কল করা যাচ্ছিল না)
     ------------------------------------------------------------ */
  var selectedColors = [];

  var PRESET_HEX = {
    "black": "#141414", "ivory": "#f4efe4", "beige": "#d8c6ab", "maroon": "#7b1f2b",
    "burgundy": "#5c1a2e", "red": "#c62828", "pink": "#e88ea6", "rose": "#c8748a",
    "peach": "#f0b58c", "gold": "#c9a227", "mustard": "#c9a227", "emerald": "#0f7a44",
    "green": "#2e7d32", "sea foam": "#96c7b4", "teal": "#0f6f74", "navy": "#1b2a4a",
    "blue": "#2b6cb0", "sky blue": "#8fc9e8", "purple": "#5b3b8c", "lavender": "#b9a7d6",
    "grey": "#8a8f98", "white": "#ffffff", "brown": "#6b4a2f", "silver": "#c8ccd4"
  };

  /* ------------------------------------------------------------
     রঙের কোড — প্রতিটি রঙের নামের সাথে ঠিক যে hex কোড, সেটাই
     সেভ হয় (specs.color_hex) এবং Quick Details-এর swatch-এ দেখায়।
     colorHex = { "sea foam": "#8fd3c1" }
     ------------------------------------------------------------ */
  var colorHex = {};          /* key: lowercase color name → "#rrggbb" */
  var HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

  function hexKey(name) { return String(name == null ? "" : name).trim().toLowerCase().replace(/\s+/g, " "); }

  /* "#abc" / "abc123" / "#AABBCC" → "#aabbcc" ; অবৈধ হলে "" */
  function normHex(value) {
    var v = String(value == null ? "" : value).trim();
    if (!HEX_RE.test(v)) return "";
    v = v.replace("#", "").toLowerCase();
    if (v.length === 3) v = v[0] + v[0] + v[1] + v[1] + v[2] + v[2];
    return "#" + v;
  }

  function hslToHex(h, s, l) {
    h = ((Number(h) % 360) + 360) % 360 / 360;
    s = Math.min(100, Math.max(0, Number(s))) / 100;
    l = Math.min(100, Math.max(0, Number(l))) / 100;
    function hue(p, q, t) {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    }
    var r, g, b;
    if (!s) { r = g = b = l; }
    else {
      var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
      var p = 2 * l - q;
      r = hue(p, q, h + 1 / 3); g = hue(p, q, h); b = hue(p, q, h - 1 / 3);
    }
    function part(v) { var x = Math.round(v * 255).toString(16); return x.length === 1 ? "0" + x : x; }
    return "#" + part(r) + part(g) + part(b);
  }

  /* যেকোনো CSS রঙ (hex বা hsl) → hex — color input-এ বসানোর জন্য */
  function safeHex(value) {
    var v = normHex(value);
    if (v) return v;
    var m = String(value || "").match(/hsla?\(\s*([\d.]+)[ ,]+([\d.]+)%[ ,]+([\d.]+)%/i);
    if (m) return hslToHex(m[1], m[2], m[3]);
    return "";
  }

  function hexFor(name) {
    var k = hexKey(name);
    if (colorHex[k]) return colorHex[k];
    if (PRESET_HEX[k]) return PRESET_HEX[k];
    var hit = Object.keys(PRESET_HEX).filter(function (p) { return k.indexOf(p) !== -1; })
      .sort(function (a, b) { return b.length - a.length; })[0];
    if (hit) return PRESET_HEX[hit];
    var hue = Math.abs(k.split("").reduce(function (h, c) { return h * 31 + c.charCodeAt(0); }, 0)) % 360;
    return hslToHex(hue, 48, 52);
  }

  function setHex(name, value) {
    var k = hexKey(name);
    var v = normHex(value);
    if (!k) return "";
    if (v) colorHex[k] = v; else delete colorHex[k];
    return v;
  }

  function hexMapFromSpecs(specs) {
    var out = {};
    if (typeof specs === "string") {
      try { specs = JSON.parse(specs); } catch (e) { return out; }
    }
    if (!specs || typeof specs !== "object" || Array.isArray(specs)) return out;
    var raw = null;
    Object.keys(specs).forEach(function (k) {
      if (String(k).toLowerCase() === "color_hex") raw = specs[k];
    });
    if (typeof raw === "string") {
      try { raw = JSON.parse(raw); } catch (e) { raw = null; }
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      var v = normHex(raw[k]);
      var key = hexKey(k);
      if (key && v) out[key] = v;
    });
    return out;
  }

  /* সিলেক্ট করা রঙগুলোর কোড — সেভের সময় admin.js এটাই পাঠায় */
  function getHexMap() {
    var out = {};
    selectedColors.forEach(function (c) {
      var name = String(c || "").trim();
      if (!name) return;
      out[name] = hexFor(name);
    });
    return out;
  }

  window.ShopNozColorHex = {
    get: function (name) { return colorHex[hexKey(name)] || ""; },
    set: setHex,
    hex: function (name) { return hexFor(name); },
    all: getHexMap,
    fromSpecs: function (specs) { colorHex = hexMapFromSpecs(specs); },
    clear: function () { colorHex = {}; }
  };

  /* ------------------------------------------------------------
     প্রতি রঙের ছোট বর্ণনা — specs.color_notes (স্কিমা বদল ছাড়াই)
     colorNotes = { "Cream": "Creamy off-white — Gentle neutral…" }
     ------------------------------------------------------------ */
  var colorNotes = {};   /* key: lowercase color name → note */

  function noteKey(name) { return String(name == null ? "" : name).trim().toLowerCase(); }

  function escHtml(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /* object / JSON string / null → {lowerKey: note} */
  function parseNotes(raw) {
    var out = {};
    if (typeof raw === "string") {
      try { raw = JSON.parse(raw); } catch (e) { return out; }
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    Object.keys(raw).forEach(function (k) {
      var note = raw[k];
      if (note && typeof note === "object") note = note.note != null ? note.note : "";
      note = String(note == null ? "" : note).trim();
      var nk = noteKey(k);
      if (nk && note) out[nk] = note;
    });
    return out;
  }

  /* specs (object / JSON string / null) থেকে color_notes বের করা */
  function notesFromSpecs(specs) {
    if (typeof specs === "string") {
      try { specs = JSON.parse(specs); } catch (e) { return {}; }
    }
    if (!specs || typeof specs !== "object" || Array.isArray(specs)) return {};
    var raw = null;
    Object.keys(specs).forEach(function (k) {
      if (String(k).toLowerCase() === "color_notes") raw = specs[k];
    });
    return parseNotes(raw);
  }

  /* টাইপ করা লেখা DOM থেকে তুলে রাখি (রিমুভ/অ্যাডে হারিয়ে না যায়) */
  function captureNotes() {
    var box = document.getElementById("colorNotesEditor");
    if (!box) return;
    Array.prototype.forEach.call(box.querySelectorAll("[data-color-note]"), function (inp) {
      var k = inp.getAttribute("data-color-key");
      if (!k) return;
      var v = String(inp.value == null ? "" : inp.value).trim();
      if (v) colorNotes[k] = v; else delete colorNotes[k];
    });
  }

  function renderNotes(skipCapture) {
    var box = document.getElementById("colorNotesEditor");
    if (!box) return;                       /* মডিউলটি অন্য পেজেও লোড হয় — সেখানে ব্লক নেই */
    if (!skipCapture) captureNotes();

    if (!selectedColors.length) {
      box.innerHTML = '<p class="color-notes-empty">রঙ যোগ করলে এখানে প্রতিটির বর্ণনা লেখার ঘর আসবে।</p>';
      return;
    }

    box.innerHTML = selectedColors.map(function (c, i) {
      var k = noteKey(c);
      var note = colorNotes[k] || "";
      return '<label class="color-note-row">' +
        '<span class="color-note-label"><i style="background:' + hexFor(c) + '"></i>' + escHtml(c) + '</span>' +
        '<input type="text" class="color-note-input" data-color-note="' + i + '"' +
        ' data-color-key="' + escHtml(k) + '"' +
        ' value="' + escHtml(note) + '"' +
        ' placeholder="' + escHtml(c) + ' সম্পর্কে এক লাইন (ঐচ্ছিক)" autocomplete="off">' +
        '</label>';
    }).join("");
  }

  /* কলাম যোগ/সরানো অনুযায়ীই কারেন্ট ভ্যালু অবজেক্ট — admin.js এটাই পাঠায় */
  function getNotes() {
    captureNotes();
    var out = {};
    selectedColors.forEach(function (c) {
      var n = colorNotes[noteKey(c)];
      var name = String(c || "").trim();
      if (name && n && n.trim()) out[name] = n.trim();
    });
    return out;
  }

  window.ShopNozColorNotes = {
    get: getNotes,
    set: function (raw) { colorNotes = parseNotes(raw); renderNotes(true); },
    fromSpecs: function (specs) { colorNotes = notesFromSpecs(specs); renderNotes(true); },
    /* admin.js থেকে (enterEditMode পথে) রঙ + নোট একসাথে বসানো */
    load: function (colors, specs) {
      colorHex = hexMapFromSpecs(specs);
      setColors(colors);
      colorNotes = notesFromSpecs(specs);
      renderNotes(true);
    },
    clear: function () { colorNotes = {}; colorHex = {}; renderNotes(true); }
  };

  /* টাইপ করার সাথে সাথেই মেমোরিতে রাখি */
  document.addEventListener("input", function (e) {
    var t = e.target;
    if (!t || typeof t.getAttribute !== "function") return;
    if (t.getAttribute("data-color-note") == null) return;
    var k = t.getAttribute("data-color-key");
    if (!k) return;
    var v = String(t.value == null ? "" : t.value).trim();
    if (v) colorNotes[k] = v; else delete colorNotes[k];
  });

  function paintColors() {
    var box = document.getElementById("colorSelected");
    var hidden = document.getElementById("pcolors");
    if (hidden) hidden.value = selectedColors.join(", ");

    if (box) {
      if (!selectedColors.length) {
        box.innerHTML = '<span class="color-empty">এখনো কোনো রঙ যোগ করা হয়নি</span>';
      } else {
        box.innerHTML = selectedColors.map(function (c, i) {
          var hx = hexFor(c);
          var nm = String(c).replace(/</g, "&lt;");
          return '<span class="color-chip">' +
            '<label class="cc-swatch" style="background:' + hx + '" title="রঙের কোড বদলাতে ক্লিক করুন">' +
              '<input type="color" value="' + safeHex(hx) + '" data-color-hex-name="' + nm.replace(/"/g, "&quot;") + '"' +
                ' aria-label="' + nm.replace(/"/g, "&quot;") + ' — রঙের কোড">' +
            '</label>' +
            '<span class="cc-name">' + nm + '</span>' +
            '<code class="cc-hex">' + hx.toUpperCase() + '</code>' +
            '<button type="button" data-color-rm="' + i + '" aria-label="Remove">&times;</button></span>';
        }).join("");
        Array.prototype.forEach.call(box.querySelectorAll("[data-color-rm]"), function (btn) {
          btn.addEventListener("click", function () {
            selectedColors.splice(Number(btn.getAttribute("data-color-rm")), 1);
            paintColors();
          });
        });
      }
    }

    var presets = document.getElementById("colorPresets");
    if (presets) {
      Array.prototype.forEach.call(presets.querySelectorAll("[data-color-preset]"), function (b) {
        var name = String(b.getAttribute("data-color-preset") || "").toLowerCase();
        var on = selectedColors.some(function (c) { return c.toLowerCase() === name; });
        b.classList.toggle("is-on", on);
      });
    }

    renderNotes();   /* অ্যাড / রিমুভ / প্রিসেট — সবখানেই নোট-রো আপডেট */
  }

  function setColors(list) {
    var seen = {};
    selectedColors = (Array.isArray(list) ? list : String(list || "").split(","))
      .map(function (c) { return String(c || "").trim(); })
      .filter(function (c) {
        if (!c) return false;
        var k = c.toLowerCase();
        if (seen[k]) return false;
        seen[k] = true;
        return true;
      });
    paintColors();
  }

  /* প্রিসেট / কাস্টম অ্যাড — capture phase-এ আমরাই সামলাই */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;

    var preset = t.closest("#colorPresets [data-color-preset]");
    if (preset) {
      e.preventDefault();
      e.stopPropagation();
      var name = preset.getAttribute("data-color-preset");
      var at = selectedColors.findIndex(function (c) { return c.toLowerCase() === String(name).toLowerCase(); });
      if (at === -1) selectedColors.push(name);
      else selectedColors.splice(at, 1);
      paintColors();
      return;
    }

    if (t.closest("#colorAddBtn")) {
      e.preventDefault();
      e.stopPropagation();
      var inp = document.getElementById("colorCustomInput");
      var val = inp ? inp.value.trim() : "";
      if (val) {
        var picked = customHexValue() || hexFor(val);
        selectedColors.push(val);
        setHex(val, picked);
        if (inp) inp.value = "";
        resetCustomHex();
        paintColors();
      }
    }
  }, true);

  document.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    if (!e.target) return;
    /* কোডের ঘরে Enter চাপলে কিছুই ভাঙে না */
    if (e.target.id === "colorCustomHexText") {
      e.preventDefault();
      syncCustomHex(e.target.value);
      return;
    }
    if (e.target.id !== "colorCustomInput") return;
    e.preventDefault();
    var val = e.target.value.trim();
    if (val) {
      var picked = customHexValue() || hexFor(val);
      selectedColors.push(val);
      setHex(val, picked);
      e.target.value = "";
      resetCustomHex();
      paintColors();
    }
  }, true);

  /* ------------------------------------------------------------
     রঙের কোড — কাস্টম রো-র picker ↔ hex টেক্সট, আর চিপের swatch
     ------------------------------------------------------------ */
  var customHexTouched = false;

  function customColorInput() { return document.getElementById("colorCustomHex"); }
  function customTextInput() { return document.getElementById("colorCustomHexText"); }

  function syncCustomHex(value) {
    var v = normHex(value);
    if (!v) return;
    var pick = customColorInput();
    if (pick) pick.value = v;
    var txt = customTextInput();
    if (txt) txt.value = v.toUpperCase();
  }

  function resetCustomHex() {
    customHexTouched = false;
    var txt = customTextInput();
    if (txt) txt.value = "";
  }

  function customHexValue() {
    if (!customHexTouched) return "";
    var txt = customTextInput();
    var typed = txt ? normHex(txt.value) : "";
    if (typed) return typed;
    var pick = customColorInput();
    return pick ? normHex(pick.value) : "";
  }

  /* চিপের swatch-এ রঙ বাছলে ওই রঙের কোডই সেভ হয় */
  function paintChipHex(input) {
    var nm = input.getAttribute("data-color-hex-name");
    var v = normHex(input.value);
    if (nm == null || !v) return;
    setHex(nm, v);
    var chip = input.closest ? input.closest(".color-chip") : null;
    if (!chip) return;
    var sw = chip.querySelector(".cc-swatch");
    if (sw) sw.style.background = v;
    var code = chip.querySelector(".cc-hex");
    if (code) code.textContent = v.toUpperCase();
  }

  document.addEventListener("input", function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute("data-color-hex-name") != null) { paintChipHex(t); return; }
    if (t.id === "colorCustomHex") { customHexTouched = true; syncCustomHex(t.value); return; }
    if (t.id === "colorCustomHexText") {
      customHexTouched = true;
      var v = normHex(t.value);
      if (v) { var pick = customColorInput(); if (pick) pick.value = v; }
    }
  }, true);

  document.addEventListener("change", function (e) {
    var t = e.target;
    if (!t || !t.getAttribute) return;
    if (t.getAttribute("data-color-hex-name") != null) paintChipHex(t);
  }, true);

  function fillForm(p) {
    if (!p) return;

    setVal(FIELDS.name, p.name);
    setVal(FIELDS.sku, p.sku);
    setVal(FIELDS.price, p.price != null ? p.price : "");
    setVal(FIELDS.old_price, p.old_price != null ? p.old_price : "");
    setVal(FIELDS.stock, p.stock != null ? p.stock : "");
    setVal(FIELDS.badge, p.badge);
    setVal(FIELDS.image, p.image_url || p.image || "");
    setVal(FIELDS.description, p.description);
    setVal(FIELDS.sort_order, p.sort_order != null ? p.sort_order : "");
    setVal(FIELDS.video_url, p.video_url);
    setVal(FIELDS.fabric, p.fabric);
    setVal(FIELDS.size_guide, p.size_guide);

    /* sizes */
    setVal("psizes", toList(p.sizes).join(", "));

    /* category */
    var cat = el("pcat");
    if (cat && p.category_id) {
      for (var i = 0; i < cat.options.length; i++) {
        if (cat.options[i].value === p.category_id) { cat.selectedIndex = i; break; }
      }
    }

    /* specs → delivery / COD / fit / stretch / measurements */
    var map = specMap(p.specs);
    setVal("pdelivery", pick(map, ["delivery time", "delivery", "delivery within"]));
    var cod = String(pick(map, ["cod", "cash on delivery"]) || "").toLowerCase();
    var codSel = el("pcod");
    if (codSel) codSel.value = /^(no|false|0|not available|unavailable)$/.test(cod) ? "no" : "yes";
    setVal("pfitnote", pick(map, ["fit note", "fit"]) || p.fit_note || "");
    setVal("pstretch", pick(map, ["stretch"]) || p.stretch || "");
    setVal("pmeasure", pick(map, ["measurements", "measurement"]) || "");

    /* colors + প্রতি রঙের বর্ণনা (row.specs.color_notes — string/null হলেও চলে) */
    var colors = toList(p.colors);
    setColors(colors);
    colorNotes = notesFromSpecs(p.specs);   /* লোড করা নোটই জেতে — পুরনো DOM ভ্যালু নয় */
    renderNotes(true);

    /* ছবি: মেইন + গ্যালারি */
    var images = [];
    var main = p.image_url || p.image;
    if (main) images.push(main);
    toList(p.gallery).forEach(function (u) { if (u && images.indexOf(u) === -1) images.push(u); });

    if (window.ShopNozSetImages) {
      try { window.ShopNozSetImages(images); } catch (e) { /* ignore */ }
    }
    if (window.ShopNozForceGallery) {
      try { window.ShopNozForceGallery(); } catch (e) { /* ignore */ }
    }

    console.info("[ShopNoz edit-fill]", { id: p.id, sizes: toList(p.sizes).length, colors: colors.length, images: images.length });
    return true;
  }

  function openModal(mode) {
    var modal = el("productModal");
    if (!modal) return;
    var title = el("snPmTitle");
    if (title) title.textContent = mode === "edit" ? "Edit product" : "Add product";
    var ft = el("productFormTitle");
    if (ft) ft.textContent = mode === "edit" ? "Edit product" : "Add product";
    var save = el("addProduct");
    if (save) save.textContent = mode === "edit" ? "Save changes" : "Add product";
    modal.hidden = false;
    modal.classList.add("is-open");
    document.body.classList.add("sn-pm-open");
  }

  function closeModal() {
    var modal = el("productModal");
    if (!modal) return;
    modal.classList.remove("is-open");
    modal.hidden = true;
    document.body.classList.remove("sn-pm-open");
  }

  function clearFormForAdd() {
    Object.keys(FIELDS).forEach(function (k) { setVal(FIELDS[k], ""); });
    setVal("psizes", "");
    setVal("pdelivery", "");
    setVal("pfitnote", "");
    setVal("pstretch", "");
    setVal("pmeasure", "");
    setColors([]);
    colorNotes = {};          /* নতুন প্রোডাক্ট — আগের নোট থাকবে না */
    renderNotes(true);
    if (window.ShopNozSetImages) { try { window.ShopNozSetImages([]); } catch (e) {} }
  }

  async function editById(id) {
    openModal("edit");
    var db = await waitDb();
    if (!db) { console.warn("[ShopNoz] supabase client পাওয়া যায়নি"); return; }

    try {
      var res = await db.from("products").select("*").eq("id", id).limit(1);
      var row = res && res.data && res.data[0];
      if (row) fillForm(row);
      else console.warn("[ShopNoz] product row পাওয়া যায়নি:", id, res && res.error);
    } catch (err) {
      console.warn("[ShopNoz] edit fetch failed:", err && err.message);
    }
  }

  /* ক্লিক ধরা: ✎ এডিট + ＋ Add product */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;

    var editBtn = t.closest("[data-row-edit]");
    if (editBtn) {
      e.preventDefault();
      e.stopPropagation();
      editById(editBtn.getAttribute("data-row-edit"));
      return;
    }

    if (t.closest("#snAddProductBtn")) {
      e.preventDefault();
      clearFormForAdd();
      openModal("add");
      return;
    }

    if (t.closest("[data-pm-close]")) {
      e.preventDefault();
      closeModal();
    }
  }, true); /* capture — অন্য হ্যান্ডলারের আগেই ধরি */

  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    var modal = el("productModal");
    if (modal && !modal.hidden) closeModal();
  });

  /* প্রথম রেন্ডার — এডিটর খালি থাকলে হিন্ট দেখাও */
  function bootNotes() {
    if (!document.getElementById("colorNotesEditor")) return;
    renderNotes(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bootNotes);
  else bootNotes();

  window.ShopNozEditProduct = { open: editById, close: closeModal, fill: fillForm };
})();
