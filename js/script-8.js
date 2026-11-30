window.addEventListener('load',function(){
  const brand=document.querySelector('.brand, .logo, .brand-name');
  if(!brand) return;

  const txt=(brand.textContent || '').trim();
  if(txt.toLowerCase().replace(/\s+/g,'')==='shopnoz' && !brand.dataset.shopnozStyled){
    brand.dataset.shopnozStyled='1';
    brand.innerHTML='Shop<span>Noz</span>';
  }
});
