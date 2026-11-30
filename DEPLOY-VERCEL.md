# ShopNoz — Vercel-এ হোস্ট করার গাইড

এই ফোল্ডারটা **পুরো ওয়েবসাইট** (স্ট্যাটিক সাইট, কোনো বিল্ড/নোড লাগে না)।
`vercel.json`, `_headers`, `robots.txt`, `sitemap.xml`, PWA ম্যানিফেস্ট ও সার্ভিস-ওয়ার্কার সবই ভেতরে আছে।

---

## ১. সবচেয়ে সহজ: ড্র্যাগ অ্যান্ড ড্রপ (কোনো কমান্ড লাগবে না)

1. [vercel.com](https://vercel.com) → লগইন → **Add New… → Project**
2. পেজের নিচে **“Or drag and drop your project”** অংশে জিপটা (বা আনজিপ করা ফোল্ডারটা) ছেড়ে দিন
3. Framework Preset: **Other** (বিল্ড কমান্ড ফাঁকা, Output Directory ফাঁকা)
4. **Deploy** চাপুন → ২০-৩০ সেকেন্ডে `https://<project-name>.vercel.app` লিংক পাবেন

## ২. CLI দিয়ে (পরে আপডেট করতে সুবিধা)

```bash
npm i -g vercel
cd shopnoz-site
vercel          # প্রথমবার: লগইন + প্রজেক্ট সেটআপ (প্রশ্নগুলোর ডিফল্ট রাখুন)
vercel --prod   # লাইভ প্রোডাকশনে প্রকাশ
```

## ৩. GitHub দিয়ে (টিম/অটো-ডিপ্লয়ের জন্য সেরা)

```bash
cd shopnoz-site
git init && git add . && git commit -m "ShopNoz storefront"
git branch -M main
git remote add origin <আপনার-রেপো-URL>
git push -u origin main
```

তারপর Vercel → **Add New → Project → Import Git Repository** → ডিপ্লয়।

---

## ডিপ্লয়ের পর যা দেখে নেবেন

| চেক | কীভাবে |
|---|---|
| হোমপেজ ও প্রোডাক্ট লোড | সাইট খুলে হিরো ব্যানার + কার্ড দেখুন |
| Supabase ডেটা আসছে | প্রোডাক্ট কার্ডে দাম/ছবি দেখা যাচ্ছে কি না |
| সার্চ | `/search?q=chiffon` → ৭টা প্রোডাক্ট |
| ট্র্যাক অর্ডার | `/track` → মোবাইল নম্বর দিয়ে |
| অ্যাডমিন | `/admin` → লগইন পেজ (noindex হেডার সহ) |
| সোশ্যাল আইকন | ফুটারে ৩টা আইকন |
| মোবাইল | ফোনে খুলে bottom nav + কার্ট |

## গুরুত্বপূর্ণ নোট

- **বিল্ড সেটিংস:** Framework = Other, Build Command = *(ফাঁকা)*, Output Directory = *(ফাঁকা)*। এটা পিওর স্ট্যাটিক সাইট।
- **ডোমেইন:** Vercel → Project → Settings → **Domains** → `shopnoz.com` যোগ করে DNS-এ Vercel-এর দেওয়া A/CNAME বসান।
- **Supabase key:** `js/config.js`-এ anon (public) key আছে — এটা ক্লায়েন্টে থাকাই স্বাভাবিক; গোপন key (service_role) কোথাও নেই, সেটা কখনো ফ্রন্টএন্ডে দেবেন না।
- **ক্যাশে:** ছবি/অ্যাসেট ১ বছরের immutable ক্যাশে; CSS/JS-এ `?v=` ভার্সন আছে — নতুন পরিবর্তনের পর ভার্সন বাড়ালেই ব্রাউজার নতুন ফাইল নেবে।
- **`sql/` ও `supabase/` ফোল্ডার:** শুধু রেফারেন্স/ডকুমেন্টেশন — `.vercelignore` থাকায় ডিপ্লয়ে যাবে না।
- **সার্ভিস ওয়ার্কার:** Vercel-এ HTTPS থাকায় PWA ঠিকমতো কাজ করবে (বর্তমান ক্যাশ ভার্সন v228)।

## লোকালি চালাতে

```bash
cd shopnoz-site
python3 -m http.server 8080
# http://localhost:8080
```
