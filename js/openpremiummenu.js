(function(){
  window.openPremiumMenu=function(event){
    if(event) event.preventDefault();
    const menu=document.getElementById('premiumMenu');
    if(menu) menu.classList.add('active');
    syncMenuCounts();
    return false;
  };
  window.closePremiumMenu=function(event){
    if(event) event.preventDefault();
    const menu=document.getElementById('premiumMenu');
    if(menu) menu.classList.remove('active');
    return false;
  };
  window.syncMenuCounts=function(){
    try{
      const wish=JSON.parse(localStorage.getItem('shopnoz_wishlist')||'[]');
      const cart=JSON.parse(localStorage.getItem('shopnoz_cart')||'[]');
      const wishCount=document.getElementById('wishlistCount');
      const menuCart=document.getElementById('menuCartCount');
      if(wishCount) wishCount.textContent=wish.length;
      if(menuCart){const c=cart.reduce((s,i)=>s+(Number(i.qty)||0),0);menuCart.textContent=c;menuCart.dataset.empty=c?'false':'true';}
    }catch(e){}
  };
  window.addEventListener('load',syncMenuCounts);
  window.addEventListener('storage',syncMenuCounts);
  setInterval(syncMenuCounts,1000);
})();
