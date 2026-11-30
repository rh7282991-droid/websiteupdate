/* ============================================================
   ShopNoz — site_pages viewer (page.html?slug=about|faq|contact|policy)
   ------------------------------------------------------------
   • Supabase `site_pages` থেকে slug অনুযায়ী কনটেন্ট আনে
   • ছোট markdown subset: ## heading, **bold**, - list, paragraph, link
   • DB-র কোনো HTML কখনো render হয় না — সবকিছু escape করা হয়
   • row না মিললে → "পেজটি খুঁজে পাওয়া যায়নি"
   • table/RPC না থাকলে/নেটওয়ার্ক ফেল হলে → built-in fallback text
   ============================================================ */

import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const SLUGS = ["about", "faq", "contact", "policy"];
const FALLBACK_SUB = "Everything you need to know about ShopNoz — about us, FAQ, contact and returns.";
const REQUEST_TIMEOUT = 9000;

const FALLBACK_PAGES = {
  about: {
    title: "About Us",
    meta_title: "About Us | ShopNoz",
    meta_description: "ShopNoz is a Bangladeshi online store for premium Pakistani and Indian dresses — hand-picked pieces, honest pricing and nationwide cash on delivery.",
    body_md: "## ShopNoz\n\nShopNoz is a Bangladeshi online store for premium Pakistani and Indian dresses. Every piece in our collection is hand-picked — we check fabric, embroidery, stitching and finishing before anything goes live.\n\nWe started with one simple belief: a woman in Dhaka or Sylhet should not have to travel to the city to find a well-made three-piece at an honest price.\n\n## What we sell\n\n- Pakistani 3-piece suits, chiffon and luxury party wear\n- Daily wear co-ords and elegant formals\n- Premium unstitched fabric for custom tailoring\n- Festive and bridal pieces\n\n## Why ShopNoz\n\n- **Hand-picked, not bulk-bought** — 30 to 40 pieces live at a time, not thousands\n- **Honest pricing** — no inflated \"was\" price games\n- **Cash on delivery** across all 64 districts\n- **Real photos** — what you see is the piece you receive\n- **Real support** — a person replies on WhatsApp, not a bot\n\n## Our promise\n\nIf something is not right, tell us. Wrong size, damaged piece, wrong item — we will exchange it or refund you according to our [Return Policy](page.html?slug=policy).\n\n## Talk to us\n\nQuestions about fabric, sizing or delivery? Message us on WhatsApp any day between 10:00 AM and 9:00 PM — see [Contact](page.html?slug=contact)."
  },
  faq: {
    title: "Frequently Asked Questions",
    meta_title: "FAQ | ShopNoz",
    meta_description: "Answers about ordering, delivery, sizing, payment, returns and tracking at ShopNoz.",
    body_md: "## Ordering\n\n**How do I place an order?**\nChoose your size and tap **Order Now** to check out immediately, or tap **Add to Cart** to keep shopping and check out everything together.\n\n**Can I order without creating an account?**\nYes. Guest checkout only needs your name, phone number and delivery address.\n\n**How will I know my order was received?**\nYou will see a confirmation screen with your order number. We also call or message you before dispatch.\n\n## Delivery\n\n**How long does delivery take?**\nInside Dhaka 2 to 3 days, outside Dhaka 3 to 5 days. Remote upazilas can take one extra day.\n\n**What is the delivery charge?**\nInside Dhaka ৳60 to ৳80, outside Dhaka ৳120 to ৳150 depending on the district. The exact amount is shown at checkout before you confirm.\n\n**Is cash on delivery available?**\nYes, in all 64 districts. Some orders need a small advance to confirm.\n\n## Sizing\n\n**How do I choose the right size?**\nEvery product page has a size guide. Measure your bust, waist and hip, then match the chart. If you fall between two sizes, pick the larger one for a relaxed fit.\n\n**Can I exchange a size?**\nYes — within 3 days of delivery, unused and with tags intact.\n\n## Payment\n\n**Which payment methods do you accept?**\nbKash, Nagad and Rocket for advance payments, plus cash on delivery.\n\n**Why do some orders need an advance?**\nDelivery to far districts costs us more, so a small advance confirms the order is genuine. The advance is deducted from your total.\n\n## Returns\n\n**What is the return window?**\n3 days from delivery, for unused items with original tags and packaging. Read the full [Return Policy](page.html?slug=policy).\n\n**What cannot be returned?**\nWorn, washed, altered or perfumed items, and custom-stitched pieces.\n\n## Tracking\n\n**How do I track my order?**\nOpen [Order Tracking](track.html) and enter your order number — it looks like SN-261126-7803E1.\n\n## Wholesale\n\n**Do you sell in bulk?**\nYes, for boutiques and resellers. Message us on WhatsApp for wholesale rates."
  },
  contact: {
    title: "Contact Us",
    meta_title: "Contact Us | ShopNoz",
    meta_description: "Reach ShopNoz on WhatsApp, phone or email — every day from 10:00 AM to 9:00 PM.",
    body_md: "## WhatsApp — fastest\n\nMessage us at **+880 1719 286390**. During business hours we usually reply within 15 minutes.\n\n[Chat on WhatsApp](https://wa.me/8801719286390)\n\n## Phone\n\nCall **+880 1719 286390**\nEvery day, 10:00 AM to 9:00 PM\n\n## Email\n\n[shopnozbd@gmail.com](mailto:shopnozbd@gmail.com)\nBest for invoices, bulk orders and formal complaints.\n\n## Order related queries\n\nKeep your order number ready when you message us — it looks like SN-261126-7803E1. It makes everything faster.\n\n## Delivery\n\nInside Dhaka we deliver with our own riders, outside Dhaka through third-party couriers. Live updates appear on [Order Tracking](track.html).\n\n## Business details\n\nShopNoz — Dhaka, Bangladesh\nWe are an online-only store; there is no walk-in showroom."
  },
  policy: {
    title: "Return & Refund Policy",
    meta_title: "Return & Refund Policy | ShopNoz",
    meta_description: "ShopNoz return, exchange and refund rules — 3 day window, unused items with tags intact.",
    body_md: "## The short version\n\n- 3 days from delivery\n- Unused, unwashed, tags intact\n- Exchange or refund — your choice\n- Message us on WhatsApp to start\n\n## Who is eligible\n\nAn item qualifies when:\n\n- It is unused, unwashed and not altered\n- Original tags and packaging are intact\n- The issue was reported within 3 days of delivery\n- It is not a custom-stitched or clearance piece\n\n## How to start a return\n\n- Message **+880 1719 286390** on WhatsApp with your order number\n- Send two clear photos of the item and the problem\n- We confirm within one business day\n- Hand the parcel to our rider or courier within 48 hours of confirmation\n\n## Exchange\n\nSize exchanges are free when the size is in stock. If it is not, we offer another piece of equal value or a refund.\n\n## Refund\n\nRefunds are processed within 5 to 7 business days after we receive and inspect the item.\n\n- Cash on delivery orders — refunded to bKash or Nagad\n- Advance paid orders — refunded by the same method used\n\n## Not eligible\n\n- Worn, washed, perfumed, or damaged by the customer\n- Tags removed or packaging destroyed\n- Custom-stitched or altered pieces\n- Items marked final sale\n- Requests made after 3 days\n\n## Wrong or damaged item\n\nIf we sent the wrong item, or it arrived damaged, tell us within 48 hours with photos. Return shipping is on us and you get a full refund or a replacement.\n\n## Cancellation\n\nOrders can be cancelled free of charge before dispatch. Once handed to the courier, treat it as a return.\n\n## Privacy\n\nWe collect only what an order needs — name, phone, delivery address and payment reference. Nothing is sold to third parties."
  }
};

const els = {
  title: document.getElementById("pageTitle"),
  sub: document.getElementById("pageSub"),
  badge: document.getElementById("pageBadge"),
  body: document.getElementById("pageBody")
};

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(raw) {
  const url = String(raw || "").trim();
  if (!url) return "";
  if (/^https?:\/\/[^\s]+$/i.test(url)) return url;
  if (/^mailto:[^\s]+$/i.test(url)) return url;
  if (/^tel:[+\d\s-]+$/i.test(url)) return url;
  if (/^\/[^/\s]/.test(url) || url === "/") return url;
  if (/^[a-z0-9][a-z0-9._-]*(?:\/[^\s]*)?\.(?:html|htm)(?:\?[^\s]*)?$/i.test(url)) return url;
  if (/^\?[^\s]+$/.test(url)) return url;
  return "";
}

/* inline markdown → HTML (input ইতিমধ্যে escaped) */
function inline(escaped) {
  let text = escaped;

  // [label](url)
  text = text.replace(/\[([^\]]{1,200})\]\(([^)\s]{1,500})\)/g, function (match, label, url) {
    const href = safeUrl(url.replace(/&amp;/g, "&"));
    if (!href) return label;
    const external = /^https?:\/\//i.test(href);
    return '<a href="' + escapeHtml(href) + '"' +
      (external ? ' target="_blank" rel="noopener noreferrer"' : "") +
      ">" + label + "</a>";
  });

  // **bold**
  text = text.replace(/\*\*([^*\n]{1,300})\*\*/g, "<strong>$1</strong>");

  // `code` (bonus, escape-safe)
  text = text.replace(/`([^`\n]{1,200})`/g, "<code>$1</code>");

  return text;
}

/* ছোট markdown subset → HTML string */
function renderMarkdown(md) {
  const lines = String(md == null ? "" : md).replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let paragraph = [];
  let list = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push("<p>" + paragraph.join("<br>") + "</p>");
    paragraph = [];
  };
  const flushList = () => {
    if (!list.length) return;
    out.push("<ul>" + list.map((item) => "<li>" + item + "</li>").join("") + "</ul>");
    list = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\s+$/, "");
    const escaped = escapeHtml(raw);
    const trimmed = escaped.trim();

    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = trimmed.match(/^(#{2,4})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length <= 3 ? "h2" : "h3";
      out.push("<" + level + ">" + inline(heading[2].trim()) + "</" + level + ">");
      continue;
    }

    const item = trimmed.match(/^[-*•]\s+(.*)$/);
    if (item) {
      flushParagraph();
      list.push(inline(item[1].trim()));
      continue;
    }

    flushList();
    paragraph.push(inline(trimmed));
  }

  flushParagraph();
  flushList();

  return out.join("");
}

function setHero(title, sub) {
  if (els.title) els.title.textContent = title;
  if (els.sub) els.sub.textContent = sub || FALLBACK_SUB;
  if (els.badge) els.badge.textContent = "ShopNoz";
  document.title = title + " | ShopNoz";
}

function setMeta(description, url) {
  if (typeof window.ShopNozSeo === "object" && window.ShopNozSeo && window.ShopNozSeo.setPage) {
    window.ShopNozSeo.setPage({ title: document.title, description: description, url: url });
    return;
  }
  // seo.js না থাকলেও কাজ করবে
  let tag = document.head.querySelector('meta[name="description"]');
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute("name", "description");
    document.head.appendChild(tag);
  }
  tag.setAttribute("content", description);
  document.documentElement.setAttribute("data-shopnoz-manual-meta", "1");

  const og = document.head.querySelector('meta[property="og:description"]');
  if (og) og.setAttribute("content", description);
}

function renderNotFound(slug) {
  if (els.badge) els.badge.textContent = "ShopNoz";
  if (els.title) els.title.textContent = "Page not found";
  if (els.sub) els.sub.textContent = "Sorry, this page could not be found.";
  if (els.body) {
    els.body.innerHTML =
      '<div class="sn-empty">' +
      "<p>Page not found. The link may be out of date, or the page has not been published yet.</p>" +
      '<a href="index.html">Back to Home</a>' +
      "</div>";
  }
  document.title = "Page not found | ShopNoz";
  setMeta("The requested page could not be found. Go back to the ShopNoz home page.",
    (window.ShopNozSeo && window.ShopNozSeo.abs ? window.ShopNozSeo.abs("/page.html?slug=" + encodeURIComponent(slug)) : location.href));
}

function renderPage(row) {
  setHero(row.title, row.meta_description || FALLBACK_SUB);
  if (els.body) els.body.innerHTML = renderMarkdown(row.body_md);
  if (!els.body || !els.body.textContent.trim()) {
    if (els.body) {
      els.body.innerHTML = "<p>No information has been added to this page yet.</p>";
    }
  }
  const seoTitle = row.meta_title || row.title;
  const seoDesc = row.meta_description || (row.body_md || "").replace(/[#*_`>-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
  document.title = /shopnoz/i.test(seoTitle) ? seoTitle : seoTitle + " | ShopNoz";
  setMeta(seoDesc || FALLBACK_SUB,
    (window.ShopNozSeo && window.ShopNozSeo.abs ? window.ShopNozSeo.abs("/page.html?slug=" + encodeURIComponent(row.slug || resolveSlug())) : location.href));
}

function resolveSlug() {
  let slug = "about";
  try {
    const raw = (new URLSearchParams(location.search).get("slug") || "").trim().toLowerCase();
    if (SLUGS.indexOf(raw) !== -1) slug = raw;
  } catch (e) { /* ignore */ }
  return slug;
}

async function fetchPage(slug) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || /YOUR_SUPABASE/i.test(SUPABASE_URL)) return null;

  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT) : null;
  const endpoint = String(SUPABASE_URL).replace(/\/+$/, "") +
    "/rest/v1/site_pages?select=slug,title,body_md,meta_title,meta_description" +
    "&slug=eq." + encodeURIComponent(slug) + "&active=eq.true&limit=1";

  try {
    const response = await fetch(endpoint, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: "Bearer " + SUPABASE_ANON_KEY,
        Accept: "application/json"
      },
      signal: controller ? controller.signal : undefined,
      cache: "no-store"
    });
    if (!response.ok) return null;
    const rows = await response.json();
    if (!Array.isArray(rows) || !rows.length) return undefined; // row নেই
    return rows[0];
  } catch (e) {
    return null; // নেটওয়ার্ক / table নেই → fallback
  } finally {
    if (timer) clearTimeout(timer);
  }
}

(async function init() {
  const slug = resolveSlug();
  const fallback = FALLBACK_PAGES[slug] || FALLBACK_PAGES.about;

  // DB আসার আগে built-in কনটেন্টই দেখানো হয় — খালি স্ক্রিন নয়
  renderPage(Object.assign({ slug: slug }, fallback));

  let row;
  try {
    row = await fetchPage(slug);
  } catch (e) {
    row = null;
  }

  if (row === undefined) {
    renderNotFound(slug);
    return;
  }
  if (!row) return; // fallback already rendered

  const clean = {
    slug: row.slug || slug,
    title: String(row.title || fallback.title),
    body_md: String(row.body_md || ""),
    meta_title: row.meta_title ? String(row.meta_title) : "",
    meta_description: row.meta_description ? String(row.meta_description) : ""
  };
  if (!clean.body_md.trim()) clean.body_md = fallback.body_md;
  renderPage(clean);
})();
