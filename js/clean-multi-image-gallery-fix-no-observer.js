/* SHOPNOZ CLEAN MULTI IMAGE GALLERY FIX - NO OBSERVER */
(function(){
  var galleryImages = [];
  var galleryIndex = 0;

  function parseImages(value){
    return String(value || "").split("|").map(function(x){return x.trim();}).filter(Boolean);
  }

  function cardImages(card){
    if(!card) return [];
    var imgs = parseImages(card.getAttribute("data-images"));
    var main = card.querySelector(".photo img, img");
    if(main && main.src && imgs.indexOf(main.getAttribute("src")) === -1){
      imgs.unshift(main.getAttribute("src"));
    }
    return imgs;
  }

  function findModal(){
    return document.querySelector(".modal.active,.product-modal.active,.details-modal.active,.quick-modal.active,[id*='modal' i].active,[class*='modal' i].active") ||
           document.querySelector(".modal,.product-modal,.details-modal,.quick-modal,[id*='modal' i],[class*='modal' i]") ||
           null;
  }

  function renderGallery(images){
    if(!images || !images.length) return;
    var modal = findModal();
    if(!modal) return;

    galleryImages = images;
    galleryIndex = 0;

    var existing = modal.querySelector(".shopnoz-modal-gallery");
    if(existing) existing.remove();

    var firstImg = modal.querySelector("img");
    if(!firstImg) return;

    var wrap = document.createElement("div");
    wrap.className = "shopnoz-modal-gallery";
    wrap.innerHTML =
      '<div class="shopnoz-modal-gallery-main">' +
      (images.length > 1 ? '<button class="shopnoz-modal-gallery-arrow prev" type="button">‹</button>' : '') +
      '<img id="shopnozGalleryMainImage" src="' + images[0] + '" alt="ShopNoz Product">' +
      (images.length > 1 ? '<button class="shopnoz-modal-gallery-arrow next" type="button">›</button>' : '') +
      '</div>' +
      (images.length > 1 ? '<div class="shopnoz-modal-gallery-thumbs">' + images.map(function(src,i){
        return '<img class="shopnoz-modal-gallery-thumb ' + (i===0 ? 'active' : '') + '" data-index="' + i + '" src="' + src + '" alt="Thumbnail">';
      }).join("") + '</div>' : '');

    firstImg.replaceWith(wrap);

    var prev = wrap.querySelector(".prev");
    var next = wrap.querySelector(".next");
    if(prev) prev.addEventListener("click", function(){ move(-1); });
    if(next) next.addEventListener("click", function(){ move(1); });
    wrap.querySelectorAll(".shopnoz-modal-gallery-thumb").forEach(function(t){
      t.addEventListener("click", function(){ setIndex(parseInt(t.getAttribute("data-index") || "0", 10)); });
    });

    var startX = 0;
    wrap.addEventListener("touchstart", function(e){ startX = e.touches[0].clientX; }, {passive:true});
    wrap.addEventListener("touchend", function(e){
      var diff = e.changedTouches[0].clientX - startX;
      if(Math.abs(diff) > 45) move(diff > 0 ? -1 : 1);
    }, {passive:true});
  }

  function setIndex(i){
    if(!galleryImages.length) return;
    if(i < 0) i = galleryImages.length - 1;
    if(i >= galleryImages.length) i = 0;
    galleryIndex = i;
    var img = document.getElementById("shopnozGalleryMainImage");
    if(img) img.src = galleryImages[i];
    document.querySelectorAll(".shopnoz-modal-gallery-thumb").forEach(function(t,idx){
      t.classList.toggle("active", idx === i);
    });
  }
  function move(step){ setIndex(galleryIndex + step); }

  var oldOpen = window.openProductDemo;
  window.openProductDemo = function(btn){
    var card = btn && btn.closest ? btn.closest(".product") : null;
    var imgs = cardImages(card);
    var result = typeof oldOpen === "function" ? oldOpen(btn) : undefined;
    setTimeout(function(){ renderGallery(imgs); }, 180);
    return result;
  };

  document.addEventListener("click", function(e){
    var photo = e.target.closest && e.target.closest(".product .photo, .product .photo img");
    if(photo){
      var card = photo.closest(".product");
      var btn = card && card.querySelector(".demo-details-btn");
      if(btn){
        e.preventDefault();
        btn.click();
        return;
      }
    }
  }, true);
})();
