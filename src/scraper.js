"use strict";

const puppeteer = require("puppeteer");

function buildSearchUrl(make, model, line, pageIndex) {
  const slug = [
    make.toLowerCase().replace(/[\s-]+/g, "-"),
    model.toLowerCase().replace(/[\s-]+/g, "-"),
    ...(line ? [line.toLowerCase().replace(/[\s-]+/g, "-")] : []),
  ].join("-");

  if (pageIndex === 0) {
    return `https://listado.tucarro.com.co/${slug}`;
  }
  return `https://vehiculos.tucarro.com.co/${slug}_Desde_${pageIndex * 48 + 1}_NoIndex_True`;
}

const extractListingsFn = () => {
  const cards = document.querySelectorAll("li.ui-search-layout__item");
  const totalText =
    document.querySelector(".ui-search-search-result__quantity-results")
      ?.textContent ?? "";
  const totalMatch = totalText.match(/[\d.]+/);
  const total = totalMatch
    ? parseInt(totalMatch[0].replace(/\./g, ""), 10)
    : 0;

  const listings = [];

  cards.forEach((card) => {
    try {
      const linkEl = card.querySelector("a.poly-component__title");
      const title = linkEl?.textContent?.trim() ?? "";
      const url = linkEl?.href ?? "";
      if (!title || !url) return;

      const priceImg = card.querySelector('[role="img"][aria-label*="pesos"]');
      const ariaLabel = priceImg?.getAttribute("aria-label") ?? "";
      const price = parseInt(ariaLabel.replace(/\D/g, ""), 10);
      if (!price || price < 5_000_000) return;

      const attrItems = [...card.querySelectorAll(".poly-attributes_list__item")];
      let yearVal = null;
      let mileageKm = null;

      for (const item of attrItems) {
        const text = item.textContent?.trim() ?? "";
        if (!yearVal) {
          const m = text.match(/\b(19|20)\d{2}\b/);
          if (m) { yearVal = parseInt(m[0], 10); continue; }
        }
        if (!mileageKm && /km/i.test(text)) {
          const m = text.match(/([\d.]+)/);
          if (m) mileageKm = parseInt(m[1].replace(/\./g, ""), 10);
        }
      }

      const city =
        card.querySelector(".poly-component__location")?.textContent?.trim() ?? null;

      listings.push({ title, price, currency: "COP", year: yearVal, mileageKm, city, url });
    } catch {
      // skip malformed card
    }
  });

  return { listings, total };
};

async function scrape({ make, model, line, year }) {
  console.log(`[scraper] Iniciando: ${make} ${model} ${line ?? ""} ${year ?? ""}`);

  const browser = await puppeteer.launch({
    headless: true,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-blink-features=AutomationControlled",
      "--disable-dev-shm-usage",
    ],
  });

  const allListings = [];
  let totalAvailable = 0;

  try {
    for (let pageIndex = 0; ; pageIndex++) {
      const url = buildSearchUrl(make, model, line, pageIndex);
      console.log(`[scraper] Página ${pageIndex + 1}: ${url}`);

      const page = await browser.newPage();

      await page.setUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
      );

      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });

      try {
        await page.waitForSelector("li.ui-search-layout__item", { timeout: 30_000 });
      } catch {
        const snippet = await page.evaluate(() =>
          document.body?.innerText?.slice(0, 300) ?? "no body"
        );
        console.warn(`[scraper] Sin resultados en página ${pageIndex + 1}:`, snippet);
        await page.close();
        break;
      }

      const { listings, total } = await page.evaluate(extractListingsFn);

      if (total > 0 && totalAvailable === 0) {
        totalAvailable = total;
        console.log(`[scraper] Total disponible: ${totalAvailable}`);
      }

      console.log(`[scraper] Página ${pageIndex + 1}: ${listings.length} vehículos`);
      allListings.push(...listings);
      await page.close();

      if (!listings.length || allListings.length >= totalAvailable) break;

      await new Promise((r) => setTimeout(r, 800));
    }
  } finally {
    await browser.close();
  }

  // Deduplicate by URL
  const seen = new Set();
  const unique = allListings.filter((l) => {
    if (seen.has(l.url)) return false;
    seen.add(l.url);
    return true;
  });

  // Filter by year if specified
  const filtered = year
    ? unique.filter((l) => l.year === parseInt(year))
    : unique;

  console.log(`[scraper] Completado: ${filtered.length} vehículos (de ${unique.length} totales)`);

  return {
    listings: filtered,
    meta: {
      make,
      model,
      line: line ?? null,
      year: year ?? null,
      scrapedAt: new Date().toISOString(),
      totalFound: totalAvailable,
      totalScraped: filtered.length,
    },
  };
}

module.exports = { scrape };
