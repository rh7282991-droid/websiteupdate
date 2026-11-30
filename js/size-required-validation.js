/* SHOPNOZ SIZE REQUIRED VALIDATION */
(function(){
  function showSizeWarning(select){
    if(!select) return;
    select.classList.add("size-required");
    select.focus();

    let warning = select.parentElement.querySelector(".size-warning");
    if(!warning){
      warning = document.createElement("div");
      warning.className = "size-warning";
      warning.textContent = "Please select a size first.";
      select.insertAdjacentElement("afterend", warning);
    }

    setTimeout(function(){
      select.classList.remove("size-required");
    }, 1800);
  }

  window.shopnozValidateSizeFromButton = function(btn){
    const card = btn && btn.closest ? btn.closest(".product") : null;
    if(!card) return true;

    const select = card.querySelector(".demo-size-select");
    if(!select) return true;

    const value = (select.value || "").trim().toLowerCase();
    if(!value || value === "select size" || value === "size"){
      showSizeWarning(select);
      return false;
    }
    return true;
  };

  const oldAddToCart = window.addToCartFromCard;
  window.addToCartFromCard = function(btn){
    if(!window.shopnozValidateSizeFromButton(btn)) return;
    if(typeof oldAddToCart === "function") return oldAddToCart(btn);
  };

  const oldSingleOrder = window.orderSingleProductShopNoz;
  window.orderSingleProductShopNoz = function(btn){
    if(!window.shopnozValidateSizeFromButton(btn)) return;
    if(typeof oldSingleOrder === "function") return oldSingleOrder(btn);
  };

  document.addEventListener("change", function(e){
    if(e.target && e.target.classList && e.target.classList.contains("demo-size-select")){
      e.target.classList.remove("size-required");
      const warning = e.target.parentElement.querySelector(".size-warning");
      if(warning) warning.remove();
    }
  });
})();
