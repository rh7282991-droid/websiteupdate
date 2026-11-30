function toggleWishlist(btn){
  btn.classList.toggle('active');
  btn.textContent=btn.classList.contains('active')?'♥':'♡';
}
function openProductDemo(btn){
  const card=btn.closest('.product');
  const img=card.querySelector('.photo img')?.src || '';
  const title=card.querySelector('h3')?.textContent || 'Product';
  const price=card.querySelector('.price b')?.textContent || '';
  const old=card.querySelector('.price del')?.textContent || '';
  const desc=card.querySelector('.pdesc')?.textContent || '';
  document.getElementById('demoModalImg').src=img;
  document.getElementById('demoModalTitle').textContent=title;
  document.getElementById('demoModalPrice').textContent=price;
  document.getElementById('demoModalOld').textContent=old;
  document.getElementById('demoModalDesc').textContent=desc;
  document.getElementById('demoModalWhatsApp').href='https://wa.me/8801719286390?text='+encodeURIComponent('I want to order: '+title+' | Price: '+price);
  document.getElementById('productDemoModal').classList.add('active');
}
function closeProductDemo(){
  document.getElementById('productDemoModal').classList.remove('active');
}
function demoSearchProducts(){
  const q=(document.getElementById('demoProductSearch')?.value || '').toLowerCase().trim();
  const cards=document.querySelectorAll('.all-products .product');
  let count=0;
  cards.forEach(card=>{
    const text=card.textContent.toLowerCase();
    const show=!q || text.includes(q);
    card.classList.toggle('hide-product', !show);
    if(show) count++;
  });
  const empty=document.getElementById('demoEmpty');
  if(empty) empty.style.display=count===0?'block':'none';
}
const searchInput=document.getElementById('demoProductSearch');
if(searchInput){
  searchInput.addEventListener('input', demoSearchProducts);
}
