/* ============================================================
   ShopNoz — size advisor
   ------------------------------------------------------------
   প্রোডাক্ট মডালে "সাইজ বেছে নিন" বাটন। উচ্চতা/ওজন (+ঐচ্ছিক বুক,
   কোমর, হিপ) আর ফিট পছন্দ নিয়ে সাইজ সাজেস্ট করে।
     • products.measurements থাকলে → মাপ + ease (slim 0", regular 2", loose 4")
     • না থাকলে → ওজন/উচ্চতা হিউরিস্টিক → প্রোডাক্টের available sizes
   কখনো নিজে থেকে সাইজ সিলেক্ট করে না — ইউজার কনফার্ম করলেই বসে।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

const PROFILE_KEY = "shopnoz_size_profile";
const SCALE = ["XS", "S", "M", "L", "XL", "XXL", "3XL"];
const EASE = { slim: 0, regular: 2, loose: 4 };
const FIT_LABEL = { slim: "Slim", regular: "Regular", loose: "Loose" };
const SKIP_SIZES = ["select size", "unstitched", "one size", "free size", ""];

const measCache = new Map();

/* ---------- helpers ---------- */
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
function readProfile() {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    const doc = raw ? JSON.parse(raw) : null;
    return doc && typeof doc === "object" ? doc : {};
  } catch (e) {
    return {};
  }
}
function saveProfile(doc) {
  try {
    localStorage.setItem(PROFILE_KEY, JSON.stringify(doc));
  } catch (e) { /* ignore */ }
}
function toast(text) {
  if (window.SNFeedback) return window.SNFeedback.show(text, null, null);
  let box = document.getElementById("snSizeToast");
  if (!box) {
    box = document.createElement("div");
    box.id = "snSizeToast";
    box.className = "sn-toast";
    document.body.appendChild(box);
  }
  box.textContent = text;
  box.classList.add("is-on");
  clearTimeout(box._timer);
  box._timer = setTimeout(() => box.classList.remove("is-on"), 2600);
}
function sizeRank(s) {
  return SCALE.indexOf(String(s || "").trim().toUpperCase().replace(/\s+/g, ""));
}
function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

/* ---------- context ---------- */
function findCard(title) {
  const t = String(title || "").trim().toLowerCase();
  if (!t) return null;
  const cards = document.querySelectorAll(".product");
  for (let i = 0; i < cards.length; i += 1) {
    const h = cards[i].querySelector("h3")?.textContent;
    if (String(h || "").trim().toLowerCase() === t) return cards[i];
  }
  return null;
}
function collectSizes(modal, card) {
  const out = [];
  const push = (v) => {
    const s = String(v || "").trim();
    if (SKIP_SIZES.indexOf(s.toLowerCase()) !== -1) return;
    if (out.indexOf(s) === -1) out.push(s);
  };
  const modalSelect = modal.querySelector("#quickDetailsSizeSelect") || modal.querySelector(".demo-size-select");
  if (modalSelect) Array.from(modalSelect.options || []).forEach((o) => push(o.textContent || o.value));
  if (!out.length && card) {
    const sel = card.querySelector(".demo-size-select");
    if (sel) Array.from(sel.options || []).forEach((o) => push(o.textContent || o.value));
  }
  return out;
}
function productContext(modal) {
  const title = String(modal.querySelector("#demoModalTitle")?.textContent || "").trim();
  const card = findCard(title);
  const extras = typeof window.ShopNozProductExtras?.state === "function" ? window.ShopNozProductExtras.state() : null;
  const row = (extras && extras.row) || null;
  const id = (card && card.getAttribute("data-product-id")) || (row && row.id) || "";
  let sizes = collectSizes(modal, card);
  if (sizes.length < 2 && row && Array.isArray(row.sizes)) {
    sizes = row.sizes.map((s) => String(s || "").trim()).filter((s) => SKIP_SIZES.indexOf(s.toLowerCase()) === -1);
  }
  return { title, card, id: String(id || ""), sizes, row };
}

/* products.measurements / fit_note / stretch — কলাম না থাকলে null */
async function fetchFitData(ctx) {
  if (!isSupabaseConfigured) return null;
  const cacheKey = ctx.id || ("name:" + ctx.title.toLowerCase());
  if (measCache.has(cacheKey)) return measCache.get(cacheKey);
  let row = null;
  try {
    let res;
    if (ctx.id) {
      res = await supabase
        .from("products")
        .select("id,measurements,fit_note,stretch,sizes")
        .eq("id", ctx.id)
        .maybeSingle();
    } else if (ctx.title) {
      res = await supabase
        .from("products")
        .select("id,measurements,fit_note,stretch,sizes")
        .ilike("name", ctx.title)
        .limit(1)
        .maybeSingle();
    }
    if (res && !res.error && res.data) row = res.data;
  } catch (e) {
    row = null;
  }
  measCache.set(cacheKey, row);
  return row;
}

/* ---------- calculation ---------- */
function bodyOf(inputs) {
  const body = {
    bust: Number(inputs.bust) || 0,
    waist: Number(inputs.waist) || 0,
    hip: Number(inputs.hip) || 0
  };
  const heightCm = (Number(inputs.ft) || 0) * 30.48 + (Number(inputs.inch) || 0) * 2.54;
  return { body, heightCm, weight: Number(inputs.weight) || 0, fit: inputs.fit || "regular" };
}

function fromMeasurements(ctx, fitRow, info) {
  const meas = fitRow && fitRow.measurements && typeof fitRow.measurements === "object" ? fitRow.measurements : null;
  if (!meas) return null;

  const order = ctx.sizes.length ? ctx.sizes.slice() : Object.keys(meas);
  const keys = order.filter((s) => meas[s] && typeof meas[s] === "object");
  if (!keys.length) return null;

  const ease = EASE[info.fit] != null ? EASE[info.fit] : 2;
  const parts = ["bust", "waist", "hip"].filter((p) =>
    info.body[p] > 0 && keys.some((k) => meas[k] && meas[k][p] != null));
  if (!parts.length) return null;

  let best = null;
  let bestSlack = Infinity;
  keys.forEach((size) => {
    const row = meas[size];
    let tight = false;
    let total = 0;
    let minDiff = Infinity;
    parts.forEach((part) => {
      const need = info.body[part] + ease;
      const diff = Number(row[part]) - need;
      total += diff;
      minDiff = Math.min(minDiff, diff);
      if (diff < -1) tight = true;
    });
    if (!tight && minDiff < bestSlack) {
      bestSlack = minDiff;
      best = { size, total, minDiff };
    }
  });

  if (!best) {
    /* কোনো সাইজ ঠিকঠাক না হলে সবচেয়ে কাছেরটা (বেশি স্ল্যাক = কম টাইট) */
    let fallback = null;
    keys.forEach((size) => {
      const row = meas[size];
      let total = 0;
      parts.forEach((part) => { total += Number(row[part]) - (info.body[part] + ease); });
      if (!fallback || total > fallback.total) fallback = { size, total };
    });
    if (!fallback) return null;
    return {
      size: fallback.size,
      confidence: "medium",
      reason: "Closest to your measurements — though it may be a little tight or loose."
    };
  }

  const firstRow = meas[best.size];
  const part = parts[0];
  const partBn = { bust: "Bust", waist: "Waist", hip: "Hip" }[part];
  const reason = `${partBn} ${info.body[part]}″ + ${EASE[info.fit] != null ? EASE[info.fit] : 2}″ ease = ` +
    `${firstRow[part]}″ — so Size ${best.size} should be right.`;
  const confidence = parts.length >= 2 && best.minDiff >= -1 && best.minDiff <= 3 ? "high" : "medium";
  return { size: best.size, confidence, reason };
}

function bustIndex(bust) {
  if (!bust) return -1;
  if (bust < 32) return 0;
  if (bust < 34) return 1;
  if (bust < 36) return 2;
  if (bust < 38) return 3;
  if (bust < 40) return 3.5;
  if (bust < 42) return 4;
  return 5;
}

function fromHeuristic(ctx, info) {
  if (!info.weight) return null;
  let idx;
  const w = info.weight;
  if (w < 48) idx = 0;
  else if (w < 57) idx = 1;
  else if (w < 66) idx = 2;
  else if (w < 76) idx = 3;
  else if (w < 86) idx = 4;
  else idx = 5;

  if (info.heightCm) {
    if (info.heightCm >= 170) idx += 1;
    else if (info.heightCm <= 152) idx -= 1;
  }
  const b = bustIndex(info.body.bust);
  if (b >= 0) idx = (idx + b) / 2;

  if (info.fit === "slim") idx -= 0.6;
  else if (info.fit === "loose") idx += 0.6;
  idx = clamp(idx, 0, 5);

  const sizes = ctx.sizes.length ? ctx.sizes : ["M", "L", "XL"];
  const ranks = sizes.map((s) => sizeRank(s));
  const allRanks = ranks.every((r) => r >= 0);
  let pick;
  if (allRanks) {
    let best = sizes[0];
    let diff = Infinity;
    sizes.forEach((s, i) => {
      const d = Math.abs(ranks[i] - idx);
      if (d < diff) { diff = d; best = s; }
    });
    pick = best;
  } else {
    const pos = Math.round((idx / 5) * (sizes.length - 1));
    pick = sizes[clamp(pos, 0, sizes.length - 1)];
  }

  const heightTxt = info.heightCm ? `${Math.round(info.heightCm)} cm` : "";
  const reason = [heightTxt ? `Height ${heightTxt}` : "", `Weight ${info.weight} kg`]
    .filter(Boolean).join(" and ") + ` — ${FIT_LABEL[info.fit] || "Regular"} fit, Size ${pick} is the best match.`;
  return { size: pick, confidence: "medium", reason };
}

/* ---------- panel ---------- */
function panelHtml(profile) {
  const v = (k, d) => (profile[k] != null && profile[k] !== "" ? profile[k] : d);
  return `
    <div class="sn-size-row">
      <label>Height (ft) <input class="sn-input" id="snSizeFt" type="number" min="4" max="7" step="1" value="${esc(v("ft", 5))}"></label>
      <label>Inch <input class="sn-input" id="snSizeIn" type="number" min="0" max="11" step="1" value="${esc(v("inch", 4))}"></label>
      <label>Weight (kg) <input class="sn-input" id="snSizeKg" type="number" min="30" max="150" step="1" value="${esc(v("weight", 55))}"></label>
    </div>
    <div class="sn-size-row">
      <label>Bust (inch) <input class="sn-input" id="snSizeBust" type="number" min="20" max="60" step="0.5" value="${esc(v("bust", ""))}" placeholder="Optional"></label>
      <label>Waist <input class="sn-input" id="snSizeWaist" type="number" min="18" max="60" step="0.5" value="${esc(v("waist", ""))}" placeholder="Optional"></label>
      <label>Hip <input class="sn-input" id="snSizeHip" type="number" min="20" max="60" step="0.5" value="${esc(v("hip", ""))}" placeholder="Optional"></label>
    </div>
    <div class="sn-size-fit" id="snSizeFitRow" role="group" aria-label="Fit preference">
      ${["slim", "regular", "loose"].map((f) => `<button class="demo-pill sn-fit-chip${(profile.fit || "regular") === f ? " is-on" : ""}" type="button" data-fit="${f}">${FIT_LABEL[f]}</button>`).join("")}
    </div>
    <p class="sn-size-error" id="snSizeError" role="alert" aria-live="polite" hidden></p>
    <button class="btn blue sn-size-calc" type="button" id="snSizeCalc">Find My Size</button>
    <div class="sn-size-result" id="snSizeResult" hidden></div>
  `;
}

function ensurePanel(modal, info) {
  let panel = info.querySelector("#snSizePanel");
  if (panel) return panel;
  panel = document.createElement("div");
  panel.id = "snSizePanel";
  panel.className = "sn-size-panel";
  panel.hidden = true;
  panel.innerHTML = panelHtml(readProfile());
  const btn = info.querySelector("#snSizeBtn");
  if (btn && btn.parentNode) btn.insertAdjacentElement("afterend", panel);
  else info.appendChild(panel);

  const fitRow = panel.querySelector("#snSizeFitRow");
  if (fitRow) {
    fitRow.addEventListener("click", (ev) => {
      const chip = ev.target.closest(".sn-fit-chip");
      if (!chip) return;
      fitRow.querySelectorAll(".sn-fit-chip").forEach((c) => c.classList.remove("is-on"));
      chip.classList.add("is-on");
    });
  }
  const calc = panel.querySelector("#snSizeCalc");
  if (calc) calc.addEventListener("click", () => runAdvisor(modal, info));
  return panel;
}

function readInputs(panel) {
  const val = (id) => {
    const el = panel.querySelector("#" + id);
    return el ? el.value : "";
  };
  const activeFit = panel.querySelector(".sn-fit-chip.is-on");
  return {
    ft: val("snSizeFt"),
    inch: val("snSizeIn"),
    weight: val("snSizeKg"),
    bust: val("snSizeBust"),
    waist: val("snSizeWaist"),
    hip: val("snSizeHip"),
    fit: (activeFit && activeFit.getAttribute("data-fit")) || "regular"
  };
}

/** ইনপুট সেন্সিবল কিনা দেখি — ভুল হলে মেসেজ ফেরত দিই */
function validate(inputs) {
  const result = (msg, ids) => ({ msg, ids: ids || [] });
  const num = (v) => {
    const n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.\-]/g, ""));
    return Number.isFinite(n) ? n : null;
  };
  const ft = num(inputs.ft);
  const inch = num(inputs.inch);
  const kg = num(inputs.weight);

  if (ft === null && !inch && !kg) return result(""); /* কিছুই দেওয়া হয়নি — নিচের চেক ধরবে */
  if (ft !== null && (ft < 4 || ft > 7)) return result("Height should be between 4 and 7 feet — for example 5 ft 3 in.", ["snSizeFt"]);
  if (ft === null && inch) return result("Please enter your height in feet as well — for example 5 ft 3 in.", ["snSizeFt"]);
  if (inch !== null && (inch < 0 || inch > 11)) return result("Inches should be between 0 and 11.", ["snSizeIn"]);
  if (kg !== null && (kg < 30 || kg > 150)) return result("Weight should be between 30 and 150 kg.", ["snSizeKg"]);

  ["bust", "waist", "hip"].forEach(() => {});
  const b = num(inputs.bust), w = num(inputs.waist), h = num(inputs.hip);
  if (b !== null && (b < 20 || b > 60)) return result("Bust should be between 20 and 60 inches.", ["snSizeBust"]);
  if (w !== null && (w < 18 || w > 60)) return result("Waist should be between 18 and 60 inches.", ["snSizeWaist"]);
  if (h !== null && (h < 20 || h > 60)) return result("Hip should be between 20 and 60 inches.", ["snSizeHip"]);
  return result("");
}

async function runAdvisor(modal, info) {
  const panel = ensurePanel(modal, info);
  const resultBox = panel.querySelector("#snSizeResult");
  const inputs = readInputs(panel);
  const ctx = productContext(modal);

  /* Unstitched / one-size: সিলেক্ট করার সাইজ নেই, তাই স্ট্যান্ডার্ড ল্যাডার দিয়ে
     টেইলারিং-রেফারেন্স সাইজ দেখাই */
  const referenceOnly = !ctx.sizes.length;
  if (referenceOnly) ctx.sizes = ["XS", "S", "M", "L", "XL", "XXL"];

  const problem = validate(inputs);
  const errorBox = panel.querySelector("#snSizeError");
  if (errorBox) {
    panel.querySelectorAll(".sn-input").forEach((el) => el.classList.remove("is-invalid"));
  }
  if (problem && problem.msg) {
    if (errorBox) {
      errorBox.hidden = false;
      errorBox.textContent = problem.msg;
      (problem.ids || []).forEach((id) => {
        const el = panel.querySelector("#" + id);
        if (el) el.classList.add("is-invalid");
      });
      const firstBad = problem.ids && problem.ids.length ? panel.querySelector("#" + problem.ids[0]) : null;
      if (firstBad) { try { firstBad.focus({ preventScroll: true }); firstBad.select && firstBad.select(); } catch (e) {} }
      try { errorBox.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e) {}
    }
    if (resultBox) resultBox.hidden = true;
    return;
  }
  if (errorBox) errorBox.hidden = true;

  const info2 = bodyOf(inputs);
  if (!info2.weight || !info2.heightCm) {
    if (resultBox) {
      resultBox.hidden = false;
      resultBox.innerHTML = `<p class="sn-size-note">Enter your height and weight to get a Size suggestion.</p>`;
    }
    return;
  }

  saveProfile({
    ft: inputs.ft, inch: inputs.inch, weight: inputs.weight,
    bust: inputs.bust, waist: inputs.waist, hip: inputs.hip, fit: inputs.fit
  });

  const fitRow = await fetchFitData(ctx);
  let pick = fromMeasurements(ctx, fitRow, info2);
  if (!pick) pick = fromHeuristic(ctx, info2);
  if (!pick) {
    if (resultBox) {
      resultBox.hidden = false;
      resultBox.innerHTML = `<p class="sn-size-note">Size map not found for this Product.</p>`;
    }
    return;
  }

  const notes = [];
  if (fitRow && fitRow.stretch && String(fitRow.stretch).toLowerCase() === "high") notes.push("The fabric has good stretch");
  if (fitRow && fitRow.fit_note) notes.push(String(fitRow.fit_note));

  const confLabel = pick.confidence === "high" ? "High" : "Medium";
  if (resultBox) {
    resultBox.hidden = false;
    resultBox.innerHTML = `
      ${referenceOnly ? '<p class="sn-size-note">Unstitched product — the size below is a tailoring reference only.</p>' : ''}
      <div class="sn-size-pick">
        <div class="sn-size-badge">${esc(pick.size)}</div>
        <div class="sn-size-copy">
          <b>Size ${esc(pick.size)}</b>
          <span class="sn-size-conf">Confidence: ${confLabel}</span>
          <p>${esc(pick.reason)}${notes.length ? " " + esc(notes.join(" · ")) : ""}</p>
        </div>
      </div>
      ${referenceOnly ? '' : '<button class="btn blue sn-size-apply" type="button" id="snSizeApply">Select This Size</button>'}`;
    const apply = resultBox.querySelector("#snSizeApply");
    if (apply) apply.addEventListener("click", () => applySize(modal, ctx, pick.size));
  }
}

function applySize(modal, ctx, size) {
  const select = modal.querySelector("#quickDetailsSizeSelect") ||
    modal.querySelector(".demo-size-select") ||
    (ctx.card && ctx.card.querySelector(".demo-size-select"));
  if (!select) {
    toast("Size selector not found");
    return;
  }
  let exists = false;
  Array.from(select.options || []).forEach((o) => {
    if (String(o.textContent || o.value).trim() === String(size)) exists = true;
  });
  if (!exists) {
    const opt = document.createElement("option");
    opt.textContent = size;
    select.appendChild(opt);
  }
  select.value = size;
  select.dispatchEvent(new Event("change", { bubbles: true }));
  const panel = document.getElementById("snSizePanel");
  if (panel) panel.hidden = true;
  const b = document.getElementById("snSizeBtn");
  if (b) b.setAttribute("aria-expanded", "false");
  toast("Size " + size + " selected");
}

/* ---------- mount on modal ---------- */
function mount(modal) {
  const info = modal.querySelector(".demo-info");
  if (!info) return;

  if (info.querySelector("#snSizeBtn")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.id = "snSizeBtn";
  btn.className = "btn dark sn-size-btn";
  btn.textContent = "Size guide";
  const meta = info.querySelector(".demo-meta");
  if (meta && meta.parentNode) meta.parentNode.insertBefore(btn, meta);
  else info.appendChild(btn);

  btn.addEventListener("click", () => {
    const panel = ensurePanel(modal, info);
    panel.hidden = !panel.hidden;
    btn.setAttribute("aria-expanded", panel.hidden ? "false" : "true");
    /* প্যানেল খুললে সেটা যাতে চোখের সামনে আসে (মোবাইলেও) */
    if (!panel.hidden) {
      try { panel.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (e) {}
      const first = panel.querySelector("input");
      if (first && window.matchMedia("(min-width: 720px)").matches) {
        try { first.focus({ preventScroll: true }); } catch (e) {}
      }
    }
  });
}

function boot() {
  const modal = document.getElementById("productDemoModal");
  if (!modal) return;
  if (modal.classList.contains("active")) setTimeout(() => mount(modal), 200);

  const observer = new MutationObserver(() => {
    if (modal.classList.contains("active")) {
      /* product-extras আধা সেকেন্ডে UI বানায় — তার পরে বাটন বসে */
      setTimeout(() => mount(modal), 240);
      setTimeout(() => mount(modal), 900);
    } else {
      const panel = document.getElementById("snSizePanel");
      if (panel) panel.hidden = true;
    }
  });
  observer.observe(modal, { attributes: true, attributeFilter: ["class"] });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}
