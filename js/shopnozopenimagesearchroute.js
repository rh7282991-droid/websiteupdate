/* IMAGE SEARCH ROUTE FIX */
(function(){
  window.shopnozOpenImageSearchRoute = function(event){
    if(event) event.preventDefault();

    const isHome = /(^|\/)(index\.html)?(\?|#|$)/.test(location.pathname.split('/').pop() || 'index.html');

    if(isHome){
      const menu = document.getElementById('premiumMenu');
      if(menu) menu.classList.remove('active');

      setTimeout(function(){
        if(typeof window.openImageSearch === 'function'){
          window.openImageSearch();
        }else{
          const modal = document.getElementById('imageModal') || document.querySelector('.image-modal');
          if(modal) modal.classList.add('active');
        }
      }, 160);
    }else{
      window.location.href = "index.html?image-search=1";
    }

    return false;
  };

  window.addEventListener('load', function(){
    const params = new URLSearchParams(window.location.search);
    if(params.get('image-search') === '1'){
      setTimeout(function(){
        if(typeof window.openImageSearch === 'function'){
          window.openImageSearch();
        }else{
          const modal = document.getElementById('imageModal') || document.querySelector('.image-modal');
          if(modal) modal.classList.add('active');
        }

        if(history.replaceState){
          history.replaceState(null, document.title, 'index.html');
        }
      }, 500);
    }
  });
})();
