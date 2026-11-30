function filterProducts(category, btn){
  const products=document.querySelectorAll('.all-products .product');
  const productWrap=document.querySelector('.all-products');
  products.forEach(product=>{
    const cats=(product.getAttribute('data-cat')||'').split(' ');
    const show=category==='all' || cats.includes(category);
    product.classList.toggle('hide-product', !show);
  });
  document.querySelectorAll('.category-chip').forEach(b=>b.classList.remove('active'));
  if(btn) btn.classList.add('active');
  if(productWrap){
    productWrap.classList.remove('filtering');
    void productWrap.offsetWidth;
    productWrap.classList.add('filtering');
  }
}
