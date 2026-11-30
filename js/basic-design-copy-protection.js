/* SHOPNOZ BASIC DESIGN COPY PROTECTION */
(function(){
  document.addEventListener("contextmenu", function(e){
    e.preventDefault();
    return false;
  }, true);

  document.addEventListener("dragstart", function(e){
    e.preventDefault();
    return false;
  }, true);

  document.addEventListener("selectstart", function(e){
    const tag = (e.target && e.target.tagName || "").toLowerCase();
    if(["input","textarea","select"].includes(tag)) return true;
    e.preventDefault();
    return false;
  }, true);

  document.addEventListener("keydown", function(e){
    const key = (e.key || "").toLowerCase();

    // F12
    if(e.keyCode === 123){
      e.preventDefault();
      return false;
    }

    // Ctrl + U / S / P
    if(e.ctrlKey && ["u","s","p"].includes(key)){
      e.preventDefault();
      return false;
    }

    // Ctrl + Shift + I / J / C
    if(e.ctrlKey && e.shiftKey && ["i","j","c"].includes(key)){
      e.preventDefault();
      return false;
    }

    // Cmd equivalents for Mac
    if(e.metaKey && ["u","s","p"].includes(key)){
      e.preventDefault();
      return false;
    }
  }, true);
})();
