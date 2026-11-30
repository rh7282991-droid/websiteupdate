(function(){

/* থিম বদলালে html-level ব্যাকগ্রাউন্ড/ক্লাসও সিঙ্ক হয় — নাহলে ডার্কে গিয়ে
   html.light-mode থেকে যাওয়ায় সাদা ব্যাকগ্রাউন্ডে সাদা লেখা হয়ে যেত */
function snApplyTheme(isLight){
  try{
    document.body.classList.toggle("light-mode", isLight);
    document.documentElement.classList.toggle("light-mode", isLight);
    document.documentElement.style.backgroundColor = isLight ? "#f5f5f7" : "#050505";
    document.documentElement.style.colorScheme = isLight ? "light" : "dark";
    localStorage.setItem("shopnoz-theme", isLight ? "light" : "dark");
    var btn=document.querySelector(".theme-toggle");
    if(btn) btn.textContent = isLight ? "\u2600" : "\u263E";
  }catch(e){}
}

window.toggleTheme=function(event){
  if(event)event.preventDefault();
  snApplyTheme(!document.body.classList.contains('light-mode'));
  return false;
};
window.openPremiumMenu=function(event){
  if(event)event.preventDefault();
  const m=document.getElementById('premiumMenu'); if(m)m.classList.add('active');
  syncCounts();
};
window.closePremiumMenu=function(event){
  if(event)event.preventDefault();
  const m=document.getElementById('premiumMenu'); if(m)m.classList.remove('active');
};
function moneyNumber(t){return parseInt((t||'').replace(/[^0-9]/g,''))||0}
function getCart(){return JSON.parse(localStorage.getItem('shopnoz_cart')||'[]')}
function setCart(c){localStorage.setItem('shopnoz_cart',JSON.stringify(c));syncCounts();renderCartPage&&renderCartPage()}
function getWish(){return JSON.parse(localStorage.getItem('shopnoz_wishlist')||'[]')}
function setWish(w){localStorage.setItem('shopnoz_wishlist',JSON.stringify(w));syncCounts();renderWishlistPage&&renderWishlistPage()}
window.syncCounts=function(){
  const cart=getCart(), wish=getWish();
  const cartCount=cart.reduce((s,i)=>s+(i.qty||0),0);
  ['cartCount','menuCartCount'].forEach(id=>{const e=document.getElementById(id);if(e)e.textContent=cartCount});
  const wc=document.getElementById('wishlistCount'); if(wc)wc.textContent=wish.length;
};
window.addProductToCart=function(title,price,img,size='Select Size'){
  const cart=getCart();
  const key=title+'|'+size;
  const ex=cart.find(i=>i.key===key);
  if(ex)ex.qty+=1; else cart.push({title,price,img,size,key,qty:1});
  setCart(cart);
  alert('Added to cart');
};
window.addToCartFromCard=function(btn){
  const card=btn.closest('.product'); if(!card)return;
  const title=card.querySelector('h3')?.textContent||'Product';
  const price=card.querySelector('.price b')?.textContent||'';
  const img=card.querySelector('.photo img')?.src||'';
  const size=card.querySelector('.demo-size-select')?.value||'Select Size';
  addProductToCart(title,price,img,size);
};
window.toggleWishlist=function(btn){
  const card=btn.closest('.product'); if(!card)return;
  const p={
    title:card.querySelector('h3')?.textContent||'Product',
    price:card.querySelector('.price b')?.textContent||'',
    img:card.querySelector('.photo img')?.src||'',
    cat:card.querySelector('.pcat')?.textContent||'Premium Collection'
  };
  let w=getWish();
  if(w.some(i=>i.title===p.title)){w=w.filter(i=>i.title!==p.title);btn.textContent='♡';btn.classList.remove('active')}
  else{w.unshift(p);btn.textContent='♥';btn.classList.add('active')}
  setWish(w);
};
window.filterProducts=function(category,btn){
  document.querySelectorAll('.all-products .product').forEach(p=>{
    const cats=(p.getAttribute('data-cat')||'').split(' ');
    p.classList.toggle('hide-product',!(category==='all'||cats.includes(category)));
  });
  document.querySelectorAll('.category-chip').forEach(b=>b.classList.remove('active'));
  if(btn)btn.classList.add('active');
};
window.demoSearchProducts=function(){
  const q=(document.getElementById('demoProductSearch')?.value||'').toLowerCase().trim();
  const qFlat=q.replace(/[\s\-_/.]+/g,'');
  let count=0;
  document.querySelectorAll('.all-products .product').forEach(p=>{
    const sku=(p.getAttribute('data-sku')||'').toLowerCase();
    const skuHit=!!sku&&(sku.includes(q)||(qFlat&&sku.replace(/[\s\-_/.]+/g,'').includes(qFlat)));
    const show=p.textContent.toLowerCase().includes(q)||skuHit;
    p.classList.toggle('hide-product',!show);
    if(show)count++;
  });
  const empty=document.getElementById('demoEmpty'); if(empty)empty.style.display=count?'none':'block';
};
window.openProductDemo=function(btn){
  const card=btn.closest('.product'); if(!card)return;
  const title=card.querySelector('h3')?.textContent||'Product';
  const price=card.querySelector('.price b')?.textContent||'';
  const desc=card.querySelector('.pdesc')?.textContent||'Premium ShopNoz dress collection.';
  alert(title+'\n'+price+'\n\n'+desc);
};
window.changeQty=function(idx,delta){
  const cart=getCart(); if(!cart[idx])return;
  cart[idx].qty+=delta; if(cart[idx].qty<=0)cart.splice(idx,1);
  setCart(cart);
};
window.removeCart=function(idx){const cart=getCart(); cart.splice(idx,1); setCart(cart)}
window.removeWish=function(idx){const w=getWish(); w.splice(idx,1); setWish(w)}
window.checkoutWhatsApp=function(){
  const cart=getCart(); if(!cart.length){alert('Cart is empty');return}
  const total=cart.reduce((s,i)=>s+moneyNumber(i.price)*(i.qty||1),0);
  const lines=cart.map((i,n)=>`${n+1}. ${i.title} | ${i.price} | Qty: ${i.qty||1}${i.size&&i.size!=='Select Size'?' | Size: '+i.size:''}`).join('\n');
  const name=document.getElementById('custName')?.value||'';
  const phone=document.getElementById('custPhone')?.value||'';
  const address=document.getElementById('custAddress')?.value||'';
  const msg='Hello ShopNoz,\n\nI want to order:\n\n'+lines+'\n\nTotal: ৳'+total.toLocaleString('en-US')+'\n\nName: '+name+'\nPhone: '+phone+'\nAddress: '+address+'\n\nPlease confirm availability.';
  window.open('https://wa.me/8801719286390?text='+encodeURIComponent(msg),'_blank');
};
window.renderCartPage=function(){
  const box=document.getElementById('cartPageItems'); if(!box)return;
  const cart=getCart();
  if(!cart.length){box.innerHTML='<div class="notice">Your cart is empty. Go to products page and add dresses.</div>';document.getElementById('cartPageTotal').textContent='৳0';return}
  let total=0;
  box.innerHTML=cart.map((i,idx)=>{total+=moneyNumber(i.price)*(i.qty||1);return `<div class="page-item"><img src="${i.img||''}"><div><h3>${i.title}</h3><p>${i.price} ${i.size&&i.size!=='Select Size'?'• '+i.size:''}</p></div><div class="page-actions"><button class="outline-btn" onclick="changeQty(${idx},-1)">−</button><button class="outline-btn">${i.qty||1}</button><button class="outline-btn" onclick="changeQty(${idx},1)">+</button><button class="danger-btn" onclick="removeCart(${idx})">Remove</button></div></div>`}).join('');
  const t=document.getElementById('cartPageTotal'); if(t)t.textContent='৳'+total.toLocaleString('en-US');
};
window.renderWishlistPage=function(){
  const box=document.getElementById('wishlistPageItems'); if(!box)return;
  const w=getWish();
  if(!w.length){box.innerHTML='<div class="notice">Your wishlist is empty. Save your favorite dresses from Products page.</div>';return}
  box.innerHTML=w.map((i,idx)=>`<div class="page-item"><img src="${i.img||''}"><div><h3>${i.title}</h3><p>${i.price}</p></div><div class="page-actions"><button class="gold-btn" onclick="addProductToCart('${(i.title||'').replace(/'/g,"\'")}','${i.price||''}','${i.img||''}')">Add to Cart</button><button class="danger-btn" onclick="removeWish(${idx})">Remove</button></div></div>`).join('');
};
window.addEventListener('load',()=>{
  snApplyTheme(localStorage.getItem('shopnoz-theme')==='light');
  syncCounts();
  renderCartPage();
  renderWishlistPage();
  const s=document.getElementById('demoProductSearch'); if(s)s.addEventListener('input',demoSearchProducts);
});
})();
