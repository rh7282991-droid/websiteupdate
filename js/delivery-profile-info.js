/* ============================================================
   ShopNoz — Delivery information (Supabase addresses)
   আগের delivery-profile-info.js এর রিপ্লেসমেন্ট।
   profile.html এর একই id: profileAddress / profileArea / profileCity
   Mapping: address → addresses.address, area → district, city → division
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

let deliveryUser = null;

function deliveryMsg(text, type = "success") {
  const box = document.getElementById("authMessage");
  if (box) {
    box.textContent = text;
    box.className = "auth-message show " + type;
  } else {
    alert(text);
  }
}

async function getDefaultAddressRow(userId) {
  const { data, error } = await supabase
    .from("addresses")
    .select("*")
    .eq("user_id", userId)
    .order("is_default", { ascending: false })
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw error;
  return (data && data[0]) || null;
}

async function prefillAddress(user) {
  if (!user) return;
  try {
    const row = await getDefaultAddressRow(user.id);
    if (!row) return;
    const address = document.getElementById("profileAddress");
    const area = document.getElementById("profileArea");
    const city = document.getElementById("profileCity");
    if (address) address.value = row.address || "";
    if (area) area.value = row.district || "";
    if (city) city.value = row.division || "";
  } catch (e) {
    console.warn("[ShopNoz] address prefill failed:", e.message);
  }
}

if (isSupabaseConfigured) {
  supabase.auth.getSession().then(({ data }) => {
    deliveryUser = (data && data.session && data.session.user) || null;
    prefillAddress(deliveryUser);
  });

  supabase.auth.onAuthStateChange((event, session) => {
    deliveryUser = (session && session.user) || null;
    if (deliveryUser) setTimeout(() => prefillAddress(deliveryUser), 300);
  });
}

window.saveShopNozDeliveryInfo = async function () {
  if (!isSupabaseConfigured) {
    deliveryMsg("Supabase config missing — add the URL and anon key in js/config.js", "error");
    return;
  }

  if (!deliveryUser) {
    const { data } = await supabase.auth.getUser();
    deliveryUser = (data && data.user) || null;
  }
  if (!deliveryUser) {
    deliveryMsg("Please login first to save your address.", "error");
    return;
  }

  const address = (document.getElementById("profileAddress")?.value || "").trim();
  const area = (document.getElementById("profileArea")?.value || "").trim();
  const city = (document.getElementById("profileCity")?.value || "").trim();

  if (!address || !area || !city) {
    deliveryMsg("Please fill address, area and city.", "error");
    return;
  }

  try {
    const { data: profile } = await supabase
      .from("profiles")
      .select("full_name,phone")
      .eq("id", deliveryUser.id)
      .maybeSingle();

    const existing = await getDefaultAddressRow(deliveryUser.id);

    const payload = {
      user_id: deliveryUser.id,
      label: "Home",
      full_name: (profile && profile.full_name) || (deliveryUser.user_metadata && deliveryUser.user_metadata.full_name) || "",
      phone: (profile && profile.phone) || "",
      address,
      district: area,
      division: city,
      is_default: true
    };

    if (existing) {
      const { error } = await supabase.from("addresses").update(payload).eq("id", existing.id);
      if (error) throw error;
    } else {
      const { error } = await supabase.from("addresses").insert(payload);
      if (error) throw error;
    }

    deliveryMsg("Delivery address saved successfully.", "success");
  } catch (error) {
    console.error(error);
    deliveryMsg("Address could not be saved. Please try again.", "error");
  }
};
