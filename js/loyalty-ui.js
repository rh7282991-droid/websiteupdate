/* ============================================================
   ShopNoz — loyalty display / redeem
   ------------------------------------------------------------
   চেকআউটে লগইন করা কাস্টমারের পয়েন্ট দেখায়, সাব-টোটালের ২০%
   পর্যন্ত ব্যবহার করতে দেয় (১ পয়েন্ট = ৳১), লাইভ ছাড় দেখায়।
   ব্যবহার করতে চাইলে window.SHOPNOZ_POINTS_USED সেট হয় —
   supabase-order-system.js সেটাই place_order-এ পাঠায়।

   loyalty_balance RPC না থাকলে ব্লকটি একেবারে লুকানো থাকে।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

const MAX_RATIO = 0.2;
const boxId = "snLoyalty";

let balance = 0;
let mounted = false;
let user = null;

/* ---------- helpers ---------- */
function moneyNumber(text) {
  return parseInt(String(text == null ? "" : text).replace(/[^\d]/g, ""), 10) || 0;
}
function money(n) {
  return "৳" + (Number(n) || 0).toLocaleString("en-US");
}
function toast(text) {
  if (window.SNFeedback) return window.SNFeedback.show(text, null, null);
  let box = document.getElementById("snLoyaltyToast");
  if (!box) {
    box = document.createElement("div");
    box.id = "snLoyaltyToast";
    box.className = "sn-toast";
    document.body.appendChild(box);
  }
  box.textContent = text;
  box.classList.add("is-on");
  clearTimeout(box._timer);
  box._timer = setTimeout(() => box.classList.remove("is-on"), 3400);
}

function subtotalNow() {
  return moneyNumber(document.getElementById("summarySubtotal")?.textContent);
}
function totalNow() {
  return moneyNumber(document.getElementById("summaryTotal")?.textContent);
}
function maxPoints() {
  return Math.max(0, Math.min(balance, Math.floor(subtotalNow() * MAX_RATIO)));
}

/* ---------- checkout box ---------- */
function boxHtml() {
  return `
    <label class="co-label" for="snPointsInput">আপনার পয়েন্ট: <b id="snLoyaltyPts">0</b> <span id="snLoyaltyWorth">(≈৳0)</span></label>
    <div class="co-coupon-row">
      <input id="snPointsInput" type="number" inputmode="numeric" min="0" step="1" placeholder="পয়েন্ট ব্যবহার করুন" autocomplete="off">
      <button class="outline-btn" type="button" id="snPointsMax">সর্বোচ্চ</button>
    </div>
    <p class="co-note" id="snPointsPreview" aria-live="polite"></p>
  `;
}

function mountCheckout() {
  if (mounted) return true;
  if (!document.getElementById("summarySubtotal")) return false;
  if (document.getElementById(boxId)) { mounted = true; return true; }

  const box = document.createElement("div");
  box.className = "co-coupon sn-loyalty";
  box.id = boxId;
  box.hidden = true;
  box.innerHTML = boxHtml();

  const coupon = document.querySelector(".co-coupon");
  if (coupon && coupon.parentNode) coupon.insertAdjacentElement("afterend", box);
  else {
    const host = document.querySelector(".page-card:nth-of-type(2)") || document.querySelector(".page-grid");
    if (host) host.appendChild(box);
    else return false;
  }

  const input = box.querySelector("#snPointsInput");
  if (input) {
    input.addEventListener("input", () => refreshPreview(true));
    input.addEventListener("blur", () => refreshPreview(true));
  }
  const maxBtn = box.querySelector("#snPointsMax");
  if (maxBtn) {
    maxBtn.addEventListener("click", () => {
      const inp = document.getElementById("snPointsInput");
      if (!inp) return;
      inp.value = String(maxPoints());
      refreshPreview(true);
    });
  }

  ["custDivision", "custDistrict"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("change", () => setTimeout(() => refreshPreview(false), 500));
  });

  mounted = true;
  return true;
}

function refreshPreview(updateGlobal) {
  const box = document.getElementById(boxId);
  const input = document.getElementById("snPointsInput");
  const preview = document.getElementById("snPointsPreview");
  if (!box || !input) return;

  const max = maxPoints();
  let used = parseInt(String(input.value || "0").replace(/[^\d]/g, ""), 10) || 0;
  if (used < 0) used = 0;
  if (used > max) {
    used = max;
    if (String(input.value) !== String(max)) input.value = String(max);
  }
  input.max = String(max);

  if (preview) {
    if (used > 0) {
      const payable = Math.max(0, totalNow() - used);
      preview.textContent = `পয়েন্ট ছাড় ${money(used)} · প্রদেয় ${money(payable)}`;
      preview.classList.add("is-on");
    } else {
      preview.textContent = max > 0
        ? `সর্বোচ্চ ${max} পয়েন্ট ব্যবহার করা যাবে (সাব-টোটালের ২০%)।`
        : "এই অর্ডারে পয়েন্ট ব্যবহার করা যাবে না।";
      preview.classList.remove("is-on");
    }
  }

  if (updateGlobal) window.SHOPNOZ_POINTS_USED = used;
}

function renderBalance() {
  const pts = document.getElementById("snLoyaltyPts");
  const worth = document.getElementById("snLoyaltyWorth");
  if (pts) pts.textContent = String(balance);
  if (worth) worth.textContent = `(≈${money(balance)})`;
}

/* ---------- profile line (#accRoot থাকলে) ---------- */
function mountProfileLine() {
  const root = document.getElementById("accRoot");
  if (!root || !balance) return;
  if (root.querySelector(".sn-loyalty-line")) return;
  const line = document.createElement("div");
  line.className = "sn-loyalty-line";
  line.textContent = `আপনার পয়েন্ট: ${balance} (≈${money(balance)})`;
  root.insertBefore(line, root.firstChild);
}

/* ---------- data ---------- */
async function loadBalance() {
  if (!isSupabaseConfigured) return null;
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    user = (sessionData && sessionData.session && sessionData.session.user) || null;
    if (!user) return null;
    const res = await supabase.rpc("loyalty_balance");
    if (res.error) return null;
    const data = res.data;
    if (!data || data.ok !== true) return null;
    return {
      points: Number(data.points) || 0,
      tier: data.tier || "",
      lifetime: Number(data.lifetime) || 0,
      next: data.next_tier_at == null ? null : Number(data.next_tier_at)
    };
  } catch (e) {
    return null;
  }
}

/* ---------- order placed ---------- */
function onOrderPlaced(event) {
  const detail = (event && event.detail) || {};
  const earned = Number(detail.pointsEarned) || 0;
  const used = Number(detail.pointsUsed) || 0;
  window.SHOPNOZ_POINTS_USED = 0;

  if (earned > 0) toast(`${earned} পয়েন্ট অর্জিত`);
  else if (used > 0) toast(`${used} পয়েন্ট ব্যবহার হয়েছে`);

  const box = document.getElementById(boxId);
  if (box) box.hidden = true;
  if (user && balance >= 0) {
    balance = Math.max(0, balance - used + earned);
    renderBalance();
  }
}

/* ---------- boot ---------- */
async function boot() {
  const isCheckout = Boolean(document.getElementById("checkoutForm") || document.getElementById("summarySubtotal"));
  const isProfile = Boolean(document.getElementById("accRoot"));
  if (!isCheckout && !isProfile) return;

  const info = await loadBalance();
  if (!info) return; /* RPC/লগইন নেই → কিছুই দেখাই না */
  balance = info.points;

  if (isCheckout && mountCheckout()) {
    const box = document.getElementById(boxId);
    if (box) box.hidden = false;
    renderBalance();
    refreshPreview(false);
    window.SHOPNOZ_POINTS_USED = 0;
    document.addEventListener("shopnoz:cart-updated", () => refreshPreview(false));
  }

  if (isProfile) mountProfileLine();
}

document.addEventListener("shopnoz:order-placed", onOrderPlaced);

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { setTimeout(boot, 250); });
} else {
  setTimeout(boot, 250);
}
