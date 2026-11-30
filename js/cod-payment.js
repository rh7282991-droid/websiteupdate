/* ============================================================
   ShopNoz — COD "advance delivery charge" step
   ------------------------------------------------------------
   অর্ডার প্লেস হওয়ার পরে একই পেজে bKash/Nagad নম্বর, অগ্রিম
   ডেলিভারি চার্জ, TrxID ও সেন্ডার ফোন নিয়ে `cod_submit` RPC কল হয়।

   RPC/টেবিল না থাকলে (feat-cod-payments.sql রান করা হয়নি) কিছুই
   ভাঙবে না — শুধু সেটআপ মেসেজ দেখাবে।
   ============================================================ */

import { supabase } from "./supabase-client.js";

const SETUP_MSG = "পেমেন্ট সিস্টেম এখনো সেটআপ হয়নি (feat-cod-payments.sql রান করুন)";
const METHOD_LABEL = { bkash: "bKash", nagad: "Nagad" };
const UNAVAILABLE_MSG = "এখন কোনো পেমেন্ট নাম্বার সেট করা নেই — অর্ডারটি সেভ হয়েছে, WhatsApp-এ যোগাযোগ করে অগ্রিম ডেলিভারি চার্জ দিন।";

let accountsCache = null;
let accountsRpcMissing = false;
let activeStep = null;

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function money(n) {
  return "৳" + (Number(n) || 0).toLocaleString("en-US");
}

function isMissingRpc(err) {
  if (!err) return false;
  const code = String(err.code || "");
  const status = Number(err.status || 0);
  const msg = String(err.message || "");
  return code === "PGRST202" || code === "404" || status === 404 ||
    /could not find the function|function .* does not exist|no function matches|schema cache|undefined function/i.test(msg);
}

function normPhone(v) {
  const digits = String(v || "").replace(/[^\d]/g, "");
  return digits.startsWith("88") && digits.length > 11 ? digits.slice(2) : digits;
}

/* ---------- public: active bKash/Nagad accounts ---------- */
export async function initCodPayment() {
  if (accountsCache) return accountsCache;
  accountsCache = await fetchPaymentAccounts();
  return accountsCache;
}

async function fetchPaymentAccounts() {
  try {
    const { data, error } = await supabase.rpc("public_payment_accounts");
    if (error) throw error;

    let rows = [];
    if (Array.isArray(data)) rows = data;
    else if (data && Array.isArray(data.accounts)) rows = data.accounts;
    else if (data && data.ok === false) return [];

    accountsRpcMissing = false;
    /* শুধু বৈধ ১১-ডিজিটের নাম্বার দেখানো হয়। অ্যাডমিন এখনো নাম্বার সেট না
       করলে DB-তে '01XXXXXXXXX' placeholder থাকে — সেটা কাস্টমারকে দেখানো
       মানে ভুল নাম্বারে টাকা পাঠানোর ঝুঁকি। তাই বাদ দেওয়া হয়। */
    const validNumber = (v) => {
      const d = String(v || "").replace(/[^\d]/g, "");
      const local = d.startsWith("880") ? d.slice(3) : (d.startsWith("88") && d.length > 11 ? d.slice(2) : d);
      return /^01[3-9]\d{8}$/.test(local);
    };
    return rows
      .filter((row) => row && row.method && row.number && validNumber(row.number))
      .map((row) => ({
        method: String(row.method).toLowerCase(),
        number: String(row.number).replace(/[^\d]/g, "").replace(/^880/, ""),
        account_type: row.account_type || "",
        instructions: row.instructions || ""
      }));
  } catch (err) {
    accountsRpcMissing = isMissingRpc(err);
    if (!accountsRpcMissing) {
      console.warn("[ShopNoz] payment accounts unavailable:", err && err.message);
    }
    return [];
  }
}

/* ---------- step markup ---------- */
function accountRow(account) {
  const label = METHOD_LABEL[account.method] || account.method;
  const type = account.account_type ? " · " + esc(account.account_type) : "";
  return `<div class="co-account">
    <div><span>${esc(label)}${type}</span><b>${esc(account.number)}</b></div>
    <button class="co-copy" type="button" data-copy="${esc(account.number)}">কপি</button>
  </div>`;
}

function stepMarkup({ orderNo, amount, accounts, dueOnDelivery, mode }) {
  const isFull = String(mode || "advance") === "full";
  const methods = ["bkash", "nagad"];
  const available = accounts.filter((a) => methods.includes(a.method));
  const defaultMethod = available.length ? available[0].method : "";

  const accountHtml = available.length
    ? available.map(accountRow).join("")
    : `<div class="co-account"><div><span>পেমেন্ট নাম্বার</span><b>${accountsRpcMissing ? "সেটআপ হয়নি" : "পাওয়া যায়নি"}</b></div></div>`;

  const warning = available.length
    ? ""
    : `<p class="co-error" id="codAccountsWarn">${accountsRpcMissing ? esc(SETUP_MSG) : esc(UNAVAILABLE_MSG)}
         <a href="https://wa.me/8801719286390" target="_blank" rel="noopener" style="color:inherit;text-decoration:underline">WhatsApp</a></p>`;

  /* শুধু যেসব মেথডে সত্যিই অ্যাকাউন্ট আছে সেগুলোই দেখাই —
     Nagad-এর নম্বর না থাকলে Nagad অপশন আসবে না */
  const seenMethods = [];
  available.forEach((a) => {
    if (!seenMethods.includes(a.method)) seenMethods.push(a.method);
  });

  const choices = seenMethods.map((m) => `<label class="co-pay-card" for="codMethod-${m}">
      <input type="radio" id="codMethod-${m}" name="codMethod" value="${m}"${m === defaultMethod ? " checked" : ""}>
      <span class="co-pay-body"><b>${esc(METHOD_LABEL[m] || m)}</b><em>সেন্ড মানি</em></span>
    </label>`).join("");

  const instructions = available.find((a) => a.instructions);
  const hint = instructions
    ? esc(instructions.instructions)
    : "সেন্ড মানি করে ঠিক " + money(amount) + " পাঠান, তারপর TrxID ও আপনার নাম্বার দিন।";

  return `<div class="co-cod-step" id="codStep">
    <h3>${isFull ? "সম্পূর্ণ পেমেন্ট করুন" : "ডেলিভারি চার্জ অগ্রিম দিন"}</h3>
    <p>অর্ডার <b id="codStepOrderNo">${esc(orderNo)}</b> সেভ হয়েছে। ${isFull
      ? `মোট বিল <b id="codStepAmount">${money(amount)}</b> (প্রোডাক্ট + ডেলিভারি) — নিচের নম্বরে সেন্ড মানি করে TrxID দিন।`
      : `অগ্রিম ডেলিভারি চার্জ <b id="codStepAmount">${money(amount)}</b> — নিচের নম্বরে সেন্ড মানি করে TrxID দিন।`}</p>
      ${isFull
        ? `<p class="co-hint">পুরো টাকা অগ্রিম দিচ্ছেন — ডেলিভারির সময় আর কোনো টাকা দিতে হবে না।</p>`
        : (Number(dueOnDelivery) > 0 ? `<p class="co-hint">বাকি <b>${money(dueOnDelivery)}</b> (প্রোডাক্টের দাম) ডেলিভারির সময় দেবেন — ডেলিভারি চার্জ আবার দিতে হবে না।</p>` : "")}
    <div class="co-accounts" id="codStepAccounts">${accountHtml}</div>
    ${warning}
    <p class="co-note">${hint}</p>
    <div class="co-pay-grid" role="radiogroup" aria-label="পেমেন্ট মাধ্যম">${choices}</div>
    <div class="form-row" style="margin-top:12px">
      <div class="co-field">
        <label class="co-label" for="codTrxId">TrxID <span class="co-req">*</span></label>
        <input id="codTrxId" type="text" autocomplete="off" spellcheck="false" placeholder="যেমন 9F2K8LQ1Z7" maxlength="30">
        <p class="co-error" id="errCodTrx" aria-live="polite"></p>
      </div>
      <div class="co-field">
        <label class="co-label" for="codSenderPhone">যে নাম্বার থেকে পাঠিয়েছেন <span class="co-req">*</span></label>
        <input id="codSenderPhone" type="tel" inputmode="numeric" placeholder="01XXXXXXXXX">
        <p class="co-error" id="errCodPhone" aria-live="polite"></p>
      </div>
    </div>
    <button class="gold-btn co-submit" id="codSubmitBtn" type="button"${available.length ? "" : " disabled"}>${available.length ? "পেমেন্ট সাবমিট করুন" : "পেমেন্ট নাম্বার সেট হয়নি"}</button>
    ${available.length ? "" : `<p class="co-note" id="codSubmitBlockedNote" style="color:#ffb4c5">অ্যাডমিন এখনো bKash / Nagad নাম্বার সেট করেনি, তাই এখান থেকে সাবমিট করা যাবে না। অগ্রিম ডেলিভারি চার্জটা WhatsApp-এ পাঠিয়ে অর্ডার কনফার্ম করুন — অর্ডারটি সেভ আছে (<b id="codBlockedOrderNo">${esc(orderNo)}</b>)।</p>`}
    <p class="co-msg" id="codMsg" role="status" aria-live="polite"></p>
  </div>`;
}

function setStepMessage(text, type = "info") {
  const box = document.getElementById("codMsg");
  if (!box) {
    if (text) window.alert(text);
    return;
  }
  box.textContent = text;
  box.className = "co-msg is-" + type;
}

function setError(fieldId, errId, text) {
  const input = document.getElementById(fieldId);
  const box = document.getElementById(errId);
  if (box) box.textContent = text || "";
  if (input) {
    if (text) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
}

/* ---------- success / messages ---------- */
function renderSuccess(ctx) {
  const step = document.getElementById("codStep");
  if (!step) return;
  const full = String(ctx.mode || "advance") === "full";
  step.outerHTML = `<div class="co-step-ok" id="codStep" role="status">
    <h3>পেমেন্ট যাচাইয়ের অপেক্ষায়</h3>
    <p>আপনার TrxID জমা হয়েছে (অর্ডার <b>${esc(ctx.orderNo)}</b>)।${full
      ? " সম্পূর্ণ পেমেন্ট (" + money(ctx.amount) + ") যাচাই হলেই অর্ডার কনফার্ম হবে — ডেলিভারির সময় আর কিছু দিতে হবে না।"
      : " আমরা যাচাই করে অর্ডার কনফার্ম করব — সাধারণত কিছুক্ষণের মধ্যেই।"}</p>
  </div>`;

  /* checkout-form.js এই ইভেন্টের অপেক্ষা করে — তারপরই সাকসেস পপ-আপ */
  document.dispatchEvent(new CustomEvent("shopnoz:cod-submitted", { detail: ctx }));
}

function codeMessage(code, payload) {
  switch (String(code || "")) {
    case "ORDER_REQUIRED":
      return "অর্ডার নাম্বার পাওয়া যায়নি — পেজ রিফ্রেশ করে আবার চেষ্টা করুন।";
    case "INVALID_METHOD":
      return "পেমেন্ট মাধ্যম সঠিক নয় — bKash বা Nagad বাছুন।";
    case "INVALID_TRX":
      return "TrxID সঠিক ফরম্যাটে দিন (৬–৩০ অক্ষর বা সংখ্যা)।";
    case "ORDER_NOT_FOUND":
      return "এই অর্ডার নাম্বারটি খুঁজে পাওয়া যায়নি — WhatsApp-এ যোগাযোগ করুন।";
    case "NOT_COD":
      return "এই অর্ডারে অগ্রিম ডেলিভারি চার্জ প্রযোজ্য নয়।";
    case "ORDER_CLOSED":
      return "অর্ডারটি ইতিমধ্যে বন্ধ বা ডেলিভারি হয়ে গেছে।";
    case "NO_ADVANCE_DUE":
      return "এই অর্ডারে অগ্রিম কিছু দিতে হবে না।";
    case "AMOUNT_MISMATCH": {
      const expected = payload && payload.expected != null ? money(payload.expected) : "নির্ধারিত পরিমাণ";
      return "টাকার পরিমাণ মেলেনি — ঠিক " + expected + " পাঠাতে হবে।";
    }
    case "DUPLICATE_TRX":
      return "এই TrxID আগে ব্যবহার করা হয়েছে — অন্য TrxID দিন।";
    case "SUBMIT_FAILED":
      return "পেমেন্ট সাবমিট করা যায়নি — একটু পরে আবার চেষ্টা করুন।";
    default:
      return "পেমেন্ট সাবমিট করা যায়নি — আবার চেষ্টা করুন।";
  }
}

/* ---------- submit ---------- */
async function submitCod(ctx) {
  const button = document.getElementById("codSubmitBtn");
  const trxInput = document.getElementById("codTrxId");
  const phoneInput = document.getElementById("codSenderPhone");
  if (!button || !trxInput || !phoneInput) return;

  const trx = trxInput.value.trim().toUpperCase();
  const phone = normPhone(phoneInput.value);

  setError("codTrxId", "errCodTrx", "");
  setError("codSenderPhone", "errCodPhone", "");
  setStepMessage("", "info");

  if (!/^[A-Z0-9]{6,30}$/.test(trx)) {
    setError("codTrxId", "errCodTrx", "TrxID ৬–৩০ অক্ষর বা সংখ্যার হতে হবে।");
    trxInput.focus();
    return;
  }
  if (!/^01[3-9]\d{8}$/.test(phone)) {
    setError("codSenderPhone", "errCodPhone", "সঠিক ১১ ডিজিটের মোবাইল নাম্বার দিন।");
    phoneInput.focus();
    return;
  }

  const methodInput = document.querySelector('input[name="codMethod"]:checked');
  const method = methodInput ? methodInput.value : "bkash";

  button.disabled = true;
  button.textContent = "যাচাই হচ্ছে…";
  setStepMessage("পেমেন্ট তথ্য পাঠানো হচ্ছে…", "info");

  try {
    const { data, error } = await supabase.rpc("cod_submit", {
      p_order_no: ctx.orderNo,
      p_method: method,
      p_trx_id: trx,
      p_amount: ctx.amount,
      p_sender_phone: phone
    });

    if (error) throw error;

    if (data && data.ok === true && data.status) {
      renderSuccess(ctx);
      return;
    }

    const code = (data && data.error) || "SUBMIT_FAILED";
    if (code === "NOT_COD" && ctx.mode === "full") {
      /* পুরনো cod_submit (COD-only) এখনো ডেটাবেসে থাকলে */
      setStepMessage("bKash/Nagad সম্পূর্ণ পেমেন্ট সিস্টেম এখনো অ্যাক্টিভ হয়নি — TrxID ও ফোন নাম্বার WhatsApp-এ পাঠিয়ে অর্ডার কনফার্ম করুন।", "error");
      return;
    }
    setStepMessage(codeMessage(code, data), "error");
  } catch (err) {
    console.warn("[ShopNoz] cod_submit failed:", err && err.message);
    if (isMissingRpc(err)) {
      accountsRpcMissing = true;
      setStepMessage(SETUP_MSG, "error");
    } else {
      setStepMessage(codeMessage("SUBMIT_FAILED"), "error");
    }
  } finally {
    if (document.getElementById("codSubmitBtn")) {
      button.disabled = false;
      button.textContent = "পেমেন্ট সাবমিট করুন";
    }
  }
}

/* ---------- copy to clipboard ---------- */
function bindCopy(step) {
  step.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const value = btn.getAttribute("data-copy") || "";
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(value);
        } else {
          throw new Error("clipboard unavailable");
        }
        const old = btn.textContent;
        btn.textContent = "কপি হয়েছে";
        setTimeout(() => { btn.textContent = old; }, 1400);
      } catch (e) {
        setStepMessage("নম্বরটি কপি করা যায়নি — হাতে লিখে নিন: " + value, "info");
      }
    });
  });
}

/* ---------- public: open the in-page step ---------- */
export async function openCodStep({ orderNo, amount, accounts, method, dueOnDelivery, mode } = {}) {
  const order = String(orderNo || "").trim();
  const amt = Math.max(Number(amount) || 0, 0);

  if (!order) return null;

  let mount = document.getElementById("codStepMount");
  if (!mount) {
    mount = document.createElement("div");
    mount.id = "codStepMount";
    const host = document.querySelector(".page-card form, .page-card, .wrap");
    if (host) host.appendChild(mount);
    else document.body.appendChild(mount);
  }

  /* পুরনো স্টেপ থাকলে সরানো হয় (একই অর্ডারে দুইবার নয়) */
  if (activeStep && activeStep.parentNode) activeStep.parentNode.removeChild(activeStep);
  if (document.getElementById("codStep")) {
    const existing = document.getElementById("codStep");
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
  }

  if (amt <= 0) {
    mount.innerHTML = `<div class="co-step-ok" id="codStep" role="status">
      <h3>অগ্রিম ডেলিভারি চার্জ নেই</h3>
      <p>অর্ডার <b>${esc(order)}</b> সেভ হয়েছে। এই ঠিকানায় অগ্রিম কিছু দিতে হবে না — পণ্য হাতে পেয়ে টাকা দিবেন।</p>
    </div>`;
    activeStep = mount.firstElementChild;
    return activeStep;
  }

  let list = Array.isArray(accounts) ? accounts : [];
  if (!list.length) {
    list = accountsCache || (await initCodPayment());
  }

  mount.innerHTML = stepMarkup({ orderNo: order, amount: amt, accounts: list, dueOnDelivery, mode });
  const step = document.getElementById("codStep");
  if (!step) return null;

  if (method) {
    const wanted = document.getElementById("codMethod-" + String(method).toLowerCase());
    if (wanted) wanted.checked = true;
  }

  const ctx = { orderNo: order, amount: amt, mode: String(mode || "advance") };

  const submitBtn = document.getElementById("codSubmitBtn");
  if (submitBtn) submitBtn.addEventListener("click", () => submitCod(ctx));

  ["codTrxId", "codSenderPhone"].forEach((id) => {
    const input = document.getElementById(id);
    if (!input) return;
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true") {
        setError(id, id === "codTrxId" ? "errCodTrx" : "errCodPhone", "");
      }
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitCod(ctx);
      }
    });
  });

  bindCopy(step);
  activeStep = step;

  try {
    step.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (e) { /* ignore */ }

  const trx = document.getElementById("codTrxId");
  if (trx) setTimeout(() => trx.focus({ preventScroll: true }), 350);

  return step;
}
