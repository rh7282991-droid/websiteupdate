let heroSlideIndex=0;
function updateHeroSlider(){
  const track=document.getElementById('heroSliderTrack');
  const dots=document.querySelectorAll('.slider-dots .dot');
  if(!track) return;
  track.style.transform=`translateX(-${heroSlideIndex*100}%)`;
  dots.forEach((d,i)=>d.classList.toggle('active',i===heroSlideIndex));
}
function goHeroSlide(i){
  heroSlideIndex=i;
  updateHeroSlider();
}
function moveHeroSlide(dir){
  heroSlideIndex=(heroSlideIndex+dir+5)%5;
  updateHeroSlider();
}
setInterval(()=>moveHeroSlide(1),5200);
let touchStartX=0;
document.addEventListener('touchstart',e=>{touchStartX=e.changedTouches[0].screenX},{passive:true});
document.addEventListener('touchend',e=>{
  const diff=e.changedTouches[0].screenX-touchStartX;
  if(Math.abs(diff)>55) moveHeroSlide(diff>0?-1:1);
},{passive:true});
