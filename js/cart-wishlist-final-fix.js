/* SHOPNOZ CART + WISHLIST FINAL FIX */
(function(){
  const CART_KEY = "shopnoz_cart";
  const WISH_KEY = "shopnoz_wishlist";

  function moneyNumber(text){
    return parseInt(String(text || "").replace(/[^\d]/g,"")) || 0;
  }
  function read(key){
    try{return JSON.parse(localStorage.getItem(key) || "[]")}catch(e){return []}
  }
  function write(key, value){
    localStorage.setItem(key, JSON.stringify(value));
    updateCounts();
  }
  function getProductFromCard(card){
    if(!card) return null;
    const title = (card.querySelector("h3")?.textContent || "ShopNoz Dress").trim();
    const price = (card.querySelector(".price b")?.textContent || "").trim();
    const oldPrice = (card.querySelector(".price del")?.textContent || "").trim();
    const img = card.querySelector(".photo img")?.getAttribute("src") || card.querySelector("img")?.getAttribute("src") || "";
    const cat = (card.querySelector(".pcat")?.textContent || "Premium Collection").trim();
    const desc = (card.querySelector(".pdesc")?.textContent || "").trim();
    const sizeEl = card.querySelector(".demo-size-select");
    const sizes = sizeEl
      ? Array.from(sizeEl.options).map(o => (o.value || o.textContent || "").trim())
          .filter(s => s && !/select size/i.test(s))
      : [];
    const size = (sizeEl?.value || "Select Size").trim();
    const colorEl = card.querySelector(".demo-color-select");
    const colors = colorEl
      ? Array.from(colorEl.options).map(o => (o.value || o.textContent || "").trim())
          .filter(c => c && !/select color/i.test(c))
      : [];
    const color = (colorEl?.value || "Select Color").trim();
    return {title, price, oldPrice, img, cat, desc, size, sizes, color, colors};
  }

  window.updateCounts = function(){
    const cart = read(CART_KEY);
    const wish = read(WISH_KEY);
    const cartCount = cart.reduce((sum,item)=>sum + (Number(item.qty)||1),0);
    document.querySelectorAll("#cartCount,#menuCartCount").forEach(el => {
      el.textContent = cartCount;
      if (el.classList.contains("menu-count")) el.dataset.empty = cartCount ? "false" : "true";
    });
    document.querySelectorAll("#wishlistCount").forEach(el => {
      el.textContent = wish.length;
      if (el.classList.contains("menu-count")) el.dataset.empty = wish.length ? "false" : "true";
    });
  };

  window.addProductToCart = function(title, price, img, size, color){
    const cart = read(CART_KEY);
    const key = `${title}|${size || "Select Size"}|${color || "Select Color"}`;
    const existing = cart.find(item => item.key === key);
    if(existing){
      existing.qty = (Number(existing.qty)||1) + 1;
    }else{
      cart.push({key, title, price, img, size:size || "Select Size", color:color || "Select Color", qty:1});
    }
    write(CART_KEY, cart);
    alert("Added to cart");
    if(typeof window.renderCartPage === "function") window.renderCartPage();
  };

  window.addToCartFromCard = function(btn){
    const card = btn.closest(".product");
    const p = getProductFromCard(card);
    if(!p) return;
    window.addProductToCart(p.title, p.price, p.img, p.size, p.color);
  };

  window.toggleWishlist = function(btn){
    const card = btn.closest(".product");
    const p = getProductFromCard(card);
    if(!p) return;
    let wish = read(WISH_KEY);
    const exists = wish.some(item => item.title === p.title);
    if(exists){
      wish = wish.filter(item => item.title !== p.title);
      btn.classList.remove("active");
      btn.textContent = "♡";
    }else{
      wish.unshift(p);
      btn.classList.add("active");
      btn.textContent = "♥";
    }
    write(WISH_KEY, wish);
    syncWishlistButtons();
    if(typeof window.renderWishlistPage === "function") window.renderWishlistPage();
  };

  window.syncWishlistButtons = function(){
    const wishTitles = read(WISH_KEY).map(item => item.title);
    document.querySelectorAll(".product").forEach(card => {
      const title = (card.querySelector("h3")?.textContent || "").trim();
      const btn = card.querySelector(".demo-wishlist");
      if(btn){
        const active = wishTitles.includes(title);
        btn.classList.toggle("active", active);
        btn.textContent = active ? "♥" : "♡";
      }
    });
  };

  window.changeQty = function(index, delta){
    const cart = read(CART_KEY);
    if(!cart[index]) return;
    cart[index].qty = (Number(cart[index].qty)||1) + delta;
    if(cart[index].qty <= 0) cart.splice(index,1);
    write(CART_KEY, cart);
    if(typeof window.renderCartPage === "function") window.renderCartPage();
  };

  window.removeCart = function(index){
    const cart = read(CART_KEY);
    cart.splice(index,1);
    write(CART_KEY, cart);
    if(typeof window.renderCartPage === "function") window.renderCartPage();
  };

  window.removeWish = function(index){
    const wish = read(WISH_KEY);
    wish.splice(index,1);
    write(WISH_KEY, wish);
    syncWishlistButtons();
    if(typeof window.renderWishlistPage === "function") window.renderWishlistPage();
  };

  window.renderCartPage = function(){
    const box = document.getElementById("cartPageItems");
    const totalEl = document.getElementById("cartPageTotal");
    if(!box) return;
    const cart = read(CART_KEY);
    if(!cart.length){
      box.innerHTML = '<div class="notice">Your cart is empty. Go to products page and add dresses.</div>';
      if(totalEl) totalEl.textContent = "৳0";
      updateCounts();
      return;
    }
    let total = 0;
    box.innerHTML = cart.map((item,index)=>{
      const qty = Number(item.qty)||1;
      total += moneyNumber(item.price) * qty;
      return `<div class="page-item">
        <img src="${item.img || ""}" alt="${item.title || ""}">
        <div>
          <h3>${item.title || "ShopNoz Dress"}</h3>
          <p>${item.price || ""}${item.size && item.size !== "Select Size" ? " • " + item.size : ""}</p>
        </div>
        <div class="page-actions">
          <button class="outline-btn" type="button" onclick="changeQty(${index},-1)">−</button>
          <button class="outline-btn" type="button">${qty}</button>
          <button class="outline-btn" type="button" onclick="changeQty(${index},1)">+</button>
          <button class="danger-btn" type="button" onclick="removeCart(${index})">Remove</button>
        </div>
      </div>`;
    }).join("");
    if(totalEl) totalEl.textContent = "৳" + total.toLocaleString("en-US");
    updateCounts();
  };

  function esc(v){
    return String(v == null ? "" : v)
      .replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
      .replace(/"/g,"&quot;").replace(/'/g,"&#39;");
  }

  window.renderWishlistPage = function(){
    const box = document.getElementById("wishlistPageItems");
    if(!box) return;
    const wish = read(WISH_KEY);
    if(!wish.length){
      box.innerHTML = '<div class="notice">Your wishlist is empty. Save your favorite dresses from Products page.</div>';
      updateCounts();
      return;
    }
    const cleanList = (arr) => {
      const out = [];
      (Array.isArray(arr) ? arr : []).forEach(v => {
        const t = String(v == null ? "" : v).trim();
        if (!t) return;
        if (/^(select\s*)?(size|color)$/i.test(t)) return; /* placeholder বাদ */
        if (!out.some(x => x.toLowerCase() === t.toLowerCase())) out.push(t);
      });
      return out;
    };

    box.innerHTML = wish.map((item,index)=>{
      const sizes = cleanList(item.sizes);
      const colors = cleanList(item.colors);
      const chosenSize = item.size && !/^(select\s*)?size$/i.test(item.size) ? item.size : "";
      const chosenColor = item.color && !/^(select\s*)?color$/i.test(item.color) ? item.color : "";

      const sizeOpts = ['<option value="">Size</option>']
        .concat(sizes.map(v => `<option value="${esc(v)}"${v === chosenSize ? " selected" : ""}>${esc(v)}</option>`))
        .join("");
      const colorOpts = colors.length
        ? ['<option value="">Color</option>']
            .concat(colors.map(v => `<option value="${esc(v)}"${v === chosenColor ? " selected" : ""}>${esc(v)}</option>`))
            .join("")
        : "";

      const variants = `<div class="wish-variants${colors.length ? "" : " is-single"}">
          <select class="demo-size-select wish-size" data-wish-index="${index}" aria-label="Size">${sizeOpts}</select>
          ${colors.length ? `<select class="demo-color-select wish-color" data-wish-index="${index}" aria-label="Color">${colorOpts}</select>` : ""}
        </div>`;

      return `
      <div class="page-item">
        <img src="${esc(item.img)}" alt="${esc(item.title)}">
        <div>
          <h3>${esc(item.title || "ShopNoz Dress")}</h3>
          <p>${esc(item.price)}</p>
        </div>
        <div class="page-actions wish-actions">
          ${variants}
          <button class="gold-btn" type="button" onclick="addWishToCart(${index})">Add to Cart</button>
          <button class="danger-btn" type="button" onclick="removeWish(${index})">Remove</button>
        </div>
      </div>`;
    }).join("");
    updateCounts();
  };

  window.addWishToCart = function(index){
    const wish = read(WISH_KEY);
    const item = wish[index];
    if(!item){ alert("Item not found"); return; }
    const sel = document.querySelector('.wish-size[data-wish-index="' + index + '"]');
    const colorSel = document.querySelector('.wish-color[data-wish-index="' + index + '"]');
    const size = (sel && sel.value ? sel.value : "").trim();
    const color = (colorSel && colorSel.value ? colorSel.value : "").trim();

    if(!size){
      if(sel){ sel.focus(); sel.classList.add("size-missing"); setTimeout(() => sel.classList.remove("size-missing"), 1600); }
      alert("Please select a size first");
      return;
    }
    if(colorSel && !color){
      colorSel.focus(); colorSel.classList.add("color-missing");
      setTimeout(() => colorSel.classList.remove("color-missing"), 1600);
      alert("Please select a color first");
      return;
    }

    if(item.title) wish[index].size = size;
    if(color) wish[index].color = color;
    write(WISH_KEY, wish);
    window.addProductToCart(item.title, item.price, item.img, size, color || "Select Color");
  };

  window.checkoutWhatsApp = function(){
    const cart = read(CART_KEY);
    if(!cart.length){ alert("Cart is empty"); return; }
    const total = cart.reduce((sum,item)=>sum + moneyNumber(item.price) * (Number(item.qty)||1),0);
    const lines = cart.map((item,n)=>`${n+1}. ${item.title} | ${item.price} | Qty: ${item.qty||1}${item.size && item.size !== "Select Size" ? " | Size: " + item.size : ""}${item.color && item.color !== "Select Color" ? " | Color: " + item.color : ""}`).join("\n");
    const name = document.getElementById("custName")?.value || "";
    const phone = document.getElementById("custPhone")?.value || "";
    const address = document.getElementById("custAddress")?.value || "";
    const msg = `Hello ShopNoz,\n\nI want to order:\n\n${lines}\n\nTotal: ৳${total.toLocaleString("en-US")}\n\nName: ${name}\nPhone: ${phone}\nAddress: ${address}\n\nPlease confirm availability.`;
    window.open("https://wa.me/8801719286390?text=" + encodeURIComponent(msg), "_blank");
  };

  document.addEventListener("DOMContentLoaded", function(){
    updateCounts();
    syncWishlistButtons();
    renderCartPage();
    renderWishlistPage();
  });
})();
