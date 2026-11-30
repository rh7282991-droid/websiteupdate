/* ============================================================
   ShopNoz — localStorage save hook
   cart/wishlist localStorage-এ লেখা হলেই cloud sync schedule হয়
   এবং custom event dispatch হয় (কোনো backend import নেই)।

   Fix: আগে localStorage.setItem directement overwrite করা হচ্ছিল —
   Storage অবজেক্টে property assign করলে সেটা "setItem" নামে একটা
   junk key হিসেবে সেভ হয়ে যেত। এখন Storage.prototype patch করা হচ্ছে।
   ============================================================ */

(function () {
  if (window.__shopnozLocalStorageHookInstalled) return;
  window.__shopnozLocalStorageHookInstalled = true;

  // পুরনো বাগে তৈরি হওয়া junk key পরিষ্কার করা
  try {
    for (const junk of ["setItem", "getItem", "removeItem"]) {
      if (localStorage.getItem(junk) !== null && /^\s*(function|None)/.test(String(localStorage.getItem(junk)))) {
        localStorage.removeItem(junk);
      }
    }
  } catch (e) { /* ignore */ }

  const proto = Object.getPrototypeOf(window.localStorage);
  const originalSetItem = proto.setItem;

  if (proto.setItem.__shopnozPatched) return;
  const patched = function (key, value) {
    originalSetItem.apply(this, arguments);

    if (key !== "shopnoz_cart" && key !== "shopnoz_wishlist") return;

    try {
      document.dispatchEvent(new CustomEvent(key === "shopnoz_cart" ? "shopnoz:cart-updated" : "shopnoz:wishlist-updated", {
        detail: { key, value }
      }));
    } catch (e) { /* ignore */ }

    if (typeof window.shopnozScheduleSupabaseSync === "function") {
      window.shopnozScheduleSupabaseSync();
    }
  };
  patched.__shopnozPatched = true;
  proto.setItem = patched;
})();
