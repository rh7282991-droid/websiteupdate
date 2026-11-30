const demoPlaceholders=[
 'Search Pakistani Dress...',
 'Search Party Wear...',
 'Search Chiffon Collection...',
 'Search Luxury Formal...'
];
let demoPH=0;
setInterval(()=>{
 const el=document.getElementById('demoProductSearch');
 if(el) el.placeholder=demoPlaceholders[(++demoPH)%demoPlaceholders.length];
},2200);

function jumpToSearch(){
 const search=document.getElementById('demoProductSearch');
 if(!search) return;
 search.scrollIntoView({behavior:'smooth',block:'center'});
 setTimeout(()=>{
   search.focus();
   search.classList.remove('search-focus-glow');
   void search.offsetWidth;
   search.classList.add('search-focus-glow');
 },650);
}
