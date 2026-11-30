/* FINAL SHOPNOZ TEXT MENU JS */
(function(){
  window.openPremiumMenu=function(event){
    if(event) event.preventDefault();
    const menu=document.getElementById('premiumMenu');
    if(menu) menu.classList.add('active');
    return false;
  };
  window.closePremiumMenu=function(event){
    if(event) event.preventDefault();
    const menu=document.getElementById('premiumMenu');
    if(menu) menu.classList.remove('active');
    return false;
  };
})();
