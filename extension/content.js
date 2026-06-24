/*
 * Rezept Pur – Safari Web Extension (Content Script)
 * --------------------------------------------------
 * Erkennt Rezepte über schema.org/Recipe (JSON-LD) und zeigt auf Klick eine
 * aufgeräumte Ansicht: nur Bild, Zutaten und Zubereitung – ohne Werbung,
 * Cookie-Banner und endlose Blog-Geschichten.
 *
 * Extras: Zutaten abhaken · Portionen hoch-/runterrechnen · Kopieren · Drucken.
 */
(() => {
  "use strict";

  const api = globalThis.browser ?? globalThis.chrome;
  const HOST_ID = "rezeptpur-host";
  const PRINT_ID = "rezeptpur-print";

  // Mehrfach-Injektion vermeiden (z. B. bei wiederholter Skript-Auswertung).
  if (window.__rezeptpurLoaded) return;
  window.__rezeptpurLoaded = true;

  // ───────────────────────── Hilfsfunktionen ─────────────────────────

  const UNICODE_FRAC = {
    "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75,
    "⅕": 0.2, "⅖": 0.4, "⅗": 0.6, "⅘": 0.8, "⅙": 1 / 6, "⅚": 5 / 6,
    "⅐": 1 / 7, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875,
    "⅑": 1 / 9, "⅒": 0.1,
  };
  const UNI_CLASS = "½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒";

  const toArray = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
  const firstOf = (v) => (Array.isArray(v) ? v[0] : v);
  const normType = (t) => toArray(t).filter(Boolean).map(String);

  // Entfernt HTML-Tags und dekodiert Entitäten, ergibt eine saubere Zeile.
  function stripHtml(str) {
    if (str == null) return "";
    if (typeof str !== "string") str = String(str);
    if (!/[<&]/.test(str)) return str.replace(/\s+/g, " ").trim();
    try {
      const doc = new DOMParser().parseFromString(str, "text/html");
      return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
    } catch {
      return str.replace(/\s+/g, " ").trim();
    }
  }

  // Wie stripHtml, behält aber Absatz-/Listengrenzen als Zeilenumbrüche.
  function stripHtmlKeepBreaks(str) {
    if (typeof str !== "string") return String(str || "");
    const s = str
      .replace(/<\s*br\s*\/?>/gi, "\n")
      .replace(/<\/(p|li|h[1-6]|div|tr)\s*>/gi, "\n");
    try {
      const doc = new DOMParser().parseFromString(s, "text/html");
      return (doc.body.textContent || "")
        .replace(/[ \t ]+/g, " ")
        .replace(/ *\n */g, "\n")
        .replace(/\n{2,}/g, "\n")
        .trim();
    } catch {
      return s;
    }
  }

  const getName = (a) => {
    if (!a) return "";
    if (typeof a === "string") return stripHtml(a);
    if (Array.isArray(a)) return a.map(getName).filter(Boolean).join(", ");
    if (typeof a === "object") return stripHtml(a.name || "");
    return "";
  };

  function normalizeImage(img) {
    if (!img) return null;
    if (typeof img === "string") return img;
    if (Array.isArray(img)) {
      for (const x of img) { const u = normalizeImage(x); if (u) return u; }
      return null;
    }
    if (typeof img === "object") return img.url || img.contentUrl || img["@id"] || null;
    return null;
  }

  function parseYield(y) {
    if (y == null) return null;
    if (Array.isArray(y)) { for (const e of y) { const v = parseYield(e); if (v) return v; } return null; }
    const m = String(y).match(/\d+/);
    return m ? parseInt(m[0], 10) : null;
  }

  function formatDuration(iso) {
    if (!iso || typeof iso !== "string") return null;
    const m = iso.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/);
    if (!m) return null;
    const total = (+(m[1] || 0)) * 1440 + (+(m[2] || 0)) * 60 + (+(m[3] || 0));
    if (!total) return null;
    const hh = Math.floor(total / 60), mm = total % 60;
    const parts = [];
    if (hh) parts.push(hh + " Std");
    if (mm) parts.push(mm + " Min");
    return parts.join(" ");
  }

  // ─────────────────────── Mengen-Skalierung ───────────────────────

  // Liest ab Position i eine Zahl (Ganzzahl, Dezimal, Bruch, gemischt, Unicode).
  function readValue(s, i) {
    const rest = s.slice(i);
    const num = /^\d+(?:[.,]\d+)?/.exec(rest);
    if (num) {
      let value = parseFloat(num[0].replace(",", "."));
      let j = i + num[0].length;
      const tail = s.slice(j);
      const slash = /^\s*\/\s*(\d+)/.exec(tail);              // "1/2"
      const mixFrac = /^\s+(\d+)\s*\/\s*(\d+)/.exec(tail);    // "1 1/2"
      const mixUni = new RegExp("^\\s+([" + UNI_CLASS + "])").exec(tail); // "1 ½"
      if (slash) {
        const den = parseFloat(slash[1]);
        if (den) value = value / den;
        j += slash[0].length;
      } else if (mixFrac) {
        const den = parseFloat(mixFrac[2]);
        if (den) value += parseFloat(mixFrac[1]) / den;
        j += mixFrac[0].length;
      } else if (mixUni) {
        value += UNICODE_FRAC[mixUni[1]];
        j += mixUni[0].length;
      }
      return { value, end: j };
    }
    const ch = s[i];
    if (ch && ch in UNICODE_FRAC) return { value: UNICODE_FRAC[ch], end: i + 1 };
    return null;
  }

  function formatNumber(n) {
    if (!isFinite(n)) return "";
    const r = Math.round(n * 1000) / 1000;
    if (Math.abs(r - Math.round(r)) < 0.02) return String(Math.round(r));
    const intpart = Math.floor(r), frac = r - intpart;
    const fracs = [[0.25, "¼"], [1 / 3, "⅓"], [0.5, "½"], [2 / 3, "⅔"], [0.75, "¾"],
      [0.125, "⅛"], [0.375, "⅜"], [0.625, "⅝"], [0.875, "⅞"]];
    for (const [v, g] of fracs) {
      if (Math.abs(frac - v) < 0.04) return (intpart ? intpart + " " : "") + g;
    }
    return r.toFixed(2).replace(/0+$/, "").replace(/[.,]$/, "").replace(".", ",");
  }

  // Multipliziert die führende Menge einer Zutatenzeile mit factor (inkl. Bereich "2-3").
  function scaleIngredient(text, factor) {
    if (!factor || factor === 1) return text;
    const lead = /^(\s*)/.exec(text)[1].length;
    const first = readValue(text, lead);
    if (!first) return text; // keine Menge erkennbar → unverändert lassen
    let end = first.end;
    let result = formatNumber(first.value * factor);
    const sep = /^\s*[-–—]\s*/.exec(text.slice(end)); // Bereichsangabe
    if (sep) {
      const second = readValue(text, end + sep[0].length);
      if (second) {
        result += "–" + formatNumber(second.value * factor);
        end = second.end;
      }
    }
    return text.slice(0, lead) + result + text.slice(end);
  }

  // ─────────────────────── Rezept-Erkennung ───────────────────────

  function* iterNodes(data) {
    if (Array.isArray(data)) { for (const x of data) yield* iterNodes(x); return; }
    if (data && typeof data === "object") {
      yield data;
      if (Array.isArray(data["@graph"])) for (const x of data["@graph"]) yield* iterNodes(x);
    }
  }

  const isRecipeNode = (n) =>
    n && typeof n === "object" && normType(n["@type"]).some((t) => /recipe$/i.test(t));

  const hasIngredients = (n) => n && (n.recipeIngredient || n.ingredients);

  function parseInstructions(ins) {
    const out = [];
    if (!ins) return out;
    if (typeof ins === "string") {
      stripHtmlKeepBreaks(ins).split(/\n+/).map((s) => s.trim()).filter(Boolean)
        .forEach((t) => out.push({ type: "step", text: t }));
      return out;
    }
    for (const el of toArray(ins)) {
      if (typeof el === "string") {
        const t = stripHtml(el);
        if (t) out.push({ type: "step", text: t });
        continue;
      }
      if (el && typeof el === "object") {
        if (normType(el["@type"]).includes("HowToSection")) {
          const title = stripHtml(el.name || "");
          if (title) out.push({ type: "section", text: title });
          for (const it of toArray(el.itemListElement)) {
            const t = stripHtml(firstOf((it && (it.text || it.name)) || ""));
            if (t) out.push({ type: "step", text: t });
          }
        } else {
          const t = stripHtml(firstOf(el.text || el.name || ""));
          if (t) out.push({ type: "step", text: t });
        }
      }
    }
    return out;
  }

  function extractRecipe(node) {
    const ingredients = toArray(node.recipeIngredient ?? node.ingredients).map(stripHtml).filter(Boolean);
    const steps = parseInstructions(node.recipeInstructions);
    if (!ingredients.length && !steps.length) return null;
    return {
      name: stripHtml(firstOf(node.name)) || document.title || "Rezept",
      description: stripHtml(firstOf(node.description)),
      image: normalizeImage(node.image),
      ingredients,
      steps,
      servings: parseYield(node.recipeYield),
      times: {
        prep: formatDuration(firstOf(node.prepTime)),
        cook: formatDuration(firstOf(node.cookTime)),
        total: formatDuration(firstOf(node.totalTime)),
      },
      author: getName(node.author),
    };
  }

  function collectRecipe() {
    const candidates = [];
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      let data;
      const raw = (s.textContent || "").trim();
      if (!raw) continue;
      try {
        data = JSON.parse(raw);
      } catch {
        try {
          data = JSON.parse(raw.replace(/^\s*<!--/, "").replace(/-->\s*$/, "").trim());
        } catch { continue; }
      }
      for (const node of iterNodes(data)) if (isRecipeNode(node)) candidates.push(node);
    }
    // Knoten mit echter Zutatenliste bevorzugen.
    candidates.sort((a, b) => (hasIngredients(b) ? 1 : 0) - (hasIngredients(a) ? 1 : 0));
    for (const c of candidates) { const r = extractRecipe(c); if (r) return r; }
    return null;
  }

  // ─────────────────────────── Zustand ───────────────────────────

  let shadow = null, host = null, overlayEl = null;
  let recipe = null, baseServings = null, currentServings = null;
  const checked = new Set();
  let lastUrl = location.href;
  let toastTimer = null;

  // ──────────────────────── DOM-Helfer ────────────────────────

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    if (attrs) for (const k in attrs) {
      const v = attrs[k];
      if (v == null) continue;
      if (k === "class") n.className = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const kid of kids) {
      if (kid == null) continue;
      n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }

  function ensureHost() {
    if (host) return;
    host = document.createElement("div");
    host.id = HOST_ID;
    host.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;";
    (document.body || document.documentElement).appendChild(host);
    shadow = host.attachShadow({ mode: "open" });
    shadow.appendChild(el("style", { html: CSS }));
  }

  // ──────────────────────── Floating-Button ────────────────────────

  function showButton() {
    ensureHost();
    if (shadow.querySelector(".rp-fab")) return;
    const b = el("button", { class: "rp-fab", title: "Nur das Rezept anzeigen", onclick: openOverlay });
    b.append(el("span", { class: "rp-fab-ic" }, "🍳"), el("span", null, "Nur das Rezept"));
    shadow.appendChild(b);
  }

  function removeButton() {
    const fab = shadow && shadow.querySelector(".rp-fab");
    if (fab) fab.remove();
  }

  // ──────────────────────── Toast ────────────────────────

  function toast(msg) {
    ensureHost();
    let t = shadow.querySelector(".rp-toast");
    if (!t) { t = el("div", { class: "rp-toast" }); shadow.appendChild(t); }
    t.textContent = msg;
    t.classList.add("rp-toast-show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("rp-toast-show"), 2200);
  }

  // ──────────────────────── Overlay ────────────────────────

  const scaleFactor = () =>
    baseServings && currentServings ? currentServings / baseServings : 1;

  function currentIngredients() {
    const f = scaleFactor();
    return recipe.ingredients.map((t) => scaleIngredient(t, f));
  }

  function renderIngredients(wrap) {
    wrap.textContent = "";
    currentIngredients().forEach((ing, idx) => {
      const id = "rp-ing-" + idx;
      const li = el("li", { class: "rp-ing" + (checked.has(idx) ? " rp-checked" : "") });
      const cb = el("input", { type: "checkbox", id });
      cb.checked = checked.has(idx);
      cb.addEventListener("change", () => {
        if (cb.checked) checked.add(idx); else checked.delete(idx);
        li.classList.toggle("rp-checked", cb.checked);
      });
      li.append(cb, el("label", { for: id }, ing));
      wrap.append(li);
    });
  }

  function onKey(e) { if (e.key === "Escape") closeOverlay(); }

  function buildOverlay() {
    const ingWrap = el("ul", { class: "rp-ings" });

    const back = el("div", { class: "rp-backdrop", onclick: (e) => { if (e.target === back) closeOverlay(); } });

    // Kopfleiste
    const bar = el("div", { class: "rp-bar" },
      el("span", { class: "rp-brand" }, "🍳 Rezept Pur"),
      el("span", { class: "rp-spacer" }),
      el("button", { class: "rp-act", onclick: doCopy }, "Kopieren"),
      el("button", { class: "rp-act", onclick: doPrint }, "Drucken"),
      el("button", { class: "rp-icon-btn", title: "Schließen (Original anzeigen)", onclick: closeOverlay }, "✕")
    );

    const content = el("div", { class: "rp-content" });
    content.append(el("h1", { class: "rp-title" }, recipe.name));

    // Zeiten
    const metaBits = [];
    if (recipe.times.prep) metaBits.push(["Vorbereitung", recipe.times.prep]);
    if (recipe.times.cook) metaBits.push(["Kochen", recipe.times.cook]);
    if (recipe.times.total) metaBits.push(["Gesamt", recipe.times.total]);
    if (metaBits.length) {
      const meta = el("div", { class: "rp-meta" });
      metaBits.forEach(([k, v]) =>
        meta.append(el("span", { class: "rp-meta-item" }, el("b", null, v), " " + k)));
      content.append(meta);
    }

    // Bild
    if (recipe.image) {
      const img = el("img", { class: "rp-img", src: recipe.image, alt: recipe.name, loading: "lazy" });
      img.addEventListener("error", () => img.remove());
      content.append(img);
    }

    // Beschreibung
    if (recipe.description) content.append(el("p", { class: "rp-desc" }, recipe.description));

    // Zutaten-Überschrift + Portionsrechner
    const ingHead = el("div", { class: "rp-head" }, el("h2", null, "Zutaten"));
    if (baseServings) {
      const valSpan = el("b", { class: "rp-serv-val" }, String(currentServings));
      const update = (delta) => {
        currentServings = Math.max(1, currentServings + delta);
        valSpan.textContent = String(currentServings);
        renderIngredients(ingWrap);
      };
      ingHead.append(el("div", { class: "rp-stepper" },
        el("button", { class: "rp-step", title: "Weniger Portionen", onclick: () => update(-1) }, "−"),
        valSpan,
        el("span", { class: "rp-serv-lbl" }, "Port."),
        el("button", { class: "rp-step", title: "Mehr Portionen", onclick: () => update(1) }, "+")
      ));
    }
    content.append(ingHead, ingWrap);
    renderIngredients(ingWrap);

    // Zubereitung
    content.append(el("div", { class: "rp-head" }, el("h2", null, "Zubereitung")));
    const steps = el("div", { class: "rp-steps" });
    let n = 0;
    recipe.steps.forEach((s) => {
      if (s.type === "section") {
        steps.append(el("div", { class: "rp-section" }, s.text));
      } else {
        n++;
        steps.append(el("div", { class: "rp-step-item" },
          el("span", { class: "rp-num" }, String(n)),
          el("div", { class: "rp-step-text" }, s.text)));
      }
    });
    content.append(steps);

    back.append(el("div", { class: "rp-panel" }, bar, content));
    return back;
  }

  function openOverlay() {
    ensureHost();
    if (!recipe) { toast("Auf dieser Seite wurde kein Rezept erkannt."); return; }
    if (overlayEl) {
      overlayEl.classList.add("rp-open");
    } else {
      baseServings = recipe.servings;
      currentServings = baseServings;
      overlayEl = buildOverlay();
      shadow.appendChild(overlayEl);
      requestAnimationFrame(() => overlayEl.classList.add("rp-open"));
    }
    document.documentElement.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
  }

  function closeOverlay() {
    if (overlayEl) overlayEl.classList.remove("rp-open");
    document.documentElement.style.overflow = "";
    window.removeEventListener("keydown", onKey);
  }

  // ──────────────────────── Kopieren ────────────────────────

  function buildCopyText() {
    const lines = [recipe.name];
    if (baseServings && currentServings)
      lines.push("Für " + currentServings + " " + (currentServings === 1 ? "Portion" : "Portionen"));
    lines.push("", "Zutaten:");
    currentIngredients().forEach((i) => lines.push("• " + i));
    lines.push("", "Zubereitung:");
    let n = 0;
    recipe.steps.forEach((s) => {
      if (s.type === "section") lines.push("", s.text + ":");
      else lines.push(++n + ". " + s.text);
    });
    return lines.join("\n");
  }

  function doCopy() {
    const text = buildCopyText();
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text)
          .then(() => toast("In die Zwischenablage kopiert."))
          .catch(() => toast("Kopieren nicht möglich."));
        return;
      }
    } catch {}
    toast("Kopieren nicht möglich.");
  }

  // ──────────────────────── Drucken ────────────────────────

  function esc(s) {
    return String(s).replace(/[&<>"]/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }

  function buildPrintHTML() {
    let h = '<div style="font-family:-apple-system,Helvetica,Arial,sans-serif;color:#111;max-width:680px;margin:0 auto;padding:24px;line-height:1.55;">';
    h += '<h1 style="font-size:24px;margin:0 0 8px;">' + esc(recipe.name) + "</h1>";
    const meta = [];
    if (baseServings && currentServings)
      meta.push(currentServings + " " + (currentServings === 1 ? "Portion" : "Portionen"));
    if (recipe.times.total) meta.push("Gesamt: " + recipe.times.total);
    if (meta.length)
      h += '<p style="color:#666;margin:0 0 16px;font-size:14px;">' + esc(meta.join("   ·   ")) + "</p>";
    h += '<h2 style="font-size:16px;border-bottom:1px solid #ddd;padding-bottom:4px;">Zutaten</h2><ul style="padding-left:18px;">';
    currentIngredients().forEach((i) => (h += "<li>" + esc(i) + "</li>"));
    h += "</ul>";
    h += '<h2 style="font-size:16px;border-bottom:1px solid #ddd;padding-bottom:4px;margin-top:20px;">Zubereitung</h2><ol style="padding-left:18px;">';
    recipe.steps.forEach((s) => {
      if (s.type === "section")
        h += '</ol><h3 style="font-size:14px;margin:12px 0 4px;">' + esc(s.text) + '</h3><ol style="padding-left:18px;">';
      else h += '<li style="margin-bottom:6px;">' + esc(s.text) + "</li>";
    });
    h += "</ol></div>";
    return h;
  }

  function doPrint() {
    document.getElementById(PRINT_ID)?.remove();
    document.getElementById(PRINT_ID + "-style")?.remove();

    const style = document.createElement("style");
    style.id = PRINT_ID + "-style";
    style.textContent =
      "@media print{body>*:not(#" + PRINT_ID + "){display:none !important;}" +
      "#" + HOST_ID + "{display:none !important;}" +
      "#" + PRINT_ID + "{display:block !important;}" +
      "html,body{background:#fff !important;margin:0 !important;}}" +
      "#" + PRINT_ID + "{display:none;}";
    (document.head || document.documentElement).appendChild(style);

    const c = el("div", { id: PRINT_ID, html: buildPrintHTML() });
    (document.body || document.documentElement).appendChild(c);

    const cleanup = () => { c.remove(); style.remove(); window.removeEventListener("afterprint", cleanup); };
    window.addEventListener("afterprint", cleanup);
    setTimeout(() => window.print(), 80);
  }

  // ──────────────────────── Ablaufsteuerung ────────────────────────

  function onRecipeFound() {
    showButton();
    try {
      const p = api && api.storage && api.storage.local && api.storage.local.get({ autoOpen: false });
      if (p && typeof p.then === "function")
        p.then((s) => { if (s && s.autoOpen) openOverlay(); }).catch(() => {});
    } catch {}
  }

  function watchForRecipe() {
    let tries = 0;
    const obs = new MutationObserver(() => {
      const r = collectRecipe();
      if (r) { recipe = r; obs.disconnect(); clearInterval(iv); onRecipeFound(); }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
    const iv = setInterval(() => { if (++tries > 20) { obs.disconnect(); clearInterval(iv); } }, 500); // ~10 s
  }

  function watchSpaNavigation() {
    setInterval(() => {
      if (location.href === lastUrl) return;
      lastUrl = location.href;
      recipe = null;
      checked.clear();
      if (overlayEl) { overlayEl.remove(); overlayEl = null; closeOverlay(); }
      removeButton();
      setTimeout(() => {
        recipe = collectRecipe();
        if (recipe) onRecipeFound(); else watchForRecipe();
      }, 800);
    }, 1000);
  }

  // Nachrichten aus dem Popup ("Auf dieser Seite öffnen").
  try {
    api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.type === "rezeptpur-open") {
        if (recipe) { openOverlay(); sendResponse({ ok: true }); }
        else { sendResponse({ ok: false }); }
      }
      return true;
    });
  } catch {}

  function init() {
    try {
      recipe = collectRecipe();
      if (recipe) onRecipeFound(); else watchForRecipe();
      watchSpaNavigation();
    } catch (e) {
      // Niemals einen Fehler auf die Seite werfen.
      console.debug("[Rezept Pur]", e);
    }
  }

  // ──────────────────────────── CSS ────────────────────────────

  const CSS = `
  :host { all: initial; }
  * { box-sizing: border-box; }

  .rp-fab {
    position: fixed; right: 18px; bottom: 18px;
    display: flex; align-items: center; gap: 8px;
    font: 600 14px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    color: #fff; background: #ee6c4d; border: none; border-radius: 999px;
    padding: 12px 16px; cursor: pointer; box-shadow: 0 6px 20px rgba(0,0,0,.25);
    transition: transform .15s ease, box-shadow .15s ease;
  }
  .rp-fab:hover { transform: translateY(-2px); box-shadow: 0 10px 26px rgba(0,0,0,.3); }
  .rp-fab-ic { font-size: 17px; }

  .rp-backdrop {
    position: fixed; inset: 0; background: rgba(20,16,12,.55);
    -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px);
    display: flex; justify-content: center; align-items: flex-start;
    padding: 24px 16px; overflow: auto; opacity: 0; transition: opacity .2s ease;
    font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
  }
  .rp-backdrop.rp-open { opacity: 1; }

  .rp-panel {
    background: #fffdf9; color: #23201c; width: 100%; max-width: 720px;
    border-radius: 18px; box-shadow: 0 20px 60px rgba(0,0,0,.35);
    overflow: hidden; margin: auto;
  }
  .rp-bar {
    display: flex; align-items: center; gap: 8px; padding: 12px 14px;
    position: sticky; top: 0; background: rgba(255,253,249,.92);
    -webkit-backdrop-filter: blur(8px); backdrop-filter: blur(8px);
    border-bottom: 1px solid rgba(0,0,0,.07); z-index: 2;
  }
  .rp-brand { font-weight: 700; font-size: 15px; }
  .rp-spacer { flex: 1; }
  .rp-act {
    font: 600 13px/1 inherit; color: #ee6c4d; background: rgba(238,108,77,.1);
    border: none; border-radius: 9px; padding: 8px 12px; cursor: pointer;
  }
  .rp-act:hover { background: rgba(238,108,77,.18); }
  .rp-icon-btn {
    font-size: 15px; line-height: 1; color: #666; background: rgba(0,0,0,.05);
    border: none; border-radius: 9px; width: 34px; height: 34px; cursor: pointer;
  }
  .rp-icon-btn:hover { background: rgba(0,0,0,.1); }

  .rp-content { padding: 18px 22px 30px; }
  .rp-title { font-size: 26px; line-height: 1.2; margin: 6px 0 12px; font-weight: 800; }
  .rp-meta { display: flex; flex-wrap: wrap; gap: 8px 14px; margin-bottom: 14px; color: #7a736b; font-size: 13px; }
  .rp-meta-item b { color: #23201c; font-weight: 700; }
  .rp-img { width: 100%; max-height: 360px; object-fit: cover; border-radius: 14px; margin: 4px 0 16px; display: block; }
  .rp-desc { color: #5f574e; font-size: 15px; margin: 0 0 18px; }

  .rp-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 18px 0 10px; }
  .rp-head h2 { font-size: 18px; margin: 0; font-weight: 800; }
  .rp-stepper { display: flex; align-items: center; gap: 8px; background: rgba(0,0,0,.05); border-radius: 999px; padding: 3px 6px; }
  .rp-step { width: 30px; height: 30px; border: none; border-radius: 50%; background: #fff; cursor: pointer; font-size: 18px; line-height: 1; color: #23201c; box-shadow: 0 1px 2px rgba(0,0,0,.12); }
  .rp-step:hover { background: #ee6c4d; color: #fff; }
  .rp-serv-val { min-width: 18px; text-align: center; font-weight: 700; }
  .rp-serv-lbl { font-size: 12px; color: #7a736b; }

  .rp-ings { list-style: none; margin: 0; padding: 0; }
  .rp-ing { display: flex; align-items: flex-start; gap: 10px; padding: 9px 6px; border-bottom: 1px solid rgba(0,0,0,.06); }
  .rp-ing input { width: 20px; height: 20px; margin-top: 1px; accent-color: #ee6c4d; flex: none; cursor: pointer; }
  .rp-ing label { cursor: pointer; flex: 1; }
  .rp-checked label { text-decoration: line-through; color: #aaa; }

  .rp-steps { margin-top: 6px; }
  .rp-step-item { display: flex; gap: 12px; padding: 9px 0; align-items: flex-start; }
  .rp-num { flex: none; width: 26px; height: 26px; border-radius: 50%; background: #ee6c4d; color: #fff; font-size: 13px; font-weight: 700; display: flex; align-items: center; justify-content: center; margin-top: 1px; }
  .rp-step-text { flex: 1; }
  .rp-section { font-weight: 800; font-size: 15px; margin: 16px 0 4px; }

  .rp-toast {
    position: fixed; left: 50%; bottom: 26px; transform: translate(-50%, 20px);
    background: #23201c; color: #fff; padding: 11px 18px; border-radius: 12px;
    font: 600 14px/1 -apple-system, sans-serif; box-shadow: 0 8px 30px rgba(0,0,0,.35);
    opacity: 0; pointer-events: none; transition: opacity .2s, transform .2s; z-index: 2147483647;
  }
  .rp-toast-show { opacity: 1; transform: translate(-50%, 0); }

  @media (prefers-color-scheme: dark) {
    .rp-panel { background: #211e1b; color: #ece7e0; }
    .rp-bar { background: rgba(33,30,27,.92); border-bottom-color: rgba(255,255,255,.08); }
    .rp-icon-btn { color: #bbb; background: rgba(255,255,255,.08); }
    .rp-icon-btn:hover { background: rgba(255,255,255,.15); }
    .rp-meta-item b { color: #ece7e0; }
    .rp-title { color: #fff; }
    .rp-desc { color: #b3aaa0; }
    .rp-step { background: #3a352f; color: #ece7e0; }
    .rp-stepper { background: rgba(255,255,255,.08); }
    .rp-ing { border-bottom-color: rgba(255,255,255,.08); }
  }
  @media (max-width: 520px) {
    .rp-title { font-size: 22px; }
    .rp-content { padding: 16px 16px 26px; }
  }`;

  init();
})();
