/* Wiki Inspi — Taxonomie : les procédés visuels au centre, les images autour, reliées à leurs procédés.
   Chargé après la page principale : utilise items, D, matches, openSide, setMode, render, img (cache des vignettes). */
(() => {
  const FAMS = (D.devices || []);
  if (!FAMS.length) return;
  const DEV = new Map();            // id -> {id,label,def,fam,color,angle,x,y,n}
  const R0 = 640, R1 = 960, SLOT = 84, GAP = 1;
  const slots = FAMS.reduce((a, f) => a + f.devices.length, 0) + GAP * FAMS.length;
  let k = 0;
  FAMS.forEach(f => {
    f.a0 = -Math.PI / 2 + (k / slots) * 2 * Math.PI;
    f.devices.forEach(d => {
      const ang = -Math.PI / 2 + ((k + 0.5) / slots) * 2 * Math.PI;
      DEV.set(d.id, { ...d, fam: f, color: f.color, angle: ang, x: Math.cos(ang) * R0, y: Math.sin(ang) * R0, n: 0, a: 1, ta: 1 });
      k++;
    });
    f.a1 = -Math.PI / 2 + (k / slots) * 2 * Math.PI;
    k += GAP;
  });
  window.DEVLABEL = id => (DEV.get(id) || {}).label || id;

  /* ---------- layout ---------- */
  const nodes = items.filter(it => it.img).map(it => {
    const ds = (it.v || []).filter(d => DEV.has(d));
    const [w0, h0] = it.wh || [1, 1], ar = Math.max(0.35, Math.min(2.8, w0 / h0 || 1));
    const w = SLOT * Math.sqrt(ar), h = SLOT / Math.sqrt(ar);
    return { it, ds, w, h, x: 0, y: 0, a: 0, ta: 1, z: 1, tz: 1, born: 0 };
  });
  nodes.forEach(n => n.ds.forEach(d => DEV.get(d).n++));
  const grid = new Map(), CELL = 90;
  const key = (i, j) => i + "," + j;
  function free(x, y, w, h) {
    const i0 = Math.floor((x - w / 2) / CELL), i1 = Math.floor((x + w / 2) / CELL);
    const j0 = Math.floor((y - h / 2) / CELL), j1 = Math.floor((y + h / 2) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      for (const o of grid.get(key(i, j)) || []) if (Math.abs(o.x - x) < (o.w + w) / 2 + 10 && Math.abs(o.y - y) < (o.h + h) / 2 + 10) return false;
    }
    return true;
  }
  function put(n) {
    const i0 = Math.floor((n.x - n.w / 2) / CELL), i1 = Math.floor((n.x + n.w / 2) / CELL);
    const j0 = Math.floor((n.y - n.h / 2) / CELL), j1 = Math.floor((n.y + n.h / 2) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const c = key(i, j); if (!grid.has(c)) grid.set(c, []); grid.get(c).push(n); }
  }
  function place(n, ang, r0, spread) {
    for (let r = r0; r < r0 + 4000; r += 14) {
      const tries = Math.max(1, Math.round((spread * r) / 40));
      for (let t = 0; t <= tries; t++) {
        const off = (t % 2 ? 1 : -1) * Math.ceil(t / 2) * (spread / Math.max(tries, 1));
        const a = ang + off, x = Math.cos(a) * r, y = Math.sin(a) * r;
        if (free(x, y, n.w, n.h)) { n.x = x; n.y = y; put(n); return; }
      }
    }
  }
  const linked = nodes.filter(n => n.ds.length), loose = nodes.filter(n => !n.ds.length);
  linked.forEach(n => {
    let sx = 0, sy = 0;
    n.ds.forEach((d, i) => { const w = i ? 0.6 : 1, D_ = DEV.get(d); sx += Math.cos(D_.angle) * w; sy += Math.sin(D_.angle) * w; });
    n.ang = Math.atan2(sy, sx);
  });
  linked.sort((a, b) => b.ds.length - a.ds.length).forEach(n => place(n, n.ang, R1, 0.5));
  let rOut = R1 + 160;
  linked.forEach(n => { rOut = Math.max(rOut, Math.hypot(n.x, n.y) + 130); });
  const LOOSE_ANG = Math.PI / 2;  // en bas
  loose.forEach(n => place(n, LOOSE_ANG, rOut, 0.9));
  const looseR = rOut;
  nodes.forEach((n, i) => { n.sx = n.ds.length ? DEV.get(n.ds[0]).x * 0.6 : 0; n.sy = n.ds.length ? DEV.get(n.ds[0]).y * 0.6 : 0; n.delay = i * 9; });

  /* ---------- canvas & view ---------- */
  const box = document.createElement("div"); box.id = "taxo";
  box.innerHTML = `<canvas></canvas><div class="thint">Glisser ou défiler pour se déplacer · pincer ou ⌘ + molette pour zoomer · + / − · 0 pour recentrer · clic sur un procédé pour le détail</div><aside class="tcard"></aside><div class="ttip"></div>`;
  document.body.appendChild(box);
  const cv = box.querySelector("canvas"), ctx = cv.getContext("2d"), card = box.querySelector(".tcard"), tip = box.querySelector(".ttip");
  let W = 0, H = 0, dpr = 1, started = 0, raf = 0, shown = false;
  const v = { x: 0, y: 0, s: 0.6 }, t = { x: 0, y: 0, s: 0.6 }, vel = { x: 0, y: 0 };
  let hover = null, hoverDev = null, pinned = null, drag = null, moved = false;

  function resize() {
    const r = box.getBoundingClientRect(); dpr = devicePixelRatio || 1;
    W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
    kick();
  }
  function fit(now) {
    let m = R0;
    nodes.forEach(n => { m = Math.max(m, Math.abs(n.x) + n.w / 2, Math.abs(n.y) + n.h / 2); });
    const s = Math.min(W, H) / (2 * m + 120);
    t.x = 0; t.y = 0; t.s = Math.max(0.12, Math.min(1.4, s));
    if (now) Object.assign(v, t);
    kick();
  }
  const toWorld = (sx, sy) => [(sx - W / 2) / v.s + v.x, (sy - H / 2) / v.s + v.y];
  const toScreen = (wx, wy) => [(wx - v.x) * v.s + W / 2, (wy - v.y) * v.s + H / 2];

  /* ---------- state ---------- */
  function focusSet() {
    const d = pinned || hoverDev;
    if (d) return { dev: d };
    if (hover) return { node: hover };
    return null;
  }
  function targets() {
    const f = focusSet();
    nodes.forEach(n => {
      const ok = matches(n.it);
      let a = ok ? 1 : 0.12;
      if (f && f.dev) a = n.ds.includes(f.dev.id) ? 1 : 0.1;
      else if (f && f.node) a = n === f.node ? 1 : n.ds.some(d => f.node.ds.includes(d)) ? 0.75 : 0.22;
      if (!n.ds.length && !(f && f.node === n)) a *= 0.55;
      n.ta = a; n.tz = n === hover ? 1.18 : 1;
    });
    DEV.forEach(d => {
      let a = d.n ? 1 : 0.32;
      if (f && f.dev) a = d === f.dev ? 1 : 0.25;
      else if (f && f.node) a = f.node.ds.includes(d.id) ? 1 : 0.2;
      d.ta = a;
    });
  }
  function kick() { if (!raf && shown) raf = requestAnimationFrame(frame); }
  const imc = new Map();
  function timg(it) {
    let im = imc.get(it.i);
    if (!im) { im = new Image(); im.decoding = "async"; im.onload = kick; im.src = it.img; imc.set(it.i, im); }
    return im;
  }

  /* ---------- drawing ---------- */
  const ease = x => 1 - Math.pow(1 - x, 3);
  function frame(now) {
    raf = 0;
    if (!started) started = now;
    let busy = false;
    // view: inertia + smoothing
    if (!drag && (Math.abs(vel.x) > 0.02 || Math.abs(vel.y) > 0.02)) { t.x -= vel.x / v.s; t.y -= vel.y / v.s; vel.x *= 0.9; vel.y *= 0.9; busy = true; }
    for (const k of ["x", "y", "s"]) { const d = t[k] - v[k]; if (Math.abs(d) > (k === "s" ? 0.0005 : 0.05)) { v[k] += d * 0.2; busy = true; } else v[k] = t[k]; }
    targets();
    nodes.forEach(n => {
      const p = Math.min(1, Math.max(0, (now - started - n.delay) / 750)); n.p = ease(p); if (p < 1) busy = true;
      const da = n.ta - n.a, dz = n.tz - n.z;
      if (Math.abs(da) > 0.01) { n.a += da * 0.18; busy = true; } else n.a = n.ta;
      if (Math.abs(dz) > 0.002) { n.z += dz * 0.25; busy = true; } else n.z = n.tz;
    });
    DEV.forEach(d => { const da = d.ta - d.a; if (Math.abs(da) > 0.01) { d.a += da * 0.18; busy = true; } else d.a = d.ta; });

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#0a0a0b"; ctx.fillRect(0, 0, W, H);
    const [cx, cy] = toScreen(0, 0);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R0 * 1.1 * v.s);
    g.addColorStop(0, "rgba(255,255,255,0.045)"); g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    ctx.save(); ctx.translate(W / 2, H / 2); ctx.scale(v.s, v.s); ctx.translate(-v.x, -v.y);
    // family arcs
    FAMS.forEach(f => {
      ctx.beginPath(); ctx.arc(0, 0, R0, f.a0 + 0.02, f.a1 - 0.02);
      ctx.strokeStyle = f.color; ctx.globalAlpha = 0.35; ctx.lineWidth = 1.5 / v.s; ctx.stroke();
    });
    // links
    ctx.lineWidth = 1 / v.s;
    nodes.forEach(n => {
      if (!n.ds.length) return;
      const x = n.sx + (n.x - n.sx) * n.p, y = n.sy + (n.y - n.sy) * n.p;
      n.ds.forEach(id => {
        const d = DEV.get(id), mx = (x + d.x) / 2 * 0.62, my = (y + d.y) / 2 * 0.62;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(mx, my, d.x, d.y);
        ctx.strokeStyle = d.color; ctx.globalAlpha = Math.min(n.a, d.a) * (n.a > 0.9 && (hover || pinned || hoverDev) ? 0.85 : 0.2) * n.p;
        ctx.stroke();
      });
    });
    // images
    nodes.forEach(n => {
      const x = n.sx + (n.x - n.sx) * n.p, y = n.sy + (n.y - n.sy) * n.p;
      const w = n.w * n.z, h = n.h * n.z, im = timg(n.it);
      ctx.globalAlpha = n.a * n.p;
      ctx.save(); ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 3);
      if (im && im.complete && im.naturalWidth) { ctx.clip(); ctx.drawImage(im, x - w / 2, y - h / 2, w, h); }
      else { ctx.fillStyle = "#1c1c1e"; ctx.fill(); }
      ctx.restore();
      if (n === hover) { ctx.globalAlpha = 1; ctx.strokeStyle = "#f5f5f7"; ctx.lineWidth = 1.5 / v.s; ctx.beginPath(); ctx.roundRect(x - w / 2, y - h / 2, w, h, 3); ctx.stroke(); }
    });
    ctx.restore();

    // device nodes + labels (screen space: crisp text at any zoom)
    ctx.globalAlpha = 1;
    DEV.forEach(d => {
      const [sx, sy] = toScreen(d.x, d.y), on = d === pinned || d === hoverDev;
      ctx.globalAlpha = d.a;
      ctx.beginPath(); ctx.arc(sx, sy, on ? 6 : 4, 0, 2 * Math.PI); ctx.fillStyle = d.color; ctx.fill();
      if (on) { ctx.beginPath(); ctx.arc(sx, sy, 11, 0, 2 * Math.PI); ctx.strokeStyle = d.color; ctx.lineWidth = 1; ctx.stroke(); }
      // radial label, running from the node toward the centre; flipped on the left half to stay readable
      ctx.save(); ctx.translate(sx, sy);
      const left = Math.cos(d.angle) < 0;
      ctx.rotate(left ? d.angle + Math.PI : d.angle);
      ctx.font = `${on ? 500 : 400} 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif`;
      ctx.textAlign = left ? "left" : "right"; ctx.textBaseline = "middle";
      ctx.fillStyle = on ? "#f5f5f7" : "#aeaeb2";
      const txt = d.label + (d.n ? "  " + d.n : "");
      ctx.fillText(txt, left ? 12 : -12, 0);
      ctx.restore();
    });
    // family names
    FAMS.forEach(f => {
      const am = (f.a0 + f.a1) / 2, [px, py] = toScreen(Math.cos(am) * R0, Math.sin(am) * R0);
      const sx = px + Math.cos(am) * 22, sy = py + Math.sin(am) * 22;
      ctx.globalAlpha = 0.9; ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif';
      ctx.textAlign = Math.cos(am) > 0.3 ? "left" : Math.cos(am) < -0.3 ? "right" : "center"; ctx.textBaseline = "middle"; ctx.fillStyle = f.color;
      ctx.fillText(f.label.toUpperCase().split("").join(String.fromCharCode(8202)), sx, sy);
    });
    // centre
    ctx.globalAlpha = 1; ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#f5f5f7"; ctx.font = '500 20px -apple-system, BlinkMacSystemFont, "SF Pro Display", Inter, sans-serif';
    ctx.fillText("Procédés visuels", cx, cy + 2);
    ctx.fillStyle = "#86868b"; ctx.font = '400 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif';
    ctx.fillText(`${linked.length} images · ${DEV.size} procédés`, cx, cy + 20);
    if (loose.length) {
      const [lx, ly] = toScreen(0, looseR - 110);
      ctx.fillStyle = "#86868b"; ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, sans-serif';
      ctx.fillText(`SANS PROCÉDÉ · ${loose.length}`, lx, ly);
    }
    if (busy) kick();
  }

  /* ---------- interaction ---------- */
  function hit(sx, sy) {
    for (const d of DEV.values()) { const [x, y] = toScreen(d.x, d.y); if (Math.hypot(sx - x, sy - y) < 12) return { dev: d }; }
    const [wx, wy] = toWorld(sx, sy);
    for (let i = nodes.length - 1; i >= 0; i--) { const n = nodes[i]; if (Math.abs(wx - n.x) < n.w / 2 && Math.abs(wy - n.y) < n.h / 2) return { node: n }; }
    return {};
  }
  cv.addEventListener("pointerdown", e => { cv.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, t: performance.now() }; moved = false; vel.x = vel.y = 0; cv.classList.add("drag"); });
  cv.addEventListener("pointermove", e => {
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      t.x -= dx / v.s; t.y -= dy / v.s; v.x = t.x; v.y = t.y; vel.x = dx; vel.y = dy;
      drag.x = e.clientX; drag.y = e.clientY; kick(); return;
    }
    const h = hit(sx, sy), nh = h.node || null, nd = h.dev || null;
    if (nh !== hover || nd !== hoverDev) { hover = nh; hoverDev = nd; cv.style.cursor = nh || nd ? "pointer" : "grab"; kick(); }
    if (nh) { tip.textContent = nh.it.t + (nh.ds.length ? " — " + nh.ds.map(window.DEVLABEL).join(", ") : ""); tip.style.left = sx + 14 + "px"; tip.style.top = sy + 14 + "px"; tip.classList.add("on"); }
    else tip.classList.remove("on");
  });
  cv.addEventListener("pointerleave", () => { hover = hoverDev = null; tip.classList.remove("on"); kick(); });
  cv.addEventListener("pointerup", e => {
    cv.classList.remove("drag");
    const wasDrag = moved; drag = null;
    if (wasDrag) { kick(); return; }
    vel.x = vel.y = 0;
    const r = cv.getBoundingClientRect(), h = hit(e.clientX - r.left, e.clientY - r.top);
    if (h.node) openSide(h.node.it);
    else if (h.dev) showCard(h.dev);
    else showCard(null);
  });
  cv.addEventListener("dblclick", () => fit());
  cv.addEventListener("wheel", e => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
    if (!e.ctrlKey && !e.metaKey) { t.x += e.deltaX / t.s; t.y += e.deltaY / t.s; kick(); return; }  // défiler = déplacer (comme Figma)
    const [wx, wy] = [(sx - W / 2) / t.s + t.x, (sy - H / 2) / t.s + t.y];
    const ns = Math.max(0.1, Math.min(4, t.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.004))));
    t.x = wx - (sx - W / 2) / ns; t.y = wy - (sy - H / 2) / ns; t.s = ns; kick();
  }, { passive: false });
  addEventListener("keydown", e => {
    if (!shown || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    if (e.key === "0") fit();
    if (e.key === "+" || e.key === "=") { t.s = Math.min(4, t.s * 1.25); kick(); }
    if (e.key === "-") { t.s = Math.max(0.1, t.s / 1.25); kick(); }
    if (e.key === "Escape" && pinned) showCard(null);
  });
  addEventListener("resize", () => { if (shown) resize(); });

  function showCard(d) {
    pinned = d;
    if (!d) { card.classList.remove("on"); kick(); return; }
    const ns = nodes.filter(n => n.ds.includes(d.id));
    const reads = ns.filter(n => n.it.vr).slice(0, 4);
    card.innerHTML = `<div class="fam"><span style="background:${d.color}"></span>${d.fam.label}</div><h3></h3><p class="def"></p>
      <div class="n">${ns.length} image${ns.length > 1 ? "s" : ""}</div><div class="reads"></div>
      <div class="row"><button class="go">Voir sur le mur</button><button class="x">Fermer</button></div>`;
    card.querySelector("h3").textContent = d.label;
    card.querySelector(".def").textContent = d.def;
    const rd = card.querySelector(".reads");
    reads.forEach(n => {
      const b = document.createElement("button"); b.className = "read";
      b.innerHTML = `<img alt=""><span></span>`; b.querySelector("img").src = n.it.img; b.querySelector("span").textContent = n.it.vr;
      b.onclick = () => openSide(n.it); rd.appendChild(b);
    });
    card.querySelector(".go").onclick = () => { window.setDevFilter(d.id); setMode("wall"); };
    card.querySelector(".x").onclick = () => showCard(null);
    card.classList.add("on"); kick();
  }

  window.Taxo = {
    show(top) { shown = true; box.style.top = top + "px"; box.style.display = "block"; resize(); if (!started) fit(true); kick(); },
    hide() { shown = false; box.style.display = "none"; tip.classList.remove("on"); },
    refresh() { kick(); },
  };
})();
