/* ============================================================
   ShopNoz — Public products + categories (Supabase)
   আগের dynamic-products-public-v1.js এর ড্রপ-ইন রিপ্লেসমেন্ট।
   DB খালি থাকলে mount লুকানো থাকে, ফলে স্ট্যাটিক কার্ডই ফলব্যাক।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

let cmsPublicProducts = [];
let cmsPublicCategories = [];
let cmsCurrentCategory = "All";

function priceText(price) {
  return "৳" + (Number(price) || 0).toLocaleString("en-US");
}
function safe(text) {
  return String(text || "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[m]));
}

function normalizeProduct(row) {
  const cat = row.categories;
  return {
    id: row.id,
    sku: row.sku || "",
    slug: row.slug || "",
    name: row.name,
    category: (cat && cat.name) || row.category_label || "Premium Collection",
    tags: row.tags || [],
    image: row.image_url,
    gallery: Array.isArray(row.gallery) ? row.gallery : [],
    price: Number(row.price) || 0,
    oldPrice: row.old_price != null ? Number(row.old_price) : null,
    description: row.description || "",
    badge: row.badge || "",
    sizes: Array.isArray(row.sizes) && row.sizes.length ? row.sizes : ["M", "L", "XL"],
    colors: Array.isArray(row.colors) ? row.colors.map((c) => String(c == null ? "" : c).trim()).filter(Boolean) : [],
    featured: !!row.featured,
    newArrival: !!row.new_arrival,
    status: row.active === false ? "inactive" : "active"
  };
}

/* ---- দাম: ডিসকাউন্ট থাকলে পুরনো দাম কাটা + নতুন দাম + % ছাড় ---- */
function priceBits(p) {
  const now = Number(p.price) || 0;
  const was = p.oldPrice != null ? Number(p.oldPrice) : 0;
  const hasOff = was > 0 && now > 0 && was > now;
  if (!hasOff) return `<b>${priceText(now)}</b>`;
  const pct = Math.round(((was - now) / was) * 100);
  const save = was - now;
  return `<del>${priceText(was)}</del>` +
    `<b>${priceText(now)}</b>` +
    (pct > 0 ? `<span class="off" title="আপনি বাঁচাচ্ছেন ${priceText(save)}">-${pct}%</span>` : "");
}

function productCard(p, index = 99) {
  const sizes = Array.isArray(p.sizes) && p.sizes.length ? p.sizes : ["M", "L", "XL"];
  /* শুধু যে প্রোডাক্টে সত্যিই কালার আছে (১/২/একাধিক) সেখানেই কালার সিলেক্ট বসে */
  /* ফাঁকা/স্পেস-অনলি এন্ট্রি বাদ — নাহলে খালি ড্রপডাউন দেখায় */
  const colors = Array.isArray(p.colors)
    ? p.colors.map((c) => String(c == null ? "" : c).trim()).filter(Boolean)
    : [];
  const tag = p.badge || (p.newArrival ? "New Arrival" : (p.featured ? "Premium" : "Limited"));
  return `
    <div class="product shopnoz-gallery-product" data-images="${safe([].concat(p.image ? [p.image] : [], p.gallery || []).filter((u, i, a) => u && a.indexOf(u) === i).join('|'))}" data-cat="${safe((p.category || '').toLowerCase())}" data-product-id="${safe(p.id)}" data-sku="${safe(p.sku)}">
      <button class="demo-wishlist" type="button" onclick="toggleWishlist(this)">♡</button>
      <div class="photo"><img src="${safe(p.image)}" alt="${safe(p.name)}" ${index < 2 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy" fetchpriority="low"'} decoding="async"></div>
      <div class="pbody">
        <div class="tag gold">${safe(tag)}</div>
        <div class="pcat">${safe(p.category || "Premium Collection")}</div>
        <h3>${safe(p.name)}</h3>
        <div class="price">${priceBits(p)}</div>
        <div class="pdesc">${safe(p.description || "Premium ShopNoz collection item.")}</div>
        <div class="pc-variants${colors.length ? "" : " is-single"}">
          <select class="demo-size-select" aria-label="Size">
            <option>Size</option>
            ${sizes.map(s => `<option>${safe(s)}</option>`).join("")}
          </select>
          ${colors.length ? `<select class="demo-color-select" aria-label="Color">
            <option>Color</option>
            ${colors.map((c) => `<option>${safe(c)}</option>`).join("")}
          </select>` : ""}
        </div>
        <button class="order" type="button" onclick="orderNowShopNoz(this)">Order Now</button>
        <button class="cart-btn" type="button" onclick="addToCartFromCard(this)">Add to Cart</button>
        <button class="demo-details-btn" type="button" onclick="openProductDemo(this)">Quick Details</button>
      </div>
    </div>
  `;
}

/* ------------------------------------------------------------
   নিচের আলাদা CMS গ্রিডটা আর বসাই না
   ------------------------------------------------------------
   আগে পেজের একেবারে নিচে (footer-এর ঠিক আগে) আরেকটা গ্রিড
   বসত — যেখানে "ShopNoz Collection" / All Products-এ থাকা একই
   প্রোডাক্টগুলোই আবার দেখাত। তাই ডুপ্লিকেট হয়ে যেত।
   এখন প্রোডাক্ট দেখায় শুধু HTML-এর নিজের গ্রিডগুলোতেই
   (fillLegacyGrids), একবার।
   ------------------------------------------------------------ */
function mountHtml() {
  return null;
}

window.cmsFilterProducts = function (cat, btn) {
  cmsCurrentCategory = cat;
  document.querySelectorAll(".cms-live-chip").forEach(b => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  renderCmsPublic();
};

function renderCmsPublic() {
  mountHtml();
  const mount = document.getElementById("shopnozCmsLiveMount");
  const productsGrid = document.getElementById("cmsProductsGrid");
  if (!mount || !productsGrid) return;

  const activeProducts = cmsPublicProducts.filter(p => (p.status || "active") === "active");
  if (!activeProducts.length) {
    mount.style.display = "none";
    return;
  }
  mount.style.display = "block";

  const filtered = cmsCurrentCategory === "All" ? activeProducts : activeProducts.filter(p => p.category === cmsCurrentCategory);
  productsGrid.innerHTML = filtered.map(productCard).join("");

  if (typeof window.updateCounts === "function") window.updateCounts();
  if (typeof window.syncWishlistButtons === "function") window.syncWishlistButtons();
}

export async function loadPublicProducts() {
  if (!isSupabaseConfigured) return { products: [], categories: [] };
  try {
    const [products, categories] = await Promise.all([
      supabase
        .from("products")
        .select("id,sku,slug,name,category_id,category_label,tags,description,price,old_price,image_url,gallery,sizes,colors,badge,featured,new_arrival,active,sort_order,created_at,categories(name)")
        .eq("active", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false }),
      supabase
        .from("categories")
        .select("id,name,slug,sort_order,active")
        .eq("active", true)
        .order("sort_order", { ascending: true })
    ]);

    /* gallery কলামটা কোনো পরিবেশে না থাকলে (42703) ওটা বাদ দিয়ে আবার পড়ি —
       নাহলে পুরো প্রোডাক্ট গ্রিডই খালি হয়ে যেত */
    let pData = products.data;
    let pErr = products.error;

    if (pErr && String(pErr.code || "") === "42703") {
      const retry = await supabase
        .from("products")
        .select("id,sku,slug,name,category_id,category_label,tags,description,price,old_price,image_url,sizes,colors,badge,featured,new_arrival,active,sort_order,created_at,categories(name)")
        .eq("active", true)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: false });
      pData = retry.data;
      pErr = retry.error;
    }

    if (pErr) throw pErr;

    cmsPublicCategories = categories.error ? [] : (categories.data || []);
    cmsPublicProducts = (pData || []).map(normalizeProduct);
    fillLegacyGrids();
    hideEmptySections();
    loadPublicReviews();
    return { products: cmsPublicProducts, categories: cmsPublicCategories };
  } catch (e) {
    console.warn("ShopNoz CMS products load failed", e && e.message ? e.message : e);
    return { products: [], categories: [] };
  }
}


/* ------------------------------------------------------------
   পুরনো (static) গ্রিডগুলোও এখন DB থেকে ভরে দিই
   ------------------------------------------------------------
   HTML-তে বসানো ডেমো কার্ডগুলো সরানো হয়েছে। কিন্তু সেকশনগুলোর
   হেডিং ("Featured Collection", "New Arrivals", "Luxury Collection")
   রেখে দেওয়া হয়েছে — সেগুলো এখন আসল প্রোডাক্ট দিয়ে ভরবে।
   ------------------------------------------------------------ */
function fillLegacyGrids() {
  const list = cmsPublicProducts.filter(p => (p.status || "active") === "active");
  if (!list.length) return;

  const boxes = Array.from(document.querySelectorAll(".products.featured-products, .products.all-products"));
  let chunk = 0;

  boxes.forEach((box) => {
    if (box.children.length) return;             /* JS দিয়ে ভরা থাকলে ছোঁব না */

    let items;
    if (box.classList.contains("all-products")) {
      items = list;
    } else {
      items = list.slice(chunk, chunk + 8);
      chunk += 8;
      if (!items.length) items = list.slice(0, 8);
    }
    box.innerHTML = items.map(productCard).join("");
  });

  /* কার্ড বসানোর পরে উইশলিস্ট হার্ট ও কার্ট কাউন্ট সিঙ্ক করি */
  if (typeof window.syncWishlistButtons === "function") window.syncWishlistButtons();
  if (typeof window.updateCounts === "function") window.updateCounts();
}

/* ছবি/প্রোডাক্ট না থাকলে ফাঁকা সেকশন লুকিয়ে দিই — খালি হেডিং দেখাবে না */
function hideEmptySections() {
  document.querySelectorAll("section.demo-section-soft").forEach((sec) => {
    const grid = sec.querySelector(".products");
    if (!grid) return;
    if (!grid.children.length) sec.style.display = "none";
  });
}

/* ------------------------------------------------------------
   কাস্টমার রিভিউ — HTML-এ লেখা ডেমো রিভিউ বাদ, Supabase থেকে
   ------------------------------------------------------------ */
async function loadPublicReviews() {
  const track = document.querySelector(".review-ticker-track");
  if (!track) return;

  try {
    const { data, error } = await supabase
      .from("reviews")
      .select("name,rating,comment,created_at,approved")
      .eq("approved", true)
      .order("created_at", { ascending: false })
      .limit(8);

    if (error) throw error;

    const rows = (data || []).filter(r => r && (r.comment || "").trim());
    if (!rows.length) {
      const sec = track.closest("section");
      if (sec) sec.style.display = "none";      /* কোনো আসল রিভিউ নেই → সেকশন লুকাই */
      return;
    }

    const initials = (n) => String(n || "S").trim().split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
    const stars = (r) => "★★★★★".slice(0, Math.max(1, Math.min(5, Number(r) || 5)));

    track.innerHTML = rows.map((r) => `
      <div class="ticker-review">
        <div class="review-top">
          <div class="review-avatar">${safe(initials(r.name))}</div>
          <div class="review-name"><b>${safe(r.name || "Customer")}</b><span>Verified Buyer</span></div>
        </div>
        <div class="stars">${stars(r.rating)}</div>
        <span class="verified-badge">✓ Verified Purchase</span>
        <p>${safe(r.comment)}</p>
      </div>`).join("");
  } catch (e) {
    console.warn("[ShopNoz] reviews load failed:", e && e.message);
  }
}

window.shopnozLoadPublicProducts = loadPublicProducts;

window.addEventListener("load", function () {
  setTimeout(loadPublicProducts, 800);
});
