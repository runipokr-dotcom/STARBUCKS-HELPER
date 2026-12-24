/*
THIS IS MINE HELPER
File : catalog-online-import.js
Version : 1.5
Updated : 2026-10-10
Purpose : Mobile-first online Musinsa + Starbucks import through Vercel API + catalog category repair.

- Runs before catalog-sync.js so mobile import does not fall into the PC queue.
- Supports Musinsa product URLs / Musinsa OneLink / Starbucks official product and food URLs.
- Keeps the existing editor data shape and calculation functions.
- Repairs existing product categories by product-name rules on both PC and mobile.
*/
(() => {
  if (window.__starbucksCatalogOnlineImportLoaded) return;
  window.__starbucksCatalogOnlineImportLoaded = true;

  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const API = "https://thisismine-helper.vercel.app/api/extract";

  function classifyProductName(name, fallback) {
    const value = String(name || "").trim();
    if (/콜드\s*컵|콜드컵|워터\s*보틀|워터보틀|텀블러|보온병/i.test(value)) {
      return "텀블러/보온병";
    }
    if (/글라스|머그/i.test(value)) {
      return "머그";
    }
    return fallback;
  }

  // 기존 상품 카테고리 자동 보정은 버전당 1회만 실행하고, 사용자가 직접 고른 분류(categoryManual)는 건너뛴다.
  const CATEGORY_REPAIR_VERSION = "20261010-1";

  function repairExistingCategories() {
    try {
      if (typeof data !== "object" || !Array.isArray(data.products)) return;
      if (data.categoryRepairVersion === CATEGORY_REPAIR_VERSION) return;
      data.categoryRepairVersion = CATEGORY_REPAIR_VERSION;
      for (const product of data.products) {
        if (product.categoryManual) continue;
        const next = classifyProductName(product.name, product.category);
        if (!next || next === product.category) continue;
        product.category = next;
        if (typeof applyPricingRules === "function") {
          applyPricingRules([product]);
        } else {
          if (typeof calcCost === "function") {
            product.cost = calcCost(Number(product.sale || 0), product.category);
          }
          if (typeof calcOffer === "function") {
            product.offer = calcOffer(Number(product.cost || 0), Number(product.sale || 0), product.category);
          }
        }
      }
      if (typeof autosave === "function") autosave();
      else if (typeof KEY !== "undefined") localStorage.setItem(KEY, JSON.stringify(data));
      if (typeof render === "function") render();
    } catch (error) {
      console.warn("[catalog-online-import] category repair", error);
    }
  }

  repairExistingCategories();

  if (!isMobile) return;

  function toastSafe(message) {
    try {
      if (typeof toast === "function") return toast(message);
    } catch {}
    alert(message);
  }

  function validOnlineLink(raw) {
    try {
      const u = new URL(String(raw || "").trim());
      const host = u.hostname.toLowerCase();

      if (host === "musinsa.onelink.me") return true;
      if ((host === "www.musinsa.com" || host === "musinsa.com") && /^\/products\/\d+\/?$/.test(u.pathname)) return true;

      if (host === "www.starbucks.co.kr" && ["/menu/product_view.do", "/menu/food_view.do"].includes(u.pathname)) {
        return /^\d+$/.test(u.searchParams.get("product_cd") || "");
      }

      return false;
    } catch {
      return false;
    }
  }

  async function extractOnline(url) {
    let response;
    try {
      response = await fetch(API, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
    } catch {
      throw new Error("온라인 추출 서버에 연결하지 못했습니다");
    }

    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("온라인 추출 서버 응답을 읽지 못했습니다");
    }

    if (!response.ok || !result?.ok) {
      throw new Error(result?.error || "상품을 가져오지 못했습니다");
    }
    if (!Array.isArray(result.imageUrls) || !result.imageUrls.length) {
      throw new Error("상품 이미지를 찾지 못했습니다");
    }
    return result;
  }

  function addImportedProduct(result) {
    const productName = cleanProductName(result.productName);
    if (typeof isDuplicateProduct === "function" && isDuplicateProduct(productName, result.price, result.sourceUrl)) {
      return false;
    }
    const fallbackCategory = activeCategory === "전체" ? data.categories[0] || "" : activeCategory;
    const category = classifyProductName(
      productName,
      typeof categoryForProductName === "function"
        ? categoryForProductName(productName, fallbackCategory)
        : fallbackCategory,
    );
    const sale = Number(result.price || 0);
    const cost = calcCost(sale, category);
    const offer = calcOffer(cost, sale, category);
    const images = (result.imageUrls || []).slice(0, 5);

    data.products.push({
      id: Date.now(),
      updatedAt: Date.now(),
      name: productName,
      sale,
      cost,
      offer,
      images,
      remoteImages: images.slice(),
      current: 0,
      qty: 1,
      selected: false,
      source: result.source === "musinsa" ? "무신사" : "스타벅스 공식",
      sourceUrl: result.sourceUrl,
      downloadFolder: result.folder,
      category,
      tags: activeTag === "전체" ? [] : [activeTag],
    });
    autosave();
    render();
    return true;
  }

  function install() {
    const button = document.getElementById("import");
    const input = document.querySelector(".import input");
    if (!button || !input || button.dataset.onlineImportHook === "1") return;

    button.dataset.onlineImportHook = "1";
    button.addEventListener("click", async (event) => {
      const url = input.value.trim();
      if (!validOnlineLink(url)) return;

      event.preventDefault();
      event.stopImmediatePropagation();

      const oldText = button.textContent;
      button.disabled = true;
      button.textContent = "온라인 추출 중…";
      try {
        const result = await extractOnline(url);
        const added = addImportedProduct(result);
        if (added) {
          input.value = "";
          toastSafe(`상품을 추가했습니다 · 이미지 ${result.imageUrls.length}장`);
        } else {
          toastSafe("이미 등록된 상품입니다");
        }
      } catch (error) {
        console.error("[catalog-online-import]", error);
        toastSafe(error?.message || "상품을 가져오지 못했습니다");
      } finally {
        button.disabled = false;
        button.textContent = oldText;
      }
    }, true);
  }

  install();
})();
