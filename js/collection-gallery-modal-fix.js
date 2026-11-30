/* SHOPNOZ COLLECTION GALLERY MODAL FIX */
(function(){
  var galleryImages = [];
  var galleryIndex = 0;

  function parseImages(value){
    return String(value || "").split("|").map(function(x){return x.trim();}).filter(Boolean);
  }

  function getImagesFromCard(card){
    if(!card) return [];
    var images = parseImages(card.getAttribute("data-images"));
    var main = card.querySelector(".photo img");
    var mainSrc = main ? main.getAttribute("src") : "";
    if(mainSrc && images.indexOf(mainSrc) === -1) images.unshift(mainSrc);
    return images;
  }

  function getModal(){
    return document.getElementById("productDemoModal");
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

  function renderGallery(images){
    if(!images || images.length < 2) return;
    var modal = getModal();
    if(!modal) return;

    galleryImages = images;
    galleryIndex = 0;

    var oldGallery = modal.querySelector(".shopnoz-modal-gallery");
    if(oldGallery) oldGallery.remove();

    var holder = modal.querySelector(".demo-modal-img");
    if(!holder) return;

    var oldImg = holder.querySelector("img");
    if(oldImg) oldImg.style.display = "none";

    var wrap = document.createElement("div");
    wrap.className = "shopnoz-modal-gallery";
    wrap.innerHTML =
      '<div class="shopnoz-modal-gallery-main">' +
      '<button class="shopnoz-modal-gallery-arrow prev" type="button">‹</button>' +
      '<img id="shopnozGalleryMainImage" src="' + images[0] + '" alt="ShopNoz Product">' +
      '<button class="shopnoz-modal-gallery-arrow next" type="button">›</button>' +
      '</div>' +
      '<div class="shopnoz-modal-gallery-thumbs">' + images.map(function(src,i){
        return '<img class="shopnoz-modal-gallery-thumb ' + (i===0 ? 'active' : '') + '" data-index="' + i + '" src="' + src + '" alt="Thumbnail">';
      }).join("") + '</div>';

    holder.appendChild(wrap);

    wrap.querySelector(".prev").addEventListener("click", function(){ setIndex(galleryIndex - 1); });
    wrap.querySelector(".next").addEventListener("click", function(){ setIndex(galleryIndex + 1); });
    wrap.querySelectorAll(".shopnoz-modal-gallery-thumb").forEach(function(t){
      t.addEventListener("click", function(){ setIndex(parseInt(t.getAttribute("data-index") || "0", 10)); });
    });

    var startX = 0;
    wrap.addEventListener("touchstart", function(e){ startX = e.touches[0].clientX; }, {passive:true});
    wrap.addEventListener("touchend", function(e){
      var diff = e.changedTouches[0].clientX - startX;
      if(Math.abs(diff) > 45) setIndex(galleryIndex + (diff > 0 ? -1 : 1));
    }, {passive:true});
  }

  var originalOpen = window.openProductDemo;
  window.openProductDemo = function(btn){
    var card = btn && btn.closest ? btn.closest(".product") : null;
    var images = getImagesFromCard(card);
    var result = typeof originalOpen === "function" ? originalOpen(btn) : undefined;

    setTimeout(function(){
      var modal = getModal();
      if(modal){
        var holder = modal.querySelector(".demo-modal-img");
        if(holder){
          var hidden = holder.querySelector("img");
          if(hidden) hidden.style.display = "";
          var oldGallery = holder.querySelector(".shopnoz-modal-gallery");
          if(oldGallery) oldGallery.remove();
        }
      }
      renderGallery(images);
    }, 80);

    return result;
  };

  document.addEventListener("click", function(e){
    var photo = e.target.closest && e.target.closest(".product .photo, .product .photo img");
    if(!photo) return;
    var card = photo.closest(".product");
    if(!card) return;
    var btn = card.querySelector(".demo-details-btn");
    if(btn){
      e.preventDefault();
      btn.click();
    }
  }, true);
})();
