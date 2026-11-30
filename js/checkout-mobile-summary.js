/* ============================================================
   ShopNoz — মোবাইলে অর্ডার সামারি (প্রোডাক্ট ডিটেইলস + কুপন)
   Payment Method-এর ঠিক উপরে নিয়ে আসে।
   ডেস্কটপ / ল্যাপটপ / ট্যাবে লেআউট আগের মতোই থাকে।
   ============================================================ */
(function () {
  var MOBILE = "(max-width: 768px)";
  var mq = window.matchMedia(MOBILE);

  function ready() {
    var form = document.getElementById("checkoutForm");
    var items = document.getElementById("checkoutItems");
    if (!form || !items) return null;

    var formCard = form.closest(".page-card");
    var summaryCard = items.closest(".page-card");
    var payTitle = form.querySelector(".co-subtitle");
    if (!formCard || !summaryCard || !payTitle) return null;

    return { form: form, formCard: formCard, summaryCard: summaryCard, payTitle: payTitle,
             origin: { parent: summaryCard.parentNode, next: summaryCard.nextSibling } };
  }

  var placed = false;

  function apply() {
    var ctx = ready();
    if (!ctx) return;

    if (mq.matches) {
      if (placed) return;
      ctx.summaryCard.classList.add("co-summary-card", "is-inline");
      /* Payment Method হেডিংয়ের ঠিক আগে বসাই */
      ctx.payTitle.parentNode.insertBefore(ctx.summaryCard, ctx.payTitle);
      placed = true;
    } else if (placed) {
      ctx.summaryCard.classList.remove("is-inline");
      var o = ctx.origin;
      if (o.next && o.next.parentNode === o.parent) o.parent.insertBefore(ctx.summaryCard, o.next);
      else o.parent.appendChild(ctx.summaryCard);
      placed = false;
    }
  }

  function boot() {
    apply();
    var t = null;
    var onChange = function () {
      clearTimeout(t);
      t = setTimeout(apply, 120);
    };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
