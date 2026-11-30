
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
function toggleTheme(){snApplyTheme(!document.body.classList.contains('light-mode'))}
window.addEventListener('load',()=>{snApplyTheme(localStorage.getItem('shopnoz-theme')==='light')})
function openImageSearch(){document.getElementById('imageSearchModal').classList.add('active')}
function closeImageSearch(){document.getElementById('imageSearchModal').classList.remove('active')}
function previewDressImage(e){const file=e.target.files&&e.target.files[0];const preview=document.getElementById('imagePreview');if(!file||!preview)return;preview.src=URL.createObjectURL(file);preview.style.display='block'}
function demoImageSearch(){const preview=document.getElementById('imagePreview');if(!preview||!preview.src){alert('Please upload a dress image first.');return}alert('Demo image search ready. Connect the Backend/AI to show similar products.')}
