/* ============================================================
   ShopNoz — Account panel (profile.html)
   ------------------------------------------------------------
   Login/signup ও পুরোনো delivery ব্লক অপরিবর্তিত রাখা হয়েছে।
   session থাকলে #accRoot-এ নতুন ব্লক render হয়; না থাকলে কিছুই
   করা হয় না, তাই logged-out পেজ আগের মতোই থাকে।

   Blocks: summary · profile edit · saved addresses · order
   history + detail · notification prefs · sign out everywhere.
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

const LS_NOTIFY = "shopnoz_notify";

const DIVISIONS = [
  ["Dhaka", "Dhaka"],
  ["Chattogram", "Chattogram"],
  ["Khulna", "Khulna"],
  ["Rajshahi", "Rajshahi"],
  ["Barishal", "Barishal"],
  ["Sylhet", "Sylhet"],
  ["Rangpur", "Rangpur"],
  ["Mymensingh", "Mymensingh"]
];

const STATUS = {
  pending: ["Pending", "st-pending"],
  confirmed: ["Confirmed", "st-confirmed"],
  packed: ["Packed", "st-packed"],
  shipped: ["Shipped", "st-shipped"],
  delivered: ["Delivered", "st-delivered"],
  cancelled: ["Cancelled", "st-cancelled"]
};

const PAY_STATUS = {
  unpaid: ["Unpaid", "st-unpaid"],
  paid: ["Paid", "st-paid"],
  partial: ["Partially paid", "st-unpaid"],
  advance_paid: ["Advance paid", "st-paid"],
  advance_rejected: ["Advance rejected", "st-cancelled"],
  refunded: ["Refunded", "st-delivered"],
  failed: ["Failed", "st-cancelled"]
};

const PAY_METHOD = {
  cod: "Cash on Delivery",
  bkash: "bKash",
  nagad: "Nagad",
  rocket: "Rocket",
  card: "Card",
  bank: "Bank"
};

const state = {
  user: null,
  loaded: false,
  loading: false,
  profile: null,
  profileError: null,
  addresses: [],
  addrError: null,
  areaProbed: false,
  areaSupported: true,
  orders: [],
  ordersError: null,
  items: {},
  itemsOk: true,
  counts: { orders: null, wishlist: null },
  notify: { orders: true, offers: true, stock: true },
  currentOrder: null,
  legacyObserver: null
};

/* ---------------- tiny DOM helpers (no innerHTML) ---------------- */
const $ = (id) => document.getElementById(id);

/* every dynamic string is inserted as a text node; esc() is for the few
   composed attribute strings (defence in depth, no HTML is ever parsed) */
function esc(value) {
  return String(value === null || value === undefined ? "" : value).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch])
  );
}

function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = String(value);
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key.startsWith("on") && typeof value === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      } else if (["checked", "disabled", "hidden", "readOnly", "selected"].includes(key)) {
        node[key] = Boolean(value);
      } else node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  append(node, children);
  return node;
}

function append(parent, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    parent.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

function field(labelText, input, hint) {
  return el("label", { class: "acc-field" },
    el("span", null, labelText),
    input,
    hint ? el("small", { class: "acc-note" }, hint) : null
  );
}

function stat(id, label) {
  return el("div", { class: "acc-stat" },
    el("b", { id }, "0"),
    el("span", null, label)
  );
}

function setMsg(node, text, type) {
  if (!node) return;
  node.textContent = text || "";
  node.className = "acc-msg" + (text ? " show " + (type || "info") : "");
}

function toast(text, type = "success") {
  /* প্রিমিয়াম পপ-আপ থাকলে সেটাই ব্যবহার করি */
  if (window.SNFeedback) {
    return window.SNFeedback.show(text, type === "error" ? "err" : "ok");
  }
  let box = $("accToast");
  if (!box) {
    box = el("div", { id: "accToast", role: "status", "aria-live": "polite" });
    document.body.appendChild(box);
  }
  box.textContent = text;
  box.className = "show" + (type === "error" ? " error" : "");
  window.clearTimeout(toast._timer);
  toast._timer = window.setTimeout(() => { box.className = ""; }, 2800);
}

/* ---------------- value helpers ---------------- */
function val(id) {
  const node = $(id);
  return node && typeof node.value === "string" ? node.value : "";
}

function money(value) {
  const n = Number(value || 0);
  return "৳" + (Number.isFinite(n) ? n : 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
}

function fmtDate(value, withTime) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    const date = d.toLocaleDateString("bn-BD", { day: "numeric", month: "long", year: "numeric" });
    if (!withTime) return date;
    return date + " · " + d.toLocaleTimeString("bn-BD", { hour: "2-digit", minute: "2-digit" });
  } catch (e) {
    return "—";
  }
}

function normalizePhone(value) {
  let digits = String(value || "").replace(/[^\d]/g, "");
  if (digits.length === 13 && digits.startsWith("880")) digits = "0" + digits.slice(3);
  if (digits.length === 12 && digits.startsWith("88")) digits = digits.slice(1);
  if (digits.length === 10 && digits.startsWith("1")) digits = "0" + digits;
  return digits;
}

function phoneOk(value) {
  return /^01\d{9}$/.test(normalizePhone(value));
}

function safeUrl(value) {
  const url = String(value || "").trim();
  if (!url) return "";
  if (/^(https?:\/\/|\/|assets\/)/i.test(url)) return url;
  return "";
}

function isMissingError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || error);
  if (/PGRST205|PGRST204|PGRST200|42P01|42703/.test(code + " " + message)) return true;
  if (Number(error.status) === 404) return true;
  if (/does not exist|could not find the table|schema cache|not find the table/i.test(message)) return true;
  if (/could not find the '.*' column|column .* does not exist/i.test(message)) return true;
  return false;
}

function isMissingColumn(error) {
  if (!error) return false;
  const text = String(error.code || "") + " " + String(error.message || error);
  return /PGRST204|42703/.test(text) || /could not find the '.*' column|column .* does not exist/i.test(text);
}

function statusChip(status) {
  const [label, cls] = STATUS[status] || [status || "Unknown", "st-pending"];
  return el("span", { class: "acc-chip " + cls, text: label });
}

/* ---------------- session ---------------- */
function showRoot() {
  const root = $("accRoot");
  if (!root) return;
  buildUI();
  root.hidden = false;
  const logoutBtn = $("accLogoutAll");
  if (logoutBtn) logoutBtn.disabled = false;
  setMsg($("accLogoutAllMsg"), "", "info");
}

function hideRoot() {
  const root = $("accRoot");
  if (root) root.hidden = true;
  state.loaded = false;
  state.loading = false;
  state.profile = null;
  state.profileError = null;
  state.addresses = [];
  state.orders = [];
  state.items = {};
  state.currentOrder = null;
  state.counts = { orders: null, wishlist: null };
  ["accAddrList", "accOrdersList", "accOdItems"].forEach((id) => {
    const node = $(id);
    if (node) node.replaceChildren();
  });
  closeAddressForm();
  closeOrderDetail();
  ["accProfileName", "accProfilePhone", "accProfileEmail"].forEach((id) => {
    const node = $(id);
    if (node) node.value = "";
  });
  setMsg($("accProfileMsg"), "", "info");
  setMsg($("accAddrMsg"), "", "info");
  setMsg($("accOdMsg"), "", "info");
  setMsg($("accOrdersMsg"), "", "info");
}

function setSession(user) {
  if (!user) {
    hideRoot();
    state.user = null;
    return;
  }
  const changed = !state.user || state.user.id !== user.id;
  state.user = user;
  state.notify = readNotify();
  showRoot();
  watchLegacyHistory();
  if (changed || !state.loaded) {
    state.loaded = true;
    loadAll();
  } else {
    renderNotify();
  }
}

/* other modules add an old order box to #userPanel; our panel replaces it */
function watchLegacyHistory() {
  const panel = $("userPanel");
  if (!panel) return;
  const remove = () => {
    const legacy = $("shopnozOrderHistoryBox");
    if (legacy) legacy.remove();
  };
  remove();
  if (!state.legacyObserver) {
    state.legacyObserver = new MutationObserver(remove);
    state.legacyObserver.observe(panel, { childList: true });
  }
  window.setTimeout(remove, 500);
  window.setTimeout(remove, 1400);
}

/* ---------------- UI skeleton (built once per page) ---------------- */
function buildUI() {
  const root = $("accRoot");
  if (!root || root.dataset.built === "1") return;

  root.replaceChildren(
    summaryCard(),
    profileCard(),
    addressCard(),
    ordersCard(),
    inboxCard(),
    notifyCard(),
    securityCard()
  );
  /* মেনু থেকে সেকশন বদলানোর জন্য প্রতিটি কার্ডে নাম বসানো */
  const CARD_KEYS = ["summary", "profile", "address", "orders", "inbox", "notify", "security"];
  Array.from(root.children).forEach((card, i) => {
    if (CARD_KEYS[i]) card.dataset.accCard = CARD_KEYS[i];
  });

  root.dataset.built = "1";
  bindUI();
}

function summaryCard() {
  return el("section", { class: "acc-card", "aria-labelledby": "accSummaryTitle" },
    el("div", { class: "acc-summary-head" },
      el("div", { class: "user-avatar acc-avatar", id: "accAvatar", "aria-hidden": "true" }, "S"),
      el("div", { class: "acc-who" },
        el("h3", { id: "accSummaryTitle" }, "Account"),
        el("p", { class: "acc-sub", id: "accSummaryEmail" }, ""),
        el("p", { class: "acc-sub", id: "accSummarySince" }, "")
      )
    ),
    el("div", { class: "acc-stats" },
      stat("accStatOrders", "Orders"),
      stat("accStatWishlist", "Wishlist"),
      stat("accStatAddresses", "Addresses")
    ),
    el("p", { class: "acc-stats-note", id: "accStatsNote", hidden: true }, "")
  );
}

function profileCard() {
  return el("section", { class: "acc-card", id: "accProfileCard" },
    el("div", { class: "acc-head" }, el("h3", null, "Profile Details")),
    el("p", { class: "acc-sub" }, "Update your name and mobile number. Email cannot be changed."),
    el("div", { id: "accProfileBody" },
      el("div", { class: "acc-grid two" },
        field("Full name",
          el("input", { class: "auth-input", id: "accProfileName", type: "text", autocomplete: "name", placeholder: "Your name", maxlength: "80" })),
        field("Mobile number",
          el("input", { class: "auth-input", id: "accProfilePhone", type: "tel", inputmode: "numeric", autocomplete: "tel", placeholder: "01XXXXXXXXX", maxlength: "16" }))
      ),
      field("Email",
        el("input", { class: "auth-input", id: "accProfileEmail", type: "email", readOnly: true, tabindex: "-1" }),
        "Contact our support team to change your email."),
      el("div", { class: "acc-row" },
        el("button", { class: "acc-btn block", id: "accProfileSave", type: "button" }, "Save Changes")
      ),
      el("p", { class: "acc-msg", id: "accProfileMsg", role: "status" })
    ),
    el("p", { class: "acc-setup", id: "accProfileSetup", hidden: true }, "")
  );
}

function addressCard() {
  return el("section", { class: "acc-card", id: "accAddrCard" },
    el("div", { class: "acc-head" },
      el("h3", null, "Saved Addresses"),
      el("button", { class: "acc-btn", id: "accAddrNew", type: "button" }, "New Address")
    ),
    el("p", { class: "acc-sub" }, "Save multiple addresses — your default address is used first at checkout."),
    el("p", { class: "acc-setup", id: "accAddrSetup", hidden: true }, ""),
    el("p", { class: "acc-msg", id: "accAddrMsg", role: "status" }),
    el("div", { class: "acc-list", id: "accAddrList" }),
    el("p", { class: "acc-note", id: "accAddrEmpty", hidden: true }, "No saved addresses yet."),
    el("form", { class: "acc-grid", id: "accAddrForm", hidden: true, novalidate: true },
      el("input", { id: "accAddrId", type: "hidden", value: "" }),
      el("div", { class: "acc-grid two" },
        field("Label (e.g. Home / Office)",
          el("input", { class: "auth-input", id: "accAddrLabel", type: "text", placeholder: "Home", maxlength: "32" })),
        field("Recipient name",
          el("input", { class: "auth-input", id: "accAddrName", type: "text", placeholder: "Full name", autocomplete: "name", maxlength: "80" }))
      ),
      el("div", { class: "acc-grid two" },
        field("Mobile number",
          el("input", { class: "auth-input", id: "accAddrPhone", type: "tel", inputmode: "numeric", placeholder: "01XXXXXXXXX", autocomplete: "tel", maxlength: "16" })),
        field("Division",
          el("select", { class: "auth-input", id: "accAddrDivision" },
            el("option", { value: "" }, "Select division"),
            DIVISIONS.map(([value, label]) => el("option", { value }, label))
          ))
      ),
      el("div", { class: "acc-grid two" },
        field("District",
          el("input", { class: "auth-input", id: "accAddrDistrict", type: "text", placeholder: "District", maxlength: "60" })),
        el("div", { id: "accAreaField" },
          field("Area / Thana",
            el("input", { class: "auth-input", id: "accAddrArea", type: "text", placeholder: "Area / Thana", maxlength: "80" }))
        )
      ),
      field("Full address",
        el("textarea", { class: "auth-input", id: "accAddrText", placeholder: "House/road/landmark", maxlength: "300" })
      ),
      el("label", { class: "acc-check" },
        el("input", { type: "checkbox", id: "accAddrDefault" }),
        el("span", null, "Save as default address",
          el("small", null, "This address will be shown first at checkout."))
      ),
      el("div", { class: "acc-row" },
        el("button", { class: "acc-btn", id: "accAddrSave", type: "submit" }, "Save Address"),
        el("button", { class: "acc-btn ghost", id: "accAddrCancel", type: "button" }, "Cancel")
      )
    )
  );
}

function ordersCard() {
  return el("section", { class: "acc-card", id: "accOrdersCard" },
    el("h3", null, "Order History"),
    el("p", { class: "acc-sub" }, "All your orders, payments and delivery details in one place."),
    el("p", { class: "acc-setup", id: "accOrdersSetup", hidden: true }, ""),
    el("p", { class: "acc-msg", id: "accOrdersMsg", role: "status" }),
    el("div", { class: "acc-list", id: "accOrdersList" }),
    el("p", { class: "acc-note", id: "accOrdersEmpty", hidden: true }, "No orders yet."),
    el("div", { class: "acc-order-detail", id: "accOrderDetail", hidden: true },
      el("button", { class: "acc-btn ghost", id: "accOdBack", type: "button" }, "← All Orders"),
      el("div", { class: "acc-od-head" },
        el("h4", { id: "accOdNo" }, "Order"),
        el("span", { class: "acc-chip", id: "accOdStatus" }, "—")
      ),
      el("p", { class: "acc-sub", id: "accOdDate" }, ""),
      el("div", { class: "acc-items", id: "accOdItems" }),
      el("div", { class: "acc-totals" },
        el("div", { class: "acc-total-row" }, el("span", null, "Subtotal"), el("span", { id: "accOdSubtotal" }, money(0))),
        el("div", { class: "acc-total-row" }, el("span", null, "Delivery charge"), el("span", { id: "accOdDelivery" }, money(0))),
        el("div", { class: "acc-total-row" }, el("span", null, "Discount"), el("span", { id: "accOdDiscount" }, money(0))),
        el("div", { class: "acc-total-row grand" }, el("span", null, "Total"), el("span", { id: "accOdTotal" }, money(0)))
      ),
      el("dl", { class: "acc-kv" },
        el("dt", null, "Payment status"),
        el("dd", null, el("span", { id: "accOdPayment" }, "—")),
        el("dt", null, "Payment method"),
        el("dd", null, el("span", { id: "accOdMethod" }, "—")),
        el("dt", null, "Courier"),
        el("dd", null, el("span", { id: "accOdCourier" }, "—")),
        el("dt", null, "Tracking code"),
        el("dd", null,
          el("span", { id: "accOdTracking" }, "—"),
          el("button", { class: "acc-btn ghost", id: "accOdCopy", type: "button", disabled: true }, "Copy")
        )
      ),
      el("div", { class: "acc-row" },
        el("a", { class: "acc-btn", id: "accOdTrack", href: "track.html", hidden: true }, "Track Order")
      ),
      el("p", { class: "acc-msg", id: "accOdMsg", role: "status" })
    )
  );
}

function inboxCard() {
  return el("section", { class: "acc-card", id: "accInboxCard" },
    el("h3", null, "Notifications"),
    el("p", { class: "acc-sub" }, "New offers, updates and announcements from the store."),
    el("div", { id: "accInboxList" },
      el("p", { class: "acc-note" }, "Loading…")
    )
  );
}

async function loadInbox() {
  const box = $("accInboxList");
  if (!box) return;

  try {
    const { data, error } = await supabase
      .from("notifications")
      .select("id,title,body,kind,link,created_at")
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(20);

    if (error) {
      box.replaceChildren(el("p", { class: "acc-note" }, "Notifications are unavailable right now."));
      return;
    }

    const rows = Array.isArray(data) ? data : [];
    if (!rows.length) {
      box.replaceChildren(el("p", { class: "acc-note" }, "No notifications yet."));
      return;
    }

    box.replaceChildren(...rows.map((n) => {
      let when = "";
      try {
        when = new Date(n.created_at).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
      } catch (e) { when = ""; }

      const safeLink = /^https?:|^[\w./-]+\.html/.test(String(n.link || "")) ? String(n.link) : "";
      return el("div", { class: "acc-item" },
        el("b", null, String(n.title || "")),
        el("p", { class: "acc-sub" }, String(n.body || "")),
        el("small", { class: "acc-note" }, when + (safeLink ? " · " : "")),
        safeLink ? el("a", { class: "acc-btn ghost", href: safeLink }, "View") : null
      );
    }));
  } catch (error) {
    box.replaceChildren(el("p", { class: "acc-note" }, "Notifications could not be loaded."));
  }
}

function notifyCard() {
  return el("section", { class: "acc-card", id: "accNotifyCard" },
    el("h3", null, "Notification Preferences"),
    el("p", { class: "acc-sub" }, "Choose which updates you want to receive."),
    el("form", { class: "acc-grid", id: "accNotifyForm", novalidate: true },
      el("label", { class: "acc-check" },
        el("input", { type: "checkbox", id: "accNotifyOrders" }),
        el("span", null, "Order updates",
          el("small", null, "News about order confirmation, shipment and delivery."))
      ),
      el("label", { class: "acc-check" },
        el("input", { type: "checkbox", id: "accNotifyOffers" }),
        el("span", null, "Offers and new collections",
          el("small", null, "Discounts, campaigns and new product news."))
      ),
      el("label", { class: "acc-check" },
        el("input", { type: "checkbox", id: "accNotifyStock" }),
        el("span", null, "Notify me when back in stock",
          el("small", null, "Get notified when a product you want is back in stock."))
      ),
      el("p", { class: "acc-msg", id: "accNotifyMsg", role: "status" })
    )
  );
}

function securityCard() {
  return el("section", { class: "acc-card", id: "accSecurityCard" },
    el("h3", null, "Sessions and Security"),
    el("p", { class: "acc-sub" }, "Signing out of all devices also ends sessions on other phones and browsers. Your cart and wishlist are kept."),
    el("button", { class: "acc-btn danger block", id: "accLogoutAll", type: "button" }, "Sign Out of All Devices"),
    el("p", { class: "acc-msg", id: "accLogoutAllMsg", role: "status" })
  );
}

/* ---------------- static bindings ---------------- */
function bindUI() {
  $("accProfileSave")?.addEventListener("click", saveProfile);
  $("accAddrNew")?.addEventListener("click", () => openAddressForm(null));
  $("accAddrCancel")?.addEventListener("click", closeAddressForm);
  $("accAddrForm")?.addEventListener("submit", saveAddress);
  $("accOdBack")?.addEventListener("click", closeOrderDetail);
  $("accOdCopy")?.addEventListener("click", copyTracking);
  $("accNotifyForm")?.addEventListener("submit", (event) => event.preventDefault());
  $("accNotifyForm")?.addEventListener("change", saveNotify);
  $("accLogoutAll")?.addEventListener("click", logoutAll);
}

/* ---------------- loaders ---------------- */
async function loadAll() {
  if (!state.user || state.loading) return;
  state.loading = true;
  const uid = state.user.id;
  try {
    renderNotify();
    await Promise.allSettled([
      loadProfile(uid),
      loadAddresses(uid),
      loadOrders(uid),
      loadCounts(uid),
      loadInbox()
    ]);
    renderSummary();
    renderProfile();
    renderAddresses();
    renderOrders();
  } catch (error) {
    console.warn("[ShopNoz] account panel load failed:", error && error.message);
  } finally {
    state.loading = false;
  }
}

async function loadProfile(uid) {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", uid)
      .maybeSingle();
    if (error) throw error;
    if (!state.user || state.user.id !== uid) return;
    state.profile = data || null;
    state.profileError = null;
  } catch (error) {
    if (!state.user || state.user.id !== uid) return;
    state.profile = null;
    state.profileError = isMissingError(error) ? "setup" : "error";
    console.warn("[ShopNoz] profile block:", error && error.message);
  }
}

async function loadAddresses(uid) {
  try {
    const { data, error } = await supabase
      .from("addresses")
      .select("*")
      .eq("user_id", uid)
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true });
    if (error) throw error;
    if (!state.user || state.user.id !== uid) return;
    state.addresses = Array.isArray(data) ? data : [];
    state.addrError = null;
    if (state.addresses.length && !Object.prototype.hasOwnProperty.call(state.addresses[0], "area")) {
      state.areaSupported = false;
    }
    await probeArea(uid);
  } catch (error) {
    if (!state.user || state.user.id !== uid) return;
    state.addresses = [];
    state.addrError = isMissingError(error) ? "setup" : "error";
    console.warn("[ShopNoz] addresses block:", error && error.message);
  }
}

/* addresses টেবিলে `area` কলাম নেই (district + division আছে) —
   আগে এখানে select("area") দিয়ে probe করা হতো, তাতে প্রতিবার একটা
   400 (column does not exist) কল যেত। এখন রো-এর ফিল্ড দেখেই ঠিক করা হয়। */
async function probeArea(uid) {
  if (state.areaProbed) return;
  state.areaProbed = true;
  if (!state.areaSupported) {
    const fieldNode = $("accAreaField");
    if (fieldNode) fieldNode.hidden = true;
  }
}

async function loadOrders(uid) {
  try {
    const { data, error } = await supabase
      .from("orders")
      .select("*")
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    if (!state.user || state.user.id !== uid) return;

    state.orders = Array.isArray(data) ? data : [];
    state.ordersError = null;
    state.items = {};
    state.itemsOk = true;

    const ids = state.orders.map((order) => order.id).filter(Boolean);
    if (ids.length) {
      const result = await supabase.from("order_items").select("*").in("order_id", ids);
      if (result.error) {
        state.itemsOk = !isMissingError(result.error);
        console.warn("[ShopNoz] order items block:", result.error.message);
      } else {
        (result.data || []).forEach((item) => {
          if (!state.items[item.order_id]) state.items[item.order_id] = [];
          state.items[item.order_id].push(item);
        });
      }
    }
  } catch (error) {
    if (!state.user || state.user.id !== uid) return;
    state.orders = [];
    state.items = {};
    state.ordersError = isMissingError(error) ? "setup" : "error";
    console.warn("[ShopNoz] orders block:", error && error.message);
  }
}

async function countRows(table, uid) {
  try {
    const { count, error } = await supabase
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("user_id", uid);
    if (error) throw error;
    return Number(count) || 0;
  } catch (error) {
    console.warn("[ShopNoz] count skipped:", table, error && error.message);
    return null;
  }
}

async function loadCounts(uid) {
  const [orders, wishlist] = await Promise.all([
    countRows("orders", uid),
    countRows("wishlist_items", uid)
  ]);
  if (!state.user || state.user.id !== uid) return;
  state.counts = { orders, wishlist };
}

/* ---------------- summary ---------------- */
function displayName() {
  const meta = (state.user && state.user.user_metadata) || {};
  return (
    (state.profile && state.profile.full_name) ||
    meta.full_name ||
    meta.name ||
    (state.user && state.user.email) ||
    "ShopNoz Customer"
  );
}

function displayEmail() {
  return (state.profile && state.profile.email) || (state.user && state.user.email) || "";
}

function renderSummary() {
  if (!state.user) return;
  const name = displayName();
  const email = displayEmail();
  const since = (state.profile && state.profile.created_at) || (state.user && state.user.created_at);

  const avatar = $("accAvatar");
  const title = $("accSummaryTitle");
  const emailNode = $("accSummaryEmail");
  const sinceNode = $("accSummarySince");
  if (avatar) avatar.textContent = String(name).charAt(0).toUpperCase() || "S";
  if (title) title.textContent = name;
  if (emailNode) emailNode.textContent = email;
  if (sinceNode) sinceNode.textContent = since ? "Member since " + fmtDate(since) : "";

  const ordersCount = state.counts.orders === null ? state.orders.length : state.counts.orders;
  const wishlistCount = state.counts.wishlist === null ? 0 : state.counts.wishlist;
  if ($("accStatOrders")) $("accStatOrders").textContent = String(ordersCount || 0);
  if ($("accStatWishlist")) $("accStatWishlist").textContent = String(wishlistCount || 0);
  if ($("accStatAddresses")) $("accStatAddresses").textContent = String(state.addresses.length || 0);

  const note = $("accStatsNote");
  if (note) {
    const incomplete = state.counts.orders === null || state.counts.wishlist === null || state.addrError || state.ordersError;
    note.hidden = !incomplete;
    note.textContent = incomplete ? "Some counts have not loaded yet — showing 0." : "";
  }
}

/* ---------------- profile edit ---------------- */
function renderProfile() {
  if (!state.user) return;
  const body = $("accProfileBody");
  const setup = $("accProfileSetup");
  if (!body || !setup) return;

  if (state.profileError) {
    body.hidden = true;
    setup.hidden = false;
    setup.textContent = state.profileError === "setup"
      ? "Not set up yet — saving profile details is currently unavailable."
      : "Profile details could not be loaded. Please try again later.";
    return;
  }

  body.hidden = false;
  setup.hidden = true;
  setup.textContent = "";

  const meta = (state.user && state.user.user_metadata) || {};
  if ($("accProfileName")) $("accProfileName").value = (state.profile && state.profile.full_name) || meta.full_name || meta.name || "";
  if ($("accProfilePhone")) $("accProfilePhone").value = (state.profile && state.profile.phone) || meta.phone || "";
  if ($("accProfileEmail")) $("accProfileEmail").value = displayEmail();
}

async function upsertProfile(payload) {
  const first = await supabase
    .from("profiles")
    .upsert(payload, { onConflict: "id" })
    .select("*")
    .maybeSingle();
  if (first.error && isMissingColumn(first.error) && payload.email) {
    const retryPayload = { ...payload };
    delete retryPayload.email;
    return supabase
      .from("profiles")
      .upsert(retryPayload, { onConflict: "id" })
      .select("*")
      .maybeSingle();
  }
  return first;
}

async function saveProfile() {
  if (!state.user) return;
  const btn = $("accProfileSave");
  const msg = $("accProfileMsg");
  const name = val("accProfileName").trim();
  const rawPhone = val("accProfilePhone").trim();

  if (!name) {
    setMsg(msg, "Enter your full name.", "error");
    $("accProfileName")?.focus();
    return;
  }
  if (rawPhone && !phoneOk(rawPhone)) {
    setMsg(msg, "Enter a valid 11-digit mobile number (e.g. 01711234567).", "error");
    $("accProfilePhone")?.focus();
    return;
  }

  const payload = {
    id: state.user.id,
    full_name: name,
    phone: normalizePhone(rawPhone),
    email: state.user.email || ""
  };

  if (btn) btn.disabled = true;
  setMsg(msg, "Saving…", "info");
  try {
    const { data, error } = await upsertProfile(payload);
    if (error) throw error;
    state.profile = data || { ...payload, created_at: state.profile && state.profile.created_at };
    state.profileError = null;
    renderProfile();
    renderSummary();
    setMsg(msg, "Profile updated.", "success");
    toast("Profile saved");
  } catch (error) {
    console.warn("[ShopNoz] profile save failed:", error && error.message);
    if (isMissingError(error)) {
      state.profileError = "setup";
      renderProfile();
    } else {
      setMsg(msg, "Could not save. Please try again.", "error");
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------------- addresses ---------------- */
function renderAddresses() {
  const list = $("accAddrList");
  const empty = $("accAddrEmpty");
  const setup = $("accAddrSetup");
  const form = $("accAddrForm");
  const newBtn = $("accAddrNew");
  if (!list || !empty || !setup) return;

  list.replaceChildren();
  setup.hidden = true;
  setup.textContent = "";
  empty.hidden = true;

  if (state.addrError) {
    if (form) form.hidden = true;
    if (newBtn) newBtn.disabled = true;
    setup.hidden = false;
    setup.textContent = state.addrError === "setup"
      ? "Not set up yet — saved addresses cannot be shown right now."
      : "Addresses could not be loaded. Please try again later.";
    return;
  }

  if (newBtn) newBtn.disabled = false;
  if (!state.addresses.length) {
    empty.hidden = false;
    return;
  }
  state.addresses.forEach((address) => list.appendChild(addressRow(address)));
}

function addressRow(address) {
  const isDefault = Boolean(address.is_default);
  const labelText = address.label || "Address";
  const place = [address.division, address.district, address.area].filter(Boolean).join(", ");
  const full = [place, address.address].filter(Boolean).join("\n");

  const row = el("div", { class: "acc-addr" + (isDefault ? " is-default" : "") },
    el("div", { class: "acc-addr-top" },
      el("span", { class: "acc-addr-name" }, address.full_name || "No name"),
      el("span", { class: "acc-chip" + (isDefault ? " gold" : "") }, isDefault ? "Default · " + labelText : labelText)
    ),
    el("div", { class: "acc-addr-lines" }, [address.phone || "No phone", full].filter(Boolean).join("\n")),
    el("div", { class: "acc-row" },
      el("button", {
        class: "acc-btn ghost",
        type: "button",
        onclick: () => openAddressForm(address)
      }, "Edit"),
      isDefault ? null : el("button", {
        class: "acc-btn",
        type: "button",
        onclick: (event) => makeDefault(address.id, event.currentTarget)
      }, "Set as Default"),
      el("button", {
        class: "acc-btn danger",
        type: "button",
        onclick: (event) => deleteAddress(address.id, event.currentTarget)
      }, "Delete")
    )
  );
  return row;
}

function openAddressForm(address) {
  const form = $("accAddrForm");
  if (!form) return;
  form.hidden = false;
  setMsg($("accAddrMsg"), "", "info");

  if (address) {
    if ($("accAddrId")) $("accAddrId").value = address.id || "";
    if ($("accAddrLabel")) $("accAddrLabel").value = address.label || "";
    if ($("accAddrName")) $("accAddrName").value = address.full_name || "";
    if ($("accAddrPhone")) $("accAddrPhone").value = address.phone || "";
    if ($("accAddrDivision")) $("accAddrDivision").value = address.division || "";
    if ($("accAddrDistrict")) $("accAddrDistrict").value = address.district || "";
    if ($("accAddrArea")) $("accAddrArea").value = address.area || address.district || "";
    if ($("accAddrText")) $("accAddrText").value = address.address || "";
    if ($("accAddrDefault")) $("accAddrDefault").checked = Boolean(address.is_default);
    if ($("accAddrSave")) $("accAddrSave").textContent = "Update Address";
  } else {
    form.reset();
    if ($("accAddrId")) $("accAddrId").value = "";
    if ($("accAddrDefault")) $("accAddrDefault").checked = state.addresses.length === 0;
    if ($("accAddrSave")) $("accAddrSave").textContent = "Save Address";
  }

  if ($("accAreaField")) $("accAreaField").hidden = !state.areaSupported;
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
  window.setTimeout(() => $("accAddrLabel")?.focus(), 120);
}

function closeAddressForm() {
  const form = $("accAddrForm");
  if (form) {
    form.hidden = true;
    form.reset();
  }
  if ($("accAddrId")) $("accAddrId").value = "";
  if ($("accAddrDefault")) $("accAddrDefault").checked = false;
  if ($("accAddrSave")) $("accAddrSave").textContent = "Save Address";
  setMsg($("accAddrMsg"), "", "info");
}

async function saveAddress(event) {
  event.preventDefault();
  if (!state.user) return;

  const btn = $("accAddrSave");
  const msg = $("accAddrMsg");
  const id = val("accAddrId");
  const name = val("accAddrName").trim();
  const rawPhone = val("accAddrPhone").trim();
  const division = val("accAddrDivision");
  const district = val("accAddrDistrict").trim();
  const addressText = val("accAddrText").trim();
  const label = val("accAddrLabel").trim() || "Home";

  if (!name) {
    setMsg(msg, "Enter the recipient's name.", "error");
    $("accAddrName")?.focus();
    return;
  }
  if (!phoneOk(rawPhone)) {
    setMsg(msg, "Enter a valid 11-digit mobile number (e.g. 01711234567).", "error");
    $("accAddrPhone")?.focus();
    return;
  }
  if (!division) {
    setMsg(msg, "Select a division.", "error");
    $("accAddrDivision")?.focus();
    return;
  }
  if (!district) {
    setMsg(msg, "Enter a district.", "error");
    $("accAddrDistrict")?.focus();
    return;
  }
  if (!addressText) {
    setMsg(msg, "Enter your full address.", "error");
    $("accAddrText")?.focus();
    return;
  }

  const payload = {
    user_id: state.user.id,
    label,
    full_name: name,
    phone: normalizePhone(rawPhone),
    division,
    district,
    address: addressText,
    is_default: Boolean($("accAddrDefault") && $("accAddrDefault").checked)
  };
  if (state.areaSupported) payload.area = val("accAddrArea").trim();

  const write = async () => {
    if (payload.is_default) {
      const cleared = await supabase.from("addresses").update({ is_default: false }).eq("user_id", state.user.id);
      if (cleared.error && !isMissingColumn(cleared.error)) throw cleared.error;
    }
    if (id) {
      const result = await supabase
        .from("addresses")
        .update(payload)
        .eq("id", id)
        .eq("user_id", state.user.id);
      if (result.error) throw result.error;
    } else {
      const result = await supabase.from("addresses").insert(payload);
      if (result.error) throw result.error;
    }
  };

  if (btn) btn.disabled = true;
  setMsg(msg, "Saving…", "info");
  try {
    try {
      await write();
    } catch (error) {
      if (payload.area !== undefined && isMissingColumn(error)) {
        delete payload.area;
        state.areaSupported = false;
        if ($("accAreaField")) $("accAreaField").hidden = true;
        await write();
      } else {
        throw error;
      }
    }
    toast(id ? "Address updated" : "New address saved");
    closeAddressForm();
    await loadAddresses(state.user.id);
    renderAddresses();
    renderSummary();
  } catch (error) {
    console.warn("[ShopNoz] address save failed:", error && error.message);
    if (isMissingError(error) && !isMissingColumn(error)) {
      state.addrError = "setup";
      renderAddresses();
    } else {
      setMsg(msg, "Address could not be saved. Please try again.", "error");
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function makeDefault(id, btn) {
  if (!state.user) return;
  if (btn) btn.disabled = true;
  try {
    const cleared = await supabase.from("addresses").update({ is_default: false }).eq("user_id", state.user.id);
    if (cleared.error) throw cleared.error;
    const result = await supabase
      .from("addresses")
      .update({ is_default: true })
      .eq("id", id)
      .eq("user_id", state.user.id);
    if (result.error) throw result.error;
    toast("Default address changed");
    await loadAddresses(state.user.id);
    renderAddresses();
  } catch (error) {
    console.warn("[ShopNoz] default address failed:", error && error.message);
    setMsg($("accAddrMsg"), isMissingError(error) ? "Not set up yet." : "Could not set as default. Please try again.", "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteAddress(id, btn) {
  if (!state.user) return;
  if (!window.confirm("Delete this address? This cannot be undone.")) return;
  if (btn) btn.disabled = true;
  try {
    const { error } = await supabase
      .from("addresses")
      .delete()
      .eq("id", id)
      .eq("user_id", state.user.id);
    if (error) throw error;
    toast("Address deleted");
    await loadAddresses(state.user.id);
    renderAddresses();
    renderSummary();
  } catch (error) {
    console.warn("[ShopNoz] address delete failed:", error && error.message);
    setMsg($("accAddrMsg"), isMissingError(error) ? "Not set up yet." : "Address could not be deleted. Please try again.", "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------------- orders ---------------- */
function orderItemCount(orderId) {
  const items = state.items[orderId] || [];
  return items.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
}

function renderOrders() {
  const list = $("accOrdersList");
  const empty = $("accOrdersEmpty");
  const setup = $("accOrdersSetup");
  const detail = $("accOrderDetail");
  if (!list || !empty || !setup) return;

  closeOrderDetail();
  list.replaceChildren();
  setup.hidden = true;
  setup.textContent = "";
  empty.hidden = true;

  if (state.ordersError) {
    setup.hidden = false;
    setup.textContent = state.ordersError === "setup"
      ? "Not set up yet — order history cannot be shown right now."
      : "Orders could not be loaded. Please try again later.";
    return;
  }

  if (!state.orders.length) {
    empty.hidden = false;
    /* গেস্ট অর্ডার অ্যাকাউন্টের সাথে বাঁধা থাকে না — তাই এখানে দেখায় না।
       কাস্টমারকে ট্র্যাক পেজের রাস্তা দেখানো হয়, নাহলে মনে হয় অর্ডারই হয়নি। */
    empty.innerHTML = state.user
      ? 'No orders on this account yet. Orders placed as a guest can be viewed on the <a href="track.html">tracking page</a> with your order number and mobile number.'
      : 'No orders yet. Ordered as a guest? Check the <a href="track.html">tracking page</a> with your order number and mobile number.';
    return;
  }

  state.orders.forEach((order) => {
    const count = orderItemCount(order.id);
    const row = el("button", {
      class: "acc-order",
      type: "button",
      "aria-label": esc("Order " + (order.order_no || "") + " details")
    },
      el("div", { class: "acc-order-top" },
        el("span", { class: "acc-order-no" }, order.order_no || "Order"),
        statusChip(order.status)
      ),
      el("div", { class: "acc-order-meta" },
        el("span", null, fmtDate(order.created_at, true)),
        el("span", null, count + " item(s)")
      ),
      el("div", { class: "acc-order-meta" },
        el("span", null, "Total ", el("b", null, money(order.total))),
        el("span", { class: "acc-order-cta" }, "Details →")
      )
    );
    row.addEventListener("click", () => openOrder(order));
    list.appendChild(row);
  });
}

function orderItems(order) {
  const items = state.items[order.id] || [];
  const box = $("accOdItems");
  if (!box) return;
  box.replaceChildren();

  if (!state.itemsOk) {
    box.appendChild(el("p", { class: "acc-note" }, "Item details are not set up yet."));
    return;
  }
  if (!items.length) {
    box.appendChild(el("p", { class: "acc-note" }, "Item details for this order could not be loaded."));
    return;
  }

  items.forEach((item) => {
    const qty = Number(item.qty) || 1;
    const unit = Number(item.unit_price) || 0;
    const line = item.line_total !== null && item.line_total !== undefined ? item.line_total : unit * qty;
    const image = safeUrl(item.image_url);
    const thumb = image
      ? el("img", { src: image, alt: item.product_name || "Item", loading: "lazy", referrerpolicy: "no-referrer" })
      : el("div", { class: "acc-item-thumb", "aria-hidden": "true" });

    box.appendChild(el("div", { class: "acc-item" },
      thumb,
      el("div", null,
        el("div", { class: "acc-item-name" }, item.product_name || "Item"),
        el("div", { class: "acc-item-sub" },
          [item.size ? "Size " + item.size : "", "Quantity " + qty, money(unit) + " × " + qty].filter(Boolean).join(" · ")
        )
      ),
      el("div", { class: "acc-item-total" }, money(line))
    ));
  });
}

function openOrder(order) {
  if (!order) return;
  state.currentOrder = order;
  const list = $("accOrdersList");
  const empty = $("accOrdersEmpty");
  const setup = $("accOrdersSetup");
  const detail = $("accOrderDetail");
  if (!detail) return;
  if (list) list.hidden = true;
  if (empty) empty.hidden = true;
  if (setup) setup.hidden = true;
  detail.hidden = false;
  setMsg($("accOdMsg"), "", "info");

  if ($("accOdNo")) $("accOdNo").textContent = order.order_no || "Order";
  if ($("accOdDate")) $("accOdDate").textContent = fmtDate(order.created_at, true);

  const statusNode = $("accOdStatus");
  const [label, cls] = STATUS[order.status] || [order.status || "Unknown", "st-pending"];
  if (statusNode) {
    statusNode.className = "acc-chip " + cls;
    statusNode.textContent = label;
  }

  orderItems(order);

  const items = state.items[order.id] || [];
  const computedSubtotal = items.reduce((sum, item) => {
    const qty = Number(item.qty) || 1;
    const line = item.line_total !== null && item.line_total !== undefined ? Number(item.line_total) : (Number(item.unit_price) || 0) * qty;
    return sum + (Number.isFinite(line) ? line : 0);
  }, 0);
  const subtotal = order.subtotal !== null && order.subtotal !== undefined ? Number(order.subtotal) : computedSubtotal;
  const delivery = Number(order.delivery_fee) || 0;
  const discount = Number(order.discount) || 0;
  const total = order.total !== null && order.total !== undefined ? Number(order.total) : subtotal + delivery - discount;

  if ($("accOdSubtotal")) $("accOdSubtotal").textContent = money(subtotal);
  if ($("accOdDelivery")) $("accOdDelivery").textContent = money(delivery);
  if ($("accOdDiscount")) $("accOdDiscount").textContent = discount ? "− " + money(discount) : money(0);
  if ($("accOdTotal")) $("accOdTotal").textContent = money(total);

  const payNode = $("accOdPayment");
  if (payNode) {
    if (order.payment_status) {
      const [payLabel, payCls] = PAY_STATUS[order.payment_status] || [order.payment_status, "st-unpaid"];
      payNode.className = "acc-chip " + payCls;
      payNode.textContent = payLabel;
    } else {
      payNode.className = "";
      payNode.textContent = order.payment_method === "cod" ? "Cash on Delivery (unpaid)" : "—";
    }
  }

  if ($("accOdMethod")) {
    $("accOdMethod").textContent = order.payment_method
      ? (PAY_METHOD[order.payment_method] || order.payment_method)
      : "—";
  }
  if ($("accOdCourier")) $("accOdCourier").textContent = order.courier_name || "Not added yet";

  const tracking = String(order.tracking_code || "");
  if ($("accOdTracking")) $("accOdTracking").textContent = tracking || "—";
  if ($("accOdCopy")) $("accOdCopy").disabled = !tracking;

  const trackLink = $("accOdTrack");
  if (trackLink) {
    if (order.order_no) {
      trackLink.hidden = false;
      trackLink.setAttribute("href", "track.html?order=" + encodeURIComponent(order.order_no));
    } else {
      trackLink.hidden = true;
      trackLink.setAttribute("href", "track.html");
    }
  }

  detail.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeOrderDetail() {
  state.currentOrder = null;
  const detail = $("accOrderDetail");
  const list = $("accOrdersList");
  const empty = $("accOrdersEmpty");
  if (detail) detail.hidden = true;
  if (list) list.hidden = false;
  if (empty) empty.hidden = Boolean(state.orders.length) || Boolean(state.ordersError);
  setMsg($("accOdMsg"), "", "info");
}

async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (error) {
    /* fall through to legacy copy */
  }
  try {
    const temp = el("textarea", { style: "position:fixed;left:-9999px;top:0", "aria-hidden": "true" });
    temp.value = text;
    document.body.appendChild(temp);
    temp.select();
    const ok = document.execCommand("copy");
    temp.remove();
    return ok;
  } catch (error) {
    return false;
  }
}

async function copyTracking() {
  const code = state.currentOrder && state.currentOrder.tracking_code;
  if (!code) {
    setMsg($("accOdMsg"), "Tracking code has not been added yet.", "error");
    return;
  }
  const ok = await copyText(String(code));
  setMsg($("accOdMsg"), ok ? "Tracking code copied." : "Could not copy — please copy the code manually.", ok ? "success" : "error");
  if (ok) toast("Copied");
}

/* ---------------- notifications ---------------- */
function readNotify() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(LS_NOTIFY) || "{}");
    return { orders: raw.orders !== false, offers: raw.offers !== false, stock: raw.stock !== false };
  } catch (error) {
    return { orders: true, offers: true, stock: true };
  }
}

function renderNotify() {
  state.notify = readNotify();
  if ($("accNotifyOrders")) $("accNotifyOrders").checked = state.notify.orders;
  if ($("accNotifyOffers")) $("accNotifyOffers").checked = state.notify.offers;
  if ($("accNotifyStock")) $("accNotifyStock").checked = state.notify.stock;
}

function saveNotify() {
  state.notify = {
    orders: Boolean($("accNotifyOrders") && $("accNotifyOrders").checked),
    offers: Boolean($("accNotifyOffers") && $("accNotifyOffers").checked),
    stock: Boolean($("accNotifyStock") && $("accNotifyStock").checked)
  };
  try {
    window.localStorage.setItem(LS_NOTIFY, JSON.stringify(state.notify));
    setMsg($("accNotifyMsg"), "Preferences saved.", "success");
    toast("Notification preferences saved");
  } catch (error) {
    setMsg($("accNotifyMsg"), "Could not save in this browser.", "error");
  }
}

/* ---------------- sign out everywhere ---------------- */
async function logoutAll() {
  if (!state.user) return;
  const btn = $("accLogoutAll");
  const msg = $("accLogoutAllMsg");
  if (!window.confirm("Sign out of all devices? Sessions on other phones and browsers will also end. Your cart and wishlist are kept.")) return;

  if (btn) btn.disabled = true;
  setMsg(msg, "Signing out…", "info");
  try {
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) throw error;
    toast("Signed out of all devices");
    hideRoot();
    state.user = null;
  } catch (error) {
    console.warn("[ShopNoz] global sign out failed:", error && error.message);
    setMsg(msg, "Could not sign out. Please try again.", "error");
    if (btn) btn.disabled = false;
  }
}

/* ---------------- boot ---------------- */
async function init() {
  const root = $("accRoot");
  if (!root || !isSupabaseConfigured) return;

  try {
    const { data } = await supabase.auth.getSession();
    setSession((data && data.session && data.session.user) || null);
  } catch (error) {
    console.warn("[ShopNoz] account session read failed:", error && error.message);
  }

  try {
    supabase.auth.onAuthStateChange((event, session) => {
      const user = (session && session.user) || null;
      window.setTimeout(() => setSession(user), 0);
    });
  } catch (error) {
    console.warn("[ShopNoz] account auth listener failed:", error && error.message);
  }
}

init();
