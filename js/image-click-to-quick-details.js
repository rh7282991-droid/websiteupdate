/* SHOPNOZ IMAGE CLICK TO QUICK DETAILS */
(function(){
  document.addEventListener("click", function(e){
    const photo = e.target.closest && e.target.closest(".product .photo, .product .photo img");
    if(!photo) return;

    const product = photo.closest(".product");
    if(!product) return;

    const detailsBtn = product.querySelector(".demo-details-btn, .details-btn, [onclick*='openProductDemo']");
    if(detailsBtn){
      e.preventDefault();
      e.stopPropagation();
      detailsBtn.click();
      return false;
    }

    if(typeof window.openProductDemo === "function"){
      e.preventDefault();
      e.stopPropagation();
      window.openProductDemo(photo);
      return false;
    }
  }, true);
})();
