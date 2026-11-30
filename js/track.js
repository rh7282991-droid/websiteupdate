/* ============================================================
   ShopNoz — public order tracking page  (track.html)
   ------------------------------------------------------------
   Backend: supabase/feat-track-by-phone.sql
     rpc('track_orders', { p_phone })  ← শুধু মোবাইল নম্বর
     payload: { ok:true, count:3, orders:[ { order, items, timeline }, ... ] }
              { ok:false, error:'INVALID_PHONE'|'NOT_FOUND'|'TRACK_FAILED' }

   Fallback (পুরনো সেটআপ / ?order= লিংক): rpc('track_order', { p_order_no, p_phone })
     payload: { ok:true, order, items, timeline }

   Rules:
   • শুধু মোবাইল নম্বরই লাগে — একই নম্বরে একাধিক অর্ডার থাকলে সবগুলোই দেখায়।
   • প্রতিটা server string esc() দিয়ে escape হয় — কোনো raw HTML নয়।
   • RPC না থাকলে (PGRST202) পেজ ক্র্যাশ করে না — বন্ধুত্বপূর্ণ মেসেজ দেখায়।
   • localStorage-এ ফোন নম্বর কখনো রাখা হয় না।
   ============================================================ */

const PHONE_RE = /^01[3-9]\d{8}$/;
const MAX_EXPANDED_DEFAULT = 1;

const STATUS_LABELS = {
  pending: "Pending",
  confirmed: "Confirmed",
  packed: "Packed",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  canceled: "Cancelled"
};

const STATUS_CHIP = {
  pending: "t-pending",
  confirmed: "t-confirmed",
  packed: "t-packed",
  shipped: "t-shipped",
  delivered: "t-delivered",
  cancelled: "t-cancelled",
  canceled: "t-cancelled"
};

const PAYMENT_LABELS = {
  unpaid: "Unpaid",
  advance_paid: "Advance paid",
  verification_pending: "Payment verifying",
  advance_rejected: "Advance not accepted",
  paid: "Paid",
  refunded: "Refunded"
};

const METHOD_LABELS = {
  cod: "Cash on Delivery",
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
  card: "Card",
  bank: "Bank"
};

const SNACKBAR_SETUP =
  "The tracking service is temporarily unavailable. Please try again in a little while.";

const els = {};
const state = { busy: false, lastRpcMissing: false, orders: [], phone: "", focusOrder: "" };

/* ------------------------------------------------------------ helpers */

function $(id) {
  return document.getElementById(id);
}

/** সব server value-এর জন্য একমাত্র HTML escape path */
function esc(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
    switch (ch) {
      case "&": return "&amp;";
      case "<": return "&lt;";
      case ">": return "&gt;";
      case '"': return "&quot;";
      case "'": return "&#39;";
      default: return ch;
    }
  });
}

function txt(value) {
  return String(value == null ? "" : value).trim();
}

function key(value) {
  return txt(value).toLowerCase();
}

function statusLabel(status) {
  const k = key(status);
  return STATUS_LABELS[k] || txt(status) || "Unknown";
}

function paymentLabel(status) {
  const k = key(status);
  return PAYMENT_LABELS[k] || txt(status) || "—";
}

function methodLabel(method) {
  const k = key(method);
  return METHOD_LABELS[k] || txt(method);
}

function num(value) {
  const n = Number(String(value == null ? "" : value).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function money(value) {
  const n = num(value);
  try {
    return "৳" + n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  } catch (e) {
    return "৳" + String(n);
  }
}

function fmtDate(value, withTime) {
  if (!value) return "";
  const d = new Date(value);
  if (isNaN(d.getTime())) return txt(value);
  try {
    const day = d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
    if (!withTime) return day;
    return day + " · " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  } catch (e) {
    return txt(value);
  }
}

/** শুধু নিরাপদ image URL (http/https/relative/data:image) */
function safeImgUrl(url) {
  const raw = txt(url);
  if (!raw) return "";
  if (/^(https?:)?\/\//i.test(raw) || /^data:image\//i.test(raw) || /^[\w./-]+$/.test(raw)) {
    return raw;
  }
  return "";
}

/** কুরিয়ারের ট্র্যাকিং লিংক — শুধু http/https */
function safeLink(url) {
  const raw = txt(url);
  return /^https?:\/\//i.test(raw) ? raw : "";
}

function digitsOnly(value) {
  return String(value == null ? "" : value).replace(/[^\d]/g, "");
}

/** +8801XXXXXXXXX / 8801XXXXXXXXX / 01XXXXXXXXX → 01XXXXXXXXX */
function normalizePhone(value) {
  let d = digitsOnly(value);
  if (d.length > 11 && d.indexOf("880") === 0) d = d.slice(3);
  if (d.length > 11 && d.indexOf("88") === 0) d = d.slice(2);
  if (d.length === 10 && /^1[3-9]/.test(d)) d = "0" + d;
  return d.slice(0, 11);
}

/* ------------------------------------------------------------ ui bits */

function setFieldError(input, target, message) {
  if (target) target.textContent = message || "";
  if (input) {
    if (message) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
}

function showAlert(message) {
  if (!els.trackError) return;
  if (message) {
    els.trackError.textContent = message;
    els.trackError.hidden = false;
  } else {
    els.trackError.textContent = "";
    els.trackError.hidden = true;
  }
}

function setBusy(busy) {
  state.busy = !!busy;
  if (els.trackBtn) els.trackBtn.disabled = !!busy;
  if (els.trackBtn) els.trackBtn.setAttribute("aria-busy", busy ? "true" : "false");
  if (els.trackSpinner) els.trackSpinner.hidden = !busy;
  if (els.trackBtnLabel) els.trackBtnLabel.textContent = busy ? "Searching…" : "Track Order";
  if (els.trackLoading) els.trackLoading.hidden = !busy;
}

/* ------------------------------------------------------------ render bits */

function renderTimeline(timeline) {
  const list = Array.isArray(timeline) ? timeline : [];
  if (!list.length) {
    return '<li class="tl-step"><span class="tl-dot" aria-hidden="true"></span>' +
      '<div><p class="tl-note">No status updates yet.</p></div></li>';
  }
  return list.map(function (raw, index) {
    const step = raw && typeof raw === "object" ? raw : {};
    const isLatest = index === list.length - 1;
    const note = cleanNote(step.note, step.status);
    const actor = txt(step.actor);
    const actorLine = actor && actor.toLowerCase() !== "system"
      ? '<p class="tl-time">Update: ' + esc(actor) + "</p>"
      : "";
    const when = fmtDate(step.at, true);
    return '<li class="tl-step' + (isLatest ? " is-latest" : "") + '">' +
      '<span class="tl-dot" aria-hidden="true"></span>' +
      "<div>" +
        '<p class="tl-title">' + esc(statusLabel(step.status)) + "</p>" +
        (note ? '<p class="tl-note">' + esc(note) + "</p>" : "") +
        (when ? '<p class="tl-time">' + esc(when) + "</p>" : "") +
        actorLine +
      "</div>" +
    "</li>";
  }).join("");
}

/** "status: pending -> confirmed" কে বাংলা বাক্যে বদলায় */
function cleanNote(note, status) {
  const raw = txt(note);
  if (!raw) return "";
  const m = raw.match(/^status:\s*(.+?)\s*->\s*(.+)$/i);
  if (m) return "Status: " + statusLabel(m[1]) + " → " + statusLabel(m[2]);
  if (key(raw) === "order placed") return "Order placed";
  return raw;
}

function renderItems(items) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    return '<p class="track-items-empty">No item details found for this order.</p>';
  }
  return list.map(function (raw) {
    const item = raw && typeof raw === "object" ? raw : {};
    const name = txt(item.product_name) || "Item";
    const size = txt(item.size);
    const qty = num(item.qty) || 1;
    const unit = num(item.unit_price);
    const line = item.line_total != null && txt(item.line_total) !== "" ? num(item.line_total) : unit * qty;
    const img = safeImgUrl(item.image_url);

    const metaBits = [];
    if (size) metaBits.push("Size: " + size);
    metaBits.push("Quantity: " + qty);
    metaBits.push("Per piece: " + money(unit));

    const thumb = img
      ? '<img class="track-thumb" src="' + esc(img) + '" alt="" loading="lazy" decoding="async" data-thumb="1">'
      : '<div class="track-thumb track-thumb-ph" aria-hidden="true">No image</div>';

    return '<article class="track-item">' +
      thumb +
      "<div>" +
        "<h4>" + esc(name) + "</h4>" +
        '<p class="ti-meta">' + esc(metaBits.join(" · ")) + "</p>" +
      "</div>" +
      '<span class="ti-line">' + esc(money(line)) + "</span>" +
    "</article>";
  }).join("");
}

function itemCount(items) {
  const list = Array.isArray(items) ? items : [];
  let n = 0;
  list.forEach(function (raw) {
    n += num(raw && raw.qty) || 1;
  });
  return n;
}

/* ------------------------------------------------------------ details */

/* এলাকা (বিভাগ / জেলা) — track পেজে admin-order-region.js থাকলে সেটাই ব্যবহার হয় */
function regionOf(order) {
  const empty = { division: "", district: "", area: "" };
  try {
    const mod = window.ShopNozAdminRegion;
    if (mod && typeof mod.of === "function") {
      const r = mod.of(order) || {};
      return {
        division: txt(r.division),
        district: txt(r.district),
        area: txt(r.area)
      };
    }
  } catch (e) { /* ignore */ }
  return empty;
}

/* অর্ডার অবজেক্ট থেকে দেখানোর মতো সব ফিল্ড — যেটা নেই সেটা বাদ যায় */
function detailRows(order) {
  const rows = [];
  const push = function (label, value) {
    const v = txt(value);
    if (v) rows.push({ label: label, value: v });
  };

  const reg = regionOf(order);

  push("Name", order.customer_name);
  push("Mobile", order.phone || order.phone_masked);
  push("Email", order.email);

  push("Division", order.division || reg.division);
  push("District", order.district || reg.district || order.city);
  push("Area / Thana", order.area || order.upazila || reg.area);
  push("Post code", order.postal_code);
  push("Address", order.address);
  push("Delivery zone", order.delivery_zone);
  push("Note", order.note);

  return rows;
}

function renderDetailGrid(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return "";
  const body = list.map(function (row) {
    return '<div class="tdet-row">' +
      '<span class="tdet-k">' + esc(row.label) + "</span>" +
      '<span class="tdet-v">' + esc(row.value) + "</span>" +
      "</div>";
  }).join("");
  return '<div class="tdet">' + body + "</div>";
}

function renderOrderCard(entry, index) {
  const order = entry && entry.order && typeof entry.order === "object" ? entry.order : {};
  const items = entry && entry.items;
  const timeline = entry && entry.timeline;
  const statusKey = key(order.status);
  const orderNo = txt(order.order_no) || "—";
  const isFocus = state.focusOrder && key(order.order_no) === key(state.focusOrder);
  const expanded = isFocus || (state.orders.length <= 3 ? index === 0 : index < MAX_EXPANDED_DEFAULT);

  /* অর্ডারের সব ডিটেইল — নাম, ফোন, ইমেইল, বিভাগ, জেলা, এরিয়া, ঠিকানা … */
  const bits = detailRows(order);

  const qty = itemCount(items);
  const summaryBits = [];
  summaryBits.push(qty ? qty + " item(s)" : "No item details");
  summaryBits.push("Total " + money(order.total));

  const courierLink = safeLink(order.tracking_url);
  const courierBits = [];
  if (order.courier_name) courierBits.push("Courier: " + txt(order.courier_name));
  if (order.tracking_code) courierBits.push("Tracking code: " + txt(order.tracking_code));

  return '<article class="tord' + (expanded ? " is-open" : "") + (isFocus ? " is-focus" : "") + '" ' +
      'data-order="' + esc(orderNo) + '">' +
    '<div class="tord-head">' +
      "<div>" +
        '<p class="tord-kicker">Order Number</p>' +
        '<h3 class="tord-no">' + esc(orderNo) + "</h3>" +
        '<p class="tord-when">' + esc(fmtDate(order.created_at, true)) + "</p>" +
      "</div>" +
      '<span class="tchip ' + esc(STATUS_CHIP[statusKey] || "") + '">' + esc(statusLabel(order.status)) + "</span>" +
    "</div>" +

    '<p class="tord-sum">' + esc(summaryBits.join(" · ")) + "</p>" +

    '<button class="tord-toggle" type="button" data-toggle aria-expanded="' + (expanded ? "true" : "false") + '">' +
      '<span data-toggle-label>' + (expanded ? "Hide Details" : "View Details") + "</span>" +
      '<span class="tord-caret" aria-hidden="true">▾</span>' +
    "</button>" +

    '<div class="tord-body"' + (expanded ? "" : " hidden") + ">" +
      '<h4 class="track-sub track-sub--first">Customer &amp; Delivery Details</h4>' +
      renderDetailGrid(bits) +
      (courierBits.length
        ? '<p class="track-meta tdet-courier">' + esc(courierBits.join(" · ")) +
            (courierLink ? ' · <a class="tord-link" href="' + esc(courierLink) +
              '" target="_blank" rel="noopener">View on courier site</a>' : "") + "</p>"
        : "") +

      '<h4 class="track-sub">Order Timeline</h4>' +
      '<ol class="timeline">' + renderTimeline(timeline) + "</ol>" +

      '<h4 class="track-sub">Items</h4>' +
      '<div class="track-items">' + renderItems(items) + "</div>" +

      '<div class="money">' +
        '<div class="money-row"><span class="mr-label">Subtotal</span><span>' + esc(money(order.subtotal)) + "</span></div>" +
        '<div class="money-row"><span class="mr-label">Delivery Charge<small>Set by area</small></span><span>' + esc(money(order.delivery_fee)) + "</span></div>" +
        '<div class="money-row discount"><span class="mr-label">Discount</span><span>' + esc(money(order.discount)) + "</span></div>" +
        '<div class="money-row total"><span>Total</span><span>' + esc(money(order.total)) + "</span></div>" +
      "</div>" +

      '<div class="pay-line">' +
        "<span>Payment <span class=\"pay-method\">" + esc(methodLabel(order.payment_method)) + "</span></span>" +
        "<b>" + esc(paymentLabel(order.payment_status)) + "</b>" +
      "</div>" +
    "</div>" +
  "</article>";
}

function bindThumbErrors(root) {
  if (!root) return;
  Array.prototype.forEach.call(root.querySelectorAll("img[data-thumb]"), function (img) {
    img.addEventListener("error", function () {
      const ph = document.createElement("div");
      ph.className = "track-thumb track-thumb-ph";
      ph.setAttribute("aria-hidden", "true");
      ph.textContent = "No image";
      if (img.parentNode) img.parentNode.replaceChild(ph, img);
    });
  });
}

function renderResult(entries) {
  const list = Array.isArray(entries) ? entries.filter(Boolean) : [];
  state.orders = list;

  if (els.trackResult) els.trackResult.hidden = false;
  if (els.trackEmpty) els.trackEmpty.hidden = true;

  if (els.resultCount) {
    els.resultCount.textContent = list.length + " order(s)";
    els.resultCount.hidden = false;
  }

  if (els.resultSummary) {
    const spent = list.reduce(function (sum, entry) {
      return sum + num(entry && entry.order && entry.order.total);
    }, 0);
    els.resultSummary.textContent =
      list.length + " order(s) found for this mobile number · Total " + money(spent);
  }

  /* পুরো ডিটেইল (unmasked) এলে গোপনীয়তা-নোটটা আর দেখানো হয় না */
  const note = document.querySelector(".privacy-note");
  if (note) {
    const revealed = list.some(function (entry) {
      const o = entry && entry.order ? entry.order : null;
      if (!o) return false;
      const name = txt(o.customer_name);
      return !!txt(o.phone) || (!!name && name.indexOf("***") === -1);
    });
    note.hidden = revealed;
  }

  if (els.trackOrders) {
    els.trackOrders.innerHTML = list.map(renderOrderCard).join("");
    bindThumbErrors(els.trackOrders);
    const focus = els.trackOrders.querySelector(".tord.is-focus") ||
      els.trackOrders.querySelector(".tord.is-open") ||
      els.trackOrders.querySelector(".tord");
    if (focus && focus.scrollIntoView) {
      try {
        const box = focus.getBoundingClientRect();
        if (box.top > window.innerHeight * 0.75) {
          focus.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      } catch (e) { /* ignore */ }
    }
  }
}

function toggleCard(btn) {
  const card = btn.closest ? btn.closest(".tord") : null;
  if (!card) return;
  const body = card.querySelector(".tord-body");
  const label = btn.querySelector("[data-toggle-label]");
  const open = !(body && !body.hidden);
  if (body) body.hidden = !open;
  card.classList.toggle("is-open", open);
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  if (label) label.textContent = open ? "Hide Details" : "View Details";
}

/* ------------------------------------------------------------ data */

function isMissingRpc(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const status = Number(error.status || 0);
  const msg = String(error.message || error.error_description || error || "");
  return code === "PGRST202" ||
    status === 404 ||
    /42883|42P01|PGRST204/i.test(code) ||
    /could not find the function|does not exist|schema cache/i.test(msg);
}

async function getClient() {
  const mod = await import("./supabase-client.js");
  if (!mod || !mod.supabase) throw new Error("supabase client unavailable");
  return mod.supabase;
}

function rpcError(res) {
  const err = new Error((res && res.error && res.error.message) || "RPC failed");
  err.code = res && res.error && res.error.code;
  err.status = res && res.error && res.error.status;
  return err;
}

/** নতুন পথ — শুধু ফোন নম্বর */
async function fetchByPhone(phone) {
  const client = await getClient();
  const res = await client.rpc("track_orders", { p_phone: phone });
  if (res && res.error) throw rpcError(res);
  return res ? res.data : null;
}

/** পুরনো পথ — অর্ডার নম্বর + ফোন (শুধু fallback) */
async function fetchOne(orderNo, phone) {
  const client = await getClient();
  const res = await client.rpc("track_order", { p_order_no: orderNo, p_phone: phone });
  if (res && res.error) throw rpcError(res);
  return res ? res.data : null;
}

/* ------------------------------------------------------------ submit */

function validate(phone) {
  if (!phone) {
    setFieldError(els.phone, els.phoneError, "Enter your mobile number (11 digits)");
    return false;
  }
  if (!PHONE_RE.test(phone)) {
    setFieldError(els.phone, els.phoneError, "Enter a valid 11-digit mobile number, e.g. 01712345678");
    return false;
  }
  return true;
}


async function handleSubmit(event) {
  if (event) event.preventDefault();
  if (state.busy) return;

  setFieldError(els.phone, els.phoneError, "");
  showAlert("");

  const phone = normalizePhone(els.phone && els.phone.value);
  if (els.phone) els.phone.value = phone;
  if (!validate(phone)) {
    if (els.phone) { try { els.phone.focus(); } catch (e) {} }
    return;
  }

  state.phone = phone;
  setBusy(true);

  try {
    let payload = null;
    let rpcMissing = false;

    try {
      payload = await fetchByPhone(phone);
    } catch (err) {
      if (!isMissingRpc(err)) throw err;
      rpcMissing = true;
      state.lastRpcMissing = true;
    }

    /* track_orders RPC নেই — ?order= লিংক থাকলে পুরনো পথে খোঁজা যায়, নাহলে মেসেজ */
    if (rpcMissing) {
      if (state.focusOrder) {
        const legacy = await fetchOne(state.focusOrder, phone);
        setBusy(false);
        if (legacy && legacy.ok !== false && legacy.order) {
          renderResult([{ order: legacy.order, items: legacy.items, timeline: legacy.timeline }]);
          return;
        }
        showAlert("No order found for this mobile number.");
        return;
      }
      setBusy(false);
      showAlert(SNACKBAR_SETUP);
      if (window.console && console.warn) {
        console.warn("[ShopNoz track] track_orders RPC missing — run supabase/feat-track-by-phone.sql");
      }
      return;
    }

    setBusy(false);

    if (!payload || typeof payload !== "object") {
      showAlert("Tracking information could not be found. Please try again in a little while.");
      return;
    }

    if (payload.ok === false || payload.error) {
      handleApiError(payload);
      return;
    }

    const orders = Array.isArray(payload.orders)
      ? payload.orders
      : payload.order
        ? [{ order: payload.order, items: payload.items, timeline: payload.timeline }]
        : [];

    if (!orders.length) {
      showAlert("No orders found for this mobile number.");
      return;
    }

    /* ?order= থাকলে ওই অর্ডারটাই খোলা থাকবে */
    if (state.focusOrder) {
      const match = orders.some(function (entry) {
        return key(entry && entry.order && entry.order.order_no) === key(state.focusOrder);
      });
      if (!match) state.focusOrder = "";
    }

    renderResult(orders);
  } catch (err) {
    setBusy(false);
    const msg = String((err && err.message) || "");
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
      showAlert("Could not connect to the server. Please check your internet and try again.");
      return;
    }
    showAlert("Could not track your order. Please try again in a little while.");
    if (window.console && console.warn) console.warn("[ShopNoz track]", err);
  } finally {
    setBusy(false);
  }
}

function handleApiError(payload) {
  const code = String(payload.error || "").toUpperCase();
  if (code === "NOT_FOUND") {
    showAlert("No orders found for this mobile number. Please check that the number is correct.");
    return;
  }
  if (code === "INVALID_PHONE") {
    setFieldError(els.phone, els.phoneError, "Enter a valid 11-digit mobile number, e.g. 01712345678");
    try { els.phone.focus(); } catch (e) {}
    return;
  }
  if (code === "TRACK_FAILED") {
    showAlert("There is a problem with the tracking server. Please try again in a little while.");
    if (window.console && console.warn) console.warn("[ShopNoz track] TRACK_FAILED", payload.detail || "");
    return;
  }
  showAlert("Could not track your order. Please try again in a little while.");
}

/* ------------------------------------------------------------ prefill */

function prefill() {
  const params = new URLSearchParams(window.location.search);
  const urlOrder = txt(params.get("order")).toUpperCase();
  const urlPhone = normalizePhone(params.get("phone"));

  if (urlOrder) {
    state.focusOrder = urlOrder;
    if (els.orderNote) {
      els.orderNote.textContent = "Order " + urlOrder + " — this order will be kept open.";
      els.orderNote.hidden = false;
    }
  }

  if (urlPhone && els.phone) {
    els.phone.value = urlPhone;
    /* লিংকে ফোন থাকলে সরাসরি খুঁজে দিই */
    handleSubmit(null);
    return;
  }

  if (urlOrder && els.phone) {
    try { els.phone.focus({ preventScroll: true }); } catch (e) { try { els.phone.focus(); } catch (e2) {} }
  }
}

/* ------------------------------------------------------------ init */

function init() {
  els.phone = $("phone");
  els.phoneError = $("phoneError");
  els.trackForm = $("trackForm");
  els.trackBtn = $("trackBtn");
  els.trackBtnLabel = $("trackBtnLabel");
  els.trackSpinner = $("trackSpinner");
  els.trackLoading = $("trackLoading");
  els.trackError = $("trackError");
  els.trackEmpty = $("trackEmpty");
  els.trackResult = $("trackResult");
  els.trackOrders = $("trackOrders");
  els.resultCount = $("resultCount");
  els.resultSummary = $("resultSummary");
  els.orderNote = $("orderNote");

  if (els.trackForm) els.trackForm.addEventListener("submit", handleSubmit);


  if (els.phone) {
    els.phone.addEventListener("input", function () {
      if (els.phoneError) els.phoneError.textContent = "";
      els.phone.removeAttribute("aria-invalid");
      showAlert("");
    });
    els.phone.addEventListener("blur", function () {
      const d = normalizePhone(els.phone.value);
      if (d) els.phone.value = d;
    });
  }

  if (els.trackOrders) {
    els.trackOrders.addEventListener("click", function (event) {
      const btn = event.target && event.target.closest ? event.target.closest("[data-toggle]") : null;
      if (btn) toggleCard(btn);
    });
  }

  prefill();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
