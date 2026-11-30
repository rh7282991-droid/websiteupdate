/* ============================================================
   ShopNoz Admin — অর্ডারের এলাকা (বিভাগ / জেলা)
   ------------------------------------------------------------
   orders টেবিলে আলাদা division/district কলাম নেই। চেকআউট যা পাঠায়:
       city   → জেলা  (checkout-form.js: city = district)
       area   → এরিয়া / উপজেলা
       delivery_zone → "Inside Dhaka" / "Outside Dhaka" বা zone-এর নাম
   তাই জেলা সরাসরি city থেকে নেওয়া হয়, আর বিভাগ বের করা হয়:
       ১) order.division (থাকলে)
       ২) delivery_zone যদি বিভাগের নাম হয়
       ৩) জেলা → বিভাগ ম্যাপ (৮ বিভাগ / ৬৪ জেলা)
       ৪) নোট বা ঠিকানার ভিতরে "Location: বিভাগ, জেলা" থাকলে তা থেকে
   ============================================================ */
(function () {
  "use strict";

  var DIVISION_DISTRICTS = {
    Dhaka: ["Dhaka", "Faridpur", "Gazipur", "Gopalganj", "Kishoreganj", "Madaripur", "Manikganj", "Munshiganj", "Narayanganj", "Narsingdi", "Rajbari", "Shariatpur", "Tangail"],
    Chattogram: ["Bandarban", "Brahmanbaria", "Chandpur", "Chattogram", "Cox's Bazar", "Cumilla", "Feni", "Khagrachhari", "Lakshmipur", "Noakhali", "Rangamati"],
    Rajshahi: ["Bogura", "Chapainawabganj", "Joypurhat", "Naogaon", "Natore", "Pabna", "Rajshahi", "Sirajganj"],
    Khulna: ["Bagerhat", "Chuadanga", "Jashore", "Jhenaidah", "Khulna", "Kushtia", "Magura", "Meherpur", "Narail", "Satkhira"],
    Barishal: ["Barguna", "Barishal", "Bhola", "Jhalokati", "Patuakhali", "Pirojpur"],
    Sylhet: ["Habiganj", "Moulvibazar", "Sunamganj", "Sylhet"],
    Rangpur: ["Dinajpur", "Gaibandha", "Kurigram", "Lalmonirhat", "Nilphamari", "Panchagarh", "Rangpur", "Thakurgaon"],
    Mymensingh: ["Jamalpur", "Mymensingh", "Netrokona", "Sherpur"]
  };

  /* বিকল্প বানান / পুরোনো নাম / বাংলা */
  var DISTRICT_ALIAS = {
    "chittagong": "Chattogram",
    "comilla": "Cumilla",
    "cumilla": "Cumilla",
    "coxs bazar": "Cox's Bazar",
    "cox bazar": "Cox's Bazar",
    "cox's bazar": "Cox's Bazar",
    "jessore": "Jashore",
    "jashore": "Jashore",
    "bogra": "Bogura",
    "bogura": "Bogura",
    "jhalokathi": "Jhalokati",
    "jhalakathi": "Jhalokati",
    "netrakona": "Netrokona",
    "moulavibazar": "Moulvibazar",
    "maulvibazar": "Moulvibazar",
    "chapai nababganj": "Chapainawabganj",
    "chapainawabganj": "Chapainawabganj",
    "khagrachari": "Khagrachhari",
    "rangamati": "Rangamati",
    "ঢাকা": "Dhaka",
    "গাজীপুর": "Gazipur",
    "নারায়ণগঞ্জ": "Narayanganj",
    "টাঙ্গাইল": "Tangail",
    "কুমিল্লা": "Cumilla",
    "চট্টগ্রাম": "Chattogram",
    "কক্সবাজার": "Cox's Bazar",
    "সিলেট": "Sylhet",
    "রাজশাহী": "Rajshahi",
    "খুলনা": "Khulna",
    "বরিশাল": "Barishal",
    "রংপুর": "Rangpur",
    "ময়মনসিংহ": "Mymensingh"
  };

  var DIVISION_ALIAS = {
    "dhaka": "Dhaka",
    "chattogram": "Chattogram",
    "chittagong": "Chattogram",
    "rajshahi": "Rajshahi",
    "khulna": "Khulna",
    "barishal": "Barishal",
    "barisal": "Barishal",
    "sylhet": "Sylhet",
    "rangpur": "Rangpur",
    "mymensingh": "Mymensingh",
    "ঢাকা": "Dhaka",
    "চট্টগ্রাম": "Chattogram",
    "রাজশাহী": "Rajshahi",
    "খুলনা": "Khulna",
    "বরিশাল": "Barishal",
    "সিলেট": "Sylhet",
    "রংপুর": "Rangpur",
    "ময়মনসিংহ": "Mymensingh"
  };

  function txt(v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim(); }
  function norm(v) { return txt(v).toLowerCase().replace(/[.\u2019']/g, "").replace(/\s+/g, " "); }

  var DISTRICT_TO_DIVISION = (function () {
    var map = {};
    Object.keys(DIVISION_DISTRICTS).forEach(function (div) {
      DIVISION_DISTRICTS[div].forEach(function (d) { map[norm(d)] = div; });
    });
    return map;
  })();

  function canonicalDivision(v) {
    var k = norm(v);
    if (!k) return "";
    if (DIVISION_ALIAS[k]) return DIVISION_ALIAS[k];
    var hit = Object.keys(DIVISION_ALIAS).filter(function (a) { return k === norm(a); })[0];
    if (hit) return DIVISION_ALIAS[hit];
    /* "dhaka division" / "ঢাকা বিভাগ" ধরার জন্য */
    var base = k.replace(/\s*(division|বিভাগ)$/, "").trim();
    return DIVISION_ALIAS[base] || "";
  }

  function canonicalDistrict(v) {
    var k = norm(v);
    if (!k) return "";
    if (DISTRICT_ALIAS[k]) return DISTRICT_ALIAS[k];
    if (DISTRICT_TO_DIVISION[k]) {
      var exact = Object.keys(DISTRICT_TO_DIVISION).filter(function (d) { return d === k; })[0];
      return exact ? normToLabel(exact) : txt(v);
    }
    return txt(v); /* অজানা নাম হলেও যা আছে তা-ই দেখাই */
  }

  function normToLabel(k) {
    var out = "";
    Object.keys(DIVISION_DISTRICTS).some(function (div) {
      return DIVISION_DISTRICTS[div].some(function (d) {
        if (norm(d) === k) { out = d; return true; }
        return false;
      });
    });
    return out || k;
  }

  /* নোট / ঠিকানা থেকে "Location: Dhaka, Gazipur" ধরার চেষ্টা */
  function fromText(text) {
    var s = txt(text);
    if (!s) return { division: "", district: "" };
    var m = s.match(/location\s*:\s*([^;\n|]+)/i);
    var pool = m ? m[1] : s;
    var parts = pool.split(/[,/|]+/).map(txt).filter(Boolean);
    var div = "", dist = "";
    parts.forEach(function (p) {
      if (!div) { var d = canonicalDivision(p); if (d) div = d; }
    });
    parts.forEach(function (p) {
      if (!dist) {
        var k = norm(p);
        if (DISTRICT_ALIAS[k] || DISTRICT_TO_DIVISION[k]) dist = canonicalDistrict(p);
      }
    });
    return { division: div, district: dist };
  }

  function of(order) {
    var o = order || {};

    /* জেলা: city-ই চেকআউটের district */
    var district = txt(o.customerCity || o.city || o.district || "");
    var area = txt(o.customerArea || o.area || "");
    var zone = txt(o.deliveryZone || o.delivery_zone || "");
    var note = txt(o.note || o.customerNote || "");
    var addr = txt(o.customerAddress || o.address || "");

    var parsed = fromText(note) || { division: "", district: "" };
    var parsedAddr = { division: "", district: "" };

    /* city যদি আসলে বিভাগের নাম হয় (পুরোনো অর্ডার), তবে জেলা নোট থেকে */
    var cityAsDivision = canonicalDivision(district);
    var division = "";

    if (cityAsDivision && !DISTRICT_TO_DIVISION[norm(district)]) {
      division = cityAsDivision;
      district = parsed.district || parsedAddr.district || district;
    }

    district = district ? canonicalDistrict(district) : "";
    if (!division) division = canonicalDivision(txt(o.division || o.division_name || ""));

    if (!division) {
      var zoneDiv = canonicalDivision(zone);
      if (zoneDiv) division = zoneDiv;
    }
    if (!division && district) division = DISTRICT_TO_DIVISION[norm(district)] || "";

    if (!division) {
      parsedAddr = fromText(addr);
      division = parsedAddr.division || "";
      if (!district && parsedAddr.district) district = parsedAddr.district;
    }

    /* শেষ চেষ্টা: ঠিকানা / এরিয়ার ভিতরে জেলার নাম খুঁজি
       (যেমন "Khila Masjid, Boro bari, Laksham, Cumilla") */
    if (!division) {
      var hay = norm([addr, area, district].filter(Boolean).join(" , "));
      if (hay) {
        var found = "";
        Object.keys(DISTRICT_TO_DIVISION).some(function (d) {
          if (d.length < 4) return false;
          var re = new RegExp("(^|[^a-z])" + d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^a-z])");
          if (re.test(hay)) { found = d; return true; }
          return false;
        });
        if (found) {
          division = DISTRICT_TO_DIVISION[found];
          if (!district || !DISTRICT_TO_DIVISION[norm(district)]) district = normToLabel(found);
        }
      }
    }
    if (!division && parsed.division) division = parsed.division;
    if (!district && parsed.district) district = parsed.district;

    return {
      division: division || "",
      district: district || "",
      area: area || ""
    };
  }

  window.ShopNozAdminRegion = {
    of: of,
    districts: DIVISION_DISTRICTS,
    districtList: function () {
      var out = [];
      Object.keys(DIVISION_DISTRICTS).forEach(function (k) {
        DIVISION_DISTRICTS[k].forEach(function (d) { out.push({ district: d, division: k }); });
      });
      return out;
    }
  };
})();
