/* SHOPNOZ DIRECT ORDER SIZE GLOBAL FIX */
(function(){
  function showSizeWarning(select){
    if(!select) return;

    select.classList.add("size-required");
    try {
      select.scrollIntoView({ behavior: "smooth", block: "center" });
      select.focus({ preventScroll: true });
    } catch(e){ /* ignore */ }

    setTimeout(function(){
      select.classList.remove("size-required");
    }, 2200);

    /* আগে ছোট করে ইংরেজি লেখা বসাত — এখন প্রিমিয়াম পপ-আপ */
    if (window.SNFeedback) {
      window.SNFeedback.error("Select Size first, then tap Order Now");
    } else {
      var warning = select.parentElement.querySelector(".size-warning");
      if(!warning){
        warning = document.createElement("div");
        warning.className = "size-warning";
        warning.textContent = "Please select a size first.";
        select.insertAdjacentElement("afterend", warning);
      }
    }
  }

  function sizeIsValid(card){
    if(!card) return true;
    const select = card.querySelector(".demo-size-select");
    if(!select) return true;

    const value = (select.value || "").trim().toLowerCase();
    if(!value || value === "select size" || value === "size"){
      showSizeWarning(select);
      return false;
    }
    return true;
  }

  document.addEventListener("click", function(event){
    const orderBtn = event.target.closest && event.target.closest(".product .order");
    if(!orderBtn) return;

    const card = orderBtn.closest(".product");
    if(!sizeIsValid(card)){
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      return false;
    }

    // If old WhatsApp anchor exists, block old link and use new direct order function
    if(orderBtn.tagName === "A" && orderBtn.href && orderBtn.href.includes("wa.me")){
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      if(typeof window.orderSingleProductShopNoz === "function"){
        window.orderSingleProductShopNoz(orderBtn);
      }else{
        window.open(orderBtn.href, "_blank");
      }
      return false;
    }
  }, true);
})();
