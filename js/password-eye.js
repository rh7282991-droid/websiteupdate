/* ============================================================
   ShopNoz — password show/hide (eye) toggle
   ------------------------------------------------------------
   পেজের সব <input type="password"> এর ভেতরে ছোট চোখ-আইকন বসায়।
   কোনো পেজে যোগ করতে: <script type="module" src="js/password-eye.js"></script>
   ============================================================ */

const STYLE_ID = "shopnozPwEyeStyle";

const CSS = `
.pw-eye-wrap{position:relative;display:block}
.pw-eye-wrap > input{padding-right:46px !important;width:100%}
.pw-eye{
  position:absolute;top:50%;right:8px;transform:translateY(-50%);
  width:32px;height:32px;display:grid;place-items:center;
  border:0;border-radius:9px;background:transparent;cursor:pointer;
  color:#8d7a76;padding:0;line-height:0;
  transition:color .18s, background .18s;
}
.pw-eye:hover{background:rgba(255,255,255,.06);color:#e9d9c4}
.pw-eye.on{color:#e3bd6a}
.pw-eye svg{width:18px;height:18px;display:block}
`;

const EYE_OPEN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1.8 12S5.4 5.4 12 5.4 22.2 12 22.2 12 18.6 18.6 12 18.6 1.8 12 1.8 12Z"/><circle cx="12" cy="12" r="3.2"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3l18 18"/><path d="M10.6 6.1A9.9 9.9 0 0 1 12 6c6.6 0 10.2 6 10.2 6a17 17 0 0 1-2.5 3.3"/><path d="M6.7 7.8A16.4 16.4 0 0 0 1.8 12S5.4 18 12 18a9.6 9.6 0 0 0 4.2-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`;

function ensureStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const tag = document.createElement("style");
  tag.id = STYLE_ID;
  tag.textContent = CSS;
  document.head.appendChild(tag);
}

function enhance(input) {
  if (!input || input.dataset.pwEye === "1") return;
  if (input.closest("[data-no-pw-eye]")) return;  /* opt-out: চোখের আইকন লাগবে না */
  input.dataset.pwEye = "1";

  const wrap = document.createElement("span");
  wrap.className = "pw-eye-wrap";
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "pw-eye";
  btn.tabIndex = -1;
  btn.setAttribute("aria-label", "Show password");
  btn.setAttribute("title", "Show password");
  btn.innerHTML = EYE_OPEN;

  btn.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    btn.classList.toggle("on", show);
    btn.innerHTML = show ? EYE_OFF : EYE_OPEN;
    btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
    btn.setAttribute("title", show ? "Hide password" : "Show password");
    input.focus({ preventScroll: true });
    if (typeof input.setSelectionRange === "function") {
      const len = input.value.length;
      try { input.setSelectionRange(len, len); } catch (_) {}
    }
  });

  wrap.appendChild(btn);
}

export function initPasswordEyes(root = document) {
  ensureStyle();
  root.querySelectorAll('input[type="password"]').forEach(enhance);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => initPasswordEyes(), { once: true });
} else {
  initPasswordEyes();
}

/* পরে JS দিয়ে password ইনপুট যোগ হলেও ধরবে */
const mo = new MutationObserver(() => initPasswordEyes());
document.addEventListener("DOMContentLoaded", () => {
  mo.observe(document.body, { childList: true, subtree: true });
}, { once: true });

window.shopnozInitPasswordEyes = initPasswordEyes;
