/* ============================================================
   ShopNoz — single Supabase client instance
   ------------------------------------------------------------
   সব মডিউল এই একটি client-ই ব্যবহার করে (ES module cache)।
   Config না থাকলেও পেজ ক্র্যাশ করবে না — শুধু একটি banner দেখাবে।
   ============================================================ */

import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

function isPlaceholder(value) {
  return !value || /YOUR_SUPABASE/i.test(String(value)) || String(value).trim() === "";
}

export const isSupabaseConfigured =
  !isPlaceholder(SUPABASE_URL) &&
  !isPlaceholder(SUPABASE_ANON_KEY) &&
  /^https?:\/\//i.test(String(SUPABASE_URL));

/* Placeholder থাকলে একটি বৈধ কিন্তু অকার্যকর URL দিয়ে client বানানো হয়,
   যাতে import ব্যর্থ না হয় এবং পেজ আগের মতোই দেখায়। */
const resolvedUrl = isSupabaseConfigured ? SUPABASE_URL : "https://placeholder.supabase.co";
const resolvedKey = isSupabaseConfigured ? SUPABASE_ANON_KEY : "placeholder-anon-key";

export const supabase = createClient(resolvedUrl, resolvedKey, {
  /* অ্যাডমিনে কিছু বদলালে রিফ্রেশেই নতুন ডেটা আসবে —
     ব্রাউজার HTTP ক্যাশ যেন পুরনো রেসপন্স না দেয় */
  global: {
    fetch: (input, init = {}) => fetch(input, Object.assign({}, init, { cache: "no-store" }))
  },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true
  }
});

window.shopnozSupabase = supabase;
window.shopnozSupabaseReady = isSupabaseConfigured;

if (!isSupabaseConfigured) {
  console.warn(
    "[ShopNoz] Supabase config missing — set SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js. " +
    "Supabase URL/anon key is not configured; running in offline preview mode."
  );
}

/* ============================================================
   অ্যাডমিন client — admins টেবিল-ভিত্তিক সেশন টোকেন সহ
   ------------------------------------------------------------
   admin_login() RPC থেকে পাওয়া token প্রতিটা রিকোয়েস্টের
   `x-admin-token` হেডারে যায়; RLS-এর is_admin() ওই টোকেন দেখে।
   ============================================================ */
export function createAdminClient(token) {
  return createClient(resolvedUrl, resolvedKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      /* অ্যাডমিন ক্লায়েন্ট আলাদা চাবি — নাহলে কাস্টমার সেশনের auth-lock-এ
         ভাগ বসিয়ে টোকেন রিফ্রেশ আটকে যায় (লগআউট হয়ে যাওয়ার বড় কারণ)। */
      storageKey: "shopnoz-admin-memory"
    },
    global: { headers: { "x-admin-token": String(token || "") } }
  });
}
