(function(){
window.filterProducts=function(category, btn){
  const products=document.querySelectorAll('.all-products .product');
  products.forEach(product=>{
    const cats=(product.getAttribute('data-cat')||'').split(' ');
    const show=category==='all'||cats.includes(category);
    product.classList.toggle('hide-product',!show);
  });
  document.querySelectorAll('.category-chip').forEach(b=>b.classList.remove('active'));
  if(btn)btn.classList.add('active');
};
window.demoSearchProducts=function(){
  const q=(document.getElementById('demoProductSearch')?.value||'').toLowerCase().trim();
  const cards=document.querySelectorAll('.all-products .product');
  let count=0;
  const qCompact=q.replace(/[\s\-_/.]+/g,'');
  cards.forEach(card=>{
    const sku=(card.getAttribute('data-sku')||'').toLowerCase();
    const skuHit=!!sku&&(sku.includes(q)||(qCompact&&sku.replace(/[\s\-_/.]+/g,'').includes(qCompact)));
    const show=!q||card.textContent.toLowerCase().includes(q)||skuHit;
    card.classList.toggle('hide-product',!show);
    if(show)count++;
  });
  const empty=document.getElementById('demoEmpty');
  if(empty)empty.style.display=count===0?'block':'none';
};
window.jumpToSearch=function(event){
  if(event)event.preventDefault();
  const search=document.getElementById('demoProductSearch');
  if(!search)return false;
  search.scrollIntoView({behavior:'smooth',block:'center'});
  setTimeout(()=>{try{search.focus({preventScroll:true})}catch(e){search.focus()}search.classList.remove('search-focus-glow');void search.offsetWidth;search.classList.add('search-focus-glow')},650);
  return false;
};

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
window.openImageSearch=function(event){
  if(event)event.preventDefault();
  let modal=document.getElementById('imageSearchModal');
  if(!modal){
    modal=document.createElement('div');
    modal.className='image-modal';
    modal.id='imageSearchModal';
    modal.innerHTML=`<div class="image-box"><div class="image-head"><h3>Search by Image</h3><button class="close-image" type="button" onclick="closeImageSearch(event)">×</button></div><label class="upload-area" for="dressImageInput"><b>📸 Upload Dress Image</b><span>Upload a dress photo to find similar products.</span></label><input id="dressImageInput" type="file" accept="image/*" hidden onchange="previewDressImage(event)"><img id="imagePreview" alt="Dress preview"><div style="display:grid;gap:12px;margin-top:16px"><button class="btn gold image-search-go" type="button" onclick="demoImageSearch()">Search Similar Products</button><button class="btn dark" type="button" onclick="closeImageSearch(event)">Cancel</button></div></div>`;
    document.body.appendChild(modal);
  }
  modal.classList.add('active');
  if(window.SHOPNOZ_VISUAL_SEARCH&&typeof window.SHOPNOZ_VISUAL_SEARCH.load==='function'){try{window.SHOPNOZ_VISUAL_SEARCH.load()}catch(e){}}
  return false;
};
window.closeImageSearch=function(event){if(event)event.preventDefault();const modal=document.getElementById('imageSearchModal');if(modal)modal.classList.remove('active');return false};
window.previewDressImage=function(event){const file=event.target.files&&event.target.files[0];const preview=document.getElementById('imagePreview');if(!file||!preview)return;preview.src=URL.createObjectURL(file);preview.style.display='block';if(typeof window.SHOPNOZ_VS_SYNC==='function'){try{window.SHOPNOZ_VS_SYNC()}catch(e){}}};
window.demoImageSearch=function(){const preview=document.getElementById('imagePreview');if(!preview||!preview.getAttribute('src')){alert('Please upload a dress image first.');return}if(window.SHOPNOZ_VISUAL_SEARCH&&typeof window.SHOPNOZ_VISUAL_SEARCH.search==='function'){return window.SHOPNOZ_VISUAL_SEARCH.search()}alert('Demo image search ready. Similar products will show once Backend/AI is connected.')};
window.toggleWishlist=function(btn){btn.classList.toggle('active');btn.textContent=btn.classList.contains('active')?'♥':'♡'};
function saveRecent(card){
  if(!card)return;
  const title=card.querySelector('h3')?.textContent||'';
  const img=card.querySelector('.photo img')?.src||'';
  if(!title||!img)return;

  /* ক্লিক করে details খোলার জন্য id / sku / দামও রাখি */
  const priceText=card.querySelector('.price b')?.textContent||'';
  const price=parseInt(String(priceText).replace(/[^\d]/g,''),10)||0;

  let recent=JSON.parse(localStorage.getItem('shopnoz_recent')||'[]');
  recent=recent.filter(i=>i.title!==title);
  recent.unshift({
    title,img,
    id: card.dataset.productId||'',
    sku: card.dataset.sku||'',
    price
  });
  recent=recent.slice(0,6);
  localStorage.setItem('shopnoz_recent',JSON.stringify(recent));
  renderRecent();
}

function openRecentItem(el){
  if(!el)return;
  /* পণ্যের কার্ডের মতো আচরণ করি — global openProductDemo যেভাবে চায় */
  if(typeof window.openProductDemo==='function'){
    window.openProductDemo(el);
    return;
  }
  /* ফলব্যাক: SKU/নাম দিয়ে প্রোডাক্ট পেজে */
  const sku=el.dataset.sku||'';
  const slug=el.dataset.slug||'';
  const q=slug?('?product='+encodeURIComponent(slug)):(sku?('?sku='+encodeURIComponent(sku)):'');
  if(q)location.href='products.html'+q;
}
function renderRecent(){
  const box=document.getElementById('recentlyViewed');
  const list=document.getElementById('recentList');
  if(!box||!list)return;

  const recent=JSON.parse(localStorage.getItem('shopnoz_recent')||'[]');
  if(!recent.length){box.classList.remove('active');return}
  box.classList.add('active');

  /* openProductDemo যে DOM আশা করে — .photo img, h3, .price b */
  list.innerHTML=recent.map(i=>`
    <div class="recent-item product" role="button" tabindex="0"
         data-product-id="${i.id||''}" data-sku="${i.sku||''}"
         data-images="${i.img||''}">
      <div class="photo"><img src="${i.img}" alt=""></div>
      <h3>${i.title}</h3>
      ${i.price?`<div class="price"><b>৳${i.price.toLocaleString('en-IN')}</b></div>`:''}
    </div>`).join('');

  /* ক্লিক + কীবোর্ড — details খুলবে */
  list.querySelectorAll('.recent-item').forEach(el=>{
    el.addEventListener('click',()=>openRecentItem(el));
    el.addEventListener('keydown',(ev)=>{
      if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();openRecentItem(el)}
    });
  });
}
window.addEventListener('load',()=>{
  try{if(localStorage.getItem('shopnoz-theme')==='light'){document.body.classList.add('light-mode');const btn=document.querySelector('.theme-toggle');if(btn)btn.textContent='☀'}}catch(e){}
  const searchInput=document.getElementById('demoProductSearch'); if(searchInput)searchInput.addEventListener('input',demoSearchProducts);
  document.querySelectorAll('.product').forEach(card=>card.addEventListener('click',()=>saveRecent(card)));
  document.querySelectorAll('.order').forEach(btn=>btn.addEventListener('click',function(){
    const card=this.closest('.product');if(!card)return;const title=card.querySelector('h3')?.textContent||'Product';const price=card.querySelector('.price b')?.textContent||'';const size=card.querySelector('.demo-size-select')?.value||'';
    if(size&&size!=='Select Size'){this.href='https://wa.me/8801719286390?text='+encodeURIComponent('Hello ShopNoz,\n\nI want to order:\nProduct: '+title+'\nPrice: '+price+'\nSize: '+size+'\n\nPlease confirm availability.')}
  }));
  renderRecent();
});
})();
