/* ============================================================
   ShopNoz — Auth (Supabase)
   আগের auth মডিউলের ড্রপ-ইন রিপ্লেসমেন্ট।
   একই window ফাংশন: showAuthTab, signupShopNozUser, loginShopNozUser,
   logoutShopNozUser, resetShopNozPassword — একই DOM id/মেসেজ।
   ============================================================ */

import { supabase, isSupabaseConfigured } from "./supabase-client.js";

function authMsg(text, type = "success") {
  let box = document.getElementById("authMessage");

  /* পেজে #authMessage না থাকলে নিজেই বানিয়ে সাবমিট বাটনের ঠিক উপরে বসাই —
     নাহলে এরর/সাকসেস কিছুই দেখানো যেত না (সাইন আপ "কিছুই হয় না" মনে হতো) */
  if (!box) {
    const host = document.querySelector(".auth-form.active") ||
                 document.querySelector(".auth-card") ||
                 document.querySelector(".ac-card") ||
                 document.getElementById("signupForm") ||
                 document.getElementById("loginForm");
    if (!host) return;

    box = document.createElement("p");
    box.id = "authMessage";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    box.className = "auth-message";

    const anchor = host.querySelector(".ac-submit, .auth-btn, button");
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(box, anchor);
    else host.appendChild(box);
  }

  box.textContent = text;
  box.className = "auth-message show " + type;
  try { box.scrollIntoView({ block: "nearest" }); } catch (e) { /* ignore */ }
}

function configMsg() {
  authMsg("Supabase config missing — add the URL and anon key in js/config.js", "error");
}

function cleanError(error) {
  const msg = (error && error.message) || "Something went wrong. Please try again.";
  return String(msg);
}

function toPasswordError(error) {
  const msg = cleanError(error);
  if (/Invalid login credentials/i.test(msg)) return "Wrong email or password.";
  /* পুরনো (SQL trigger বসানোর আগে তৈরি) অ্যাকাউন্ট কনফার্ম না থাকলে এটাই আসে */
  if (/Email not confirmed/i.test(msg)) {
    return "এই ইমেইলটা এখনো কনফার্ম হয়নি — পুরনো অ্যাকাউন্ট। Supabase → Authentication → Users → ইউজারটি সিলেক্ট করে \"Confirm email\" দিন, অথবা SQL: update auth.users set email_confirmed_at = now() where email_confirmed_at is null;";
  }
  if (/User already registered|already been registered/i.test(msg)) return "This email is already registered. Please login.";
  if (/Password should be at least/i.test(msg)) return "Password must be at least 6 characters.";
  if (/Unable to validate email/i.test(msg)) return "Please enter a valid email address.";
  return msg;
}

async function ensureProfileRow(user, extra = {}) {
  if (!user) return null;
  const fullName =
    extra.full_name ||
    (user.user_metadata && (user.user_metadata.full_name || user.user_metadata.name)) ||
    "";
  const phone = extra.phone || (user.user_metadata && user.user_metadata.phone) || "";

  const row = {
    id: user.id,
    full_name: fullName,
    phone: phone,
    email: user.email || ""
  };

  const { data, error } = await supabase
    .from("profiles")
    .upsert(row, { onConflict: "id" })
    .select("*")
    .maybeSingle();

  if (error) {
    console.warn("[ShopNoz] profile upsert skipped:", error.message);
    return null;
  }
  return data;
}

export async function getMyProfile() {
  if (!isSupabaseConfigured) return null;
  const { data: auth } = await supabase.auth.getUser();
  const user = auth && auth.user;
  if (!user) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    console.warn("[ShopNoz] profile read failed:", error.message);
    return null;
  }
  if (!data) return ensureProfileRow(user);
  return data;
}

window.shopnozGetProfile = getMyProfile;

window.showAuthTab = function (tab) {
  const which = tab === "login" ? "login" : "signup";
  const tabs = Array.from(document.querySelectorAll(".auth-tab"));

  /* nth-child ভরসা করা যায় না — গ্লাইডার span প্রথম child */
  tabs.forEach((btn, i) => {
    const isActive = which === "login" ? i === 0 : i === 1;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
  });

  const wrap = document.getElementById("authTabs");
  if (wrap) wrap.dataset.tab = which;

  document.querySelectorAll(".auth-form").forEach((form) => form.classList.remove("active"));
  document.getElementById(which === "login" ? "loginForm" : "signupForm")?.classList.add("active");
};

/* বাটনের ভেতরের <span> থাকলে সেখানেই লেখা বসাই —
   textContent দিলে গোল্ড গ্রেডিয়েন্টের ভেতরের span মুছে যেত */
function setBtnLabel(btn, label) {
  if (!btn) return;
  const span = btn.querySelector("span");
  if (span) span.textContent = label;
  else btn.textContent = label;
}

/* Supabase-এর নিজস্ব rate limit: "you can only request this after N seconds"
   → ডাবল-সাবমিট আটকাই + বাংলায় কাউন্টডাউন দেখাই */
let signupBusy = false;
let signupCooldownTimer = null;

function signupBtnEl() {
  return document.getElementById("signupBtn");
}

function setSignupBtnDisabled(flag, label) {
  const btn = signupBtnEl();
  if (!btn) return;
  btn.disabled = !!flag;
  btn.style.opacity = "";
  setBtnLabel(btn, label || "Create Account");
}

function startSignupCooldown(seconds) {
  const until = Date.now() + seconds * 1000;
  if (signupCooldownTimer) clearInterval(signupCooldownTimer);

  const tick = () => {
    const left = Math.max(Math.ceil((until - Date.now()) / 1000), 0);
    if (left <= 0) {
      clearInterval(signupCooldownTimer);
      signupCooldownTimer = null;
      setSignupBtnDisabled(false);
      authMsg("You can try again now.", "info");
      return;
    }
    setSignupBtnDisabled(true, `Retry in ${left}s`);
    authMsg(`Supabase এক মিনিটে একবারই সাইন-আপ ইমেইল পাঠায় — ${left} সেকেন্ড পর আবার চেষ্টা করুন।`, "error");
  };
  tick();
  signupCooldownTimer = setInterval(tick, 1000);
}

window.signupShopNozUser = async function () {
  const name = document.getElementById("signupName")?.value.trim();
  const phone = document.getElementById("signupPhone")?.value.trim();
  const email = document.getElementById("signupEmail")?.value.trim();
  const password = document.getElementById("signupPassword")?.value;

  if (!name || !phone || !email || !password) {
    authMsg("Please enter name, phone, email and password.", "error");
    return;
  }
  if (!/^[0-9+\-\s]{10,15}$/.test(phone)) {
    authMsg("Please enter a valid phone number (e.g. 01711234567).", "error");
    return;
  }
  if (password.length < 8) {
    authMsg("Password must be at least 8 characters.", "error");
    return;
  }
  if (!isSupabaseConfigured) {
    configMsg();
    return;
  }
  if (signupBusy || signupCooldownTimer) return;

  signupBusy = true;
  setSignupBtnDisabled(true, "Creating…");

  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: name, name: name, phone: phone || "" }
      }
    });
    if (error) throw error;

    if (data.user) {
      await ensureProfileRow(data.user, { full_name: name, phone: phone || "" });
    }

    /* ভেরিফিকেশন ছাড়া অ্যাকাউন্ট: session না পেলে সাথে সাথে লগইন করার চেষ্টা */
    if (data.session) {
      lastRenderedKey = "\u0000";
      if (data.user) await renderSession(data.user);
      authMsg("Account created successfully. You are logged in.", "success");
    } else {
      const { data: loginData, error: loginError } = await supabase.auth.signInWithPassword({ email, password });
      if (!loginError) {
        lastRenderedKey = "\u0000";
        const u = (loginData && loginData.user) || null;
        if (u) await renderSession(u);
        authMsg("Account created successfully. You are logged in.", "success");
      } else if (/Email not confirmed/i.test(loginError.message || "")) {
        /* Supabase-এ "Confirm email" চালু থাকলে সেশন পাওয়া যায় না —
           অ্যাডমিন সেটিং বন্ধ না করা পর্যন্ত এটা হবেই। */
        authMsg(
          "অ্যাকাউন্ট তৈরি হয়েছে, কিন্তু ইমেইল ভেরিফিকেশন চালু আছে। বন্ধ করতে: Supabase Dashboard → Authentication → Sign In / Providers → Email → \"Confirm email\" OFF করে সেভ করুন। এরপর আবার সাইন আপ বা লগইন করুন।",
          "error"
        );
      } else {
        authMsg("Account created. Please login.", "success");
      }
    }
  } catch (error) {
    const raw = String(error?.message || "");
    const wait = raw.match(/after (\d+) seconds?/i);
    if (wait) {
      startSignupCooldown(Number(wait[1]) || 30);
    } else {
      authMsg(toPasswordError(error), "error");
    }
  } finally {
    signupBusy = false;
    if (!signupCooldownTimer) setSignupBtnDisabled(false);
  }
};

window.loginShopNozUser = async function () {
  const email = document.getElementById("loginEmail")?.value.trim();
  const password = document.getElementById("loginPassword")?.value;
  if (!email || !password) {
    authMsg("Please enter email and password.", "error");
    return;
  }
  if (!isSupabaseConfigured) {
    configMsg();
    return;
  }
  const btn = document.querySelector("#loginForm .auth-btn");
  if (btn) {
    btn.disabled = true;
    btn.dataset.label = btn.textContent.trim();
    setBtnLabel(btn, "Logging in…");
  }

  try {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;

    /* ইভেন্টের জন্য অপেক্ষা না করে সাথেই প্যানেল দেখাই —
       নাহলে "লগইন করলাম তবু লগইন ফর্ম" অবস্থা থেকে যেত */
    const user = (data && data.user) || (data && data.session && data.session.user) || null;
    lastRenderedKey = "\u0000";     /* জোর করে নতুন করে রেন্ডার */
    if (user) await renderSession(user);

    authMsg("Login successful.", "success");
  } catch (error) {
    authMsg(toPasswordError(error), "error");
  } finally {
    if (btn) { btn.disabled = false; setBtnLabel(btn, btn.dataset.label || "Login"); }
  }
};

window.logoutShopNozUser = async function () {
  try {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    lastRenderedKey = "\u0000";
    renderSession(null);
    authMsg("Logged out successfully.", "success");
  } catch (error) {
    authMsg(toPasswordError(error), "error");
  }
};

window.resetShopNozPassword = async function () {
  const email = document.getElementById("loginEmail")?.value.trim();
  if (!email) {
    authMsg("Enter your email first, then click Forgot Password.", "error");
    return;
  }
  if (!isSupabaseConfigured) {
    configMsg();
    return;
  }
  try {
    const redirectTo = window.location.origin + window.location.pathname.replace(/[^/]*$/, "") + "profile.html";
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
    authMsg("Password reset email sent. Please check your inbox.", "success");
  } catch (error) {
    authMsg(toPasswordError(error), "error");
  }
};

/* ------------------------- session restore ------------------------- */
/* একবারই একই অবস্থা রেন্ডার হবে — বার বার DOM বদলে "লগইন ফর্ম ফিরে আসা" বন্ধ */
let lastRenderedKey = "\u0000";
let authSafetyTimer = null;

/* localStorage-এ সেভ করা সেশন আছে কি না — থাকলে লগইন ফর্মটা
   এক মুহূর্তের জন্যও দেখাব না (ফ্ল্যাশ বন্ধ) */
function hasSavedSession() {
  try {
    return Object.keys(localStorage).some(
      (k) => /^sb-.*-auth-token/.test(k) && !!localStorage.getItem(k)
    );
  } catch (e) {
    return false;
  }
}

function guardAuthForms() {
  if (!hasSavedSession()) return;
  const forms = document.getElementById("authForms");
  if (!forms) return;
  forms.style.visibility = "hidden";

  /* কোনো কারণে সেশন পড়া না হলে ৬ সেকেন্ড পরে ফর্ম ফিরিয়ে দিই */
  authSafetyTimer = setTimeout(() => {
    forms.style.visibility = "";
    authSafetyTimer = null;
  }, 6000);
}

async function renderSession(user) {
  const forms = document.getElementById("authForms");
  const panel = document.getElementById("userPanel");
  if (!forms && !panel) return;

  const key = user ? user.id : "out";
  if (key === lastRenderedKey) return;
  lastRenderedKey = key;
  lastAuthUser = user || null;

  if (forms) forms.style.visibility = "";
  if (authSafetyTimer) { clearTimeout(authSafetyTimer); authSafetyTimer = null; }

  if (user) {
    if (forms) forms.style.display = "none";
    if (panel) panel.classList.add("active");

    const profile = (await getMyProfile()) || {};

    const name = profile.full_name || (user.user_metadata && (user.user_metadata.full_name || user.user_metadata.name)) || user.email || "ShopNoz Customer";
    const email = profile.email || user.email || "";
    const phone = profile.phone || "Not added";

    const nameEl = document.getElementById("profileName");
    const emailEl = document.getElementById("profileEmail");
    const phoneEl = document.getElementById("profilePhone");
    const uidEl = document.getElementById("profileUid");
    const avatarEl = document.getElementById("userAvatar");

    if (nameEl) nameEl.textContent = name;
    if (emailEl) emailEl.textContent = email;
    if (phoneEl) phoneEl.textContent = phone;
    if (uidEl) uidEl.textContent = user.id;
    if (avatarEl) avatarEl.textContent = (name || "S").charAt(0).toUpperCase();

    document.dispatchEvent(new CustomEvent("shopnoz:user-ready", { detail: { user, profile } }));
  } else {
    if (forms) forms.style.display = "block";
    if (panel) panel.classList.remove("active");

    const nameEl = document.getElementById("profileName");
    const emailEl = document.getElementById("profileEmail");
    const phoneEl = document.getElementById("profilePhone");
    const uidEl = document.getElementById("profileUid");
    if (nameEl) nameEl.textContent = "Loading...";
    if (emailEl) emailEl.textContent = "Loading...";
    if (phoneEl) phoneEl.textContent = "Not added";
    if (uidEl) uidEl.textContent = "Loading...";
  }
}

let lastAuthUser = null;
let authEventSeen = false;

/* সেভ করা সেশন আবার পড়ে UI ঠিক করি — নেট না থাকলেও চলে */
async function restoreSession() {
  if (!isSupabaseConfigured) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return (data && data.session && data.session.user) || null;
  } catch (error) {
    console.warn("[ShopNoz] session read failed:", error && error.message);
    return undefined;   /* অজানা — UI বদলাব না */
  }
}

if (isSupabaseConfigured) {
  /* ০) সেশন থাকলে লগইন ফর্ম লুকিয়ে রাখি, রেন্ডার হওয়ার আগ পর্যন্ত */
  guardAuthForms();

  /* ১) লিসেনার আগে সেট আপ — যাতে কোনো ইভেন্ট মিস না হয় */
  supabase.auth.onAuthStateChange((event, session) => {
    authEventSeen = true;

    if (event === "PASSWORD_RECOVERY") {
      authMsg("Password recovery link opened. Set a new password from Supabase email flow.", "success");
    }
    /* লগআউট/টোকেন রিফ্রেশে session null এলেও আগের ইউজার থাকলে ধরে রাখি */
    if (!session && event === "TOKEN_REFRESHED") return;

    const user = (session && session.user) || null;

    /* INITIAL_SESSION খালি এলেও সত্যিই সেশন আছে কিনা আবার দেখি */
    if (!user && event === "INITIAL_SESSION") {
      restoreSession().then((u) => {
        if (u !== undefined) setTimeout(() => renderSession(u), 0);
      });
      return;
    }

    /* callback এর ভিতরে সরাসরি DB call করলে deadlock হতে পারে — তাই defer */
    setTimeout(() => renderSession(user), 0);
  });

  /* ২) প্রাথমিক রিস্টোর — লিসেনার ইতিমধ্যে সত্যি বলে দিলে আর হাত দিই না */
  restoreSession().then((user) => {
    if (authEventSeen || user === undefined) return;
    renderSession(user);
  });

  /* ৩) মোবাইল/bfcache: পেজ আবার সামনে এলে সেশন যাচাই
     (অনেক ব্রাউজার পুরনো "লগআউট" অবস্থার ছবি ফিরিয়ে দেয়) */
  const recheck = () => {
    if (!isSupabaseConfigured) return;
    restoreSession().then((user) => {
      if (user === undefined) return;
      if (user && !lastAuthUser) renderSession(user);
      else if (!user && lastAuthUser) renderSession(null);
    });
  };

  window.addEventListener("pageshow", (e) => { if (e.persisted) recheck(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") recheck();
  });

  /* ৪) অন্য ট্যাবে লগইন/লগআউট হলে এখানেও বদলাবে */
  window.addEventListener("storage", (e) => {
    if (e.key && /-auth-token/.test(e.key)) recheck();
  });
} else {
  const forms = document.getElementById("authForms");
  const panel = document.getElementById("userPanel");
  if (forms) forms.style.display = "block";
  if (panel) panel.classList.remove("active");
}
