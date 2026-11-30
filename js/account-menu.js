/* ============================================================
   My Account — ড্যাশবোর্ড-স্টাইল মেনু
   ------------------------------------------------------------
   বাম দিকের মেনুতে ক্লিক করলে ডান পাশে শুধু সেই সেকশনটি দেখা যায়।
   #accRoot-এর ভেতরের কার্ডগুলোতেও data-acc-card থাকে, তাই
   Order history / Address book / Notifications আলাদা করে দেখানো যায়।
   ============================================================ */
(function () {
  "use strict";

  var ACC_TABS = ["address", "orders", "notifications", "security"];

  function navItems() {
    return Array.prototype.slice.call(document.querySelectorAll(".acct-nav-item[data-acct-tab]"));
  }

  function panels() {
    return Array.prototype.slice.call(document.querySelectorAll(".acct-panel[data-acct-panel]"));
  }

  function accCards() {
    var root = document.getElementById("accRoot");
    return root ? Array.prototype.slice.call(root.querySelectorAll("[data-acc-card]")) : [];
  }

  function show(tab) {
    navItems().forEach(function (btn) {
      btn.classList.toggle("is-active", btn.dataset.acctTab === tab);
      btn.setAttribute("aria-current", btn.dataset.acctTab === tab ? "page" : "false");
    });

    var isAccCard = ACC_TABS.indexOf(tab) !== -1;
    var root = document.getElementById("accRoot");

    /* সাধারণ প্যানেল (Overview / Delivery) */
    panels().forEach(function (panel) {
      var name = panel.dataset.acctPanel;
      if (name === "account") return;
      panel.classList.toggle("is-active", name === tab);
    });

    /* #accRoot কার্ড */
    if (root) {
      root.hidden = !isAccCard;
      root.classList.toggle("is-active", isAccCard);
      accCards().forEach(function (card) {
        var key = card.dataset.accCard;
        var visible =
          key === tab ||
          (tab === "notifications" && key === "notify") ||
          (tab === "notifications" && key === "inbox");
        card.classList.toggle("acct-hidden", !visible);
      });
    }

    /* URL-এ hash রাখি, রিফ্রেশেও একই ট্যাব থাকবে */
    try {
      if (history && history.replaceState) history.replaceState(null, "", "#" + tab);
    } catch (e) { /* ignore */ }

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function init() {
    navItems().forEach(function (btn) {
      btn.addEventListener("click", function () {
        show(btn.dataset.acctTab);
      });
    });

    var initial = (location.hash || "").replace("#", "");
    if (initial && navItems().some(function (b) { return b.dataset.acctTab === initial; })) {
      show(initial);
    } else {
      show("overview");
    }

    /* accRoot পরে তৈরি হলেও কার্ড লুকানো/দেখানো ঠিক থাকে */
    var root = document.getElementById("accRoot");
    if (root && !root.dataset.menuWatch) {
      root.dataset.menuWatch = "1";
      var observer = new MutationObserver(function () {
        var active = document.querySelector(".acct-nav-item.is-active");
        var tab = active ? active.dataset.acctTab : "overview";
        if (ACC_TABS.indexOf(tab) !== -1) show(tab);
      });
      observer.observe(root, { childList: true });
    }
  }

  window.ShopNozAccountMenu = { show: show };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
