// Wiki Inspi: right-click capture. Fetches the image BYTES itself, posts them to the local receiver.
const DEFAULT_PORT = 18765;
const MAX_BYTES = 25 * 1024 * 1024;
const MENU_ID = "wiki-inspi-send";
const PAGE_MENU_ID = "wiki-inspi-capture-page";

const IMG_TAB = "wi-img-tab", PAGE_TAB = "wi-page-tab", NEW_TAB = "__new__";
// Cosmos blocks the image context menu: these entries (Cosmos pages only) save the element's own image.
const COS_ID = "wi-cosmos", COS_TAB = "wi-cosmos-tab";
const COSMOS_PAGES = ["https://www.cosmos.so/*", "https://cosmos.so/*"];
let menuTabs = [];

// Menus: the two plain entries, then "… dans un tableau" with one item per tableau + "Nouveau tableau…".
function buildMenus(tabs) {
  menuTabs = tabs.slice(0, 40);
  chrome.contextMenus.removeAll(() => {
    const mk = (o) => chrome.contextMenus.create(o, () => void chrome.runtime.lastError);
    mk({ id: MENU_ID, title: "Enregistrer cette image", contexts: ["image"] });
    mk({ id: IMG_TAB, title: "Enregistrer cette image dans un tableau", contexts: ["image"] });
    mk({ id: PAGE_MENU_ID, title: "Capture d'écran de la page", contexts: ["all"] });
    mk({ id: PAGE_TAB, title: "Capture d'écran dans un tableau", contexts: ["all"] });
    mk({ id: COS_ID, title: "Enregistrer l'image Cosmos", contexts: ["all"], documentUrlPatterns: COSMOS_PAGES });
    mk({ id: COS_TAB, title: "Enregistrer l'image Cosmos dans un tableau", contexts: ["all"], documentUrlPatterns: COSMOS_PAGES });
    for (const parent of [IMG_TAB, PAGE_TAB, COS_TAB]) {
      const ctx = parent === IMG_TAB ? ["image"] : ["all"];
      const more = parent === COS_TAB ? { documentUrlPatterns: COSMOS_PAGES } : {};
      menuTabs.forEach((t, k) => mk({ id: `${parent}::${k}`, parentId: parent, title: t, contexts: ctx, ...more }));
      if (menuTabs.length) mk({ id: `${parent}::sep`, parentId: parent, type: "separator", contexts: ctx, ...more });
      mk({ id: `${parent}::${NEW_TAB}`, parentId: parent, title: "Nouveau tableau…", contexts: ctx, ...more });
    }
  });
}

let lastRefresh = 0;
async function refreshTabs(force = false) {
  if (!force && Date.now() - lastRefresh < 10000) return;
  lastRefresh = Date.now();
  const stored = (await chrome.storage.local.get(["tabs"])).tabs || [];
  let tabs = stored;
  try {
    const { token, port } = await getConfig();
    if (token) {
      const r = await fetch(`http://127.0.0.1:${port}/tableaux`, { method: "POST", headers: { Authorization: "Bearer " + token } });
      const js = await r.json();
      if (r.ok && js.ok && Array.isArray(js.tableaux)) tabs = js.tableaux.map(String);
    }
  } catch (e) { /* receiver down: keep the last known list */ }
  if (JSON.stringify(tabs) !== JSON.stringify(menuTabs)) { await chrome.storage.local.set({ tabs }); buildMenus(tabs); }
}

chrome.runtime.onInstalled.addListener(async () => { buildMenus((await chrome.storage.local.get(["tabs"])).tabs || []); refreshTabs(true); });
chrome.runtime.onStartup.addListener(async () => { buildMenus((await chrome.storage.local.get(["tabs"])).tabs || []); refreshTabs(true); });
chrome.tabs.onActivated.addListener(() => { refreshTabs(); });
chrome.tabs.onUpdated.addListener((_id, info) => { if (info.status === "complete") refreshTabs(); });
chrome.windows.onFocusChanged.addListener(() => { refreshTabs(); });

// Ask for a new tableau name inside the page (the service worker has no UI of its own).
function askName() { const v = prompt("Nom du nouveau tableau Wiki Inspi"); return v ? String(v).trim().slice(0, 60) : ""; }
async function chooseTab(itemId, tab) {
  const key = String(itemId).split("::")[1];
  if (key === NEW_TAB) {
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: askName });
      return r && r.result ? [r.result] : null;
    } catch (e) { throw new Error("impossible de demander un nom sur cette page : crée le tableau dans la galerie"); }
  }
  if (!menuTabs.length) menuTabs = (await chrome.storage.local.get(["tabs"])).tabs || []; // worker was asleep
  const name = menuTabs[Number(key)];
  if (name) chrome.storage.local.set({ lastTab: name }); // the Cosmos shortcut reuses it
  return name ? [name] : null;
}

function notify(ok, message) {
  chrome.notifications.create({
    type: "basic", iconUrl: "icon128.png",
    title: ok ? "Wiki Inspi" : "Wiki Inspi : échec",
    message: String(message).slice(0, 300),
  });
}

async function getConfig() {
  const c = await chrome.storage.local.get(["token", "port"]);
  return { token: c.token || "", port: c.port || DEFAULT_PORT };
}

// ---- runs IN the page (serialised by executeScript: must be self-contained)
async function pageFetchBytes(srcUrl, maxBytes) {
  try {
    const r = await fetch(srcUrl, { credentials: "include" });
    if (!r.ok) return { error: "page fetch HTTP " + r.status };
    const blob = await r.blob();
    if (blob.size > maxBytes) return { error: "image too large (" + blob.size + " bytes)" };
    const dataUrl = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });
    return { dataUrl };
  } catch (e) { return { error: String(e) }; }
}

function pageMetadata() {
  const meta = (sel) => (document.querySelector(sel) || {}).content || "";
  const host0 = location.hostname;
  let author = "";
  if (/(^|\.)pinterest\.[a-z.]+$/i.test(host0)) { // pin creator first: ld+json / meta author is the generic "Pinterest" or the board owner
    const c = document.querySelector('[data-test-id="creator-profile-name"]');
    if (c) author = c.textContent.replace(/\s+/g, " ").trim();
  }
  author = author || meta('meta[name="author"]') || meta('meta[property="article:author"]');
  const siteName = meta('meta[property="og:site_name"]');
  const nameOf = (v) => !v ? "" : Array.isArray(v) ? nameOf(v[0]) : typeof v === "string" ? v : (v.name || "");
  const walk = (o) => {
    if (!o || typeof o !== "object") return "";
    if (Array.isArray(o)) { for (const x of o) { const r = walk(x); if (r) return r; } return ""; }
    const a = nameOf(o.creator) || nameOf(o.author);
    if (a) return a;
    return walk(o["@graph"]);
  };
  if (!author) {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { const a = walk(JSON.parse(s.textContent)); if (a) { author = a; break; } } catch (e) {}
    }
  }
  const host = location.hostname;
  if (/(^|\.)pinterest\.[a-z.]+$/i.test(host) && /^pinterest$/i.test(author.trim())) author = "";
  if (!author && /(^|\.)behance\.net$/.test(host)) {
    author = meta('meta[property="og:title"]').split(" by ").pop() || "";
    const owner = document.querySelector('a[href*="behance.net/"][class*="Owner"], .Project-owners a, [class*="ProjectInfo-owner"] a');
    if (owner) author = owner.textContent.trim() || author;
  }
  if (!author && /(^|\.)are\.na$/.test(host)) {
    const u = document.querySelector('a[href^="/"][class*="user" i], [class*="Attribution"] a, [data-testid*="user" i]');
    if (u) author = u.textContent.trim();
    if (!author) { // block owner: a top-level /<slug> profile link in the page body (not nav/header/footer, not a site section)
      const reserved = /^\/(login|sign_up|signup|explore|about|pricing|tools|blog|terms|privacy|help|search|settings|notifications|feed|new|api|channels?|blocks?|ai|guide|premium|jobs|press|careers|support|contact|home)$/i;
      for (const a of document.querySelectorAll('a[href^="/"]')) {
        const h = (a.getAttribute("href") || "").split(/[?#]/)[0];
        if (!/^\/[a-z0-9][a-z0-9_.-]*$/i.test(h) || reserved.test(h) || a.closest("header,nav,footer")) continue;
        const t = a.textContent.replace(/\s+/g, " ").trim();
        if (t && t.length <= 80) { author = t; break; }
      }
    }
  }
  if (!author && /(^|\.)wikimedia\.org$/.test(host)) { // file info table: Author / Artist / Creator row
    const label = [...document.querySelectorAll("#fileinfotable td, #fileinfotable th, td.fileinfo-paramfield")].find((c) => /^(author|artist|creator|auteur|artiste)\b/i.test(c.textContent.trim()) && c.textContent.trim().length < 30);
    const cell = label && label.nextElementSibling;
    if (cell) {
      const best = cell.querySelector("#creator bdi, .fn bdi, bdi, .fn a, a:not(.new)");
      let t = best ? best.textContent : "";
      if (!t.trim()) { const c = cell.cloneNode(true); c.querySelectorAll("style,script,table table").forEach((e) => e.remove()); t = c.textContent; }
      author = t.replace(/\s+/g, " ").trim().slice(0, 120);
    }
  }
  return { author: author.slice(0, 200), site_name: siteName.slice(0, 200), page_title: document.title || "" };
}

function pinUrlOf(pageUrl) {
  try {
    const u = new URL(pageUrl);
    if (/(^|\.)pinterest\.[a-z.]+$/i.test(u.hostname) && /^\/pin\/\d+/.test(u.pathname)) return u.origin + u.pathname;
  } catch (e) {}
  return "";
}

async function dataUrlToBlob(dataUrl) { return (await fetch(dataUrl)).blob(); }

async function getBytes(info, tab) {
  const frameIds = info.frameId !== undefined ? [info.frameId] : [0];
  // 1) in the page: same origin / blob: / data: / CORS-enabled, with the page's cookies
  try {
    const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds }, func: pageFetchBytes, args: [info.srcUrl, MAX_BYTES] });
    if (res && res.result && res.result.dataUrl) return await dataUrlToBlob(res.result.dataUrl);
    var pageErr = res && res.result && res.result.error;
  } catch (e) { pageErr = String(e); }
  // 2) the worker (host_permissions bypass CORS), cookies included. blob: only exists in the page.
  if (/^blob:/.test(info.srcUrl)) throw new Error("blob: unreadable (" + pageErr + ")");
  const r = await fetch(info.srcUrl, { credentials: "include" });
  if (!r.ok) throw new Error("fetch HTTP " + r.status + " (page: " + pageErr + ")");
  const blob = await r.blob();
  if (blob.size > MAX_BYTES) throw new Error("image too large (" + blob.size + " bytes)");
  return blob;
}

async function send(info, tab, tableaux = []) {
  const { token, port } = await getConfig();
  if (!token) throw new Error("no token: open the extension options and pair");
  const pageUrl = info.pageUrl || tab.url || "";
  let meta = { author: "", site_name: "", page_title: tab.title || "" };
  try {
    const [m] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: pageMetadata });
    if (m && m.result) meta = m.result;
  } catch (e) { /* restricted page: keep tab title */ }
  const pinUrl = pinUrlOf(pageUrl);
  let blob, bytesError = "";
  try { blob = await getBytes(info, tab); }
  catch (e) { blob = null; bytesError = String(e && e.message || e); }
  // No bytes (CORS / hotlink / 403 / size): a pin page still gets the HD original from the receiver;
  // any http(s) image is saved display-only (note embeds the remote URL) instead of losing the capture.
  const httpSrc = /^https?:\/\//i.test(info.srcUrl);
  if (!blob && !pinUrl && !httpSrc) throw new Error(bytesError || "image unreadable");
  const fd = new FormData();
  fd.append("src_url", info.srcUrl.startsWith("data:") ? "data:" : info.srcUrl);
  fd.append("page_url", pageUrl);
  fd.append("page_title", meta.page_title);
  fd.append("alt", "");
  fd.append("author", meta.author);
  fd.append("site_name", meta.site_name);
  if (tableaux.length) fd.append("tableaux", JSON.stringify(tableaux));
  if (pinUrl) { fd.append("pinterest", "1"); fd.append("pin_url", pinUrl); }
  if (blob) fd.append("image", blob, "image");
  else if (httpSrc) fd.append("display_only", "1");
  return postCapture(fd, token, port);
}

async function postCapture(fd, token, port) {
  let resp;
  try {
    resp = await fetch(`http://127.0.0.1:${port}/capture`, { method: "POST", headers: { Authorization: "Bearer " + token }, body: fd });
  } catch (e) { throw new Error("receiver unreachable on 127.0.0.1:" + port + " (is the receiver running?)"); }
  let js = {};
  try { js = await resp.json(); } catch (e) {}
  if (!resp.ok || !js.ok) throw new Error(`receiver HTTP ${resp.status}: ${js.error || "unknown"}`);
  return js;
}

// Visible part of the tab, as a picture, with the page address and title as its source.
async function sendPage(tab, tableaux = []) {
  const { token, port } = await getConfig();
  if (!token) throw new Error("no token: open the extension options and pair");
  const pageUrl = tab.url || "";
  if (!/^https?:\/\//i.test(pageUrl)) throw new Error("cette page ne peut pas être capturée (" + (pageUrl.split(":")[0] || "inconnue") + ")");
  let meta = { author: "", site_name: "", page_title: tab.title || "" };
  try {
    const [m] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: pageMetadata });
    if (m && m.result) meta = m.result;
  } catch (e) { /* restricted page: keep tab title */ }
  let dataUrl;
  try { dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 92 }); }
  catch (e) { throw new Error("capture impossible : " + (e && e.message || e)); }
  const blob = await dataUrlToBlob(dataUrl);
  if (blob.size > MAX_BYTES) throw new Error("capture too large (" + blob.size + " bytes)");
  const fd = new FormData();
  fd.append("src_url", "data:");
  fd.append("page_url", pageUrl);
  fd.append("page_title", meta.page_title);
  fd.append("alt", "");
  fd.append("author", meta.author);
  fd.append("site_name", meta.site_name);
  if (tableaux.length) fd.append("tableaux", JSON.stringify(tableaux));
  fd.append("image", blob, "page.jpg");
  return postCapture(fd, token, port);
}

async function handlePageCapture(tab, tableaux = []) {
  try {
    const js = await sendPage(tab, tableaux);
    const message = (js.status === "duplicate" ? "Capture déjà enregistrée" : "Capture d'écran enregistrée") + (tableaux.length ? " → " + tableaux.join(", ") : "") + " : " + js.note;
    if (tableaux.length) refreshTabs(true);
    notify(true, message);
    return { ok: true, message, result: js };
  } catch (e) {
    const message = e && e.message ? e.message : String(e);
    notify(false, message);
    return { ok: false, message };
  }
}

// Same code path as the context-menu click; also what the e2e tests call.
async function handleClick(info, tab, tableaux = []) {
  try {
    const js = await send(info, tab, tableaux);
    const remote = js.mode === "remote";
    const message = (js.status === "duplicate" ? "Image déjà enregistrée, source ajoutée" : remote
      ? "Image enregistrée (affichage seul, non téléchargée)" : "Image enregistrée") + (tableaux.length ? " → " + tableaux.join(", ") : "") + " : " + js.note;
    if (tableaux.length) refreshTabs(true);
    notify(true, message);
    return { ok: true, message, result: js };
  } catch (e) {
    const message = e && e.message ? e.message : String(e);
    notify(false, message);
    return { ok: false, message };
  }
}

// ---- Cosmos: element page (cosmos.so/e/<id>) -> its og:image, asked at 1600 px from the Cosmos CDN.
const COSMOS_EL = /^https:\/\/(www\.)?cosmos\.so\/e\/\d+/;
function cosmosElementUrl(info, tab) {
  for (const u of [info && info.linkUrl, tab && tab.url]) {
    const m = String(u || "").match(COSMOS_EL);
    if (m) return m[0];
  }
  return "";
}

async function cosmosImage(elUrl) {
  const r = await fetch(elUrl, { credentials: "include" });
  if (!r.ok) throw new Error("page Cosmos HTTP " + r.status);
  const html = await r.text();
  const m = html.match(/<meta[^>]+property="og:image"[^>]+content="([^"]+)"/);
  if (!m) throw new Error("image Cosmos introuvable sur " + elUrl);
  const img = m[1].replace(/&amp;/g, "&").split("?")[0];
  return /^https:\/\/cdn\.cosmos\.so\//.test(img) ? img + "?w=1600" : img;
}

async function handleCosmos(info, tab, tableaux = []) {
  const elUrl = cosmosElementUrl(info, tab);
  if (!elUrl) {
    const message = "Ouvre l'image dans Cosmos (ou clic droit sur sa vignette), puis réessaie";
    notify(false, message);
    return { ok: false, message };
  }
  try {
    const srcUrl = await cosmosImage(elUrl);
    return handleClick({ srcUrl, pageUrl: elUrl, frameId: 0 }, tab, tableaux);
  } catch (e) {
    const message = e && e.message ? e.message : String(e);
    notify(false, message);
    return { ok: false, message };
  }
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab) return;
  const id = String(info.menuItemId);
  if (id === MENU_ID) handleClick(info, tab);
  else if (id === PAGE_MENU_ID) handlePageCapture(tab);
  else if (id === COS_ID) handleCosmos(info, tab);
  else if (id.startsWith(IMG_TAB + "::") || id.startsWith(PAGE_TAB + "::") || id.startsWith(COS_TAB + "::")) {
    chooseTab(id, tab).then(names => {
      if (!names) return;
      if (id.startsWith(IMG_TAB)) handleClick(info, tab, names);
      else if (id.startsWith(COS_TAB)) handleCosmos(info, tab, names);
      else handlePageCapture(tab, names);
    }).catch(e => notify(false, e.message || String(e)));
  }
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === "save-cosmos") { // open Cosmos image -> last tableau chosen in a menu
    const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const last = (await chrome.storage.local.get(["lastTab"])).lastTab;
    if (t) handleCosmos({}, t, last ? [last] : []);
    return;
  }
  if (command !== "capture-page") return;
  if (tab) { handlePageCapture(tab); return; }
  chrome.tabs.query({ active: true, currentWindow: true }, ([t]) => { if (t) handlePageCapture(t); });
});
