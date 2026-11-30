/* ============================================================
   ShopNoz — Courier Edge Function কলে
   ------------------------------------------------------------
   supabase-js-এর functions.invoke কিছু ক্ষেত্রে কাস্টম হেডার
   (x-admin-token) পাঠায় না — তাই সরাসরি fetch ব্যবহার করা হয়।
   ফলে টোকেন নিশ্চিতভাবে যায় এবং আসল error body পড়া যায়।
   ============================================================ */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const FN_NAME = "courier-book";

/* অ্যাডমিন টোকেন sessionStorage-এ থাকে (কিছু পুরনো ভার্সনে localStorage-এও)।
   আগে শুধু localStorage পড়া হত → টোকেন ফাঁকা যেত → ফাংশন NO_ADMIN_TOKEN
   ফেরাত, তাই মডাল থেকে বুকিং কখনোই কাজ করত না। */
function adminToken() {
  try {
    return sessionStorage.getItem("shopnoz_admin_token")
        || localStorage.getItem("shopnoz_admin_token")
        || "";
  } catch (e) {
    return "";
  }
}

export async function invokeCourierBook(body) {
  const url = `${String(SUPABASE_URL).replace(/\/$/, "")}/functions/v1/${FN_NAME}`;
  const token = adminToken();

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
      "x-admin-token": token
    },
    body: JSON.stringify(body || {})
  });

  let data = {};
  try { data = await res.json(); } catch (e) { /* body JSON নাও হতে পারে */ }

  if (!res.ok) {
    const err = new Error(data.error || data.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.code = String(data.error || data.code || "");
    err.hint = String(data.hint || data.message || "");
    err.noToken = !token;
    throw err;
  }

  return data;
}
