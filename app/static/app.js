const $ = (s, r = document) => r.querySelector(s);
const view = $("#view");

/* ---------- Rilevamento Dispositivo (Mobile vs Desktop) & Adattamento UI ---------- */
function detectDeviceMode() {
  const ua = navigator.userAgent || "";
  const uaMobile = Boolean(navigator.userAgentData && navigator.userAgentData.mobile);
  const regexMobile = /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua);
  const coarsePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const narrowViewport = window.innerWidth <= 820;
  const isMobile = uaMobile || regexMobile || (coarsePointer && narrowViewport) || narrowViewport;
  const mode = isMobile ? "mobile" : "desktop";
  document.documentElement.dataset.device = mode;
  document.body?.classList.toggle("is-mobile-device", isMobile);
  document.body?.classList.toggle("is-desktop-device", !isMobile);
  return mode;
}
detectDeviceMode();
window.addEventListener("resize", detectDeviceMode, { passive: true });
window.addEventListener("orientationchange", detectDeviceMode, { passive: true });

/* ---------- Modale Modifica / Rimozione Intervento ---------- */
function buildInterventoOptionsHtml(selectedTipo = "") {
  let matched = false;
  const html = INTERVENTO_GROUPS.map(g =>
    `<optgroup label="${esc(g.group)}">${g.items.map(opt => {
      const isSel = opt.toLowerCase() === String(selectedTipo || "").trim().toLowerCase();
      if (isSel) matched = true;
      return `<option value="${esc(opt)}"${isSel ? " selected" : ""}>${esc(opt)}</option>`;
    }).join("")}</optgroup>`
  ).join("");
  if (selectedTipo && !matched) {
    return `<option value="${esc(selectedTipo)}" selected>${esc(selectedTipo)}</option>` + html;
  }
  return html;
}

let onInterventoMutatedCallback = null;

let intEditStato = "";
let globalIntPage = 0;
function openEditInterventoModal({ pid, uid, piantaTitolo, dataIso, tipo, descrizione, stato, onSaved }) {
  intEditStato = stato || "";
  const dlg = $("#int-edit-dlg");
  if (!dlg) return;
  $("#int-edit-pid").value = pid || "";
  $("#int-edit-uid").value = uid || "";
  const plantEl = $("#int-edit-dlg-plant");
  if (plantEl) plantEl.textContent = piantaTitolo ? `Scheda: ${piantaTitolo}` : "";
  const dtInp = $("#int-edit-date");
  if (dtInp) dtInp.value = /^\d{4}-\d{2}-\d{2}$/.test(dataIso || "") ? dataIso : toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());
  const tipoSel = $("#int-edit-tipo");
  if (tipoSel) tipoSel.innerHTML = buildInterventoOptionsHtml(tipo);
  const descInp = $("#int-edit-desc");
  if (descInp) descInp.value = descrizione || "";
  onInterventoMutatedCallback = typeof onSaved === "function" ? onSaved : null;
  if (!dlg.open) dlg.showModal();
}

async function handleDeleteIntervento({ pid, uid, tipo, onDeleted }) {
  if (!pid || !uid) return;
  const label = tipo ? `"${tipo}"` : "questo intervento";
  if (!window.confirm(`Vuoi davvero eliminare ${label} dalla scheda Markdown?`)) return;
  try {
    await api(`/api/piante/${encodeURIComponent(pid)}/interventi/${encodeURIComponent(uid)}`, {
      method: "DELETE",
    });
    calCache = null;
    toast("Intervento rimosso dal file Markdown", 3000);
    if (typeof onDeleted === "function") await onDeleted();
  } catch (err) {
    toast("Errore eliminazione intervento: " + err.message, 5000);
  }
}

(() => {
  const dlg = $("#int-edit-dlg");
  const form = $("#int-edit-dlg-form");
  $("#int-edit-dlg-close")?.addEventListener("click", () => dlg?.close());
  $("#int-edit-cancel")?.addEventListener("click", () => dlg?.close());
  form?.addEventListener("submit", async e => {
    e.preventDefault();
    const pid = $("#int-edit-pid")?.value || "";
    const uid = $("#int-edit-uid")?.value || "";
    if (!pid || !uid) return;
    const fd = new FormData();
    fd.append("data", $("#int-edit-date")?.value || "");
    fd.append("tipo", $("#int-edit-tipo")?.value || "");
    fd.append("descrizione", $("#int-edit-desc")?.value || "");
    if (intEditStato) fd.append("stato", intEditStato);
    try {
      await api(`/api/piante/${encodeURIComponent(pid)}/interventi/${encodeURIComponent(uid)}`, {
        method: "PUT",
        body: fd,
      });
      calCache = null;
      dlg?.close();
      toast("Intervento aggiornato nel Markdown", 3000);
      if (typeof onInterventoMutatedCallback === "function") {
        await onInterventoMutatedCallback();
      }
    } catch (err) {
      toast("Errore modifica intervento: " + err.message, 5000);
    }
  });
})();

// ---- Filtro protocollo ChemTL (nutrizione): le lavorazioni manuali hanno sempre la priorità ----
function protoOn() {
  try { return localStorage.getItem("kazari_proto_on") !== "0"; } catch (e) { return true; }
}
function setProtoOn(v) {
  try { localStorage.setItem("kazari_proto_on", v ? "1" : "0"); } catch (e) { /* ignora */ }
}
function protoToggleHtml(id) {
  return `<label class="proto-toggle" title="Mostra o nascondi gli interventi di nutrizione del file ChemTL">
    <input type="checkbox" id="${id}"${protoOn() ? " checked" : ""}> <span>Nutrizione da protocollo ChemTL</span></label>`;
}
const PRIORITA_NOTA = "Le lavorazioni manuali (potature, filatura, rinvasi…) hanno la priorità: il protocollo ChemTL è nutrizione e si adatta a quelle, non il contrario.";

// La data decide lo stato proposto: passata o odierna = eseguito, futura = da eseguire
function bindStatoAuto(dateId, statoId) {
  const d = $(dateId), st = $(statoId);
  if (!d || !st) return;
  const oggi = toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());
  const sync = () => { st.value = d.value && d.value > oggi ? "pianificato" : "eseguito"; };
  d.addEventListener("change", sync);
  sync();
}

// ---- Stato degli interventi: da eseguire / scaduto / eseguito ----
function intStato(it) {
  const d = (it.date && it.date[0]) || it.data_raw || "";
  const oggi = toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());
  if (it.stato !== "pianificato") return "eseguito";
  return d && d < oggi ? "scaduto" : "pianificato";
}

async function putInterventoStato({ pid, uid, dataIso, tipo, descrizione, stato }) {
  const fd = new FormData();
  fd.append("data", dataIso);
  fd.append("tipo", tipo);
  fd.append("descrizione", descrizione || "");
  fd.append("stato", stato);
  await api(`/api/piante/${encodeURIComponent(pid)}/interventi/${encodeURIComponent(uid)}`, { method: "PUT", body: fd });
  calCache = null;
}

async function segnaEseguito(d, onDone) {
  try {
    const oggi = toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());
    await putInterventoStato({ ...d, dataIso: d.dataIso > oggi ? oggi : d.dataIso, stato: "eseguito" });
    toast("Intervento segnato come eseguito", 2500);
    if (typeof onDone === "function") await onDone();
  } catch (err) { toast("Errore: " + err.message, 5000); }
}

let posponiCtx = null;
function apriPosponi(d, onDone) {
  const dlg = $("#int-pos-dlg");
  if (!dlg) return;
  posponiCtx = { d, onDone };
  $("#int-pos-dlg-info").textContent = `${d.tipo}${d.piantaTitolo ? " · " + d.piantaTitolo : ""} — data attuale ${d.dataIso}`;
  const oggi = toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());
  const inp = $("#int-pos-date");
  inp.value = d.dataIso > oggi ? d.dataIso : oggi;
  inp.min = oggi;
  if (!dlg.open) dlg.showModal();
}
(() => {
  const dlg = $("#int-pos-dlg");
  $("#int-pos-dlg-close")?.addEventListener("click", () => dlg?.close());
  $("#int-pos-cancel")?.addEventListener("click", () => dlg?.close());
  $("#int-pos-dlg-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!posponiCtx) return;
    const { d, onDone } = posponiCtx;
    try {
      await putInterventoStato({ ...d, dataIso: $("#int-pos-date").value, stato: "pianificato" });
      dlg.close();
      toast("Intervento posposto", 2500);
      if (typeof onDone === "function") await onDone();
    } catch (err) { toast("Errore: " + err.message, 5000); }
  });
})();

// Pulsanti ✔ Eseguito / ⏭ Posponi, comuni a tutte le liste
const ICON_CHECK = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ICON_FWD = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M4 6l8 6-8 6V6zM13 6l8 6-8 6V6z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`;
function statoButtonsHtml(it, ctx) {
  if (!it.uid || intStato(it) === "eseguito") return "";
  const dataIso = (it.date && it.date[0]) || it.data_raw || "";
  const attrs = `data-pid="${esc(ctx.pid)}" data-uid="${esc(it.uid)}" data-date="${esc(dataIso)}" data-tipo="${esc(it.tipo || it.titolo || "")}" data-desc="${esc(it.dettaglio || "")}" data-plant="${esc(ctx.plant || "")}"`;
  return `<button type="button" class="icon-edit-btn int-act-done" ${attrs} title="Segna come eseguito" aria-label="Eseguito">${ICON_CHECK}</button>
    <button type="button" class="icon-edit-btn int-act-pos" ${attrs} title="Posponi" aria-label="Posponi">${ICON_FWD}</button>`;
}
function bindStatoButtons(root, onDone) {
  const dati = b => ({ pid: b.dataset.pid, uid: b.dataset.uid, dataIso: b.dataset.date, tipo: b.dataset.tipo, descrizione: b.dataset.desc, piantaTitolo: b.dataset.plant });
  root.querySelectorAll(".int-act-done").forEach(b => { b.onclick = () => segnaEseguito(dati(b), onDone); });
  root.querySelectorAll(".int-act-pos").forEach(b => { b.onclick = () => apriPosponi(dati(b), onDone); });
}

let cache = [];
let kazariStore = { active_id: "shohin-kazari", kazari: [] };
let activeKazariFilter = "all"; // vista iniziale: tutti gli esemplari; filtrabile per Kazari
let query = "";
let calCache = null;
let calInitialized = false;

const now = new Date();
const CURRENT_YEAR = now.getFullYear();
const CURRENT_MONTH = now.getMonth() + 1;
let calYear = CURRENT_YEAR;
let calMonth = CURRENT_MONTH;
let onlyOwnedGuidance = false;

const MESI_SHORT_LIST = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"];

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const md = s => esc(s)
  .replace(/`([^`]+)`/g, "<code>$1</code>")
  .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
  .replace(/\*(.+?)\*/g, "<em>$1</em>");

const PALETTE = ["#c8a464", "#6e8b5e", "#8fa880", "#9c754c", "#5c6659", "#78968a", "#b07d6b"];

const ICONS = {
  grid: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg>`,
  tree: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20v-7M12 14l-5-4M12 13l5-4M12 12V6M8 10c-2 0-3.5-1.5-3.5-3.2C4.5 5 6 3.5 8 3.5c1-1.3 2.5-2 4-2s3 .7 4 2c2 0 3.5 1.5 3.5 3.3 0 1.7-1.5 3.2-3.5 3.2M7 20h10"/></svg>`,
  calendar: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
  potatura: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>`,
  filatura: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 18c4-12 12-12 16 0"/><path d="M6 15c3-5 5-5 6 0s3 5 6 0"/></svg>`,
  propagazione: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V9M12 14c-4.5 0-7-2.5-7-6 4 0 7 2 7 6ZM12 11c4.5 0 7-2.5 7-6-4 0-7 2-7 6Z"/></svg>`,
  trunk_chop: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 20V11l4-2 4 2v9M5 9l14-4M7 20h10"/></svg>`,
  semina: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21c4.5 0 7-3.5 7-8.5C19 7.5 15.5 3 12 3S5 7.5 5 12.5C5 17.5 7.5 21 12 21Z"/><path d="M12 8v8"/></svg>`,
  camera: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l2-2h6l2 2h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/></svg>`,
  download: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/></svg>`,
  plus: `<svg class="svg-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>`,
};

const PLANT_SILHOUETTE = `<svg class="plant-placeholder" viewBox="0 0 120 120" aria-hidden="true">
  <path d="M36 96h48M42 92h36l-2 4H44z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-opacity="0.45"/>
  <path d="M60 92V64M60 68l-18-11M60 66l18-11M60 65l-11-22M60 65l11-22M60 64V35M46 59l-11-3M74 59l11-3M51 50l-11-6M69 50l11-6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-opacity="0.42"/>
</svg>`;

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).detail || msg; } catch {}
    throw new Error(msg);
  }
  return r.json();
}

let toastTimer;
function toast(msg, ms = 5000) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}

/* ---------- date ---------- */
const parseDt = iso => new Date(iso);
const fmtLong = iso => parseDt(iso).toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
const fmtShort = iso => parseDt(iso).toLocaleDateString("it-IT", { day: "numeric", month: "short" });
const fmtMonth = iso => {
  const s = parseDt(iso).toLocaleDateString("it-IT", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const fmtYM = (y, m) => {
  const d = new Date(y, m - 1, 1);
  const s = d.toLocaleDateString("it-IT", { month: "long", year: "numeric" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const pad2 = n => String(n).padStart(2, "0");
const toIsoDay = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;

function renderMonthRangeChips(months = []) {
  if (!Array.isArray(months) || !months.length) return "";
  const activeSet = new Set(months);
  return `<div class="m-range" aria-label="Finestra mensile">${MESI_SHORT_LIST.map((lbl, idx) => {
    const mNum = idx + 1;
    const inRange = activeSet.has(mNum);
    const isNow = mNum === CURRENT_MONTH;
    if (!inRange && !isNow) return "";
    const cls = [
      "m-chip",
      inRange ? "is-active" : "",
      isNow ? "is-now" : "",
    ].filter(Boolean).join(" ");
    return `<span class="${cls}" title="${isNow && inRange ? "Mese corrente · finestra attiva" : isNow ? "Mese corrente" : "Mese previsto"}">${lbl}${isNow ? " · ora" : ""}</span>`;
  }).join("")}</div>`;
}

const FONTI = {
  exif: ["Data di scatto (EXIF)", false],
  nome: ["Data ricavata dal nome del file", false],
  manuale: ["Data impostata manualmente", false],
  file: ["Data di modifica del file: potrebbe non essere quella di scatto", true],
  caricamento: ["Data di caricamento: metadati EXIF assenti", true],
};

/* ---------- Collezione ---------- */
const thumbUrl = p => `/api/piante/${p.id}/foto?w=thumb&v=${encodeURIComponent(p.foto_v || "")}`;
const largeUrl = p => `/api/piante/${p.id}/foto?w=large&v=${encodeURIComponent(p.foto_v || "")}`;

function plantCard(p) {
  const img = p.foto ? `<img src="${thumbUrl(p)}" alt="" loading="lazy">` : PLANT_SILHOUETTE;
  const meta = [p.categoria, p.stile].filter(Boolean).join(" · ");
  return `<article class="card plant" data-id="${p.id}">
    <div class="thumb">${img}</div>
    <div class="pbody">
      <div class="phead">
        <h4>${esc(p.titolo)}</h4>
        <div class="sub">${esc(p.sottotitolo || meta)}</div>
      </div>
      ${p.valido ? "" : '<span class="badge warn">Formato non riconosciuto</span>'}
      ${p.prossimo_intervento ? `<div class="next"><span>Prossimo intervento</span><b>${esc(p.prossimo_intervento)}</b></div>` : ""}
      <a class="btn-open" href="#/pianta/${p.id}">Apri scheda</a>
    </div></article>`;
}

async function loadKazariAndPlants() {
  const [data, kData] = await Promise.all([
    api("/api/piante"),
    api("/api/kazari"),
  ]);
  cache = data.piante || [];
  kazariStore = kData && Array.isArray(kData.kazari)
    ? kData
    : { active_id: "shohin-kazari", kazari: [{ id: "shohin-kazari", nome: "Shohin Kazari", obiettivo: "", piante_ids: cache.map(p => p.id) }] };

  if (activeKazariFilter !== "all" && !kazariStore.kazari.some(k => k.id === activeKazariFilter)) {
    activeKazariFilter = "all";
  }
}

function getActiveKazariObj() {
  if (activeKazariFilter === "all") return null;
  return kazariStore.kazari.find(k => k.id === activeKazariFilter) || kazariStore.kazari[0] || null;
}

async function renderList() {
  await loadKazariAndPlants();

  const activeKz = activeKazariFilter === "all" ? null : getActiveKazariObj();
  const basePool = activeKz
    ? cache.filter(p => (activeKz.piante_ids || []).includes(p.id))
    : cache;

  const featured = basePool.find(p => p.foto) || cache.find(p => p.foto);
  const heroBg = featured ? `style="--hero-img:url('${largeUrl(featured)}')"` : "";

  const q = query.trim().toLowerCase();
  const list = basePool.filter(p => !q || [p.titolo, p.sottotitolo, p.specie, p.file].join(" ").toLowerCase().includes(q));

  const filterMenuItems = [
    `<button type="button" class="kz-filter-opt${!activeKz ? " is-active" : ""}" data-kz-id="all">
      <span>Tutti gli esemplari</span>
      <span class="kz-pill-count">${cache.length}</span>
    </button>`,
    ...kazariStore.kazari.map(k => {
      const count = (k.piante_ids || []).filter(pid => cache.some(p => p.id === pid)).length;
      const isOn = activeKz && activeKz.id === k.id;
      return `<button type="button" class="kz-filter-opt${isOn ? " is-active" : ""}" data-kz-id="${esc(k.id)}">
        <span>${esc(k.nome)}</span>
        <span class="kz-pill-count">${count}</span>
      </button>`;
    }),
  ].join("");

  const heroTitle = activeKz ? activeKz.nome : "Bonsai Kazari";
  const heroEyebrow = activeKz ? "Kazari Selezionato" : "Collezione Privata";
  const heroQuote = activeKz?.obiettivo
    ? `“${esc(activeKz.obiettivo)}”`
    : "“La pazienza è la prima forma di cura.”";
  const headingTitle = activeKz ? activeKz.nome : "Tutti gli esemplari";

  const filterIconSvg = `<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;

  view.innerHTML = `
    <div class="hero card ${featured ? "has-bg" : ""}" ${heroBg}>
      <div class="hero-copy">
        <span class="eyebrow">${esc(heroEyebrow)}</span>
        <h2>${esc(heroTitle)}</h2>
        <blockquote>${heroQuote}</blockquote>
      </div>
      <div class="stats">
        <div class="stat">${ICONS.tree}<div><b>${basePool.length}</b><small>Esemplari</small></div></div>
      </div>
    </div>

    <div class="sec-title kazari-sec-head">
      <h3>${esc(headingTitle)}</h3>
      <div class="kazari-count-group">
        <span class="sub">${list.length} ${list.length === 1 ? "scheda" : "schede"}</span>

        <div class="kz-pop-wrap" id="kz-filter-wrap">
          <button type="button" class="icon-edit-btn${activeKz ? " has-filter" : ""}" id="btn-kz-filter" title="Filtra per Kazari" aria-label="Filtra per Kazari" aria-expanded="false" aria-controls="kz-filter-menu">
            ${filterIconSvg}
          </button>
          <div class="kz-pop-menu kz-pop-right" id="kz-filter-menu" hidden>
            ${filterMenuItems}
          </div>
        </div>

        <button type="button" class="icon-edit-btn" id="btn-edit-active-kazari" title="${activeKz ? "Modifica Kazari o seleziona schede" : "Gestisci Kazari"}" aria-label="Modifica Kazari">✎</button>

        <div class="kz-pop-wrap" id="kz-add-wrap">
          <button type="button" class="icon-edit-btn" id="btn-kz-add-menu" title="Aggiungi Essenza o Kazari" aria-label="Aggiungi" aria-expanded="false" aria-controls="kz-add-menu">
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
          </button>
          <div class="kz-pop-menu kz-pop-right" id="kz-add-menu" hidden>
            <button type="button" class="kz-filter-opt" id="pop-add-essenza"><span>+ Essenza</span></button>
            <button type="button" class="kz-filter-opt" id="pop-add-kazari"><span>+ Kazari</span></button>
          </div>
        </div>
      </div>
    </div>

    ${activeKz ? `<div class="kz-active-banner card">
      <span>Filtro attivo: <strong>${esc(activeKz.nome)}</strong> (${basePool.length} ${basePool.length === 1 ? "esemplare" : "esemplari"} su ${cache.length})</span>
      <div class="kz-banner-actions">
        <button type="button" class="tool" id="btn-banner-edit-kz">Seleziona schede</button>
        <button type="button" class="tool" id="btn-banner-show-all">Mostra tutti (${cache.length})</button>
      </div>
    </div>` : ""}

    <div class="grid">
      ${list.map(plantCard).join("")}
    </div>
    ${cache.length === 0 ? '<p class="empty">Nessuna scheda trovata nella cartella dati. Carica un file Markdown per iniziare.</p>' : ""}
    ${cache.length > 0 && basePool.length === 0 && activeKz ? `<div class="empty">
      <p style="margin:0 0 12px">Nessuna scheda assegnata a <b>${esc(activeKz.nome)}</b>.</p>
      <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
        <button type="button" class="primary" id="btn-empty-assign-kz">Assegna esemplari a questo Kazari</button>
        <button type="button" class="ghost" id="btn-empty-show-all">Mostra tutti gli esemplari (${cache.length})</button>
      </div>
    </div>` : ""}`;

  view.querySelectorAll(".plant").forEach(el => el.onclick = () => (location.hash = `#/pianta/${el.dataset.id}`));

  const filterBtn = $("#btn-kz-filter");
  const filterMenu = $("#kz-filter-menu");
  const addBtn = $("#btn-kz-add-menu");
  const addMenu = $("#kz-add-menu");

  const closeAllHeaderPopovers = () => {
    if (filterMenu) filterMenu.hidden = true;
    if (filterBtn) filterBtn.setAttribute("aria-expanded", "false");
    if (addMenu) addMenu.hidden = true;
    if (addBtn) addBtn.setAttribute("aria-expanded", "false");
  };

  if (filterBtn && filterMenu) {
    filterBtn.onclick = e => {
      e.stopPropagation();
      const willOpen = filterMenu.hidden;
      closeAllHeaderPopovers();
      filterMenu.hidden = !willOpen;
      filterBtn.setAttribute("aria-expanded", String(willOpen));
    };
    filterMenu.querySelectorAll(".kz-filter-opt[data-kz-id]").forEach(opt => {
      opt.onclick = e => {
        e.stopPropagation();
        activeKazariFilter = opt.dataset.kzId;
        closeAllHeaderPopovers();
        renderList();
      };
    });
  }

  if (addBtn && addMenu) {
    addBtn.onclick = e => {
      e.stopPropagation();
      const willOpen = addMenu.hidden;
      closeAllHeaderPopovers();
      addMenu.hidden = !willOpen;
      addBtn.setAttribute("aria-expanded", String(willOpen));
    };
  }

  $("#pop-add-essenza")?.addEventListener("click", e => {
    e.stopPropagation();
    closeAllHeaderPopovers();
    openDialog();
  });

  $("#pop-add-kazari")?.addEventListener("click", e => {
    e.stopPropagation();
    closeAllHeaderPopovers();
    openKazariModal(null);
  });

  const onDocClickClosePop = ev => {
    if (!ev.target.closest(".kz-pop-wrap")) {
      closeAllHeaderPopovers();
    }
  };
  document.removeEventListener("click", window.__kzFilterDocClick);
  window.__kzFilterDocClick = onDocClickClosePop;
  document.addEventListener("click", onDocClickClosePop);

  const btnEditKz = $("#btn-edit-active-kazari");
  if (btnEditKz) {
    btnEditKz.onclick = () => {
      closeAllHeaderPopovers();
      const targetId = activeKz ? activeKz.id : (kazariStore.kazari[0]?.id || null);
      openKazariModal(targetId);
    };
  }

  $("#btn-banner-edit-kz")?.addEventListener("click", () => {
    if (activeKz) openKazariModal(activeKz.id);
  });
  $("#btn-banner-show-all")?.addEventListener("click", () => {
    activeKazariFilter = "all";
    renderList();
  });
  $("#btn-empty-assign-kz")?.addEventListener("click", () => {
    if (activeKz) openKazariModal(activeKz.id);
  });
  $("#btn-empty-show-all")?.addEventListener("click", () => {
    activeKazariFilter = "all";
    renderList();
  });
}

/* ---------- Calendario ---------- */
const dayDlg = $("#day-dlg");
$("#day-close").onclick = $("#day-ok").onclick = () => dayDlg.close();
dayDlg.addEventListener("click", e => { if (e.target === dayDlg) dayDlg.close(); });

const ACTION_CATEGORIES = [
  { key: "potatura", label: "Potatura", ico: ICONS.potatura },
  { key: "filatura", label: "Filatura", ico: ICONS.filatura },
  { key: "propagazione", label: "Propagazione agamica", ico: ICONS.propagazione },
  { key: "trunk_chop", label: "Trunk chop", ico: ICONS.trunk_chop },
  { key: "semina", label: "Semina", ico: ICONS.semina },
];

function getMonthGuidanceRows(g, catKey) {
  const rows = (g && g[catKey]) || [];
  return onlyOwnedGuidance ? rows.filter(r => r.posseduta) : rows;
}

function renderActionRowItem(r) {
  const link = r.pianta_id
    ? `<a class="btn-open" href="#/pianta/${esc(r.pianta_id)}" onclick="document.getElementById('day-dlg')?.close()">Scheda</a>`
    : "";
  return `<li class="act-item">
    <div class="act-item-main">
      <div class="act-item-top">
        <strong>${esc(r.essenza)}</strong>
        ${r.stile ? `<span class="tag">${esc(r.stile)}</span>` : ""}
        ${r.posseduta ? '<span class="tag ok">In collezione</span>' : ""}
      </div>
      ${renderMonthRangeChips(r.mesi)}
      <div class="sub">${esc(r.dettaglio || "")}</div>
    </div>
    ${link}
  </li>`;
}

function renderActionAccordion(g, idPrefix = "act") {
  return `<div class="act-list">${ACTION_CATEGORIES.map(cat => {
    const rows = getMonthGuidanceRows(g, cat.key);
    const panelId = `${idPrefix}-${cat.key}`;
    return `<div class="card act-row">
      <button type="button" class="act-trigger" aria-expanded="false" aria-controls="${panelId}">
        <span class="act-name">${cat.ico}<span>${esc(cat.label)}</span></span>
        <span class="act-meta">
          <span class="act-count">${rows.length} ${rows.length === 1 ? "pianta" : "piante"}</span>
          <span class="act-chev" aria-hidden="true">▾</span>
        </span>
      </button>
      <div class="act-panel" id="${panelId}" hidden>
        ${rows.length
          ? `<ul class="act-plants">${rows.map(renderActionRowItem).join("")}</ul>`
          : `<div class="g-empty">Nessuna pianta indicata per questo mese.</div>`}
      </div>
    </div>`;
  }).join("")}</div>`;
}

function bindActionAccordions(root = document) {
  root.querySelectorAll(".act-trigger").forEach(btn => {
    btn.onclick = () => {
      const expanded = btn.getAttribute("aria-expanded") === "true";
      const panel = document.getElementById(btn.getAttribute("aria-controls"));
      btn.setAttribute("aria-expanded", String(!expanded));
      btn.closest(".act-row")?.classList.toggle("is-open", !expanded);
      if (panel) panel.hidden = expanded;
    };
  });
}

function openDayModal(isoDate, dayEvents, focusMode = "all") {
  const g = (calCache?.monthly_guidance?.[String(calMonth)] || calCache?.monthly_guidance?.[calMonth]) || {};
  $("#day-title").textContent = fmtLong(isoDate);
  $("#day-sub").textContent = dayEvents.length
    ? `${dayEvents.length} attività registrate in questa data`
    : `Nessun intervento puntuale · Operazioni mensili per ${fmtYM(calYear, calMonth)}`;

  const plantEvs = dayEvents.filter(e => e.fonte === "pianta");
  const fertEvs = dayEvents.filter(e => e.fonte === "prontuario");

  const plantHtml = plantEvs.length
    ? `<div class="day-sec"><h3>Interventi sulle piante</h3><div class="ev-stack">${plantEvs.map(ev => {
      const vic = (ev.concimazioni_vicine || []).map(c =>
        `<li><span class="mini-date">${esc(c.data)}</span> ${md(c.titolo)}: ${md(c.dettaglio)}</li>`
      ).join("");
      const notes = (ev.note_fisiologiche || []).map(n => `<li>${md(n)}</li>`).join("");
      return `<div class="ev-card ev-plant"${ev.pianta_id ? ` style="cursor:pointer" onclick="document.getElementById('day-dlg').close();location.hash='#/pianta/${esc(ev.pianta_id)}'"` : ""}>
        <div class="ev-top">
          <strong>${esc(ev.pianta_titolo)}</strong>
          ${ev.pianta_id ? `<a class="btn-open" href="#/pianta/${esc(ev.pianta_id)}" onclick="event.stopPropagation();document.getElementById('day-dlg').close()">Apri scheda</a>` : ""}
        </div>
        <div class="ev-title">${md(ev.titolo)}</div>
        ${ev.dettaglio ? `<p class="ev-desc">${md(ev.dettaglio)}</p>` : ""}
        ${vic ? `<div class="cross-box"><b>Fertirrigazioni nel raggio di ±14 giorni:</b><ul>${vic}</ul></div>` : ""}
        ${notes ? `<div class="cross-box"><b>Note fisiologiche e nutrizionali:</b><ul>${notes}</ul></div>` : ""}
      </div>`;
    }).join("")}</div></div>`
    : "";

  const fertHtml = (focusMode !== "interventi" && fertEvs.length)
    ? `<div class="day-sec"><h3>Fertirrigazione e Trattamenti</h3><div class="ev-stack">${fertEvs.map(ev => {
      const plantsInPeriod = (ev.piante_in_periodo || []).map(pr =>
        `<li><a href="#/pianta/${esc(pr.pianta_id)}" onclick="document.getElementById('day-dlg').close()">${esc(pr.pianta_titolo)}</a> — ${md(pr.periodo_testo)}</li>`
      ).join("");
      const plantsOfGroup = (ev.piante || []).map(pr =>
        `<a href="#/pianta/${esc(pr.id)}" onclick="document.getElementById('day-dlg').close()"${pr.salta ? ' style="text-decoration:line-through;opacity:.6" title="Esemplare in crescita indisturbata: salta questo passaggio"' : ""}>${esc(pr.titolo)}</a>`
      ).join(" · ");
      return `<div class="ev-card ev-fert">
        <div class="ev-top">
          <strong>${ev.gruppo_label ? `<span class="tag">${esc(ev.gruppo_label)}</span> ` : ""}${md(ev.titolo)}</strong>
          ${ev.fase ? `<span class="tag">${esc(ev.fase)}</span>` : ""}
        </div>
        ${ev.dettaglio ? `<p class="ev-desc">${md(ev.dettaglio)}</p>` : ""}
        ${ev.gruppo_label ? `<p class="ev-desc"><b>Piante (${(ev.piante || []).length}):</b> ${plantsOfGroup || "nessuna nel gruppo"}</p>` : ""}
        ${plantsInPeriod ? `<div class="cross-box"><b>Piante con interventi nel periodo:</b><ul>${plantsInPeriod}</ul></div>` : ""}
      </div>`;
    }).join("")}</div></div>`
    : "";

  const emptyDay = (!plantEvs.length && (!fertEvs.length || focusMode === "interventi"))
    ? `<p class="empty" style="padding:14px 8px">Nessun intervento puntuale su scheda pianta registrato per questa data.</p>`
    : "";

  const monthGuideHtml = focusMode === "interventi"
    ? ""
    : `<div class="day-sec">
        <h3>Operazioni consigliate nel mese (${esc(fmtYM(calYear, calMonth))})</h3>
        ${renderActionAccordion(g, "day-act")}
      </div>`;

  $("#day-body").innerHTML = `${emptyDay}${plantHtml}${fertHtml}${monthGuideHtml}`;
  bindActionAccordions($("#day-body"));
  if (!dayDlg.open) dayDlg.showModal();
}

function renderCalendarGrid(y, m, eventsByDate) {
  const firstDay = new Date(y, m - 1, 1);
  const startOffset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(y, m, 0).getDate();
  const prevMonthDays = new Date(y, m - 1, 0).getDate();
  const todayIso = toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());

  const weekDays = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
  const cells = [];

  for (let i = 0; i < startOffset; i++) {
    const dNum = prevMonthDays - startOffset + 1 + i;
    cells.push(`<div class="cal-cell is-out"><span class="cal-num">${dNum}</span></div>`);
  }

  for (let d = 1; d <= daysInMonth; d++) {
    const iso = toIsoDay(y, m, d);
    const list = eventsByDate[iso] || [];
    const plantList = list.filter(x => x.fonte === "pianta");
    const fertList = list.filter(x => x.fonte === "prontuario");
    const isToday = iso === todayIso;

    const pillParts = [];
    if (plantList.length === 1 && plantList[0].pianta_id) {
      pillParts.push(`<span class="cal-pill pill-plant" data-plant-id="${esc(plantList[0].pianta_id)}">${esc(`${plantList[0].pianta_titolo}: ${plantList[0].titolo}`)}</span>`);
    } else if (plantList.length === 1) {
      pillParts.push(`<span class="cal-pill pill-plant" data-focus="interventi">${esc(`${plantList[0].pianta_titolo}: ${plantList[0].titolo}`)}</span>`);
    } else if (plantList.length > 1) {
      pillParts.push(`<span class="cal-pill pill-plant pill-agg" data-focus="interventi">Interventi (${plantList.length})</span>`);
    }

    fertList.slice(0, plantList.length ? 2 : 3).forEach(ev => {
      pillParts.push(`<span class="cal-pill pill-fert">${esc(ev.titolo)}</span>`);
    });

    const extraCount = list.length - (plantList.length ? 1 : 0) - Math.min(fertList.length, plantList.length ? 2 : 3);
    const extra = extraCount > 0 ? `<span class="cal-more">+${extraCount} altri</span>` : "";

    cells.push(`
      <button type="button" class="cal-cell${list.length ? " has-ev" : ""}${isToday ? " is-today" : ""}" data-iso="${iso}">
        <div class="cal-cell-top">
          <span class="cal-num">${d}</span>
          <span class="cal-dots">
            ${plantList.length ? `<i class="dot dot-plant" title="${plantList.length} interventi pianta"></i>` : ""}
            ${fertList.length ? `<i class="dot dot-fert" title="${fertList.length} concimazioni/trattamenti"></i>` : ""}
          </span>
        </div>
        <div class="cal-pills">${pillParts.join("")}${extra}</div>
      </button>`);
  }

  const totalCells = startOffset + daysInMonth;
  const trailing = (7 - (totalCells % 7)) % 7;
  for (let i = 1; i <= trailing; i++) {
    cells.push(`<div class="cal-cell is-out"><span class="cal-num">${i}</span></div>`);
  }

  return `
    <div class="cal-weekdays">${weekDays.map(w => `<div>${w}</div>`).join("")}</div>
    <div class="cal-grid">${cells.join("")}</div>`;
}

function pickInitialMonth(eventsByDate) {
  const curPrefix = `${calYear}-${pad2(calMonth)}-`;
  const hasCur = Object.keys(eventsByDate).some(k => k.startsWith(curPrefix));
  if (hasCur) return;
  if (Object.keys(eventsByDate).some(k => k.startsWith("2027-03-"))) {
    calYear = 2027;
    calMonth = 3;
    return;
  }
  const sortedDates = Object.keys(eventsByDate).sort();
  if (sortedDates.length) {
    const [yy, mm] = sortedDates[0].split("-").map(Number);
    if (yy && mm) {
      calYear = yy;
      calMonth = mm;
    }
  }
}

async function renderCalendar() {
  if (!calCache) {
    calCache = await api("/api/calendario");
    if (!calInitialized) {
      pickInitialMonth(calCache.events_by_date || {});
      calInitialized = true;
    }
  }
  const eventsByDate = calCache.events_by_date || {};
  const g = (calCache.monthly_guidance?.[String(calMonth)] || calCache.monthly_guidance?.[calMonth]) || {};

  const monthEventsCount = Object.entries(eventsByDate)
    .filter(([k]) => k.startsWith(`${calYear}-${pad2(calMonth)}-`))
    .reduce((acc, [, v]) => acc + v.length, 0);

  const auxInfo = (calCache.aux_found && calCache.aux_found.length)
    ? `Sorgenti attive: ${calCache.aux_found.join(" · ")}`
    : "ChemTL_v1.0 e Main_v1.4 non rilevati nella cartella dati";

  view.innerHTML = `
    <div class="card cal-head-card">
      <div class="cal-toolbar">
        <div class="cal-nav-group">
          <button type="button" class="tool cal-arrow" id="cal-prev" aria-label="Mese precedente">‹</button>
          <h2>${esc(fmtYM(calYear, calMonth))}</h2>
          <button type="button" class="tool cal-arrow" id="cal-next" aria-label="Mese successivo">›</button>
          <button type="button" class="tool" id="cal-today">Oggi</button>
          <button type="button" class="tool" id="cal-2027">Mar 2027</button>
        </div>
        <div class="cal-legend">
          <span><i class="dot dot-plant"></i>Intervento pianta</span>
          <span><i class="dot dot-fert"></i>Fertirrigazione / trattamento</span>
          <span class="sub">${monthEventsCount} eventi nel mese</span>
        </div>
      </div>
      <div class="sub" style="margin-bottom:14px">${esc(auxInfo)}</div>
      ${renderCalendarGrid(calYear, calMonth, eventsByDate)}
    </div>

    <div class="sec-title">
      <h3>Operazioni del mese</h3>
      <label class="chk" style="color:var(--text)">
        <input type="checkbox" id="cal-only-owned" ${onlyOwnedGuidance ? "checked" : ""}>
        Solo essenze in collezione
      </label>
    </div>
    ${renderActionAccordion(g, "month-act")}`;

  bindActionAccordions(view);

  $("#cal-prev").onclick = () => {
    calMonth -= 1;
    if (calMonth < 1) { calMonth = 12; calYear -= 1; }
    renderCalendar();
  };
  $("#cal-next").onclick = () => {
    calMonth += 1;
    if (calMonth > 12) { calMonth = 1; calYear += 1; }
    renderCalendar();
  };
  $("#cal-today").onclick = () => {
    calYear = CURRENT_YEAR;
    calMonth = CURRENT_MONTH;
    renderCalendar();
  };
  $("#cal-2027").onclick = () => {
    calYear = 2027;
    calMonth = 3;
    renderCalendar();
  };
  $("#cal-only-owned").onchange = e => {
    onlyOwnedGuidance = e.target.checked;
    renderCalendar();
  };

  view.querySelectorAll(".cal-cell[data-iso]").forEach(btn => {
    btn.onclick = e => {
      const directPlant = e.target.closest("[data-plant-id]");
      if (directPlant && directPlant.dataset.plantId) {
        e.stopPropagation();
        location.hash = `#/pianta/${directPlant.dataset.plantId}`;
        return;
      }
      const iso = btn.dataset.iso;
      const dayList = eventsByDate[iso] || [];
      const plantEvs = dayList.filter(x => x.fonte === "pianta" && x.pianta_id);
      const fertEvs = dayList.filter(x => x.fonte === "prontuario");
      // Se nel giorno c'è un unico intervento di una pianta (e nessun trattamento prontuario), vai subito alla scheda
      if (plantEvs.length === 1 && fertEvs.length === 0) {
        location.hash = `#/pianta/${plantEvs[0].pianta_id}`;
        return;
      }
      const pill = e.target.closest("[data-focus]");
      const focusMode = pill ? pill.dataset.focus : "all";
      openDayModal(iso, dayList, focusMode);
    };
  });
}

/* ---------- Dettaglio ---------- */
function _legacyPieUnused(parts) {
  const tot = parts.reduce((a, p) => a + (p.percentuale || 0), 0) || 1;
  const r = 52, c = 2 * Math.PI * r;
  let off = 0;
  const arcs = parts.map((p, i) => {
    const len = (p.percentuale / tot) * c;
    const s = `<circle cx="70" cy="70" r="${r}" fill="none" stroke="${PALETTE[i % PALETTE.length]}" stroke-width="20" stroke-dasharray="${len} ${c - len}" stroke-dashoffset="${-off}" transform="rotate(-90 70 70)"/>`;
    off += len;
    return s;
  }).join("");
  const legend = parts.map((p, i) => `<div><i style="background:${PALETTE[i % PALETTE.length]}"></i>${esc(p.nome)}<span>${p.percentuale}%</span></div>`).join("");
  return `<div class="donut-wrap"><svg viewBox="0 0 140 140">${arcs}</svg><div class="legend">${legend}</div></div>`;
}

function tree(items, skipPercent) {
  const rows = items.filter(n => !(skipPercent && n.percent != null)).map(n => {
    const body = n.key
      ? `<div class="kv"><span class="k">${md(n.key)}</span>${md(n.value)}</div>`
      : n.percent != null
        ? `<div class="kv"><strong>${n.percent}%</strong> ${md(n.value)}</div>`
        : `<div class="kv">${md(n.text)}</div>`;
    const kids = n.children.length ? tree(n.children, skipPercent) : "";
    return `<li>${body}${kids}</li>`;
  });
  return rows.length ? `<ul class="tree">${rows.join("")}</ul>` : "";
}

let activeDetailTab = "generale";

function renderMatriceOperationsEmbedded(p) {
  const op = p.operazioni_matrice;
  if (!op || !op.categorie) return "";

  const rowsHtml = ACTION_CATEGORIES.map(cat => {
    const info = op.categorie[cat.key] || { mesi: [], periodo_testo: "Non indicato", dettaglio: "", note_scheda: [] };
    const panelId = `plant-op-${cat.key}`;
    const isNowActive = Array.isArray(info.mesi) && info.mesi.includes(CURRENT_MONTH);
    const noteScheda = Array.isArray(info.note_scheda) ? info.note_scheda : [];
    const noteHtml = noteScheda.length
      ? `<ul class="op-scheda-notes">${noteScheda.map(n => `<li>${esc(n)}</li>`).join("")}</ul>`
      : "";

    return `<div class="card act-row${isNowActive ? " is-current-op" : ""}">
      <button type="button" class="act-trigger" aria-expanded="false" aria-controls="${panelId}">
        <span class="act-name">${cat.ico}<span>${esc(cat.label)}</span></span>
        <span class="act-meta">
          <span class="op-period-pill${isNowActive ? " is-now" : ""}">${esc(info.periodo_testo)}</span>
          <span class="act-chev" aria-hidden="true">▾</span>
        </span>
      </button>
      <div class="act-panel" id="${panelId}" hidden>
        ${renderMonthRangeChips(info.mesi)}
        <div class="g-empty" style="color:var(--text);padding-bottom:${noteHtml ? "6px" : "0"}">${esc(info.dettaglio || "Nessun dettaglio aggiuntivo in Main_v1.4.")}</div>
        ${noteHtml}
      </div>
    </div>`;
  }).join("");

  return `
    <section class="card sec" id="calendario-operazioni-sec">
      <div class="int-ops-head" style="margin-bottom:12px">
        <h3 style="border:0;padding:0;margin:0;display:flex;align-items:center;gap:10px">${ICONS.potatura}<span>Calendario Operazioni · ${esc(op.essenza || p.titolo)}</span></h3>
        <span class="sub">Mese corrente: ${MESI_SHORT_LIST[CURRENT_MONTH - 1]}${op.stile ? ` · Stile: ${esc(op.stile)}` : ""}</span>
      </div>
      <div class="act-list">${rowsHtml}</div>
    </section>`;
}

const INTERVENTO_GROUPS = [
  {
    group: "Radicali & Vaso",
    items: ["Rinvaso (Uekae)", "Potatura Radicale", "Falso Rinvaso"],
  },
  {
    group: "Impostazione & Struttura",
    items: ["Potatura Strutturale", "Trunk Chop (Capitozzatura)", "Filatura / Tiranti", "Sfilatura", "Legno Secco (Jin & Shari)"],
  },
  {
    group: "Mantenimento & Refoliamento",
    items: ["Potatura di Mantenimento", "Defogliazione (Hagashiri)", "Mekiri / Metsumi"],
  },
  {
    group: "Propagazione & Avanzate",
    items: ["Margotta", "Distacco Margotta", "Innesto", "Talea", "Semina / Stratificazione"],
  },
  {
    group: "Cura & Monitoraggio",
    items: ["Trattamento Fitosanitario", "Impostazione Estetica / Muschio", "Altro"],
  },
];

function renderGroupedInterventiList(list, isPlanned) {
  if (!list.length) return "";
  const groups = [];
  const byKey = new Map();

  list.forEach(it => {
    const key = (it.date && it.date[0]) || it.data_raw || "senza-data";
    const dateLbl = it.date && it.date.length
      ? it.date.map(d => fmtLong(d)).join(", ")
      : (it.data_raw || "");
    if (!byKey.has(key)) {
      const grp = { key, dateLbl, items: [] };
      byKey.set(key, grp);
      groups.push(grp);
    }
    byKey.get(key).items.push(it);
  });

  const actionBtns = (it) => {
    if (!it.uid) return "";
    const isoDt = (it.date && it.date[0]) || it.data_raw || "";
    return `<span class="int-row-actions">
      ${statoButtonsHtml(it, intPlantCtx)}
      <button type="button" class="icon-edit-btn int-act-edit" data-stato="${intStato(it) === "eseguito" ? "eseguito" : "pianificato"}" data-uid="${esc(it.uid)}" data-date="${esc(isoDt)}" data-tipo="${esc(it.tipo || it.titolo || "")}" data-desc="${esc(it.dettaglio || "")}" title="Modifica intervento" aria-label="Modifica intervento">✎</button>
      <button type="button" class="icon-edit-btn int-act-del" data-uid="${esc(it.uid)}" data-tipo="${esc(it.tipo || it.titolo || "")}" title="Elimina intervento" aria-label="Elimina intervento">🗑</button>
    </span>`;
  };

  return `<ul class="act-plants">${groups.map(grp => {
    if (grp.items.length === 1) {
      const it = grp.items[0];
      return `<li class="act-item int-collapsible">
        <div class="act-item-main">
          <div class="act-item-top"${it.dettaglio ? ' data-int-toggle tabindex="0" role="button" aria-expanded="false"' : ""}>
            ${grp.dateLbl ? `<span class="tag ${isPlanned ? "ok" : ""}">${esc(grp.dateLbl)}</span>` : ""}
            <strong>${md(it.tipo || it.titolo)}</strong>${it.protocollo ? '<span class="tag">Protocollo</span>' : ""}
            ${actionBtns(it)}
            ${it.dettaglio ? `<span class="int-chevron" aria-hidden="true">▾</span>` : ""}
          </div>
          ${it.dettaglio ? `<div class="sub int-desc" hidden style="margin-top:4px;color:var(--text)">${md(it.dettaglio)}</div>` : ""}
        </div>
      </li>`;
    }

    const subRows = grp.items.map(it => `
      <div class="day-group-entry int-collapsible">
        <div class="act-item-top"${it.dettaglio ? ' data-int-toggle tabindex="0" role="button" aria-expanded="false"' : ""}>
          <strong>${md(it.tipo || it.titolo)}</strong>${it.protocollo ? '<span class="tag">Protocollo</span>' : ""}
          ${actionBtns(it)}
          ${it.dettaglio ? `<span class="int-chevron" aria-hidden="true">▾</span>` : ""}
        </div>
        ${it.dettaglio ? `<div class="sub int-desc" hidden style="margin-top:3px;color:var(--text)">${md(it.dettaglio)}</div>` : ""}
      </div>
    `).join("");

    return `<li class="act-item day-group-card">
      <div class="act-item-main">
        <div class="day-group-head">
          ${grp.dateLbl ? `<span class="tag ${isPlanned ? "ok" : ""}">${esc(grp.dateLbl)}</span>` : ""}
          <span class="tag">${grp.items.length} interventi</span>
          <span class="tag">${isPlanned ? "Pianificati" : "Eseguiti"}</span>
        </div>
        <div class="day-group-entries">${subRows}</div>
      </div>
    </li>`;
  }).join("")}</ul>`;
}

let intPlantCtx = { pid: "", plant: "" };
let intShowAllPlanned = { pid: "", all: false };
function plantUserInterventionsSection(p) {
  const items = Array.isArray(p.interventi_utente) ? p.interventi_utente : [];
  const todayIso = toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());
  const planned = [];
  const done = [];
  items.forEach(it => {
    if (intStato(it) !== "eseguito") planned.push(it);
    else done.push(it);
  });
  planned.sort((a, b) => ((a.date && a.date[0]) || a.data_raw || "").localeCompare((b.date && b.date[0]) || b.data_raw || ""));
  // Protocollo ChemTL (nutrizione): sola lettura, sempre dopo le lavorazioni manuali
  const protoItems = ((p.protocollo && p.protocollo.prossimi) || []).map(x => ({
    tipo: x.titolo, titolo: x.titolo, protocollo: true, stato: "pianificato",
    dettaglio: (x.dettaglio || "") + (x.salta ? " (da saltare: crescita indisturbata)" : ""),
    date: [x.data], data_raw: x.data,
  }));
  intPlantCtx = { pid: p.id, plant: p.titolo };

  const optionsHtml = INTERVENTO_GROUPS.map(g =>
    `<optgroup label="${esc(g.group)}">${g.items.map(opt => `<option value="${esc(opt)}">${esc(opt)}</option>`).join("")}</optgroup>`
  ).join("");

  const showAll = intShowAllPlanned.pid === p.id && intShowAllPlanned.all;
  const protoShown = showAll ? protoItems : protoItems.slice(0, 10);
  const moreBtn = protoItems.length > 10
    ? `<div class="int-pager"><button type="button" class="ghost" id="int-show-all">${showAll ? "Mostra solo i prossimi 10" : `Mostra tutta la nutrizione (${protoItems.length})`}</button></div>`
    : "";
  const protoOnNow = protoOn();
  const listHtml = (items.length || protoItems.length)
    ? `${planned.length ? `<div class="int-subhead">Lavorazioni pianificate (${planned.length})</div>${renderGroupedInterventiList(planned, true)}` : ""}
       ${done.length ? `<div class="int-subhead">Eseguiti (${done.length})</div>${renderGroupedInterventiList(done, false)}` : ""}
       ${protoOnNow && protoItems.length ? `<div class="int-subhead">Nutrizione · protocollo ChemTL (${protoItems.length})</div>${renderGroupedInterventiList(protoShown, true)}${moreBtn}` : ""}`
    : `<div class="g-empty">Nessun intervento registrato per questo esemplare. Usa il modulo qui sopra per aggiungerne uno.</div>`;

  const matriceEmbeddedHtml = renderMatriceOperationsEmbedded(p);

  return `
    <section class="card sec" id="user-interventi-sec">
      <div class="gal-head" style="margin-bottom:12px">
        <h3 style="border:0;padding:0;margin:0;display:flex;align-items:center;gap:10px">${ICONS.calendar}<span>Interventi</span></h3>
        <span class="act-count">${items.length} ${items.length === 1 ? "intervento" : "interventi"}</span>
      </div>
      <div class="int-priority"><span>${esc(PRIORITA_NOTA)}</span>${protoToggleHtml("proto-toggle")}</div>
      <form id="int-add-form" class="int-form">
        <div class="int-row" style="grid-template-columns:1fr 2fr 1fr">
          <label class="fld">Data
            <input type="date" id="int-date" value="${todayIso}" required>
          </label>
          <label class="fld">Tipo di intervento
            <select id="int-tipo" required>${optionsHtml}</select>
          </label>
          <label class="fld">Stato
            <select id="int-stato"><option value="eseguito">Eseguito</option><option value="pianificato">Da eseguire</option></select>
          </label>
        </div>
        <label class="fld">Note / Descrizione
          <input type="text" id="int-desc" placeholder="es. Rinvaso in ciotola con 45% Akadama, Disco 3D Sandwich e Geomicor…">
        </label>
        <div class="actions" style="margin-top:2px">
          <button type="submit" class="primary">${ICONS.plus}<span>Registra intervento</span></button>
        </div>
      </form>
      <div class="int-list-wrap">${listHtml}</div>
    </section>
    ${matriceEmbeddedHtml}`;
}

let current = { id: null, gal: { profilo: null, foto: [] } };

const photoUrl = (fid, w = "orig") => `/api/piante/${current.id}/galleria/${encodeURIComponent(fid)}${w === "orig" ? "" : `?w=${w}`}`;

let slideIndex = 0;
let slideAutoTimer = null;

function stopSlideshowTimer() {
  if (slideAutoTimer) {
    clearInterval(slideAutoTimer);
    slideAutoTimer = null;
  }
}

function gallerySection() {
  const { foto, profilo } = current.gal;
  const hint = `<p class="g-hint">Le fotografie vengono archiviate automaticamente per data di scatto EXIF.</p>`;
  if (!foto.length) {
    return `<section class="card gal"><div class="gal-head"><h3>Galleria</h3>${addPhotoBtn()}</div>
      <p class="empty" style="padding:24px 0 10px">Nessuna fotografia archiviata per questo esemplare.</p>${hint}</section>`;
  }
  const first = foto[0].data, last = foto[foto.length - 1].data;
  const giorni = Math.round((parseDt(last) - parseDt(first)) / 86400000);
  const sommario = foto.length > 1
    ? `${foto.length} scatti · dal ${fmtLong(first)} al ${fmtLong(last)} (${giorni} giorni)`
    : `1 scatto · ${fmtLong(first)}`;
  const groups = [];
  foto.forEach((f, i) => {
    const key = f.data.slice(0, 7);
    let g = groups[groups.length - 1];
    if (!g || g.key !== key) groups.push(g = { key, label: fmtMonth(f.data), items: [] });
    g.items.push([f, i]);
  });
  const html = groups.map(g => `<div class="g-month"><h4>${esc(g.label)}</h4><div class="g-grid">${g.items.map(([f, i]) => `
      <button type="button" class="g-item${f.id === profilo ? " is-profile" : ""}" data-i="${i}" title="${esc(fmtLong(f.data))}">
        <img src="${photoUrl(f.id, "thumb")}" alt="" loading="lazy">
        <span class="g-date">${esc(fmtShort(f.data))}${FONTI[f.fonte]?.[1] ? " · !" : ""}</span>
        ${f.id === profilo ? '<span class="g-star">Principale</span>' : ""}
      </button>`).join("")}</div></div>`).join("");
  return `<section class="card gal"><div class="gal-head"><div><h3>Galleria</h3><div class="sub">${esc(sommario)}</div></div>${addPhotoBtn()}</div><div class="g-months">${html}</div>${hint}</section>`;
}

function slideshowSection(p) {
  const foto = current.gal?.foto || [];
  const total = foto.length;
  const goGalleriaBtn = `<button type="button" class="tool" id="btn-go-galleria">${ICONS.camera}<span>Apri Galleria (${total})</span></button>`;

  if (!total) {
    return `<section class="card gal slide-card">
      <div class="gal-head">
        <div><h3>Galleria</h3><div class="sub">Nessuna fotografia archiviata per questo esemplare</div></div>
        ${goGalleriaBtn}
      </div>
      <div class="slide-empty">
        ${PLANT_SILHOUETTE}
        <p class="empty" style="padding:8px 0 0">Ancora nessuna foto in galleria. Vai al tab Galleria per caricare i primi scatti.</p>
      </div>
    </section>`;
  }

  slideIndex = ((slideIndex % total) + total) % total;
  const f = foto[slideIndex];
  const isProfile = f.id === current.gal.profilo;

  return `<section class="card gal slide-card" id="gen-slideshow">
    <div class="gal-head">
      <div>
        <h3>Galleria</h3>
        <div class="sub">${total} ${total === 1 ? "foto in archivio" : "foto in archivio"} · Slide ${slideIndex + 1} di ${total}</div>
      </div>
      ${goGalleriaBtn}
    </div>
    <div class="slide-stage">
      <button type="button" class="slide-arrow slide-prev" id="slide-prev" aria-label="Foto precedente"${total <= 1 ? " disabled" : ""}>‹</button>
      <div class="slide-frame" id="slide-open-lb" role="button" tabindex="0" title="Apri nell'ingranditore">
        <img src="${photoUrl(f.id, "large")}" alt="Foto di ${esc(p.titolo)} (${esc(fmtLong(f.data))})">
      </div>
      <button type="button" class="slide-arrow slide-next" id="slide-next" aria-label="Foto successiva"${total <= 1 ? " disabled" : ""}>›</button>
    </div>
    <div class="slide-footer">
      <div class="slide-meta">
        <strong>${esc(fmtLong(f.data))}</strong>
        ${isProfile ? '<span class="tag ok">Principale</span>' : ""}
      </div>
      ${total > 1 ? `<div class="slide-dots" aria-label="Selettore diapositive">${foto.map((item, idx) => `
        <button type="button" class="slide-dot${idx === slideIndex ? " is-active" : ""}" data-s="${idx}" aria-label="Vai alla foto ${idx + 1}"></button>
      `).join("")}</div>` : ""}
    </div>
  </section>`;
}

const addPhotoBtn = () => `<label class="tool" style="cursor:pointer">${ICONS.camera}<span>Aggiungi foto</span><input type="file" class="up-foto" accept="image/jpeg,image/png,image/webp" multiple hidden></label>`;

async function loadGallery() {
  current.gal = await api(`/api/piante/${current.id}/galleria`);
}

function extractRawSectionBody(markdownText, secTitle) {
  if (!markdownText) return "";
  const lines = markdownText.replace(/\r\n/g, "\n").split("\n");
  const targetLow = (secTitle || "").trim().toLowerCase();
  const isRelTarget = /rilevazion|target|dimension/.test(targetLow);
  let startIdx = -1;
  let endIdx = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^##\s+(.+?)\s*$/);
    if (m && !lines[i].startsWith("###")) {
      const rawH2 = m[1].trim();
      const cleanH2 = rawH2.replace(/^\d+\s*[.)]\s*/, "").trim().toLowerCase();
      if (startIdx !== -1) {
        endIdx = i;
        break;
      }
      if (
        cleanH2 === targetLow ||
        rawH2.toLowerCase() === targetLow ||
        (isRelTarget && /rilevazion|target|dimension/.test(cleanH2))
      ) {
        startIdx = i + 1;
      }
    }
  }
  if (startIdx === -1) return "";
  return lines.slice(startIdx, endIdx).join("\n").trim();
}

const BONSAI_SIZE_PRESETS = [
  {
    id: "keshitsubo",
    taglia: "Keshitsubo",
    label: "≤ 7 cm — Keshitsubo",
    altezza: "≤ 7 cm (Standard Keshitsubo)",
    tronco: "Ø 0,8 – 1,5 cm (rapporto ~1:6)",
    nebari: "Ø 1,2 – 2,2 cm",
  },
  {
    id: "mame",
    taglia: "Mame",
    label: "7 – 15 cm — Mame",
    altezza: "≤ 15 cm (7–15 cm, Standard Mame)",
    tronco: "Ø 1,5 – 2,5 cm (rapporto ~1:6)",
    nebari: "Ø 2,2 – 3,8 cm",
  },
  {
    id: "shohin",
    taglia: "Shohin",
    label: "15 – 20 cm — Shohin",
    altezza: "≤ 20 cm (15–20 cm, Standard Shohin)",
    tronco: "Ø 2,5 – 3,5 cm (rapporto ~1:6)",
    nebari: "Ø 3,5 – 5,5 cm",
  },
  {
    id: "komono",
    taglia: "Komono",
    label: "20 – 25 cm — Komono",
    altezza: "≤ 25 cm (20–25 cm, Standard Komono)",
    tronco: "Ø 3,0 – 4,5 cm (rapporto ~1:6)",
    nebari: "Ø 4,5 – 6,5 cm",
  },
  {
    id: "katade-mochi",
    taglia: "Katade-mochi",
    label: "25 – 35 cm — Katade-mochi",
    altezza: "≤ 35 cm (25–35 cm, Standard Katade-mochi)",
    tronco: "Ø 4,0 – 6,0 cm (rapporto ~1:6)",
    nebari: "Ø 6,0 – 9,0 cm",
  },
  {
    id: "chuhin",
    taglia: "Chuhin",
    label: "35 – 45 cm — Chuhin",
    altezza: "≤ 45 cm (35–45 cm, Standard Chuhin)",
    tronco: "Ø 5,5 – 7,5 cm (rapporto ~1:6)",
    nebari: "Ø 8,0 – 11,5 cm",
  },
  {
    id: "omono",
    taglia: "Omono",
    label: "45 – 80 cm — Omono / Dai",
    altezza: "45 – 80 cm (Standard Omono / Dai)",
    tronco: "Ø 7,5 – 13,0 cm (rapporto ~1:6)",
    nebari: "Ø 11,0 – 20,0 cm",
  },
  {
    id: "hachi-uye",
    taglia: "Hachi-uye",
    label: "102 – 152 cm — Hachi-uye",
    altezza: "102 – 152 cm (Standard Hachi-uye)",
    tronco: "Ø 17,0 – 25,0 cm (rapporto ~1:6)",
    nebari: "Ø 26,0 – 38,0 cm",
  },
  {
    id: "imperial",
    taglia: "Imperial",
    label: "152 – 203 cm — Imperial",
    altezza: "152 – 203 cm (Standard Imperial)",
    tronco: "Ø 25,0 – 34,0 cm (rapporto ~1:6)",
    nebari: "Ø 38,0 – 51,0 cm",
  },
];

function resolveSizePreset(rawText) {
  const raw = String(rawText || "").trim().toLowerCase();
  if (!raw) return null;
  for (const p of BONSAI_SIZE_PRESETS) {
    if (raw.includes(p.id) || raw.includes(p.taglia.toLowerCase())) return p;
  }
  if (raw.includes("hachi")) return BONSAI_SIZE_PRESETS.find(p => p.id === "hachi-uye") || null;
  if (raw.includes("dai")) return BONSAI_SIZE_PRESETS.find(p => p.id === "omono") || null;
  return null;
}

const RILEVAZIONI_CURRENT_SCHEMA = [
  { key: "Altezza Totale", placeholder: "es. 16.5 cm (dal bordo vaso all'apice)" },
  { key: "Altezza Tronco", placeholder: "es. 12.0 cm (nebari → primo palco / apice tronco)" },
  { key: "Ingombro Orizzontale", placeholder: "es. 18.0 × 14.5 cm (larghezza × profondità chioma)" },
  { key: "Calibro Base / Nebari", placeholder: "es. Ø 28 mm al colletto / 45 mm al piede radici" },
  { key: "Note Anatomiche", placeholder: "es. Conicità marcata, corteccia fessurata, jin apicale 2.5 cm", multiline: true },
];

function extractSectionFieldsForForm(s, categoria) {
  const existingMap = new Map();
  const cleanVal = (v) => {
    const sVal = String(v || "").trim();
    if (!sVal || /^(\[da rilevare\]|da rilevare|n\/d|nd|-|—)$/i.test(sVal)) return "";
    return sVal;
  };

  const walkNodes = (nodes) => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes) {
      const kRaw = (n.key || "").trim();
      const vRaw = (n.value || "").trim();
      const kLow = kRaw.toLowerCase();
      if (kRaw && vRaw) {
        if (kLow.startsWith("altezza totale")) {
          if (!existingMap.get("altezza totale")) existingMap.set("altezza totale", cleanVal(vRaw));
        } else if (kLow.startsWith("altezza tronco")) {
          if (!existingMap.get("altezza tronco")) existingMap.set("altezza tronco", cleanVal(vRaw));
        } else if (kLow.startsWith("ingombro orizzontale")) {
          existingMap.set("ingombro orizzontale", cleanVal(vRaw));
        } else if (kLow.startsWith("calibro base")) {
          existingMap.set("calibro base / nebari", cleanVal(vRaw));
        } else if (kLow.startsWith("note anatomiche")) {
          existingMap.set("note anatomiche", cleanVal(vRaw));
        } else if (kLow === "taglia" || kLow === "categoria taglia") {
          existingMap.set("taglia", cleanVal(vRaw));
        } else if (kLow.startsWith("target altezza finale") || kLow.startsWith("altezza target")) {
          existingMap.set("target altezza finale", cleanVal(vRaw));
        } else if (kLow.startsWith("target calibro tronco") || kLow.startsWith("target calibro tonco")) {
          existingMap.set("target calibro tronco", cleanVal(vRaw));
        } else if (kLow.startsWith("larghezza nebari") || kLow.startsWith("largezza nebari") || kLow.startsWith("target calibro base")) {
          existingMap.set("larghezza nebari", cleanVal(vRaw));
        }
      }
      if (Array.isArray(n.children) && n.children.length) {
        walkNodes(n.children);
      }
    }
  };

  walkNodes(s?.items || []);
  const preset = resolveSizePreset(existingMap.get("taglia") || categoria);
  if (preset) {
    existingMap.set("taglia", preset.taglia);
    existingMap.set("target altezza finale", preset.altezza);
    existingMap.set("target calibro tronco", preset.tronco);
    existingMap.set("larghezza nebari", preset.nebari);
  }
  return { existingMap, selectedPreset: preset };
}

function renderRilevazioniFieldRow(key, value, placeholder = "", opts = {}) {
  const { isAuto = false, multiline = false, fieldId = "" } = opts;
  return `<div class="rel-field-row" data-rel-group="std">
    <div class="rel-field-label-wrap">
      <label class="rel-key-lbl">${esc(key)}</label>
      <input type="hidden" class="rel-key-inp" value="${esc(key)}">
    </div>
    <div class="rel-field-val-wrap">
      ${multiline
        ? `<textarea class="rel-val-inp rel-note-area" rows="3" placeholder="${esc(placeholder || "Inserisci note anatomiche…")}">${esc(value)}</textarea>`
        : `<input type="text" ${fieldId ? `id="${esc(fieldId)}"` : ""} class="rel-val-inp${isAuto ? " rel-auto-inp" : ""}" value="${esc(value)}" placeholder="${esc(placeholder || "Inserisci rilevazione…")}"${isAuto ? " readonly" : ""}>`}
      ${isAuto ? `<span class="rel-auto-badge" title="Calcolato automaticamente in base alla Taglia selezionata">Auto</span>` : ""}
    </div>
  </div>`;
}

function serializeRilevazioniFormToMarkdown(formEl) {
  const groups = [
    { id: "target", title: "Target" },
    { id: "current", title: "Rilevazioni Attuali" },
  ];
  const outLines = [];

  for (const grp of groups) {
    const container = formEl.querySelector(`.rel-group-fields[data-group="${grp.id}"]`);
    if (!container) continue;
    const rows = [...container.querySelectorAll(".rel-field-row")];
    const items = [];
    for (const r of rows) {
      const k = (r.querySelector(".rel-key-inp")?.value || "").trim().replace(/:+$/, "");
      const selEl = r.querySelector("#rel-taglia-select");
      let vRaw = "";
      if (selEl) {
        const chosen = BONSAI_SIZE_PRESETS.find(p => p.id === selEl.value);
        vRaw = chosen ? chosen.taglia : "";
      } else {
        vRaw = (r.querySelector(".rel-val-inp")?.value || "").trim().replace(/\s*\n+\s*/g, " ");
      }
      if (!k) continue;
      const v = vRaw || "[Da rilevare]";
      items.push(`  - **${k}:** ${v}`);
    }
    if (items.length) {
      outLines.push(`- **${grp.title}:**`);
      items.forEach(x => outLines.push(x));
    }
  }
  return outLines.join("\n");
}

function renderMdSectionCard(s, p) {
  const titleLow = (s.title || "").toLowerCase().trim();
  if (titleLow === "stile" || titleLow.startsWith("stile ") || titleLow.includes("impostazione stilistica")) {
    return renderStileSectionCard(s, p);
  }
  const isRilevazioni = /rilevazion|target|dimension/.test(titleLow);
  const isSub = p.substrato && titleLow.includes("substrato");
  const rawBody = isRilevazioni ? extractRawSectionBody(p.markdown || "", s.title) : "";

  if (!isRilevazioni) {
    const isSubSec = titleLow.includes("substrato") || titleLow.includes("composizione miscela");
    const subBar = isSubSec ? renderSubstrateBarChart(s, p) : "";
    const secRaw = extractRawSectionBody(p.markdown || "", s.title);
    return `<section class="card sec generic-spec-card" data-sec-title="${esc(s.title)}">
      <div class="sec-head-row">
        <h3>${esc(s.title)}</h3>
        <button type="button" class="icon-edit-btn btn-edit-generic-sec" title="Modifica ${esc(s.title)}" aria-label="Modifica ${esc(s.title)}">✎</button>
      </div>
      <div class="generic-sec-view">${tree(s.items, false)}${subBar}</div>
      <form class="rel-edit-form generic-sec-form" hidden>
        <textarea class="rel-val-inp generic-sec-ta" rows="5">${esc(secRaw)}</textarea>
        <div class="actions" style="margin-top:8px">
          <button type="button" class="ghost btn-generic-cancel">Annulla</button>
          <button type="submit" class="primary">Salva</button>
        </div>
      </form>
    </section>`;
  }

  const { existingMap, selectedPreset } = extractSectionFieldsForForm(s, p.categoria);
  const selectedId = selectedPreset ? selectedPreset.id : "";

  const tagliaOptionsHtml = [
    `<option value="">— Seleziona la taglia bonsai —</option>`,
    ...BONSAI_SIZE_PRESETS.map(opt =>
      `<option value="${esc(opt.id)}"${opt.id === selectedId ? " selected" : ""}>${esc(opt.label)}</option>`
    ),
  ].join("");

  const targetHtml = `
    <div class="rel-field-row" data-rel-group="std">
      <div class="rel-field-label-wrap">
        <label class="rel-key-lbl" for="rel-taglia-select">Taglia</label>
        <input type="hidden" class="rel-key-inp" id="rel-taglia-hidden" value="Taglia">
      </div>
      <div class="rel-field-val-wrap">
        <select id="rel-taglia-select" class="rel-val-inp rel-select-inp">
          ${tagliaOptionsHtml}
        </select>
      </div>
    </div>
    ${renderRilevazioniFieldRow(
      "Target Altezza Finale",
      existingMap.get("target altezza finale") ?? "",
      "Seleziona la Taglia per calcolare l'altezza finale",
      { isAuto: true, fieldId: "rel-target-altezza" }
    )}
    ${renderRilevazioniFieldRow(
      "Target Calibro Tronco",
      existingMap.get("target calibro tronco") ?? "",
      "Seleziona la Taglia per calcolare il calibro tronco",
      { isAuto: true, fieldId: "rel-target-tronco" }
    )}
    ${renderRilevazioniFieldRow(
      "Larghezza Nebari",
      existingMap.get("larghezza nebari") ?? "",
      "Seleziona la Taglia per calcolare la larghezza nebari",
      { isAuto: true, fieldId: "rel-target-nebari" }
    )}
  `;

  const currentHtml = RILEVAZIONI_CURRENT_SCHEMA.map(f => {
    const val = existingMap.get(f.key.toLowerCase()) ?? "";
    return renderRilevazioniFieldRow(f.key, val, f.placeholder, { multiline: Boolean(f.multiline) });
  }).join("");

  return `<section class="card sec rilevazioni-editable-card" data-sec-title="${esc(s.title)}">
    <div class="sec-head-row">
      <h3>${esc(s.title)}</h3>
      <button type="button" class="tool btn-edit-rilevazioni" id="btn-edit-rilevazioni">
        <span>Modifica rilevazioni</span>
      </button>
    </div>
    <div id="rilevazioni-view-mode">
      ${isSub ? donut(p.substrato.componenti) : ""}
      ${s.items && s.items.length ? tree(s.items, isSub) : `<p class="empty" style="padding:10px 0">Nessuna rilevazione inserita. Clicca su <b>Modifica rilevazioni</b> per compilare i campi.</p>`}
    </div>
    <form id="rilevazioni-edit-form" class="rel-edit-form" hidden>
      <div class="rel-mode-bar">
        <span class="sub">Seleziona la <b>Taglia</b> per calcolare automaticamente i 3 parametri Target e compila le rilevazioni attuali.</span>
        <button type="button" class="tool" id="btn-toggle-rel-raw">Modalità Markdown grezzo</button>
      </div>

      <div id="rel-structured-fields">
        <div class="rel-fieldset">
          <div class="rel-fieldset-head">
            <h4>Target</h4>
          </div>
          <div class="rel-group-fields" data-group="target">
            ${targetHtml}
          </div>
        </div>

        <div class="rel-fieldset">
          <div class="rel-fieldset-head">
            <h4>Rilevazioni Attuali</h4>
          </div>
          <div class="rel-group-fields" data-group="current">
            ${currentHtml}
          </div>
        </div>
      </div>

      <div id="rel-raw-fields" hidden>
        <textarea id="rilevazioni-textarea" class="rel-textarea" rows="10" spellcheck="false">${esc(rawBody)}</textarea>
      </div>

      <div class="actions" style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
        <button type="submit" class="primary">Salva nel Markdown</button>
        <button type="button" class="tool" id="btn-cancel-rilevazioni">Annulla</button>
      </div>
    </form>
  </section>`;
}

const BONSAI_STYLE_PRESETS = [
  {
    id: "chokkan",
    stile: "Chokkan",
    label: "Chokkan — Eretto Formale",
    descrizione: "Tronco perfettamente dritto e conico con apice centrato sul nebari; palchi alternati e simmetrici che si accorciano progressivamente verso la cima.",
    minPct: 0.22,
    maxPct: 0.30,
    branchNote: "1° ramo (sashi-eda) a ~1/4–1/3 dell'altezza; 2° ramo opposto più in alto, 3° di profondità.",
    trunkChopDefault: "Spesso richiesto su materiale grezzo per creare conicità marcata e movimento apicale.",
  },
  {
    id: "moyogi",
    stile: "Moyogi",
    label: "Moyogi — Eretto Informale",
    descrizione: "Tronco sinuoso a S con conicità armonica e apice allineato sopra il nebari; rami principali inseriti sull'esterno delle curve.",
    minPct: 0.22,
    maxPct: 0.32,
    branchNote: "1° ramo sull'esterno della prima curva principale (~22–32% dell'altezza).",
    trunkChopDefault: "Consigliato su pre-bonsai vigorosi per impostare la prima curva e la conicità.",
  },
  {
    id: "shakan",
    stile: "Shakan",
    label: "Shakan — Inclinato",
    descrizione: "Tronco inclinato nettamente da un lato (15°–45°) con radici ancorate sul lato opposto e 1° ramo di bilanciamento.",
    minPct: 0.20,
    maxPct: 0.30,
    branchNote: "1° ramo di contrappeso opposto all'inclinazione a ~20–30% dell'altezza.",
    trunkChopDefault: "Utile se si parte da fusto alto per ricostruire l'apice inclinato.",
  },
  {
    id: "kengai",
    stile: "Kengai",
    label: "Kengai — Cascata",
    descrizione: "Tronco che ricade ben oltre il fondo del vaso come un albero abbarbicato su una scogliera; chioma principale sviluppata verso il basso.",
    minPct: 0.12,
    maxPct: 0.22,
    branchNote: "Punto di piega e primo ramo guida vicino al bordo vaso (12–22% della quota verticale).",
    trunkChopDefault: "Generalmente non richiesto (si sfrutta l'allungamento apicale da piegare verso il basso).",
  },
  {
    id: "han_kengai",
    stile: "Han-Kengai",
    label: "Han-Kengai — Semicascata",
    descrizione: "Tronco proiettato orizzontalmente oltre il bordo del vaso senza scendere sotto la base del contenitore, con corona apicale compatta.",
    minPct: 0.15,
    maxPct: 0.25,
    branchNote: "Ramo principale di proiezione orizzontale vicino al bordo vaso (~15–25% della quota).",
    trunkChopDefault: "Raramente necessario; si privilegia filatura e tiranti precoci.",
  },
  {
    id: "fukinagashi",
    stile: "Fukinagashi",
    label: "Fukinagashi — Battuto dal Vento",
    descrizione: "Tronco e tutti i rami direzionati dalla stessa parte a simulare l'azione costante dei venti dominanti.",
    minPct: 0.20,
    maxPct: 0.35,
    branchNote: "Rami principali orientati sottovento a partire da ~20–35% dell'altezza.",
    trunkChopDefault: "Opzionale; utile solo per ridurre fusti troppo rigidi.",
  },
  {
    id: "bunjingi",
    stile: "Bunjingi",
    label: "Bunjingi — Letterato",
    descrizione: "Tronco esile, slanciato e privo di rami nella parte inferiore, con chioma essenziale e leggera concentrata nel terzo superiore.",
    minPct: 0.58,
    maxPct: 0.72,
    branchNote: "1° ramo alto nel terzo superiore (~58–72% dell'altezza) con fusto inferiore pulito.",
    trunkChopDefault: "Non tipico (si preserva la lunghezza e la sinuosità del tronco slanciato).",
  },
  {
    id: "hokidachi",
    stile: "Hokidachi",
    label: "Hokidachi — Scopa Rovesciata",
    descrizione: "Tronco dritto che si divide a raggiera da un unico punto formando una chioma emisferica fitta e fine.",
    minPct: 0.30,
    maxPct: 0.40,
    branchNote: "Punto di biforcazione primaria a ~1/3 dell'altezza (30–40%).",
    trunkChopDefault: "Spesso richiesto a 1/3 dell'altezza per stimolare la corona radiale.",
  },
  {
    id: "sokan",
    stile: "Sokan",
    label: "Sokan — Tronco Doppio",
    descrizione: "Due tronchi (padre e figlio) di diverso diametro e altezza che emergono dallo stesso nebari con chioma unificata.",
    minPct: 0.25,
    maxPct: 0.35,
    branchNote: "1° ramo esterno sul tronco principale a ~25–35% dell'altezza.",
    trunkChopDefault: "Consigliato per differenziare l'altezza tra tronco principale e secondario.",
  },
  {
    id: "kabudachi",
    stile: "Kabudachi",
    label: "Kabudachi — Ceppaia / Multitronco",
    descrizione: "Più tronchi in numero dispari che nascono da un unico apparato radicale formando un boschetto compatto.",
    minPct: 0.25,
    maxPct: 0.38,
    branchNote: "Rami principali solo sui lati esterni della ceppaia a ~25–38% dell'altezza.",
    trunkChopDefault: "Utile alla base per stimolare polloni multipli.",
  },
  {
    id: "yose_ue",
    stile: "Yose-ue",
    label: "Yose-ue — Bosco",
    descrizione: "Composizione di più esemplari (numero dispari) piantati insieme per ricreare la profondità prospettica di un bosco.",
    minPct: 0.30,
    maxPct: 0.45,
    branchNote: "Impalcatura a ~30–45% sugli alberi perimetrali, libera verso l'interno.",
    trunkChopDefault: "Non tipico (si selezionano piante già proporzionate).",
  },
  {
    id: "ishisuki",
    stile: "Ishisuki",
    label: "Ishisuki — Abbarbicato su Roccia",
    descrizione: "Esemplare coltivato direttamente nelle cavità di una roccia che funge da contenitore naturale.",
    minPct: 0.22,
    maxPct: 0.35,
    branchNote: "Rami principali a ~22–35% dell'altezza della parte arborea.",
    trunkChopDefault: "Opzionale in fase di pre-impostazione.",
  },
  {
    id: "sekijoju",
    stile: "Sekijoju",
    label: "Sekijoju — Radici su Roccia",
    descrizione: "Radici esposte che avvolgono saldamente una roccia prima di affondare nel substrato del vaso.",
    minPct: 0.22,
    maxPct: 0.32,
    branchNote: "1° ramo a ~22–32% dell'altezza sopra il colletto sulla roccia.",
    trunkChopDefault: "Opzionale per compattare la chioma sopra la roccia.",
  },
  {
    id: "ikadabuki",
    stile: "Ikadabuki",
    label: "Ikadabuki — Zattera",
    descrizione: "Tronco coricato orizzontalmente nel terreno dai cui rami verticali si sviluppano più tronchi allineati.",
    minPct: 0.25,
    maxPct: 0.35,
    branchNote: "Rami principali dei singoli fusti a ~25–35% dell'altezza massima.",
    trunkChopDefault: "Non tipico.",
  },
  {
    id: "nejikan",
    stile: "Nejikan",
    label: "Nejikan — Tronco Contorto",
    descrizione: "Tronco fortemente ritorto su se stesso con venature elicoidali e movimento drammatico.",
    minPct: 0.25,
    maxPct: 0.35,
    branchNote: "Rami principali inseriti sulle anse esterne a ~25–35% dell'altezza.",
    trunkChopDefault: "Opzionale per accentuare la conicità.",
  },
  {
    id: "sharimiki",
    stile: "Sharimiki",
    label: "Sharimiki — Legno Secco / Scortecciato",
    descrizione: "Tronco caratterizzato da ampie vene di legno secco sbiancato (shari) affiancate a vene linfatiche vive.",
    minPct: 0.25,
    maxPct: 0.35,
    branchNote: "1° ramo vivo a ~25–35% dell'altezza in contrasto con lo shari.",
    trunkChopDefault: "Opzionale (spesso abbinato a jin apicale).",
  },
  {
    id: "sabamiki",
    stile: "Sabamiki",
    label: "Sabamiki — Tronco Cavo / Spaccato",
    descrizione: "Tronco scavato o spaccato da fulmini e intemperie che mostra una cavità centrale invecchiata.",
    minPct: 0.25,
    maxPct: 0.35,
    branchNote: "Rami principali a ~25–35% attorno alla cavità principale.",
    trunkChopDefault: "Spesso derivato da capitozzatura o apertura del tronco.",
  },
  {
    id: "bankin",
    stile: "Bankin",
    label: "Bankin — Tronco Avvolto / Spirale",
    descrizione: "Tronco piegato in spire strette e compatte tipico della scuola tradizionale.",
    minPct: 0.25,
    maxPct: 0.35,
    branchNote: "Rami principali sull'esterno delle spire a ~25–35% dell'altezza.",
    trunkChopDefault: "Raramente necessario (lavorazione tramite piegatura precoce).",
  },
];

function resolveStylePreset(rawStyle) {
  const raw = String(rawStyle || "").trim().toLowerCase();
  if (!raw) return null;
  const norm = raw.replace(/[\s\-]+/g, "_");
  for (const s of BONSAI_STYLE_PRESETS) {
    if (norm.includes(s.id) || raw.includes(s.stile.toLowerCase())) return s;
  }
  return null;
}

function getPlantReferenceHeightCm(p) {
  let targetStr = "";
  let currentStr = "";
  for (const sec of (p.sezioni || [])) {
    if (!/rilevazion|target|dimension/.test((sec.title || "").toLowerCase())) continue;
    const walk = (nodes) => {
      for (const n of (nodes || [])) {
        const kl = (n.key || "").toLowerCase();
        const v = String(n.value || "").trim();
        if (v && !/^(\[da rilevare\]|da rilevare)$/i.test(v)) {
          if (kl.startsWith("target altezza finale") || kl.startsWith("altezza target")) targetStr = v;
          else if (kl.startsWith("altezza totale") && !currentStr) currentStr = v;
        }
        if (n.children?.length) walk(n.children);
      }
    };
    walk(sec.items || []);
  }
  const parseCm = (str) => {
    if (!str) return null;
    const mRange = str.match(/(\d+(?:[.,]\d+)?)\s*[–\-]\s*(\d+(?:[.,]\d+)?)\s*cm/i);
    if (mRange) return parseFloat(mRange[2].replace(",", "."));
    const mSingle = str.match(/(\d+(?:[.,]\d+)?)\s*cm/i);
    if (mSingle) return parseFloat(mSingle[1].replace(",", "."));
    return null;
  };
  const ht = parseCm(targetStr);
  if (ht && ht > 0) return { cm: ht, label: `su target ${String(ht).replace(".", ",")} cm` };
  const sizeP = resolveSizePreset(p.categoria);
  if (sizeP) {
    const hp = parseCm(sizeP.altezza);
    if (hp && hp > 0) return { cm: hp, label: `su target ${String(hp).replace(".", ",")} cm (${sizeP.taglia})` };
  }
  const hc = parseCm(currentStr);
  if (hc && hc > 0) return { cm: hc, label: `su altezza attuale ${String(hc).replace(".", ",")} cm` };
  return { cm: null, label: "" };
}

// ---- Geometria degli stili (formule Main_v1.4): tabelle in cm a partire dall'altezza TARGET H ----
// s = lato dominante; di default "destra". Spostamenti: positivo = destra, negativo = sinistra.
function stileFormule(id, H) {
  const f = v => `${(Math.round(v * 10) / 10).toFixed(1).replace(".", ",").replace("-", "−")} cm`;
  const q = k => f(H * k);
  const side = k => (Math.abs(k) < 1e-9 ? "centro" : `${f(Math.abs(H * k))} a ${k > 0 ? "destra" : "sinistra"}`);
  const L = (a, b, y) => a * H * (1 - b * y);
  const serie = (y1, d0, r, n) => { const o = [y1]; for (let i = 1; i < n; i++) o.push(o[i - 1] + d0 * Math.pow(r, i - 1)); return o; };
  const lato = i => (i % 2 === 0 ? "Destra" : "Sinistra");
  const T = {
    chokkan: () => ({
      curve: { cols: ["Punto", "Quota da terra", "Scostamento laterale", "Diametro (% base)"], rows: [
        ["Base", f(0), "centro", "100%"],
        ["Metà altezza", q(0.5), `fino a ${q(0.03)}`, "68%"],
        ["Apice", q(1), "centro", "35%"],
      ] },
      rami: { cols: ["Ramo", "Lato", "Quota da terra", "Lunghezza"], rows: [
        ...serie(0.30, 0.20, 0.8, 4).map((y, i) => [`Ramo ${i + 1}`, lato(i + 1), q(y), f(L(0.45, 0.6, y))]),
        ["Retro-ramo", "Dietro", q(0.38), q(0.22)],
      ] },
      note: "Asse quasi rettilineo, rastremazione conica. Moderata presenza di Jin/Shari; simmetria frontale evitata.",
    }),
    moyogi: () => {
      const ys = [0, 0.22, 0.48, 0.74, 1.0], xk = [0, 0.10, -0.14, 0.09, -0.03];
      return {
        curve: { cols: ["Nodo", "Quota da terra", "Spostamento laterale"], rows: ys.map((y, i) => [`Nodo ${i + 1}`, q(y), side(xk[i])]) },
        rami: { cols: ["Ramo", "Lato", "Quota da terra", "Lunghezza"], rows: [[0.24, "Destra"], [0.48, "Sinistra"], [0.74, "Destra"]].map(([y, l], i) => [`Ramo ${i + 1}`, l, q(y), f(L(0.42, 0.55, y))]) },
        note: "Rami inseriti all'esterno di ogni curva. Curva sempre più stretta salendo; Jin/Shari elevati se presenti.",
      };
    },
    kengai: () => ({
      curve: { cols: ["Punto", "Quota da terra", "Spostamento laterale"], rows: [
        ["Base", f(0), "centro"],
        ["Spalla (apice della salita)", q(0.35), side(0.25)],
        ...[0, 0.5, 1].map(t => [t === 0 ? "Inizio discesa" : t === 1 ? "Apice sotto il vaso" : "Metà discesa", f(H * (0.35 - 1.55 * t)), side(0.30 + 0.55 * t)]),
      ] },
      rami: { cols: ["Ramo", "Lato", "Quota da terra", "Lunghezza"], rows: [
        ["Ramo 1 (spalla)", "Esterno curva", q(0.25), "come un eretto"],
        ["Rami in discesa", "Esterno curva", `da ${q(0.25)} a ${f(-1.2 * H)}`, "−20% rispetto a un eretto"],
      ] },
      note: "Apice basso sotto il fondo vaso; attenzione ai tessuti vivi e al Trunk Chop.",
    }),
    ishisuki: () => {
      const hm = [1.0, 0.775, 0.55];
      return {
        curve: { cols: ["Fusto", "Altezza", "Ampiezza curva", "Verso"], rows: hm.map((k, m) => [`Fusto ${m + 1}`, q(k), f(0.08 * k * H), m % 2 ? "Sinistra" : "Destra"]) },
        rami: { cols: ["Fusto", "Lato", "Quota 1° ramo", "Lunghezza"], rows: hm.map((k, m) => [`Fusto ${m + 1}`, "Esterno gruppo", f(0.32 * k * H), "da modulare tra i fusti"]) },
        note: "Tre fusti (predefinito) ancorati alla roccia. Base definita dal profilo della pietra, non solo dal vaso.",
      };
    },
    shakan: () => {
      const ys = serie(0.28, 0.18, 0.82, 4);
      return {
        curve: { cols: ["Parametro", "Valore"], rows: [
          ["Inclinazione", "25° – 45° verso destra"],
          ["Spostamento dell'apice", `${f(H * Math.tan(25 * Math.PI / 180))} – ${f(H * Math.tan(45 * Math.PI / 180))} a destra`],
          ["Micro-ondulazione", `fino a ${q(0.04)}`],
        ] },
        rami: { cols: ["Ramo", "Lato", "Quota da terra", "Lunghezza"], rows: [
          ["Ramo sotto-vento", "Sinistra", q(0.28), q(0.45)],
          ...ys.slice(1).map((y, i) => [`Ramo ${i + 2}`, lato(i), q(y), "decrescente"]),
        ] },
        note: "Il ramo sotto-vento bilancia otticamente l'inclinazione. Massima compatibilità con Jin/Shari e Trunk Chop.",
      };
    },
    ikadabuki: () => {
      const xj = [-0.5, -0.25, 0, 0.25, 0.5], Hj = xj.map(x => 1 - 0.3 * Math.abs(x) / 0.5);
      return {
        curve: { cols: ["Elemento", "Posizione", "Altezza"], rows: [
          ["Tronco madre orizzontale", `da ${side(-0.5)} a ${side(0.5)}`, q(0.05)],
          ...xj.map((x, j) => [`Fusto ${j + 1}`, side(x), q(Hj[j])]),
        ] },
        rami: { cols: ["Fusto", "Lato", "Quota 1° ramo", "Note"], rows: xj.map((x, j) => [`Fusto ${j + 1}`, "Esterno al gruppo", f(0.35 * Hj[j] * H), "rami interni −40%"]) },
        note: "Cinque fusti (predefinito) più bassi verso le estremità. Radici lungo il tratto orizzontale; Jin su rami di scarto.",
      };
    },
    bunjingi: () => ({
      curve: { cols: ["Parametro", "Valore"], rows: [
        ["Diametro alla base", q(0.1)],
        ["Curva massima", `${side(0.22)} a ${q(0.5)} da terra`],
        ["Nodi", "pochi, curva ampia e morbida"],
      ] },
      rami: { cols: ["Ramo", "Lato", "Quota da terra", "Lunghezza"], rows: [
        ["Ramo 1", "Destra", q(0.68), `fino a ${q(0.22)}`],
        ["Ramo 2", "Sinistra", q(0.82), `fino a ${q(0.22)}`],
      ] },
      note: "Fusto esile e slanciato, 1–3 rami in tutto, chioma nel quarto superiore. Elevato spazio vuoto inferiore; eventuale Jin apicale.",
    }),
    fukinagashi: () => {
      const dx = y => `${f(H * 0.45 * Math.pow(y, 1.6))} – ${f(H * 0.85 * Math.pow(y, 1.6))} a destra`;
      return {
        curve: { cols: ["Punto", "Quota da terra", "Spostamento laterale"], rows: [0, 0.25, 0.5, 0.75, 1].map(y => [y === 0 ? "Base" : y === 1 ? "Apice" : `${y * 100}% altezza`, q(y), y === 0 ? "centro" : dx(y)]) },
        rami: { cols: ["Ramo", "Lato", "Quota da terra", "Lunghezza"], rows: [
          ["Ramo 1", "Destra (vento)", q(0.26), f(L(0.5, 0.5, 0.26))],
          ["Ramo alto", "Destra (vento)", q(0.6), f(L(0.5, 0.5, 0.6))],
        ] },
        note: "Tutti i rami verso lo stesso lato, angolo più acuto verso l'alto; leggera torsione del tronco. Coerenza direzionale assoluta; legno secco sul lato opposto.",
      };
    },
    kabudachi: () => {
      const Hj = [1.0, 0.725, 0.45], x0 = [0, -0.35, 0.35];
      return {
        curve: { cols: ["Tronco", "Altezza", "Posizione"], rows: Hj.map((k, j) => [j ? `Tronco ${j + 1}` : "Tronco principale", q(k), side(x0[j])]) },
        rami: { cols: ["Tronco", "Rami periferici", "Rami interni"], rows: Hj.map((k, j) => [j ? `Tronco ${j + 1}` : "Tronco principale", f(0.35 * k * H), f(0.15 * k * H)]) },
        note: "Ceppo unico con tre tronchi (predefinito). Valorizzazione della corteccia liscia; bassa incidenza Jin.",
      };
    },
    hokidachi: () => ({
      curve: { cols: ["Parametro", "Valore"], rows: [
        ["Tronco dritto fino a", `${q(0.35)} – ${q(0.45)}`],
        ["Larghezza massima chioma", `${q(0.85)} – ${q(1.10)}`],
        ["Apice", q(1)],
      ] },
      rami: { cols: ["Biforcazione", "Quota da terra", "Angolo di apertura"], rows: [0.40, 0.58, 0.75, 0.90].map((y, i) => [`Nodo ${i + 1}`, q(y), "±25° – 55°"]) },
      note: "Ramificazione radiale a ventaglio o cupola. Struttura pulita, senza Jin/Shari invadenti.",
    }),
    sokan: () => ({
      curve: { cols: ["Tronco", "Altezza", "Inclinazione", "Verso"], rows: [
        ["Padre", q(1), "10° – 20°", "Destra"],
        ["Figlio", `${q(0.55)} – ${q(0.75)}`, "25° – 40°", "Sinistra"],
      ] },
      rami: { cols: ["Tronco", "Quota 1° ramo", "Note"], rows: [
        ["Padre", q(0.30), "rami alternati"],
        ["Figlio", `${f(0.28 * 0.55 * H)} – ${f(0.28 * 0.75 * H)}`, "sfasati rispetto al padre"],
      ] },
      note: "Due tronchi dalla stessa base. Evitare rami in collisione nella zona di biforcazione basale.",
    }),
    sekijoju: () => {
      const r = yr => yr + 0.15 * (1 - yr), Lr = yr => 0.38 * (1 - yr) * (1 - 0.5 * r(yr)) * H;
      return {
        curve: { cols: ["Parametro", "Valore"], rows: [
          ["Radici avvolgenti la roccia", `da terra fino a ${q(0.35)} – ${q(0.60)}`],
          ["Tronco libero", "sopra le radici, curva leggera"],
        ] },
        rami: { cols: ["Ramo", "Quota da terra", "Lunghezza"], rows: [
          ["Ramo 1", `${q(r(0.35))} – ${q(r(0.60))}`, `${f(Lr(0.60))} – ${f(Lr(0.35))}`],
          ["Rami successivi", "alternati, sopra le radici", "decrescente"],
        ] },
        note: "Focus su radicazione e aderenza alla pietra.",
      };
    },
    han_kengai: () => ({
      curve: { cols: ["Punto", "Quota da terra", "Spostamento laterale"], rows: [
        ["Bordo vaso", f(0), side(0.20)],
        ["Metà discesa", `${f(-0.175 * H)} – ${f(-0.325 * H)}`, side(0.525)],
        ["Fine discesa", `${f(-0.35 * H)} – ${f(-0.65 * H)}`, side(0.85)],
      ] },
      rami: { cols: ["Ramo", "Lato", "Quota da terra", "Lunghezza"], rows: [
        ["Rami lungo la discesa", "Lato discesa", "lungo la discesa", `${q(0.30)} – ${q(0.42)}`],
        ["Ramo di compensazione", "Lato opposto", q(0.25), "—"],
      ] },
      note: "Semicascata. Mantiene la massa vegetativa entro o poco sotto il bordo vaso.",
    }),
    yose_ue: () => {
      const Hj = [1.0, 0.88, 0.88, 0.76, 0.76, 0.64, 0.64];
      return {
        curve: { cols: ["Albero", "Altezza", "Posizione"], rows: Hj.map((k, j) => [j ? `Albero ${j + 1}` : "Albero centrale", q(k), "cluster irregolare"]) },
        rami: { cols: ["Albero", "Quota 1° ramo", "Note"], rows: Hj.map((k, j) => [j ? `Albero ${j + 1}` : "Albero centrale", f(0.35 * k * H), "rami esterni più sviluppati"]) },
        note: "Sette alberi (predefinito) in un'unica chioma d'insieme. Armonia del gruppo e profondità prospettica (z maggiore al centro); evitare griglie regolari.",
      };
    },
  };
  return T[id] ? T[id]() : null;
}

// ---- Disegno vettoriale dello stile, generato dalle stesse formule (coordinate normalizzate: H = 1) ----
function stileDisegnoGeom(id) {
  const rad = d => d * Math.PI / 180;
  const crs = (pts, n = 14) => {                    // Catmull-Rom → polilinea
    if (pts.length < 3) return pts.slice();
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let k = 0; k < n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        out.push([0, 1].map(c => 0.5 * ((2 * p1[c]) + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  };
  const fn = (fx, y0, y1, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const y = y0 + (y1 - y0) * i / n; return [fx(y), y]; });
  const serie = (y1, d0, r, n) => { const o = [y1]; for (let i = 1; i < n; i++) o.push(o[i - 1] + d0 * Math.pow(r, i - 1)); return o; };
  const L = (a, b, y) => a * (1 - b * y);
  const T = (pts, w0, w1, extra = {}) => ({ pts, w0, w1, ...extra });
  const B = (tr, y, side, len, ang = 12, extra = {}) => ({ tr, y, side, len, ang, ...extra });
  const G = {
    chokkan: () => {
      const ys = serie(0.30, 0.20, 0.8, 4);
      return { trunks: [T(fn(y => 0.03 * Math.sin(Math.PI * y), 0, 1), 0.07, 0.012)],
        branches: [...ys.map((y, i) => B(0, y, i % 2 ? -1 : 1, L(0.45, 0.6, y), 8)), B(0, 0.38, 1, 0.22, 25, { back: true })] };
    },
    moyogi: () => {
      const ys = [0, 0.22, 0.48, 0.74, 1], xk = [0, 0.10, -0.14, 0.09, -0.03];
      return { trunks: [T(crs(ys.map((y, i) => [xk[i], y])), 0.07, 0.012)],
        branches: [[0.24, 1], [0.48, -1], [0.74, 1]].map(([y, sd]) => B(0, y, sd, L(0.42, 0.55, y), 14)) };
    },
    kengai: () => {
      const path = crs([[0, 0], [0.07, 0.17], [0.22, 0.33], [0.32, 0.30], [0.43, 0.0], [0.575, -0.425], [0.72, -0.8], [0.85, -1.2]]);
      return { trunks: [T(path, 0.07, 0.012)],
        branches: [B(0, 0.25, 1, 0.34, 20), B(0, 0, -1, 0.22, 10, { u: 0.55 }), B(0, 0, 1, 0.2, 5, { u: 0.7 }), B(0, 0, -1, 0.17, 0, { u: 0.85 })] };
    },
    ishisuki: () => {
      const hm = [1.0, 0.775, 0.55], x0 = [-0.04, -0.30, 0.26], sg = [1, -1, 1];
      return { rock: { w: 0.62, h: 0.2 },
        trunks: hm.map((h, m) => T(fn(y => x0[m] + 0.08 * sg[m] * h * Math.sin(Math.PI * y / h), 0, h), 0.05, 0.01)),
        branches: hm.map((h, m) => B(m, 0.32 * h, x0[m] < 0 ? -1 : 1, 0.28 * h, 12)) };
    },
    shakan: () => {
      const t = Math.tan(rad(35)), ys = serie(0.28, 0.18, 0.82, 4);
      return { trunks: [T(fn(y => y * t + 0.02 * Math.sin(5 * y), 0, 1), 0.07, 0.012)],
        branches: ys.map((y, i) => B(0, y, i % 2 === 0 ? -1 : 1, i === 0 ? 0.45 : L(0.4, 0.6, y), 10)) };
    },
    ikadabuki: () => {
      const xj = [-0.5, -0.25, 0, 0.25, 0.5], Hj = xj.map(x => 1 - 0.3 * Math.abs(x) / 0.5);
      return { trunks: [T([[-0.5, 0.05], [0.5, 0.05]], 0.05, 0.05, { horizontal: true }),
          ...xj.map((x, j) => T(fn(y => x + 0.012 * Math.sin(3 * y + j), 0.05, Hj[j]), 0.035, 0.008))],
        branches: xj.map((x, j) => B(j + 1, 0.35 * Hj[j], x < 0 ? -1 : x > 0 ? 1 : 1, 0.14 * Hj[j] + 0.04, 12)) };
    },
    bunjingi: () => ({ trunks: [T(fn(y => 0.22 * Math.sin(Math.PI * y), 0, 1), 0.035, 0.008)],
      branches: [B(0, 0.68, 1, 0.22, 14), B(0, 0.82, -1, 0.2, 14)] }),
    fukinagashi: () => ({ trunks: [T(fn(y => 0.65 * Math.pow(y, 1.6), 0, 1), 0.07, 0.012)],
      branches: [B(0, 0.26, 1, L(0.5, 0.5, 0.26), 14), B(0, 0.6, 1, L(0.5, 0.5, 0.6), 24)] }),
    kabudachi: () => {
      const Hj = [1.0, 0.725, 0.45], x0 = [0, -0.35, 0.35];
      return { trunks: Hj.map((h, j) => T(fn(y => x0[j] * Math.min(1, Math.pow(y / 0.3, 1.5)), 0, h), j ? 0.05 : 0.07, 0.01)),
        branches: Hj.flatMap((h, j) => [B(j, 0.35 * h, x0[j] <= 0 ? -1 : 1, 0.35 * h * 0.8, 12), B(j, 0.5 * h, x0[j] <= 0 ? 1 : -1, 0.15 * h * 1.2, 12)]) };
    },
    hokidachi: () => {
      const nodes = [[0.40, 55], [0.58, 42], [0.75, 33], [0.90, 25]];
      return { trunks: [T(fn(y => 0, 0, 0.40), 0.07, 0.04),
          ...nodes.flatMap(([y, a]) => [-1, 1].map(sd => T([[0, y - 0.1], [sd * 0.12 * Math.sin(rad(a)), y], [sd * 0.3 * Math.sin(rad(a)), y + 0.3 * Math.cos(rad(a))]], 0.03, 0.01)))],
        branches: [], crown: true };
    },
    sokan: () => ({ trunks: [T(fn(y => y * Math.tan(rad(15)), 0, 1), 0.07, 0.012), T(fn(y => -y * Math.tan(rad(32)), 0, 0.65), 0.05, 0.01)],
      branches: [B(0, 0.30, -1, 0.38, 10), B(0, 0.5, 1, 0.3, 10), B(0, 0.7, -1, 0.22, 10), B(1, 0.28 * 0.65, -1, 0.2, 12)] }),
    sekijoju: () => {
      const yr = 0.45, y1 = yr + 0.15 * (1 - yr);
      return { rock: { w: 0.56, h: yr }, trunks: [T(fn(y => 0.02 * Math.sin(4 * y), yr, 1), 0.05, 0.012)],
        branches: [B(0, y1, 1, 0.38 * (1 - yr) * (1 - 0.5 * y1) * 2, 12), B(0, y1 + 0.17, -1, 0.2, 12), B(0, y1 + 0.32, 1, 0.14, 12)] };
    },
    han_kengai: () => {
      const path = crs([[0, 0], [0.06, 0.13], [0.2, 0.2], [0.38, -0.05], [0.525, -0.25], [0.7, -0.42], [0.85, -0.5]]);
      return { trunks: [T(path, 0.07, 0.012)],
        branches: [B(0, 0.25, -1, 0.2, 14), B(0, 0, 1, 0.34, 8, { u: 0.55 }), B(0, 0, -1, 0.3, 0, { u: 0.75 })] };
    },
    yose_ue: () => {
      const xs = [0, -0.2, 0.22, -0.42, 0.42, -0.1, 0.12], Hj = [1.0, 0.88, 0.88, 0.76, 0.76, 0.64, 0.64], far = [0, 0, 0, 0, 0, 1, 1];
      return { trunks: xs.map((x, j) => T(fn(y => x + 0.015 * Math.sin(4 * y + j), 0, Hj[j]), 0.04 * Hj[j] + 0.012, 0.006, { far: far[j] })),
        branches: xs.map((x, j) => B(j, 0.35 * Hj[j], x <= 0 ? -1 : 1, 0.2 * Hj[j], 12, { far: far[j] })) };
    },
  };
  return G[id] ? G[id]() : null;
}

function renderStileSvg(id, hCm) {
  const g = stileDisegnoGeom(id);
  if (!g) return "";
  const at = (tr, y, u) => {                           // punto del tronco a quota y (o a frazione u del percorso)
    const pts = tr.pts;
    if (u != null) {
      const lens = [0]; for (let i = 1; i < pts.length; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      const target = u * lens[lens.length - 1];
      let i = 1; while (i < lens.length - 1 && lens[i] < target) i++;
      const t = (target - lens[i - 1]) / ((lens[i] - lens[i - 1]) || 1);
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if ((a[1] - y) * (b[1] - y) <= 0 && a[1] !== b[1]) { const t = (y - a[1]) / (b[1] - a[1]); return [a[0] + (b[0] - a[0]) * t, y]; }
    }
    return pts[pts.length - 1];
  };
  const rad = d => d * Math.PI / 180;
  // elementi: rami con punto finale e chioma
  const brs = g.branches.map((b, i) => {
    const tr = g.trunks[b.tr];
    const [bx, by] = at(tr, b.y, b.u);
    const ex = bx + b.side * b.len * Math.cos(rad(b.ang)), ey = by + b.len * Math.sin(rad(b.ang)) * (b.u != null ? 0.4 : 1);
    return { ...b, bx, by, ex, ey, n: i + 1 };
  });
  // limiti
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  const ext = (x, y, r = 0) => { x0 = Math.min(x0, x - r); x1 = Math.max(x1, x + r); y0 = Math.min(y0, y - r * 0.6); y1 = Math.max(y1, y + r * 0.6); };
  g.trunks.forEach(t => t.pts.forEach(([x, y]) => ext(x, y, 0.06)));
  brs.forEach(b => ext(b.ex, b.ey, Math.max(0.08, b.len * 0.45)));
  g.trunks.forEach(t => { const e = t.pts[t.pts.length - 1]; ext(e[0], e[1], 0.14); });
  if (g.rock) ext(0, 0, g.rock.w / 2);
  ext(0, 0, 0.3);
  y0 = Math.min(y0, -0.16);
  const W = 420, Hmax = 360, padX = 70, padY = 26;
  const bw = x1 - x0, bh = y1 - y0;
  const k = Math.min((W - padX * 2) / bw, (Hmax - padY * 2) / bh);
  const Wv = W, Hv = bh * k + padY * 2;
  const X = x => padX + (x - x0) * k + ((W - padX * 2) - bw * k) / 2;
  const Y = y => padY + (y1 - y) * k;
  const f1 = v => (Math.round(v * 10) / 10).toFixed(1).replace(".", ",");

  const trunkPath = t => {
    const n = t.pts.length, L = [], R = [];
    t.pts.forEach((pt, i) => {
      const a = t.pts[Math.max(0, i - 1)], b = t.pts[Math.min(n - 1, i + 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1]; const m = Math.hypot(dx, dy) || 1; dx /= m; dy /= m;
      const w = (t.w0 + (t.w1 - t.w0) * (i / (n - 1))) / 2;
      L.push([pt[0] - dy * w, pt[1] + dx * w]); R.push([pt[0] + dy * w, pt[1] - dx * w]);
    });
    const poly = [...L, ...R.reverse()];
    return "M" + poly.map(([x, y]) => `${X(x).toFixed(1)},${Y(y).toFixed(1)}`).join("L") + "Z";
  };
  const pad = (cx, cy, rx, ry, op) => `<ellipse cx="${X(cx).toFixed(1)}" cy="${Y(cy).toFixed(1)}" rx="${(rx * k).toFixed(1)}" ry="${(ry * k).toFixed(1)}" fill="#5f8f55" fill-opacity="${op}" stroke="#86b97a" stroke-opacity=".55" stroke-width="1"/>`;

  const parts = [];
  // pavimento + vaso
  const potW = 0.5, potH = 0.12;
  if (g.rock) {
    const rw = g.rock.w / 2, rh = g.rock.h;
    parts.push(`<path d="M${X(-rw)},${Y(0)} C${X(-rw)},${Y(rh * 0.7)} ${X(-rw * 0.5)},${Y(rh)} ${X(-rw * 0.1)},${Y(rh * 0.95)} C${X(rw * 0.4)},${Y(rh * 1.0)} ${X(rw)},${Y(rh * 0.6)} ${X(rw)},${Y(0)}Z" fill="#4b4640" stroke="#8a8174" stroke-width="1.2"/>`);
  }
  parts.push(`<path d="M${X(-potW / 2)},${Y(0)} L${X(potW / 2)},${Y(0)} L${X(potW / 2 - 0.03)},${Y(-potH)} L${X(-potW / 2 + 0.03)},${Y(-potH)}Z" fill="#26211c" stroke="#d4b475" stroke-opacity=".6" stroke-width="1.2"/>`);
  parts.push(`<line x1="${X(x0 - 0.05)}" y1="${Y(0)}" x2="${X(x1 + 0.05)}" y2="${Y(0)}" stroke="#d4b475" stroke-opacity=".25" stroke-dasharray="3 4"/>`);
  // retro: alberi lontani
  g.trunks.filter(t => t.far).forEach(t => parts.push(`<path d="${trunkPath(t)}" fill="#6b5237" opacity=".55"/>`));
  brs.filter(b => b.far).forEach(b => parts.push(pad(b.ex, b.ey, 0.1, 0.05, 0.35)));
  // rami e chiome
  brs.filter(b => !b.far).forEach(b => {
    const cx = (b.bx + b.ex) / 2, cy = (b.by + b.ey) / 2 + 0.02;
    parts.push(`<path d="M${X(b.bx)},${Y(b.by)} Q${X(cx)},${Y(cy)} ${X(b.ex)},${Y(b.ey)}" fill="none" stroke="#8a6a45" stroke-width="${b.back ? 1.2 : 2.2}"${b.back ? ' stroke-dasharray="3 3"' : ""} stroke-linecap="round"/>`);
    const rx = Math.max(0.075, b.len * 0.5);
    parts.push(pad((b.bx + b.ex) / 2 + (b.ex - b.bx) * 0.25, (b.by + b.ey) / 2 + 0.01, rx, rx * 0.42, b.back ? 0.25 : 0.5));
  });
  g.trunks.filter(t => !t.far).forEach(t => parts.push(`<path d="${trunkPath(t)}" fill="#8a6a45" stroke="#b08d5e" stroke-width=".8"/>`));
  // chiome apicali
  g.trunks.filter(t => !t.far && !t.horizontal).forEach(t => { const e = t.pts[t.pts.length - 1]; parts.push(pad(e[0], e[1] + 0.02, 0.11, 0.06, 0.55)); });
  if (g.crown) parts.push(pad(0, 0.8, 0.46, 0.17, 0.18));
  // quote sui rami
  brs.filter(b => !b.far && !b.back).forEach(b => {
    parts.push(`<circle cx="${X(b.bx)}" cy="${Y(b.by)}" r="8" fill="#1d1a16" stroke="#d4b475" stroke-width="1"/><text x="${X(b.bx)}" y="${Y(b.by) + 3.5}" text-anchor="middle" font-size="10" fill="#d4b475">${b.n}</text>`);
  });
  // quota H (o, per le cascate, la caduta sotto il bordo vaso)
  const topY = Math.max(...g.trunks.flatMap(t => t.pts.map(q => q[1])));
  if (topY >= 0.9) {
    const hx = X(x1) + 22;
    parts.push(`<line x1="${hx}" y1="${Y(0)}" x2="${hx}" y2="${Y(1)}" stroke="#d4b475" stroke-opacity=".7"/><line x1="${hx - 4}" y1="${Y(0)}" x2="${hx + 4}" y2="${Y(0)}" stroke="#d4b475"/><line x1="${hx - 4}" y1="${Y(1)}" x2="${hx + 4}" y2="${Y(1)}" stroke="#d4b475"/>`);
    parts.push(`<text x="${hx + 6}" y="${(Y(0) + Y(1)) / 2}" font-size="11" fill="#d4b475" transform="rotate(90 ${hx + 6} ${(Y(0) + Y(1)) / 2})" text-anchor="middle">H = ${f1(hCm)} cm</text>`);
  } else {
    const low = Math.min(...g.trunks.flatMap(t => t.pts.map(q => q[1])));
    const hx = X(x0) - 4;
    parts.push(`<line x1="${hx}" y1="${Y(0)}" x2="${hx}" y2="${Y(low)}" stroke="#d4b475" stroke-opacity=".7"/><line x1="${hx - 4}" y1="${Y(0)}" x2="${hx + 4}" y2="${Y(0)}" stroke="#d4b475"/><line x1="${hx - 4}" y1="${Y(low)}" x2="${hx + 4}" y2="${Y(low)}" stroke="#d4b475"/>`);
    parts.push(`<text x="${hx - 6}" y="${(Y(0) + Y(low)) / 2}" font-size="11" fill="#d4b475" transform="rotate(-90 ${hx - 6} ${(Y(0) + Y(low)) / 2})" text-anchor="middle">caduta ${f1(-low * hCm)} cm</text>`);
  }
  return `<svg class="stile-svg" viewBox="0 0 ${Wv} ${Hv.toFixed(0)}" role="img" aria-label="Disegno dello stile con le quote calcolate">${parts.join("")}</svg>`;
}

function stileTableHtml(t) {
  if (!t || !t.rows.length) return "";
  return `<div class="stile-table-wrap"><table class="stile-table">
    <thead><tr>${t.cols.map(c => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${t.rows.map(r => `<tr>${r.map((c, i) => `<${i ? "td" : "th scope=\"row\""}>${esc(c)}</${i ? "td" : "th"}>`).join("")}</tr>`).join("")}</tbody>
  </table></div>`;
}

function computeStyleBranchHeightText(stylePreset, refHeight) {
  const minPct = stylePreset ? stylePreset.minPct : 0.25;
  const maxPct = stylePreset ? stylePreset.maxPct : 0.33;
  const note = stylePreset ? stylePreset.branchNote : "1° ramo a ~1/4–1/3 dell'altezza totale.";
  if (refHeight && refHeight.cm) {
    const hMin = (Math.round(refHeight.cm * minPct * 10) / 10).toString().replace(".", ",");
    const hMax = (Math.round(refHeight.cm * maxPct * 10) / 10).toString().replace(".", ",");
    return `${hMin} – ${hMax} cm dal colletto (${refHeight.label}) · ${note}`;
  }
  return `~${Math.round(minPct * 100)}–${Math.round(maxPct * 100)}% dell'altezza finale · ${note}`;
}

function computeStyleTrunkChopSummary(p, stylePreset) {
  // Solo Sì / No: Sì se c'è un Trunk Chop registrato in Interventi o previsto nel Calendario Operazioni
  const userItems = Array.isArray(p.interventi_utente) ? p.interventi_utente : [];
  if (userItems.some(it => /trunk chop|capitozz/i.test(`${it.tipo || ""} ${it.titolo || ""} ${it.dettaglio || ""}`))) return "Sì";
  const st = String(p.operazioni_matrice?.categorie?.trunk_chop?.stato || "").trim();
  return /^(s[ìi]\b|necessari|richiest|consigliat|previst|da eseguire|pianificat)/i.test(st) ? "Sì" : "No";
}

function renderStileSectionCard(s, p) {
  const cleanVal = (v) => {
    const sv = String(v || "").trim();
    if (!sv || /^(\[da definire\]|\[da rilevare\]|da definire|da rilevare|n\/d|nd|-|—)$/i.test(sv)) return "";
    return sv;
  };

  let rawStile = p.stile || "";
  let rawDesc = "";
  for (const it of (s?.items || [])) {
    const kl = (it.key || "").toLowerCase();
    const v = cleanVal(it.value);
    if (v) {
      if (kl === "stile" || kl === "stile scelto" || kl === "stile bonsai") rawStile = v;
      else if (kl.startsWith("descrizione")) rawDesc = v;
    }
  }

  const preset = resolveStylePreset(rawStile);
  const selectedId = preset ? preset.id : "";
  const effectiveDesc = rawDesc || (preset ? preset.descrizione : "");
  const refHeight = getPlantReferenceHeightCm(p);
  const branchText = computeStyleBranchHeightText(preset, refHeight);
  const trunkChopText = computeStyleTrunkChopSummary(p, preset);

  const stileDisplayVal = preset
    ? `${preset.stile} (${preset.label.split("—")[1]?.trim() || ""})`.replace(/\s*\(\)/, "")
    : (rawStile || "[Da definire]");

  const parseMeasureCm = (raw) => {
    if (!raw) return null;
    const str = String(raw).trim();
    const mRange = str.match(/(\d+(?:[.,]\d+)?)\s*[–\-]\s*(\d+(?:[.,]\d+)?)\s*cm/i);
    if (mRange) return parseFloat(mRange[2].replace(",", "."));
    const mCm = str.match(/(\d+(?:[.,]\d+)?)\s*cm/i);
    if (mCm) return parseFloat(mCm[1].replace(",", "."));
    const mMm = str.match(/(\d+(?:[.,]\d+)?)\s*mm/i);
    if (mMm) return parseFloat(mMm[1].replace(",", ".")) / 10;
    return null;
  };
  const secRilForStile = (p.sezioni || []).find(sec => /rilevazion|target|dimension/i.test(sec.title || ""));
  const misDataForStile = typeof extractMisurazioniData === "function" ? extractMisurazioniData(secRilForStile, p) : null;
  const misAltTotCm = parseMeasureCm(misDataForStile?.altezzaTotale);
  const misAltTroCm = parseMeasureCm(misDataForStile?.altezzaTronco);
  const refObjCm = (refHeight && typeof refHeight === "object") ? refHeight.cm : (typeof refHeight === "number" ? refHeight : null);
  // Il calcolo usa l'altezza TARGET (prodotto finito); solo in sua assenza si ripiega sulle misurazioni attuali
  const hCm = (refObjCm && refObjCm > 0)
    ? refObjCm
    : ((misAltTotCm && misAltTotCm > 0) ? misAltTotCm : ((misAltTroCm && misAltTroCm > 0) ? misAltTroCm : 18));
  const refSourceLabel = (refObjCm && refObjCm > 0)
    ? `${String(refObjCm).replace(".", ",")} cm (Target ${/target/i.test(refHeight?.label || "") ? "Altezza Finale" : "Classe"})`
    : ((misAltTotCm && misAltTotCm > 0)
      ? `${String(misAltTotCm).replace(".", ",")} cm (Altezza Totale attuale, target non definito)`
      : `${String(hCm).replace(".", ",")} cm (predefinito, target non definito)`);

  const fmtCm = (v) => `${(Math.round(v * 10) / 10).toFixed(1).replace(".", ",")} cm`;
  const rangeCm = (pMin, pMax) => `${fmtCm(hCm * pMin)} – ${fmtCm(hCm * pMax)}`;

  const b1MinPct = preset?.minPct || 0.22;
  const b1MaxPct = preset?.maxPct || 0.32;
  const b2MinPct = Math.min(0.68, b1MaxPct + 0.14);
  const b2MaxPct = Math.min(0.80, b1MaxPct + 0.22);
  const b3MinPct = Math.min(0.82, b2MaxPct + 0.08);
  const b3MaxPct = Math.min(0.92, b2MaxPct + 0.15);

  const curveChildren = (() => {
    if (selectedId === "chokkan") {
      return [
        { key: "Andamento tronco", value: "Dritto verticale (nessuna curva laterale; conicità continua dal colletto all'apice)", children: [] },
      ];
    }
    if (selectedId === "bunjingi") {
      return [
        { key: "1ª curva calligrafica", value: `${rangeCm(0.28, 0.45)} da terra (movimento slanciato del fusto spoglio)`, children: [] },
        { key: "2ª curva / flessione apicale", value: `${rangeCm(0.55, 0.72)} da terra (rientro verso la chioma superiore)`, children: [] },
      ];
    }
    if (selectedId === "kengai" || selectedId === "han_kengai") {
      return [
        { key: "Piega principale al bordo vaso", value: `${rangeCm(0.12, 0.22)} da terra (cambio direzione verso il basso)`, children: [] },
        { key: "2ª ansa di ricaduta", value: `${rangeCm(0.35, 0.50)} lungo lo sviluppo del tronco`, children: [] },
      ];
    }
    if (selectedId === "shakan") {
      return [
        { key: "Inclinazione al colletto", value: `0 – ${fmtCm(hCm * 0.15)} da terra (uscita inclinata a 15°–45° rispetto al vaso)`, children: [] },
        { key: "Controcurva apicale", value: `${rangeCm(0.65, 0.80)} da terra (raddrizzamento leggero della cima)`, children: [] },
      ];
    }
    return [
      { key: "1ª curva principale", value: `${rangeCm(0.15, 0.28)} da terra (imposta direzione e movimento di base)`, children: [] },
      { key: "2ª curva di rientro", value: `${rangeCm(0.42, 0.58)} da terra (riporta l'asse verso l'apice)`, children: [] },
    ];
  })();

  const branchChildren = [
    { key: "1° ramo (sashi-eda)", value: `${rangeCm(b1MinPct, b1MaxPct)} da terra (sull'esterno della 1ª curva)`, children: [] },
    { key: "2° ramo (uke-eda)", value: `${rangeCm(b2MinPct, b2MaxPct)} da terra (lato opposto, sull'esterno della 2ª curva)`, children: [] },
    { key: "3° ramo (ushiro-eda)", value: `${rangeCm(b3MinPct, b3MaxPct)} da terra (posteriore, per dare profondità)`, children: [] },
  ];

  const formule = stileFormule(selectedId, hCm);
  const nomeStile = preset ? preset.stile : (rawStile || "");
  const viewItems = [
    { key: "Altezza di Riferimento", value: refSourceLabel, children: [] },
    ...(formule ? [{ key: "Lato dominante", value: "Destra (la sinistra è lo specchio)", children: [] }] : []),
    ...(formule ? [] : [
      { key: "Curve del Tronco (da terra)", value: "", children: curveChildren },
      { key: "Impalcatura Rami (da terra)", value: "", children: branchChildren },
    ]),
  ];
  const stileViewHtml = formule
    ? `${tree(viewItems, false)}
       <figure class="stile-draw">${renderStileSvg(selectedId, hCm)}<figcaption>Sagoma indicativa del prodotto finito (Target H = ${String(hCm).replace(".", ",")} cm), lato dominante destra. I numeri sui rami corrispondono alla tabella.</figcaption></figure>
       <h4 class="stile-sub">Curve del Tronco</h4>${stileTableHtml(formule.curve)}
       <h4 class="stile-sub">Impalcatura Rami</h4>${stileTableHtml(formule.rami)}
       ${tree([
         ...(formule.note ? [{ key: `Dettagli Stile ${nomeStile}`, value: formule.note, children: [] }] : []),
         { key: "Trunk Chop", value: trunkChopText, children: [] },
       ], false)}`
    : tree([...viewItems, { key: "Trunk Chop", value: trunkChopText, children: [] }], false);

  const descPreviewHtml = effectiveDesc
    ? `<p class="stile-desc-preview"><em>${esc(effectiveDesc)}</em></p>`
    : "";

  const expectedImgName = `${selectedId || "stile"}.png`;
  const styleImgHtml = selectedId
    ? `<figure class="stile-parchment-figure" id="stile-parchment-figure">
        <img src="/api/style-image/${esc(selectedId)}" alt="Schema stile ${esc(stileDisplayVal)}" class="stile-parchment-img" loading="lazy"
          onload="this.parentElement.classList.add('is-loaded')"
          onerror="this.parentElement.classList.add('is-missing'); this.remove();">
        <figcaption class="stile-parchment-missing">Schema visivo non trovato in <code>foto/styles</code> (atteso <code>${esc(expectedImgName)}</code>)</figcaption>
      </figure>`
    : "";

  const styleOptionsHtml = [
    `<option value="">— Seleziona lo stile bonsai —</option>`,
    ...BONSAI_STYLE_PRESETS.map(opt => {
      const itName = opt.label.split("—")[1]?.trim() || "";
      const optTxt = itName ? `${opt.stile} (${itName})` : opt.stile;
      return `<option value="${esc(opt.id)}"${opt.id === selectedId ? " selected" : ""}>${esc(optTxt)}</option>`;
    }),
  ].join("");

  return `<section class="card sec stile-editable-card" data-sec-title="Stile">
    <div class="sec-head-row classe-head-row">
      <div class="sec-title-inline">
        <h3>Stile${preset || rawStile ? ` <span class="spec-title-accent">· ${esc(stileDisplayVal)}</span>` : ""}</h3>
      </div>
      <button type="button" class="icon-edit-btn btn-edit-stile" id="btn-edit-stile" title="Modifica stile" aria-label="Modifica stile">✎</button>
    </div>
    <div id="stile-view-mode">
      ${descPreviewHtml}
      ${styleImgHtml}
      ${stileViewHtml}
    </div>
    <form id="stile-edit-form" class="rel-edit-form" hidden>
      <div class="rel-mode-bar">
        <span class="sub">Seleziona lo <b>Stile</b>: descrizione, quota rami principali e stato <b>Trunk Chop</b> vengono calcolati e salvati nel <code>.md</code>.</span>
      </div>
      <div class="rel-fieldset">
        <div class="rel-group-fields">
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="stile-select">Stile Scelto</label>
            </div>
            <div class="rel-field-val-wrap">
              <select id="stile-select" class="rel-val-inp rel-select-inp">
                ${styleOptionsHtml}
              </select>
            </div>
          </div>

          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="stile-desc-inp">Descrizione Stile</label>
            </div>
            <div class="rel-field-val-wrap">
              <textarea id="stile-desc-inp" class="rel-val-inp rel-note-area" rows="3" placeholder="Descrizione generica dell'impostazione stilistica…">${esc(effectiveDesc)}</textarea>
            </div>
          </div>

          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="stile-branch-inp">Altezza Rami Principali</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="text" id="stile-branch-inp" class="rel-val-inp rel-auto-inp" value="${esc(branchText)}" readonly>
              <span class="rel-auto-badge" title="Calcolato in base all'altezza e allo stile selezionato">Auto</span>
            </div>
          </div>

          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="stile-tc-inp">Trunk Chop</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="text" id="stile-tc-inp" class="rel-val-inp rel-auto-inp" value="${esc(trunkChopText)}" readonly>
              <span class="rel-auto-badge" title="Collegato a Calendario Operazioni e Diario Interventi">Interventi</span>
            </div>
          </div>
        </div>
      </div>

      <div class="actions" style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
        <button type="submit" class="primary">Salva nel Markdown</button>
        <button type="button" class="tool" id="btn-cancel-stile">Annulla</button>
      </div>
    </form>
  </section>`;
}


function extractTargetAndCurrentItems(secRilevazioni, p) {
  let targetNode = null;
  let currentNode = null;
  const looseTarget = [];
  const looseCurrent = [];

  for (const n of (secRilevazioni?.items || [])) {
    const kl = (n.key || "").toLowerCase().trim();
    if (/^target/.test(kl)) {
      targetNode = n;
    } else if (/rilevazion|attual|misur/.test(kl)) {
      currentNode = n;
    } else if (/target/.test(kl)) {
      looseTarget.push(n);
    } else {
      looseCurrent.push(n);
    }
  }

  let targetItems = [];
  if (targetNode) {
    if (targetNode.children && targetNode.children.length) {
      targetItems = targetNode.children;
    } else if (targetNode.value) {
      targetItems = [{ key: "Target", value: targetNode.value, children: [] }];
    }
  }
  if (!targetItems.length && looseTarget.length) {
    targetItems = looseTarget;
  }
  if (!targetItems.length) {
    const preset = resolveSizePreset(p.categoria);
    if (preset) {
      targetItems = [
        { key: "Taglia", value: preset.taglia, children: [] },
        { key: "Target Altezza Finale", value: preset.altezza, children: [] },
        { key: "Target Calibro Tronco", value: preset.calibro, children: [] },
        { key: "Larghezza Nebari", value: preset.nebari, children: [] },
      ];
    } else {
      targetItems = [
        { key: "Target Altezza Finale", value: "[Da definire]", children: [] },
        { key: "Target Calibro Tronco", value: "[Da definire]", children: [] },
      ];
    }
  }

  let currentItems = [];
  if (currentNode) {
    if (currentNode.children && currentNode.children.length) {
      currentItems = currentNode.children;
    } else if (currentNode.value) {
      currentItems = [{ key: "Rilevazione", value: currentNode.value, children: [] }];
    }
  }
  if (!currentItems.length && looseCurrent.length) {
    currentItems = looseCurrent;
  }
  if (!currentItems.length) {
    currentItems = [
      { key: "Altezza Totale", value: "[Da rilevare]", children: [] },
      { key: "Altezza Tronco", value: "[Da rilevare]", children: [] },
      { key: "Ingombro Orizzontale", value: "[Da rilevare]", children: [] },
      { key: "Calibro Base / Nebari", value: "[Da rilevare]", children: [] },
    ];
  }

  return { targetItems, currentItems };
}

function renderTargetCard(secRilevazioni, p) {
  const { targetItems } = extractTargetAndCurrentItems(secRilevazioni, p);
  return `<section class="card sec target-card" data-sec-title="Target Dimensionale">
    <div class="sec-head-row">
      <h3>Target Dimensionale</h3>
    </div>
    ${tree(targetItems, false)}
  </section>`;
}

function renderRilevazioniAttualiCard(secRilevazioni, p) {
  const { currentItems } = extractTargetAndCurrentItems(secRilevazioni, p);
  return `<section class="card sec rilevazioni-editable-card" data-sec-title="${esc(secRilevazioni?.title || "Rilevazioni Attuali")}">
    <div class="sec-head-row">
      <h3>Rilevazioni Attuali</h3>
      <button type="button" class="tool btn-edit-rilevazioni" id="btn-edit-rilevazioni">
        <span>Modifica rilevazioni</span>
      </button>
    </div>
    <div id="rilevazioni-view-mode">
      ${tree(currentItems, false)}
    </div>
    <form id="rilevazioni-edit-form" class="rel-edit-form" hidden>
      <div class="rel-mode-bar">
        <span class="sub">Aggiorna le misure rilevate (con <code>Target</code> o <code>Rilevazioni</code>): le righe verranno salvate direttamente nel file <code>.md</code>.</span>
      </div>
      <div class="rel-fieldset">
        <div class="rel-group-fields" id="rilevazioni-fields-container"></div>
      </div>
      <div class="actions" style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
        <button type="submit" class="primary">Salva nel Markdown</button>
        <button type="button" class="tool" id="btn-cancel-rilevazioni">Annulla</button>
      </div>
    </form>
  </section>`;
}

function parseSubstrateComponentsFromSection(secSubstrato, p) {
  const components = [];
  const walk = (nodes) => {
    for (const n of (nodes || [])) {
      const k = String(n.key || "").trim();
      const v = String(n.value || "").trim();
      const combined = `${k} ${v}`;
      const pctMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*%/);
      if (pctMatch) {
        const val = parseFloat(pctMatch[1].replace(",", "."));
        if (val > 0) {
          let label = k;
          if (!label || /^componente|^ingrediente|^frazione|^miscela|^substrato/i.test(label)) {
            label = v.replace(/\(?\d+(?:[.,]\d+)?\s*%\)?/g, "").replace(/[:\-–]+/g, " ").trim() || k || "Componente";
          } else {
            label = label.replace(/\(?\d+(?:[.,]\d+)?\s*%\)?/g, "").trim();
          }
          components.push({ name: label, value: val, unit: "%" });
        }
      } else if (v) {
        const partMatch = v.match(/(\d+(?:[.,]\d+)?)\s*(?:parti?|parte|volumi?|misur[ae])/i);
        if (partMatch) {
          const val = parseFloat(partMatch[1].replace(",", "."));
          if (val > 0) {
            components.push({ name: k || "Componente", value: val, unit: "parti" });
          }
        }
      }
      if (n.children?.length) walk(n.children);
    }
  };
  walk(secSubstrato?.items || []);
  if (!components.length && Array.isArray(p?.substrato?.componenti)) {
    for (const c of p.substrato.componenti) {
      const pct = parseFloat(c.pct ?? c.percentuale ?? c.valore ?? 0);
      if (pct > 0) {
        components.push({ name: c.nome || c.componente || c.name || "Componente", value: pct, unit: "%" });
      }
    }
  }
  return components;
}

function renderSubstrateBarChart(secSubstrato, p) {
  const comps = parseSubstrateComponentsFromSection(secSubstrato, p);
  if (!comps.length) return "";
  const isPct = comps.every(c => c.unit === "%");
  const total = comps.reduce((acc, c) => acc + c.value, 0) || 100;
  const maxVal = isPct ? Math.max(100, ...comps.map(c => c.value)) : Math.max(...comps.map(c => c.value));
  const palette = ["#4f7942", "#8a6d4b", "#5d7e99", "#9e6b43", "#6d8c63", "#7c6f64", "#4c7a76"];

  const rowsHtml = comps.map((c, idx) => {
    const sharePct = isPct ? c.value : Math.round((c.value / total) * 1000) / 10;
    const barWidth = Math.max(4, Math.min(100, (c.value / maxVal) * 100));
    const color = palette[idx % palette.length];
    const metricLabel = isPct
      ? `${String(c.value).replace(".", ",")}%`
      : `${String(c.value).replace(".", ",")} ${c.unit} (${String(sharePct).replace(".", ",")}%)`;
    return `<div class="sub-bar-row">
      <div class="sub-bar-meta">
        <span class="sub-bar-name">${esc(c.name)}</span>
        <span class="sub-bar-val">${esc(metricLabel)}</span>
      </div>
      <div class="sub-bar-track">
        <div class="sub-bar-fill" style="width:${barWidth.toFixed(1)}%;background:${color}"></div>
      </div>
    </div>`;
  }).join("");

  return `<div class="sub-barchart-wrap" aria-label="Diagramma a barre composizione substrato">
    <div class="sub-barchart-head">
      <span class="sub-barchart-title">Ripartizione Miscela (Diagramma a Barre)</span>
      <span class="sub-barchart-sub">${isPct ? `Totale: ${String(Math.round(total * 10) / 10).replace(".", ",")}%` : `Somma parti: ${String(Math.round(total * 10) / 10).replace(".", ",")}`}</span>
    </div>
    <div class="sub-barchart-list">
      ${rowsHtml}
    </div>
  </div>`;
}


const VASO_TIPOLOGIE = ["Meshpot", "Vaso da coltivazione", "Vaso bonsai", "Vaso da esposizione", "Ciotola", "Vasetto di plastica"];
const VASO_MATERIALI = ["Plastica", "Grès", "Terracotta", "Ceramica smaltata", "Cemento", "Tessuto (grow bag)"];
const VASO_FORME = ["Quadrato", "Rettangolare", "Ovale", "Rotondo", "Esagonale"];

// Densità apparente indicativa (g/mL, asciutto): serve a stimare il peso della miscela
const DENSITA_COMPONENTI = { akadama: 0.85, kanuma: 0.8, pomice: 0.6, lapillo: 1.0, kiryu: 0.75, zeolite: 0.9,
  ghiaia: 1.4, sabbia: 1.5, perlite: 0.1, torba: 0.25, humus: 0.5, corteccia: 0.25, cocco: 0.2 };
function litersFromCapacityText(txt) {
  const m = String(txt || "").replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(L|mL)/i);
  if (!m) return null;
  return /ml/i.test(m[2]) ? parseFloat(m[1]) / 1000 : parseFloat(m[1]);
}
function mixNeeds(preset, liters) {
  const parts = (preset?.componenti || []).map(c => {
    const key = Object.keys(DENSITA_COMPONENTI).find(k => String(c.name).toLowerCase().includes(k));
    const dens = key ? DENSITA_COMPONENTI[key] : 0.8;
    const l = liters * (c.pct / 100);
    return { name: c.name, pct: c.pct, l, g: l * 1000 * dens };
  });
  return { parts, totalG: parts.reduce((a, x) => a + x.g, 0) };
}
const fmtNum = (n, d = 1) => String(Math.round(n * 10 ** d) / 10 ** d).replace(".", ",");
const fmtGrams = g => g >= 1000 ? `${fmtNum(g / 1000, 2)} kg` : `${Math.round(g)} g`;

const COLTIVAZIONE_OPTIONS = [
  "In Vaso",
  "In Terra Piena",
  "Su Roccia",
  "Su Lastra di Pietra",
];

function getTodayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getStorageKey(plantId, suffix) {
  return `bk_v298_${plantId || "default"}_${suffix}`;
}

function loadLocalHistory(plantId, suffix) {
  try {
    const raw = localStorage.getItem(getStorageKey(plantId, suffix));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLocalHistory(plantId, suffix, arr) {
  try {
    localStorage.setItem(getStorageKey(plantId, suffix), JSON.stringify(arr || []));
  } catch {
    // ignore storage quota errors
  }
}

function extractMisurazioniData(secRilevazioni, p) {
  const cleanVal = (v) => {
    const sv = String(v || "").trim();
    if (!sv || /^(\[da rilevare\]|da rilevare|n\/d|nd|-|—)$/i.test(sv)) return "";
    return sv;
  };

  let dataRilevazione = "";
  let altezzaTotale = "";
  let altezzaTronco = "";
  let ingombroOrizzontale = "";
  let larghezzaTronco = "";
  let larghezzaNebari = "";
  let noteAnatomiche = "";
  const mdHistory = [];

  const walk = (nodes) => {
    for (const n of (nodes || [])) {
      const kRaw = String(n.key || "").trim();
      const vRaw = String(n.value || "").trim();
      const kl = kRaw.toLowerCase();

      if (kl.includes("storico misurazion") || kl.includes("storico rilevazion")) {
        for (const hItem of (n.children || [])) {
          const hk = String(hItem.key || "").trim();
          const hv = String(hItem.value || "").trim();
          const subPairs = {};
          for (const ch of (hItem.children || [])) {
            if (ch.key) subPairs[String(ch.key).trim().toLowerCase()] = String(ch.value || "").trim();
          }
          if (hk || hv || Object.keys(subPairs).length) {
            mdHistory.push({
              data: hk || subPairs["data rilevazione"] || subPairs["data"] || getTodayIsoDate(),
              sintesi: hv || [
                subPairs["altezza totale"] ? `Alt. tot: ${subPairs["altezza totale"]}` : "",
                subPairs["altezza tronco"] ? `Alt. tronco: ${subPairs["altezza tronco"]}` : "",
                subPairs["ingombro orizzontale"] ? `Ingombro: ${subPairs["ingombro orizzontale"]}` : "",
                subPairs["larghezza tronco (calibro)"] ? `Tronco: ${subPairs["larghezza tronco (calibro)"]}` : "",
                subPairs["larghezza nebari (calibro)"] ? `Nebari: ${subPairs["larghezza nebari (calibro)"]}` : "",
                subPairs["note anatomiche"] ? `Note: ${subPairs["note anatomiche"]}` : "",
              ].filter(Boolean).join(" · "),
            });
          }
        }
        continue;
      }

      if (kl === "data rilevazione" || kl === "data inserimento" || kl === "data") {
        if (!dataRilevazione) dataRilevazione = cleanVal(vRaw);
      } else if (kl.startsWith("altezza totale")) {
        if (!altezzaTotale) altezzaTotale = cleanVal(vRaw);
      } else if (kl.startsWith("altezza tronco")) {
        if (!altezzaTronco) altezzaTronco = cleanVal(vRaw);
      } else if (kl.startsWith("ingombro orizzontale")) {
        if (!ingombroOrizzontale) ingombroOrizzontale = cleanVal(vRaw);
      } else if (kl.startsWith("larghezza tronco") || kl.startsWith("calibro tronco") || kl.startsWith("calibro base")) {
        if (!larghezzaTronco) larghezzaTronco = cleanVal(vRaw);
      } else if (kl.startsWith("larghezza nebari") || kl.startsWith("largezza nebari")) {
        if (!larghezzaNebari) larghezzaNebari = cleanVal(vRaw);
      } else if (kl.startsWith("note anatomiche")) {
        if (!noteAnatomiche) noteAnatomiche = cleanVal(vRaw);
      }

      if (n.children?.length && !kl.includes("target")) {
        walk(n.children);
      }
    }
  };

  walk(secRilevazioni?.items || []);

  const localHist = loadLocalHistory(p?.id, "misurazioni");
  const seen = new Set();
  const storico = [];
  for (const entry of [...mdHistory, ...localHist]) {
    const key = `${entry.data || ""}||${entry.sintesi || ""}`;
    if (!seen.has(key) && (entry.data || entry.sintesi)) {
      seen.add(key);
      storico.push(entry);
    }
  }

  return {
    dataRilevazione: dataRilevazione || getTodayIsoDate(),
    altezzaTotale,
    altezzaTronco,
    ingombroOrizzontale,
    larghezzaTronco,
    larghezzaNebari,
    noteAnatomiche,
    storico,
  };
}

function extractClasseFromSection(secRilevazioni, p) {
  const cleanVal = (v) => {
    const sv = String(v || "").trim();
    if (!sv || /^(\[da definire\]|\[da rilevare\]|da definire|da rilevare|n\/d|nd|-|—)$/i.test(sv)) return "";
    return sv;
  };
  let rawClasse = p?.categoria || "";
  const walk = (nodes) => {
    for (const n of (nodes || [])) {
      const kl = String(n.key || "").trim().toLowerCase();
      const v = cleanVal(n.value);
      if (v && (kl === "classe" || kl === "taglia" || kl === "categoria" || kl === "categoria taglia")) {
        rawClasse = v;
      }
      if (n.children?.length) walk(n.children);
    }
  };
  walk(secRilevazioni?.items || []);
  const preset = resolveSizePreset(rawClasse);
  return {
    preset,
    selectedId: preset ? preset.id : "",
    classeLabel: preset ? preset.taglia : (rawClasse || "[Da definire]"),
  };
}

// Diametro minimo del tronco per rientrare nella classe: estremo inferiore del "Target Calibro Tronco"
// (corrisponde all'altezza minima della classe divisa per 6, rapporto ~1:6)
function troncoMinimoCm(preset) {
  const m = String(preset?.tronco || "").replace(",", ".").match(/Ø\s*(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : null;
}

function troncoMinimoTesto(preset, larghezzaTroncoMisurata) {
  const min = troncoMinimoCm(preset);
  if (!min) return "[Seleziona una classe con la matita ✎]";
  let txt = `≥ ${fmtNum(min, 1)} cm (${fmtNum(min * 10, 0)} mm)`;
  const misurato = parseDimensionCm(larghezzaTroncoMisurata);
  if (misurato) {
    txt += misurato >= min
      ? ` · misurato ${fmtNum(misurato, 2)} cm ✓ requisito raggiunto`
      : ` · misurato ${fmtNum(misurato, 2)} cm: mancano ${fmtNum(min - misurato, 2)} cm`;
  }
  return txt;
}

function renderClasseCard(secRilevazioni, p) {
  const { preset, selectedId, classeLabel } = extractClasseFromSection(secRilevazioni, p);
  const misuraTronco = extractMisurazioniData(secRilevazioni, p).larghezzaTronco;
  const cleanClassOnly = (preset ? preset.taglia : classeLabel).replace(/\s*\([^)]*\)/g, "").trim();
  const hasValidClass = Boolean(preset || (cleanClassOnly && !/^\[da definire\]$/i.test(cleanClassOnly)));

  const optionsHtml = [
    `<option value="">— Seleziona classe —</option>`,
    ...BONSAI_SIZE_PRESETS.map(opt =>
      `<option value="${esc(opt.id)}"${opt.id === selectedId ? " selected" : ""}>${esc(opt.taglia)} (${esc(opt.label.split("—")[0].trim())})</option>`
    ),
  ].join("");

  const items = preset
    ? [
        { key: "Target Altezza Finale", value: preset.altezza, children: [] },
        { key: "Target Calibro Tronco", value: preset.tronco, children: [] },
        { key: "Larghezza Tronco (Calibro) minima", value: troncoMinimoTesto(preset, misuraTronco), children: [] },
        { key: "Larghezza Nebari", value: preset.nebari, children: [] },
      ]
    : [
        { key: "Target Altezza Finale", value: "[Seleziona una classe con la matita ✎]", children: [] },
        { key: "Target Calibro Tronco", value: "[Seleziona una classe con la matita ✎]", children: [] },
        { key: "Larghezza Tronco (Calibro) minima", value: "[Seleziona una classe con la matita ✎]", children: [] },
        { key: "Larghezza Nebari", value: "[Seleziona una classe con la matita ✎]", children: [] },
      ];

  return `<section class="card sec classe-card" data-sec-title="${esc(secRilevazioni?.title || "Rilevazioni & Target Dimensionale")}">
    <div class="sec-head-row classe-head-row">
      <div class="sec-title-inline">
        <h3>Classe${hasValidClass ? ` <span class="spec-title-accent">· ${esc(cleanClassOnly)}</span>` : ""}</h3>
        <select id="classe-header-select" class="header-inline-select" aria-label="Seleziona Classe bonsai" hidden>
          ${optionsHtml}
        </select>
      </div>
      <button type="button" class="icon-edit-btn" id="btn-edit-classe" title="Modifica Classe" aria-label="Modifica Classe">✎</button>
    </div>
    <div id="classe-target-body">
      ${tree(items, false)}
    </div>
  </section>`;
}

function renderMisurazioniCard(secRilevazioni, p) {
  const m = extractMisurazioniData(secRilevazioni, p);
  const ageInfo = extractAgeInfoFromSection(secRilevazioni, p);
  const viewItems = [
    { key: "Data Rilevazione", value: m.dataRilevazione || "[Non indicata]", children: [] },
    { key: "Altezza Totale", value: m.altezzaTotale || "[Da rilevare]", children: [] },
    { key: "Altezza Tronco", value: m.altezzaTronco || "[Da rilevare]", children: [] },
    { key: "Ingombro Orizzontale", value: m.ingombroOrizzontale || "[Da rilevare]", children: [] },
    { key: "Larghezza Tronco (Calibro)", value: m.larghezzaTronco || "[Da rilevare]", children: [] },
    { key: ageInfo.label, value: ageInfo.value, children: [] },
    { key: "Note Anatomiche", value: m.noteAnatomiche || "[Da rilevare]", children: [] },
  ];

  const storicoHtml = m.storico.length
    ? `<ul class="storico-list">${m.storico.map(entry =>
        `<li class="storico-item"><span class="storico-date">${esc(entry.data || "—")}</span><span class="storico-text">${esc(entry.sintesi || "")}</span></li>`
      ).join("")}</ul>`
    : `<p class="storico-empty">Nessuna rilevazione precedente archiviata nello storico.</p>`;

  return `<section class="card sec rilevazioni-editable-card" data-sec-title="${esc(secRilevazioni?.title || "Rilevazioni & Target Dimensionale")}">
    <div class="sec-head-row">
      <h3>Misurazioni</h3>
      <button type="button" class="icon-edit-btn btn-edit-rilevazioni" id="btn-edit-rilevazioni" title="Modifica misurazioni" aria-label="Modifica misurazioni">✎</button>
    </div>

    <div id="rilevazioni-view-mode">
      ${tree(viewItems, false)}
      <details class="storico-box" id="storico-misurazioni-box">
        <summary class="storico-summary">Storico Misurazioni (${m.storico.length})</summary>
        ${storicoHtml}
      </details>
    </div>

    <form id="rilevazioni-edit-form" class="rel-edit-form" hidden>
      <div class="rel-mode-bar">
        <span class="sub">Aggiorna le misurazioni e la data: il valore precedente verrà archiviato automaticamente nello <b>Storico Misurazioni</b> e salvato nel <code>.md</code>.</span>
      </div>
      <div class="rel-fieldset">
        <div class="rel-group-fields" data-group="misurazioni">
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="mis-data-inp">Data Rilevazione</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="date" id="mis-data-inp" class="rel-val-inp" value="${esc(m.dataRilevazione)}">
            </div>
          </div>
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="mis-alt-tot-inp">Altezza Totale</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="text" id="mis-alt-tot-inp" class="rel-val-inp" value="${esc(m.altezzaTotale)}" placeholder="es. 16.5 cm">
            </div>
          </div>
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="mis-alt-tronco-inp">Altezza Tronco</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="text" id="mis-alt-tronco-inp" class="rel-val-inp" value="${esc(m.altezzaTronco)}" placeholder="es. 11.0 cm">
            </div>
          </div>
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="mis-ingombro-inp">Ingombro Orizzontale</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="text" id="mis-ingombro-inp" class="rel-val-inp" value="${esc(m.ingombroOrizzontale)}" placeholder="es. 18.0 × 14.0 cm">
            </div>
          </div>
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="mis-tronco-cal-inp">Larghezza Tronco (Calibro)</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="text" id="mis-tronco-cal-inp" class="rel-val-inp" value="${esc(m.larghezzaTronco)}" placeholder="es. Ø 24 mm a 2 cm dal colletto">
            </div>
          </div>
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="mis-eta-certa-inp">Età Certa</label>
            </div>
            <div class="rel-field-val-wrap">
              <input type="text" id="mis-eta-certa-inp" class="rel-val-inp" value="${esc(ageInfo.rawCerta || "")}" placeholder="Lascia vuoto per Età Stimata automatica (es. 8 anni o 2018)">
            </div>
          </div>
          <div class="rel-field-row">
            <div class="rel-field-label-wrap">
              <label class="rel-key-lbl" for="mis-note-inp">Note Anatomiche</label>
            </div>
            <div class="rel-field-val-wrap">
              <textarea id="mis-note-inp" class="rel-val-inp rel-note-area" rows="2" placeholder="Conicità, cicatrici, movimento, osservazioni…">${esc(m.noteAnatomiche)}</textarea>
            </div>
          </div>
        </div>
      </div>
      <div class="actions" style="margin-top:14px;display:flex;gap:8px;flex-wrap:wrap">
        <button type="submit" class="primary">Salva nel Markdown</button>
        <button type="button" class="tool" id="btn-cancel-rilevazioni">Annulla</button>
      </div>
    </form>
  </section>`;
}

function parseSubstrateComponentsFromSection(secSubstrato, p) {
  const components = [];
  const walk = (nodes) => {
    for (const n of (nodes || [])) {
      const k = String(n.key || "").trim();
      const v = String(n.value || "").trim();
      const t = String(n.text || "").trim();
      const combined = `${k} ${v} ${t}`;
      const pctMatch = combined.match(/(\d+(?:[.,]\d+)?)\s*%/);
      if (pctMatch) {
        const val = parseFloat(pctMatch[1].replace(",", "."));
        if (val > 0) {
          let label = k;
          if (!label || /^componente|^ingrediente|^frazione|^miscela|^substrato/i.test(label)) {
            label = (v || t)
              .replace(/\(?\d+(?:[.,]\d+)?\s*%\)?/g, "")
              .replace(/[:\-–]+/g, " ")
              .trim() || k || "Componente";
          } else {
            label = label.replace(/\(?\d+(?:[.,]\d+)?\s*%\)?/g, "").trim();
          }
          components.push({ name: label, value: val, unit: "%" });
        }
      } else if (v || t) {
        const src = v || t;
        const partMatch = src.match(/(\d+(?:[.,]\d+)?)\s*(?:parti?|parte|volumi?|misur[ae])/i);
        if (partMatch) {
          const val = parseFloat(partMatch[1].replace(",", "."));
          if (val > 0) {
            components.push({ name: k || "Componente", value: val, unit: "parti" });
          }
        }
      }
      if (n.children?.length) walk(n.children);
    }
  };
  walk(secSubstrato?.items || []);
  if (!components.length && Array.isArray(p?.substrato?.componenti)) {
    for (const c of p.substrato.componenti) {
      const pct = parseFloat(c.percentuale ?? c.pct ?? c.valore ?? 0);
      if (pct > 0) {
        components.push({ name: c.nome || c.componente || c.name || "Componente", value: pct, unit: "%" });
      }
    }
  }
  return components;
}

let substratiPresetsCache = [];

async function loadSubstratiPresets(force = false) {
  if (!force && Array.isArray(substratiPresetsCache) && substratiPresetsCache.length) {
    return substratiPresetsCache;
  }
  try {
    const res = await api("/api/substrati");
    substratiPresetsCache = Array.isArray(res?.presets) ? res.presets : [];
  } catch {
    substratiPresetsCache = substratiPresetsCache || [];
  }
  return substratiPresetsCache;
}

function buildSubstrateBarChartHtml(comps, title = "Ripartizione Miscela", vasoLitri = null) {
  const validComps = (comps || [])
    .map(c => ({
      name: String(c.name || c.nome || "").trim(),
      value: parseFloat(c.value != null ? c.value : (c.pct != null ? c.pct : (c.percentuale || 0))),
      unit: c.unit || "%",
    }))
    .filter(c => c.name && !Number.isNaN(c.value) && c.value > 0);

  if (!validComps.length) return "";

  const isPct = validComps.every(c => c.unit === "%");
  const total = validComps.reduce((acc, c) => acc + c.value, 0) || 100;
  const maxVal = isPct ? Math.max(100, ...validComps.map(c => c.value)) : Math.max(...validComps.map(c => c.value));
  const logoBarStyles = [
    "linear-gradient(180deg, #ecd39c 0%, #c8a464 52%, #8c6c37 100%)",
    "linear-gradient(180deg, #8ca87c 0%, #6e8b5e 54%, #49603d 100%)",
    "linear-gradient(180deg, #d7b87a 0%, #b48c48 52%, #755829 100%)",
    "linear-gradient(180deg, #a4ba96 0%, #7d996c 54%, #536946 100%)",
    "linear-gradient(180deg, #e5ca93 0%, #c39b56 52%, #856530 100%)",
  ];

  // Con un vaso scelto: litri e peso a secco di ogni componente; il totale in litri = capacità del vaso
  const conVaso = isPct && vasoLitri > 0;
  const needs = conVaso ? mixNeeds({ componenti: validComps.map(c => ({ name: c.name, pct: (c.value / total) * 100 })) }, vasoLitri) : null;

  const fmtPct = v => `${String(Math.round(v * 10) / 10).replace(".", ",")}%`;
  const cols = needs ? 3 : 1;
  const rowsHtml = validComps.map((c, idx) => {
    const barWidth = Math.max(5, Math.min(100, (c.value / maxVal) * 100));
    const barBg = logoBarStyles[idx % logoBarStyles.length];
    const nd = needs ? needs.parts[idx] : null;
    const share = isPct ? c.value : (c.value / total) * 100;
    const pctTxt = isPct ? fmtPct(share) : `${String(c.value).replace(".", ",")} ${c.unit} (${fmtPct(share)})`;
    return `<div class="sub-bar-row sub-grid-row">
      <span class="sub-bar-name">${esc(c.name)}</span>
      <div class="sub-bar-track">
        <div class="sub-bar-fill-3d" style="width:${barWidth.toFixed(1)}%;background:${barBg}"></div>
      </div>
      <span class="sub-num">${esc(pctTxt)}</span>
      ${nd ? `<span class="sub-num">${fmtNum(nd.l, 2)} L</span><span class="sub-num">${fmtGrams(nd.g)}</span>` : ""}
    </div>`;
  }).join("");
  const headHtml = needs ? `<div class="sub-grid-row sub-grid-head"><span></span><span class="sub-num">%</span><span class="sub-num">Litri</span><span class="sub-num">Grammi</span></div>` : "";
  const totalHtml = needs ? `<div class="sub-grid-row sub-grid-total"><span>Totale (vaso ${fmtNum(vasoLitri, 2)} L)</span><span class="sub-num">100%</span><span class="sub-num">${fmtNum(vasoLitri, 2)} L</span><span class="sub-num">${fmtGrams(needs.totalG)}</span></div>` : "";

  return `<div class="sub-barchart-wrap" aria-label="Diagramma a barre composizione substrato">
    <div class="sub-barchart-list sub-grid cols-${cols}">
      ${headHtml}
      ${rowsHtml}
      ${totalHtml}
    </div>
  </div>`;
}

// Grafico a linee N-P-K per mese (grammi), sfondo scuro e linee con leggero effetto neon
function renderNpkChart(g) {
  const W = 640, H = 270, L = 46, R = 16, T = 16, B = 34;
  const serie = [
    { k: "N", nome: "Azoto (N)", col: "#ffe94d" },
    { k: "P", nome: "Fosforo (P₂O₅)", col: "#a970ff" },
    { k: "K", nome: "Potassio (K₂O)", col: "#ff3df0" },
  ];
  const mesi = g.mesi || [];
  const maxV = Math.max(1, ...serie.flatMap(x => g[x.k] || []));
  const step = maxV <= 5 ? 1 : maxV <= 10 ? 2 : 5;
  const top = Math.ceil(maxV / step) * step;
  const X = i => L + (mesi.length > 1 ? i * (W - L - R) / (mesi.length - 1) : 0);
  const Y = v => T + (1 - v / top) * (H - T - B);
  let grid = "";
  for (let v = 0; v <= top; v += step) {
    grid += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#ffffff" stroke-opacity="${v === 0 ? .28 : .08}"/>
      <text x="${L - 8}" y="${Y(v) + 4}" text-anchor="end" class="npk-ax">${v}</text>`;
  }
  const xl = mesi.map((m, i) => `<text x="${X(i)}" y="${H - 12}" text-anchor="middle" class="npk-ax">${esc(m)}</text>`).join("");
  const lines = serie.map(x => {
    const vals = g[x.k] || [];
    const pts = vals.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join(" ");
    const dots = vals.map((v, i) => `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="3.2" fill="#0b0d14" stroke="${x.col}" stroke-width="1.8"><title>${esc(x.nome)} · ${esc(mesi[i])}: ${fmtNum(v, 2)} g</title></circle>`).join("");
    return `<g class="npk-line" style="color:${x.col}">
      <polyline points="${pts}" fill="none" stroke="${x.col}" stroke-width="5" stroke-opacity=".28" stroke-linejoin="round" stroke-linecap="round" filter="url(#npk-glow)"/>
      <polyline points="${pts}" fill="none" stroke="${x.col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${dots}</g>`;
  }).join("");
  const legend = serie.map(x => `<span class="npk-leg"><i style="background:${x.col};box-shadow:0 0 8px ${x.col}"></i>${esc(x.nome)}</span>`).join("");
  return `<div class="npk-wrap">
    <div class="npk-legend">${legend}</div>
    <svg viewBox="0 0 ${W} ${H}" class="npk-svg" role="img" aria-label="Apporto mensile di azoto, fosforo e potassio in grammi">
      <defs><filter id="npk-glow" x="-10%" y="-20%" width="120%" height="140%"><feGaussianBlur stdDeviation="3.5"/></filter></defs>
      ${grid}${xl}
      <text x="${L - 8}" y="${T - 4}" text-anchor="end" class="npk-ax">g</text>
      ${lines}
    </svg>
  </div>`;
}

function renderProtocolloNutrizionaleCard(p) {
  const pr = p.protocollo;
  if (!pr) return "";
  const chart = pr.grafico
    ? renderNpkChart(pr.grafico)
    : `<p class="hint">Nessun prontuario ChemTL con protocolli per gruppo trovato${pr.file ? ` (${esc(pr.file)})` : ""}: impossibile costruire il grafico.</p>`;
  return `<section class="card sec protocollo-nutr-card">
    <div class="sec-head-row"><h3>Protocollo Nutrizionale</h3></div>
    <div class="tax-flow-item" style="margin-bottom:8px"><span class="tax-k">Gruppo Botanico</span><span class="tax-v">${esc(pr.gruppo_label)}</span></div>
    ${chart}
    <p class="hint" style="margin:8px 0 0">Profilo dal prontuario${pr.file ? ` ${esc(pr.file)}` : ""} · assegnato per: ${esc(pr.motivo)}${pr.crescita_indisturbata ? " · crescita indisturbata (interventi da saltare esclusi)" : ""}. Grammi di elemento al mese (N, P₂O₅, K₂O): concimi liquidi per tanica da 6 L, granulari per vaso. Per cambiare gruppo modifica la voce <code>Gruppo Botanico</code> in Tassonomia.</p>
  </section>`;
}

function renderSubstratoCard(secSubstrato, p, vasoLitri = null) {
  const comps = parseSubstrateComponentsFromSection(secSubstrato, p);

  const metaItems = [];
  const walkMeta = (nodes) => {
    for (const n of (nodes || [])) {
      const kRaw = String(n.key || "").trim();
      const vRaw = String(n.value || "").trim();
      const tRaw = String(n.text || "").trim();
      const hasPct = /\d+(?:[.,]\d+)?\s*%/.test(`${kRaw} ${vRaw} ${tRaw}`) || n.percent != null;
      const isComposizioneHeader =
        /^composizione(?:\s+miscela)?\s*:?$/i.test(kRaw) ||
        (/^composizione(?:\s+miscela)?\s*:?$/i.test(tRaw) && !vRaw) ||
        (!kRaw && !vRaw && /^composizione(?:\s+miscela)?\s*:?$/i.test(tRaw));

      if (!hasPct && !isComposizioneHeader && (kRaw || vRaw || tRaw)) {
        let keyLabel = kRaw;
        if (/^nome\s+ricetta(?:\s+assegnata)?$/i.test(keyLabel) || keyLabel.toLowerCase() === "ricetta") {
          keyLabel = "Miscela";
        }
        metaItems.push({
          key: keyLabel,
          value: vRaw || tRaw,
          children: [],
        });
      }
      if (n.children?.length) walkMeta(n.children);
    }
  };
  walkMeta(secSubstrato?.items || []);
  if (!metaItems.some(x => (x.key || "").toLowerCase() === "miscela") && p?.substrato?.ricetta) {
    metaItems.unshift({ key: "Miscela", value: p.substrato.ricetta, children: [] });
  }

  const chartHtml = buildSubstrateBarChartHtml(comps, "Ripartizione Miscela", vasoLitri);
  const metaHtml = metaItems.length ? tree(metaItems, false) : "";
  const emptyMsg = (!metaHtml && !chartHtml)
    ? `<p class="empty" style="padding:10px 0">Nessuna informazione di substrato registrata.</p>`
    : "";

  const ricettaVal = (metaItems.find(x => (x.key || "").toLowerCase() === "miscela")?.value || p?.substrato?.ricetta || "").trim();
  const presets = Array.isArray(substratiPresetsCache) ? substratiPresetsCache : [];
  const matchedPreset = presets.find(pr => pr.nome.toLowerCase() === ricettaVal.toLowerCase());
  const presetOptionsHtml = [
    `<option value="">— Seleziona un preset salvato —</option>`,
    ...presets.map(pr => {
      const summary = (pr.componenti || []).map(c => `${c.name} ${c.pct}%`).join(" · ");
      return `<option value="${esc(pr.id)}"${matchedPreset && matchedPreset.id === pr.id ? " selected" : ""}>${esc(pr.nome)} (${esc(summary)})</option>`;
    }),
  ].join("");

  const editPresetPickerHtml = presets.length
    ? `<div class="sub-quick-preset-bar">
        <select id="sub-quick-preset-select" class="rel-val-inp" aria-label="Carica preset substrato">
          ${presetOptionsHtml}
        </select>
        <button type="button" class="tool" id="btn-sub-apply-quick-preset">Carica preset</button>
      </div>`
    : "";

  const editRows = (comps.length ? comps : [
    { name: "Akadama", value: 50, unit: "%" },
    { name: "Pomice", value: 30, unit: "%" },
    { name: "Lapillo", value: 20, unit: "%" },
  ]).map(c => `
    <div class="sub-edit-row">
      <input type="text" class="rel-val-inp sub-comp-name" value="${esc(c.name)}" placeholder="Componente (es. Akadama)">
      <input type="number" min="0" max="100" step="1" class="rel-val-inp sub-comp-pct" value="${esc(String(c.value))}" placeholder="%">
      <button type="button" class="tool danger sub-comp-del" title="Rimuovi">×</button>
    </div>`).join("");

  return `<section class="card sec substrato-card" data-sec-title="${esc(secSubstrato?.title || "Substrato")}">
    <div class="sec-head-row">
      <h3>Substrato</h3>
      <button type="button" class="icon-edit-btn" id="btn-edit-substrato" title="Modifica Substrato" aria-label="Modifica Substrato">✎</button>
    </div>
    <div id="substrato-view-mode">
      ${metaHtml}
      ${chartHtml}
      ${chartHtml && !(vasoLitri > 0) ? `<p class="hint" style="margin:8px 0 0">Litri e grammi dei componenti compaiono quando alla pianta è assegnato un vaso con capacità nota: scegli un preset (o inserisci le dimensioni) nel riquadro <b>Coltivazione</b> sopra.</p>` : ""}
      ${emptyMsg}
    </div>
    <form id="substrato-edit-form" class="rel-edit-form" hidden>
      ${editPresetPickerHtml}
      <label class="fld" style="margin-bottom:8px">Nome Miscela / Note (opzionale)
        <input type="text" id="sub-ricetta-inp" class="rel-val-inp" value="${esc(ricettaVal)}" placeholder="es. Miscela Conifere Drenante">
      </label>
      <div id="sub-comp-list" class="sub-edit-list">
        ${editRows}
      </div>
      <div class="actions" style="justify-content:space-between;margin-top:8px">
        <button type="button" class="tool" id="btn-sub-add-comp">+ Componente</button>
        <div style="display:flex;gap:8px">
          <button type="button" class="ghost" id="btn-sub-cancel">Annulla</button>
          <button type="submit" class="primary">Salva substrato</button>
        </div>
      </div>
    </form>
  </section>`;
}

let vasiPresetsCache = [];

async function loadVasiPresets(force = false) {
  if (!force && Array.isArray(vasiPresetsCache) && vasiPresetsCache.length) {
    return vasiPresetsCache;
  }
  try {
    const res = await api("/api/vasi-preset");
    vasiPresetsCache = Array.isArray(res?.presets) ? res.presets : [];
  } catch {
    vasiPresetsCache = vasiPresetsCache || [];
  }
  return vasiPresetsCache;
}

function parseDimensionCm(rawVal) {
  if (rawVal == null) return null;
  const cleaned = String(rawVal).replace(",", ".").trim();
  if (!cleaned) return null;
  const mMm = cleaned.match(/(-?\d+(?:\.\d+)?)\s*mm\b/i);
  if (mMm) return parseFloat(mMm[1]) / 10;
  const mCm = cleaned.match(/(-?\d+(?:\.\d+)?)\s*cm\b/i);
  if (mCm) return parseFloat(mCm[1]);
  const mNum = cleaned.match(/(-?\d+(?:\.\d+)?)/);
  if (!mNum) return null;
  return parseFloat(mNum[1]);
}

function formatVasoDimensions(larghezza, altezza, profondita) {
  const l = String(larghezza || "").trim();
  const a = String(altezza || "").trim();
  const pr = String(profondita || "").trim();
  if (!l && !a && !pr) return "";
  return `${l || "—"} × ${a || "—"} × ${pr || "—"}`;
}

function parseVasoDimensionsString(rawDim) {
  const s = String(rawDim || "").trim();
  if (!s) return { larghezza: "", altezza: "", profondita: "" };
  const parts = s.split(/\s*[×xX*]\s*/);
  return {
    larghezza: (parts[0] || "").trim(),
    altezza: (parts[1] || "").trim(),
    profondita: (parts[2] || "").trim(),
  };
}

function computeVasoCapacityText(larghezza, altezza, profondita, forma = "", tipologia = "") {
  const lCm = parseDimensionCm(larghezza);
  const aCm = parseDimensionCm(altezza);
  const pCm = parseDimensionCm(profondita);
  if (!lCm || !aCm || !pCm || lCm <= 0 || aCm <= 0 || pCm <= 0) {
    return "";
  }

  // Approximate inner volume factor by pot geometry (walls/taper)
  const fLow = `${forma || ""} ${tipologia || ""}`.toLowerCase();
  let shapeFactor = 0.72; // standard pot walls/taper
  if (fLow.includes("meshpot") || fLow.includes("coltivazione")) {
    shapeFactor = 0.88;
  } else if (fLow.includes("oval") || fLow.includes("rotond") || fLow.includes("tond") || fLow.includes("circol")) {
    shapeFactor = 0.62;
  } else if (fLow.includes("quadrat") || fLow.includes("rettangol")) {
    shapeFactor = 0.74;
  }

  // 1 cm³ = 1 mL; 1000 cm³ = 1 L
  const cm3 = lCm * aCm * pCm * shapeFactor;
  const liters = cm3 / 1000;
  if (liters >= 1) {
    const roundedL = Math.round(liters * 100) / 100;
    return `${String(roundedL).replace(".", ",")} L`;
  }
  const roundedMl = Math.max(10, Math.round(cm3 / 5) * 5);
  return `${roundedMl} mL`;
}

function extractColtivazioneData(secHw, p) {
  const cleanVal = (v) => {
    const sv = String(v || "").trim();
    if (!sv || /^(\[da definire\]|\[da rilevare\]|da definire|da rilevare|n\/d|nd|-|—)$/i.test(sv)) return "";
    return sv;
  };

  let modalita = "";
  let tipologia = "";
  let materiale = "";
  let forma = "";
  let larghezza = "";
  let altezza = "";
  let profondita = "";
  let capacita = "";
  let vasoKazari = "";
  const mdVasi = [];

  const walk = (nodes) => {
    for (const n of (nodes || [])) {
      const kRaw = String(n.key || "").trim();
      const vRaw = String(n.value || "").trim();
      const tRaw = String(n.text || "").trim();
      const kl = kRaw.toLowerCase();
      const valClean = cleanVal(vRaw || tRaw);

      if (kl.includes("storico") && (kl.includes("vas") || kl.includes("contenitor"))) {
        for (const h of (n.children || [])) {
          const hk = String(h.key || "").trim();
          const hv = String(h.value || "").trim();
          const ht = String(h.text || "").trim();
          const sub = {};
          for (const ch of (h.children || [])) {
            if (ch.key) sub[String(ch.key).trim().toLowerCase()] = String(ch.value || "").trim();
          }
          if (hk || hv || ht || Object.keys(sub).length) {
            mdVasi.push({
              data: hk || sub["data"] || sub["periodo"] || getTodayIsoDate(),
              vaso: hv || ht || sub["vaso"] || sub["contenitore"] || "",
              note: sub["note"] || sub["dettagli"] || "",
            });
          }
        }
        continue;
      }

      const combined = `${kRaw} ${vRaw} ${tRaw}`.toLowerCase();
      if (kl.includes("modalit") || kl.includes("coltivazion") || kl.includes("ambiente") || kl.includes("supporto")) {
        const matched = COLTIVAZIONE_OPTIONS.find(opt => combined.includes(opt.toLowerCase()));
        if (matched && !modalita) modalita = matched;
      }

      if (kl === "tipologia" || kl.includes("tipologia vaso")) {
        if (!tipologia && valClean) tipologia = valClean;
      } else if (kl === "materiale" || kl.includes("materiale vaso")) {
        if (!materiale && valClean) materiale = valClean;
      } else if (kl === "forma" || kl.includes("forma vaso")) {
        if (!forma && valClean) forma = valClean;
      } else if (kl === "dimensioni" || kl.includes("dimensioni vaso")) {
        if (valClean) {
          const parsed = parseVasoDimensionsString(valClean);
          if (!larghezza) larghezza = parsed.larghezza;
          if (!altezza) altezza = parsed.altezza;
          if (!profondita) profondita = parsed.profondita;
        }
      } else if (kl === "larghezza" || kl.startsWith("larghezza ")) {
        if (!larghezza && valClean) larghezza = valClean;
      } else if (kl === "altezza" || kl.startsWith("altezza ")) {
        if (!altezza && valClean) altezza = valClean;
      } else if (kl === "profondità" || kl.includes("profondit")) {
        if (!profondita && valClean) profondita = valClean;
      } else if (kl === "capacità" || kl === "capacita" || kl.includes("capacit")) {
        if (!capacita && valClean) capacita = valClean;
      } else if (
        kl.includes("vaso da kazari") ||
        kl.includes("vaso kazari") ||
        kl.includes("vaso definitivo")
      ) {
        if (!vasoKazari && valClean) vasoKazari = valClean;
      }

      if (n.children?.length) walk(n.children);
    }
  };

  walk(secHw?.items || []);
  if (!modalita) modalita = "In Vaso";
  if (!capacita) {
    capacita = computeVasoCapacityText(larghezza, altezza, profondita, forma, tipologia);
  }

  const localVasi = loadLocalHistory(p?.id, "vasi");
  const seen = new Set();
  const storicoVasi = [];
  for (const item of [...mdVasi, ...localVasi]) {
    const key = `${item.data || ""}||${item.vaso || ""}||${item.note || ""}`;
    if (!seen.has(key) && (item.data || item.vaso || item.note)) {
      seen.add(key);
      storicoVasi.push(item);
    }
  }

  return {
    modalita,
    tipologia,
    materiale,
    forma,
    larghezza,
    altezza,
    profondita,
    capacita,
    vasoKazari,
    storicoVasi,
  };
}

function buildInVasoMarkdownLines(modalita, formState, storicoVasi = []) {
  const lines = [`- **Modalità Coltivazione:** ${modalita || "In Vaso"}`];
  const tip = (formState.tipologia || "").trim();
  const mat = (formState.materiale || "").trim();
  const frm = (formState.forma || "").trim();
  const l = (formState.larghezza || "").trim();
  const a = (formState.altezza || "").trim();
  const pr = (formState.profondita || "").trim();
  const dims = formatVasoDimensions(l, a, pr);
  const cap = ((formState.capacita || "").trim()) || computeVasoCapacityText(l, a, pr, frm, tip);
  const vk = (formState.vasoKazari || "").trim();

  if (tip) lines.push(`- **Tipologia:** ${tip}`);
  if (mat) lines.push(`- **Materiale:** ${mat}`);
  if (frm) lines.push(`- **Forma:** ${frm}`);
  if (dims) lines.push(`- **Dimensioni:** ${dims}`);
  if (cap) lines.push(`- **Capacità:** ${cap}`);
  if (vk) lines.push(`- **Vaso da Kazari:** ${vk}`);

  if (Array.isArray(storicoVasi) && storicoVasi.length) {
    lines.push("- **Storico Vasi / Contenitori:**");
    for (const v of storicoVasi) {
      lines.push(`  - **${v.data || getTodayIsoDate()}:** ${v.vaso || "Contenitore"}${v.note ? ` (${v.note})` : ""}`);
    }
  }
  return lines;
}

function openVasoPresetDialog({ title, subtitle, submitLabel, defaultName }) {
  return new Promise((resolve) => {
    const dlgEl = $("#vaso-preset-dlg");
    const formEl = $("#vaso-preset-form");
    const titleEl = $("#vaso-preset-dlg-title");
    const subEl = $("#vaso-preset-dlg-sub");
    const subBtn = $("#vaso-preset-dlg-submit");
    const inpEl = $("#vaso-preset-nome-inp");
    const errEl = $("#vaso-preset-dlg-err");
    const closeBtn = $("#vaso-preset-dlg-close");
    const cancelBtn = $("#vaso-preset-dlg-cancel");

    if (!dlgEl || !formEl || !inpEl) {
      resolve(null);
      return;
    }

    if (titleEl) titleEl.textContent = title || "Salva tipo di vaso";
    if (subEl) subEl.textContent = subtitle || "Inserisci un nome per questo preset vaso.";
    if (subBtn) subBtn.textContent = submitLabel || "Salva preset";
    if (errEl) { errEl.hidden = true; errEl.textContent = ""; }
    inpEl.value = defaultName || "";

    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      formEl.removeEventListener("submit", onSubmit);
      cancelBtn?.removeEventListener("click", onCancel);
      closeBtn?.removeEventListener("click", onCancel);
      dlgEl.removeEventListener("click", onBackdrop);
      dlgEl.removeEventListener("cancel", onCancel);
      if (dlgEl.open) dlgEl.close();
      resolve(val);
    };

    const onSubmit = (e) => {
      e.preventDefault();
      const v = (inpEl.value || "").trim();
      if (!v) {
        if (errEl) { errEl.textContent = "Inserisci un nome per il tipo di vaso."; errEl.hidden = false; }
        inpEl.focus();
        return;
      }
      finish(v);
    };
    const onCancel = (e) => {
      if (e) e.preventDefault();
      finish(null);
    };
    const onBackdrop = (e) => {
      if (e.target === dlgEl) finish(null);
    };

    formEl.addEventListener("submit", onSubmit);
    cancelBtn?.addEventListener("click", onCancel);
    closeBtn?.addEventListener("click", onCancel);
    dlgEl.addEventListener("click", onBackdrop);
    dlgEl.addEventListener("cancel", onCancel);

    dlgEl.showModal();
    inpEl.focus();
    inpEl.select();
  });
}

// Disegno vettoriale del vaso in proporzione alle dimensioni; aspetto "meshpot" (rete di fori) per i vasi di tipo mesh
function renderVasoSvg(data) {
  const L = parseDimensionCm(data.larghezza) || 16;
  const H = parseDimensionCm(data.altezza) || 8;
  const D = parseDimensionCm(data.profondita) || L;
  const known = !!(parseDimensionCm(data.larghezza) && parseDimensionCm(data.altezza));
  const tip = String(data.tipologia || "").toLowerCase();
  const forma = String(data.forma || "").toLowerCase();
  const isMesh = tip.includes("mesh");
  const round = /ovale|rotond|tond|circol/.test(forma);
  const W = 360, Hh = 230;
  const depthK = 0.36;                       // proiezione obliqua della profondità
  const k = Math.min((W - 90) / (L + D * depthK), (Hh - 70) / (H + D * depthK * 0.5));
  const w = L * k, h = H * k, dx = D * k * depthK, dy = D * k * depthK * 0.5;
  const x0 = (W - (w + dx)) / 2, y0 = Hh - 34;           // angolo basso-sinistro della faccia frontale
  const yt = y0 - h;                                       // bordo alto della faccia frontale
  const f1 = n => n.toFixed(1);
  const rimH = Math.max(5, h * 0.13);
  const gold = "#c8a464";
  const plastic = "#262826", plasticHi = "#3a3d3a";
  let body = "";

  const holes = (gx, gy, gw, gh, tr = "") => {
    // fori quadrati arrotondati disposti a griglia tra bordo alto e base
    const cols = Math.max(3, Math.round(gw / 9)), rows = Math.max(2, Math.round(gh / 9));
    const cw = gw / cols, ch = gh / rows, hw = cw * 0.62, hh = ch * 0.62;
    let out = "";
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      out += `<rect x="${f1(gx + c * cw + (cw - hw) / 2)}" y="${f1(gy + r * ch + (ch - hh) / 2)}" width="${f1(hw)}" height="${f1(hh)}" rx="1.2" fill="#0d0e0c"/>`;
    }
    return `<g${tr ? ` transform="${tr}"` : ""}>${out}</g>`;
  };

  if (round) {
    const rx = w / 2, ry = Math.max(6, dy * 0.9), cx = x0 + dx / 2 + rx, cyTop = yt - dy * 0.1, cyBot = y0 - dy * 0.1;
    body = `
      <ellipse cx="${f1(cx)}" cy="${f1(cyBot + 6)}" rx="${f1(rx * 0.95)}" ry="${f1(ry * 0.6)}" fill="#000" opacity=".35"/>
      <path d="M${f1(cx - rx)} ${f1(cyTop)} L${f1(cx - rx * 0.9)} ${f1(cyBot)} A${f1(rx * 0.9)} ${f1(ry * 0.9)} 0 0 0 ${f1(cx + rx * 0.9)} ${f1(cyBot)} L${f1(cx + rx)} ${f1(cyTop)} Z" fill="url(#vs-body)" stroke="${gold}" stroke-opacity=".35"/>
      <ellipse cx="${f1(cx)}" cy="${f1(cyTop)}" rx="${f1(rx)}" ry="${f1(ry)}" fill="${plasticHi}" stroke="${gold}" stroke-opacity=".45"/>
      <ellipse cx="${f1(cx)}" cy="${f1(cyTop)}" rx="${f1(rx * 0.86)}" ry="${f1(ry * 0.78)}" fill="url(#vs-soil)"/>`;
  } else if (isMesh) {
    // cesto quadrato in plastica nera: rastremato verso il fondo, bordo piatto sporgente, fessure verticali
    const taper = z => 0.84 + 0.16 * z;
    const P = (u, d, z) => [
      x0 + w * (0.5 + (u - 0.5) * taper(z)) + dx * (0.5 + (d - 0.5) * taper(z)),
      yt + h * (1 - z) - dy * (0.5 + (d - 0.5) * taper(z)),
    ];
    const pt = (u, d, z) => P(u, d, z).map(f1).join(" ");
    const quad = (a, b, c, e) => `M${pt(...a)} L${pt(...b)} L${pt(...c)} L${pt(...e)} Z`;
    const FLANGE = 0.06, WALL = 0.045, BAND_TOP = 0.88, BAND_BOT = 0.07;
    const charcoal = "#2c2e2d", charcoalDk = "#1f2120", lip = "#4a4d4b", lipHi = "#5b5f5c";

    // fessure su una parete: pos(a, z) -> punto; colonne in funzione della larghezza, righe a gruppi separati da nervature
    const slots = (pos, cols, ribs) => {
      const rows = [], span = BAND_TOP - BAND_BOT - 0.02;
      const groups = ribs.length + 1, gH = (span - ribs.length * 0.05) / groups;
      for (let g = 0; g < groups; g++) {
        const zb = BAND_BOT + 0.01 + g * (gH + 0.05);
        const nRows = Math.max(2, Math.round(gH * H / 1.5));
        for (let r = 0; r < nRows; r++) rows.push([zb + (r + 0.12) * gH / nRows, zb + (r + 0.88) * gH / nRows]);
      }
      let dd = "";
      for (let c = 0; c < cols; c++) {
        const a0 = (c + 0.22) / cols, a1 = (c + 0.78) / cols;
        for (const [z0, z1] of rows) {
          const A = pos(a0, z0), B = pos(a1, z0), C = pos(a1, z1), E = pos(a0, z1);
          dd += `M${f1(A[0])} ${f1(A[1])}L${f1(B[0])} ${f1(B[1])}L${f1(C[0])} ${f1(C[1])}L${f1(E[0])} ${f1(E[1])}Z`;
        }
      }
      return dd;
    };
    const colsFront = Math.max(10, Math.round(L * 1.4)), colsSide = Math.max(10, Math.round(D * 1.4));
    const ribs = H >= 7 ? [0.5] : [];
    const front = (a, z) => P(a, 0, z), side = (a, z) => P(1, a, z);
    const backIn = (a, z) => P(a, 1 - WALL, z), leftIn = (a, z) => P(WALL, a, z);

    body += `<ellipse cx="${f1(x0 + (w + dx) / 2)}" cy="${f1(y0 + 6)}" rx="${f1((w + dx) / 2 * 0.95)}" ry="6" fill="#000" opacity=".4"/>`;
    // interno: pareti posteriore e sinistra viste dall'alto, con le fessure
    body += `<path d="${quad([0, 1, 1], [1, 1, 1], [1, 1, 0.3], [0, 1, 0.3])}" fill="${charcoalDk}"/>
             <path d="${quad([0, 0, 1], [0, 1, 1], [0, 1, 0.3], [0, 0, 0.3])}" fill="#252726"/>
             <path d="${slots(backIn, colsFront, ribs)}" fill="#0a0b0a" transform="translate(0 0)"/>
             <path d="${slots(leftIn, colsSide, ribs)}" fill="#0a0b0a"/>`;
    // substrato (poco sotto il bordo)
    const zs = 0.86;
    body += `<path d="${quad([WALL, WALL, zs], [1 - WALL, WALL, zs], [1 - WALL, 1 - WALL, zs], [WALL, 1 - WALL, zs])}" fill="url(#vs-soil)"/>`;
    // parete destra e frontale
    body += `<path d="${quad([1, 0, 1], [1, 1, 1], [1, 1, 0], [1, 0, 0])}" fill="url(#vs-side)"/>
             <path d="${slots(side, colsSide, ribs)}" fill="#0b0c0b"/>
             <path d="${quad([1, 0, BAND_TOP], [1, 1, BAND_TOP], [1, 1, 1], [1, 0, 1])}" fill="${lip}" opacity=".9"/>
             <path d="${quad([1, 0, BAND_BOT], [1, 1, BAND_BOT], [1, 1, 0], [1, 0, 0])}" fill="${charcoalDk}"/>`;
    body += `<path d="${quad([0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0])}" fill="url(#vs-body)"/>
             <path d="${slots(front, colsFront, ribs)}" fill="#0d0e0d"/>
             <path d="${quad([0, 0, BAND_TOP], [1, 0, BAND_TOP], [1, 0, 1], [0, 0, 1])}" fill="${lip}"/>
             <path d="${quad([0, 0, BAND_BOT], [1, 0, BAND_BOT], [1, 0, 0], [0, 0, 0])}" fill="${charcoal}"/>`;
    // bordo piatto sporgente (flangia) attorno all'apertura
    const out = (u, d) => [u < 0.5 ? -FLANGE : 1 + FLANGE, d < 0.5 ? -FLANGE : 1 + FLANGE];
    const [o00, o10, o11, o01] = [out(0, 0), out(1, 0), out(1, 1), out(0, 1)];
    const inn = [[WALL * 0.6, WALL * 0.6], [1 - WALL * 0.6, WALL * 0.6], [1 - WALL * 0.6, 1 - WALL * 0.6], [WALL * 0.6, 1 - WALL * 0.6]];
    const poly = pts => pts.map(([u, d], i) => `${i ? "L" : "M"}${pt(u, d, 1)}`).join(" ") + "Z";
    body += `<path d="${poly([o00, o10, o11, o01])} ${poly(inn)}" fill="${lipHi}" fill-rule="evenodd" stroke="#16171a" stroke-width=".6"/>`;
    // spessore del bordo (fronte e destra)
    const th = 0.035;
    body += `<path d="M${pt(o00[0], o00[1], 1)} L${pt(o10[0], o10[1], 1)} L${pt(o10[0], o10[1], 1 - th)} L${pt(o00[0], o00[1], 1 - th)} Z" fill="${lip}"/>
             <path d="M${pt(o10[0], o10[1], 1)} L${pt(o11[0], o11[1], 1)} L${pt(o11[0], o11[1], 1 - th)} L${pt(o10[0], o10[1], 1 - th)} Z" fill="#3b3e3c"/>`;
  } else {
    // base ombra
    body += `<ellipse cx="${f1(x0 + (w + dx) / 2)}" cy="${f1(y0 + 7)}" rx="${f1((w + dx) / 2)}" ry="6" fill="#000" opacity=".35"/>`;
    // faccia laterale destra (skew) e frontale
    body += `<g transform="translate(${f1(x0 + w)} ${f1(yt)}) matrix(1 ${f1(-dy / dx)} 0 1 0 0)">
        <rect x="0" y="0" width="${f1(dx)}" height="${f1(h)}" fill="${isMesh ? plastic : "url(#vs-side)"}" stroke="${gold}" stroke-opacity=".3"/>
        ${isMesh ? holes(dx * 0.1, rimH + 2, dx * 0.8, h - rimH * 2 - 4) : ""}
        <rect x="0" y="0" width="${f1(dx)}" height="${f1(rimH)}" fill="${plasticHi}"/>
        <rect x="0" y="${f1(h - rimH * 0.8)}" width="${f1(dx)}" height="${f1(rimH * 0.8)}" fill="${plasticHi}"/>
      </g>`;
    body += `<rect x="${f1(x0)}" y="${f1(yt)}" width="${f1(w)}" height="${f1(h)}" fill="${isMesh ? plastic : "url(#vs-body)"}" stroke="${gold}" stroke-opacity=".35"/>`;
    if (isMesh) {
      body += holes(x0 + w * 0.06, yt + rimH + 2, w * 0.88, h - rimH * 1.9 - 4);
      // montanti d'angolo e bordi pieni
      body += `<rect x="${f1(x0)}" y="${f1(yt)}" width="${f1(w * 0.05)}" height="${f1(h)}" fill="${plasticHi}"/>
               <rect x="${f1(x0 + w * 0.95)}" y="${f1(yt)}" width="${f1(w * 0.05)}" height="${f1(h)}" fill="${plasticHi}"/>
               <rect x="${f1(x0)}" y="${f1(yt)}" width="${f1(w)}" height="${f1(rimH)}" fill="${plasticHi}"/>
               <rect x="${f1(x0)}" y="${f1(y0 - rimH * 0.8)}" width="${f1(w)}" height="${f1(rimH * 0.8)}" fill="${plasticHi}"/>`;
    } else {
      body += `<rect x="${f1(x0)}" y="${f1(yt)}" width="${f1(w)}" height="${f1(rimH * 0.7)}" fill="#ffffff" opacity=".06"/>`;
    }
    // faccia superiore con il substrato
    body += `<path d="M${f1(x0)} ${f1(yt)} L${f1(x0 + dx)} ${f1(yt - dy)} L${f1(x0 + w + dx)} ${f1(yt - dy)} L${f1(x0 + w)} ${f1(yt)} Z" fill="${plasticHi}" stroke="${gold}" stroke-opacity=".4"/>
      <path d="M${f1(x0 + w * 0.05 + dx * 0.1)} ${f1(yt - dy * 0.1)} L${f1(x0 + dx * 0.9)} ${f1(yt - dy * 0.9)} L${f1(x0 + w * 0.95 + dx * 0.9)} ${f1(yt - dy * 0.9)} L${f1(x0 + w * 0.95 + dx * 0.1)} ${f1(yt - dy * 0.1)} Z" fill="url(#vs-soil)"/>`;
    }
  // quote
  const q = (t, x, y, anchor = "middle", extra = "") => `<text x="${f1(x)}" y="${f1(y)}" text-anchor="${anchor}" class="vs-q"${extra}>${esc(t)}</text>`;
  const cm = v => `${String(Math.round(v * 10) / 10).replace(".", ",")} cm`;
  const dims = known
    ? q(cm(L), x0 + w / 2, y0 + 22) + q(cm(H), x0 - 8, yt + h / 2 + 4, "end") + q(cm(D), x0 + w + dx + 6, yt - dy / 2 - 2, "start")
    : q("dimensioni da definire", W / 2, Hh - 8);

  return `<svg viewBox="0 0 ${W} ${Hh}" class="vaso-svg" role="img" aria-label="Disegno del vaso ${esc(data.tipologia || "")} ${esc(data.forma || "")}">
    <defs>
      <linearGradient id="vs-body" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#4a4d49"/><stop offset="1" stop-color="#1c1e1c"/></linearGradient>
      <linearGradient id="vs-side" x1="0" x2="1"><stop offset="0" stop-color="#262826"/><stop offset="1" stop-color="#171917"/></linearGradient>
      <radialGradient id="vs-soil" cx=".5" cy=".4" r=".8"><stop offset="0" stop-color="#6a5a42"/><stop offset="1" stop-color="#3a3023"/></radialGradient>
    </defs>
    ${body}${dims}
  </svg>`;
}

function renderColtivazioneCard(secHw, p) {
  const data = extractColtivazioneData(secHw, p);
  const optionsHtml = COLTIVAZIONE_OPTIONS.map(opt =>
    `<option value="${esc(opt)}"${opt === data.modalita ? " selected" : ""}>${esc(opt)}</option>`
  ).join("");

  const dimsDisplay = formatVasoDimensions(data.larghezza, data.altezza, data.profondita);
  const capDisplay = data.capacita || computeVasoCapacityText(data.larghezza, data.altezza, data.profondita, data.forma, data.tipologia);

  const vasoRows = [
    { key: "Tipologia", value: data.tipologia || "[Da definire]", children: [] },
    { key: "Materiale", value: data.materiale || "[Da definire]", children: [] },
    { key: "Forma", value: data.forma || "[Da definire]", children: [] },
    { key: "Dimensioni", value: dimsDisplay || "[Da definire]", children: [] },
    { key: "Capacità", value: capDisplay || "[Da calcolare]", children: [] },
    { key: "Vaso da Kazari", value: data.vasoKazari || "[Da definire]", children: [] },
  ];

  const presets = Array.isArray(vasiPresetsCache) ? vasiPresetsCache : [];
  const presetOptsHtml = [
    `<option value="">— Richiama un tipo di vaso salvato —</option>`,
    ...presets.map(pr => {
      const dimTxt = formatVasoDimensions(pr.larghezza, pr.altezza, pr.profondita);
      const capTxt = pr.capacita || computeVasoCapacityText(pr.larghezza, pr.altezza, pr.profondita, pr.forma, pr.tipologia);
      const summary = [pr.tipologia, pr.materiale, pr.forma, dimTxt, capTxt].filter(Boolean).join(" · ");
      return `<option value="${esc(pr.id)}">${esc(pr.nome)}${summary ? ` (${esc(summary)})` : ""}</option>`;
    }),
  ].join("");

  return `<section class="card sec coltivazione-card" data-sec-title="${esc(secHw?.title || "Coltivazione")}">
    <div class="sec-head-row classe-head-row">
      <div class="sec-title-inline">
        <h3>Coltivazione <span class="spec-title-accent">· ${esc(data.modalita)}</span></h3>
        <select id="coltivazione-select" class="header-inline-select" aria-label="Modalità di coltivazione" hidden>
          ${optionsHtml}
        </select>
      </div>
      <button type="button" class="icon-edit-btn" id="btn-edit-coltivazione" title="Modifica Coltivazione" aria-label="Modifica Coltivazione">✎</button>
    </div>

    <div id="coltivazione-view-mode" class="colt-view">
      <div class="colt-fig">${renderVasoSvg(data)}</div>
      <div class="colt-rows">${tree(vasoRows, false)}</div>
    </div>

    <form id="coltivazione-edit-form" class="rel-edit-form" hidden>
      ${presets.length ? `<div class="sub-quick-preset-bar">
        <select id="vaso-preset-select" class="rel-val-inp" aria-label="Richiama tipo di vaso salvato">
          ${presetOptsHtml}
        </select>
        <button type="button" class="tool" id="btn-vaso-load-preset">Richiama vaso</button>
        <button type="button" class="tool" id="btn-vaso-update-preset" disabled title="Aggiorna il preset selezionato con i campi attuali">Aggiorna preset</button>
        <button type="button" class="tool danger" id="btn-vaso-delete-preset" disabled title="Elimina il preset selezionato">Rimuovi preset</button>
      </div>` : ""}

      <label class="fld" style="margin-bottom:8px">Tipologia
        <input type="text" id="colt-tipologia" class="rel-val-inp" value="${esc(data.tipologia)}" placeholder="Vaso da Coltivazione, Meshpot…">
      </label>

      <label class="fld" style="margin-bottom:8px">Materiale
        <input type="text" id="colt-materiale" class="rel-val-inp" value="${esc(data.materiale)}" placeholder="Plastica, Grès, Ceramica…">
      </label>

      <label class="fld" style="margin-bottom:8px">Forma
        <input type="text" id="colt-forma" class="rel-val-inp" value="${esc(data.forma)}" placeholder="Rettangolare, Ovale, Rotondo…">
      </label>

      <div class="fld" style="margin-bottom:8px">
        <span>Dimensioni (Larghezza × Altezza × Profondità)</span>
        <div class="vaso-dims-row">
          <input type="text" id="colt-dim-l" class="rel-val-inp" value="${esc(data.larghezza)}" placeholder="Larghezza (es. 19 cm)">
          <span class="vaso-dim-sep">×</span>
          <input type="text" id="colt-dim-a" class="rel-val-inp" value="${esc(data.altezza)}" placeholder="Altezza (es. 9 cm)">
          <span class="vaso-dim-sep">×</span>
          <input type="text" id="colt-dim-p" class="rel-val-inp" value="${esc(data.profondita)}" placeholder="Profondità (es. 19 cm)">
        </div>
      </div>

      <label class="fld" style="margin-bottom:8px">Capacità (calcolata automaticamente dalle dimensioni)
        <input type="text" id="colt-capacita" class="rel-val-inp" value="${esc(capDisplay)}" placeholder="Calcolata automaticamente (es. 2,85 L)">
      </label>

      <label class="fld" style="margin-bottom:8px">Vaso da Kazari
        <input type="text" id="colt-vaso-kazari" class="rel-val-inp" value="${esc(data.vasoKazari)}" placeholder="es. Modello Certré Treviso — Ovale (16 cm, H 6 cm)">
      </label>

      <div class="actions" style="justify-content:space-between;margin-top:8px;flex-wrap:wrap;gap:8px">
        <button type="button" class="tool" id="btn-vaso-save-preset">Salva come nuovo preset</button>
        <div style="display:flex;gap:8px">
          <button type="button" class="ghost" id="btn-colt-cancel">Annulla</button>
          <button type="submit" class="primary">Salva coltivazione</button>
        </div>
      </div>
    </form>

  </section>`;
}

function classifyPlantSections(sections) {
  let secTassonomia = null;
  let secRilevazioni = null;
  let secStile = null;
  let secSubstrato = null;
  let secBonsaiHw = null;
  let secNoteFisio = null;
  const extraSpecifiche = [];
  // se la scheda ha una sezione "Coltivazione" (scritta dall'app) ha la precedenza su "Informazioni Bonsai & Hardware"
  const preferredColt = sections.find(s => {
    const t = s.title.toLowerCase().trim();
    return t.includes("coltivazion") && !/tassonom|botanich|rilevazion|target|dimension|classe|misurazion|substrato|interventi/.test(t) && !(t === "stile" || t.startsWith("stile "));
  }) || null;

  for (const s of sections) {
    const t = s.title.toLowerCase().trim();
    if (t.includes("interventi") && !t.includes("potature") && !t.includes("filatura")) {
      continue;
    }
    if (!secTassonomia && (t.includes("tassonom") || t.includes("botanich") || t === "informazioni")) {
      secTassonomia = s;
    } else if (!secRilevazioni && (t.includes("rilevazion") || t.includes("target") || t.includes("dimension") || t.includes("classe") || t.includes("misurazion"))) {
      secRilevazioni = s;
    } else if (!secStile && (t === "stile" || t.startsWith("stile ") || t.includes("impostazione stilistica"))) {
      secStile = s;
    } else if (!secSubstrato && (t.includes("substrato") || t.includes("composizione miscela"))) {
      secSubstrato = s;
    } else if (!secBonsaiHw && (preferredColt ? s === preferredColt : (t.includes("coltivazion") || t.includes("bonsai") || t.includes("hardware") || t.includes("vaso")))) {
      secBonsaiHw = s;
    } else if (!secNoteFisio && (t.includes("fisiolog") || t.includes("nutrizion") || t.includes("eccezion") || t.includes("note"))) {
      secNoteFisio = s;
    } else {
      extraSpecifiche.push(s);
    }
  }

  const specificheOrdered = [
    secStile,
    secSubstrato,
    secBonsaiHw,
    secNoteFisio,
    ...extraSpecifiche,
  ].filter(Boolean);

  return { secTassonomia, secRilevazioni, secSubstrato, secBonsaiHw, specificheOrdered };
}

function findNodeByKeys(nodes, needles) {
  if (!Array.isArray(nodes)) return "";
  for (const n of nodes) {
    const k = (n.key || "").toLowerCase();
    if (k && needles.some(nd => k.includes(nd))) {
      return (n.value || "").trim();
    }
    if (Array.isArray(n.children) && n.children.length) {
      const found = findNodeByKeys(n.children, needles);
      if (found) return found;
    }
  }
  return "";
}

function extractIdentityBadges(p, secTassonomia) {
  const items = secTassonomia?.items || [];
  let stileLbl = p.stile || findNodeByKeys(items, ["obiettivo di stile", "stile"]);
  let classeLbl = findNodeByKeys(items, ["fascia", "dimension"]);

  if (p.sottotitolo) {
    const parts = p.sottotitolo.split(/\s*\/\s*/).map(x => x.trim()).filter(Boolean);
    if (parts.length >= 2) {
      stileLbl = parts[0];
      classeLbl = parts[1];
    } else if (parts.length === 1 && !stileLbl) {
      stileLbl = parts[0];
    }
  }

  if (stileLbl) {
    stileLbl = stileLbl.replace(/^stile\s*[:\-–]?\s*/i, "").trim();
  }

  let extraCategory = "";
  if (classeLbl) {
    const fasciaMatch = classeLbl.match(/\b(Keshitsubo|Shito|Mame|Shohin|Kifu|Chuhin|Omono|Hachi-?uye?|Imperial|Dai)\b/i);
    if (fasciaMatch) {
      const remainder = classeLbl.replace(fasciaMatch[0], "").replace(/^[\s·\-–,\/]+|[\s·\-–,\/]+$/g, "").trim();
      if (remainder) extraCategory = remainder;
      classeLbl = fasciaMatch[0].charAt(0).toUpperCase() + fasciaMatch[0].slice(1).toLowerCase();
    }
  }

  const categoriaBotanica =
    p.categoria ||
    extraCategory ||
    findNodeByKeys(items, ["categoria", "tipologia", "gruppo"]) ||
    "";

  return { stileLbl, classeLbl, categoriaBotanica };
}


function extractTaxonomyFields(secTassonomia, p, categoriaBotanica = "") {
  const items = Array.isArray(secTassonomia?.items) ? secTassonomia.items : [];
  const kv = {};
  const extraLines = [];

  const walk = (nodes) => {
    for (const n of (nodes || [])) {
      const kRaw = String(n.key || "").trim();
      const vRaw = String(n.value || "").trim();
      const tRaw = String(n.text || "").trim();
      const kl = kRaw.toLowerCase();

      if (kl === "classe" || kl.includes("fascia")) {
        // Ignora campo spurio Classe dentro Tassonomia
      } else if (kl === "categoria" || kl === "tipologia" || kl === "gruppo") {
        if (!kv.categoria) kv.categoria = vRaw;
      } else if (kl.startsWith("specie")) {
        if (!kv.specie) kv.specie = vRaw;
      } else if (kl.includes("nome volgare") || kl.includes("soprannom") || kl.includes("nome comune")) {
        if (!kv.nome_volgare) kv.nome_volgare = vRaw;
      } else if (kl === "divisione" || kl === "phylum") {
        if (!kv.divisione) kv.divisione = vRaw;
      } else if (kl === "famiglia") {
        if (!kv.famiglia) kv.famiglia = vRaw;
      } else if (kl === "genere") {
        if (!kv.genere) kv.genere = vRaw;
      } else if (kl.includes("obiettivo di stile") || kl === "stile") {
        if (!kv.obiettivo_stile) kv.obiettivo_stile = vRaw;
      } else if (kl.includes("provenienza") || kl === "origine") {
        if (!kv.provenienza) kv.provenienza = vRaw;
      } else if (kRaw || vRaw || tRaw) {
        extraLines.push({ key: kRaw, value: vRaw || tRaw });
      }

      if (Array.isArray(n.children) && n.children.length) {
        walk(n.children);
      }
    }
  };

  walk(items);

  return {
    categoria: kv.categoria || categoriaBotanica || "",
    specie: kv.specie || p?.specie || p?.titolo || "",
    nome_volgare: kv.nome_volgare || p?.nome_comune || "",
    divisione: kv.divisione || "",
    famiglia: kv.famiglia || "",
    genere: kv.genere || "",
    obiettivo_stile: kv.obiettivo_stile || p?.stile || "",
    provenienza: kv.provenienza || "",
    extraLines,
  };
}

function renderTaxonomyListUniform(secTassonomia, categoriaBotanica = "", gruppoNutrizionale = "") {
  const items = Array.isArray(secTassonomia?.items) ? secTassonomia.items : [];
  let hasCategoryNode = false;
  let hasGruppoNode = false;

  const renderFlatNodes = (nodes) => {
    let out = "";
    for (const n of nodes) {
      const rawKey = (n.key || "").toLowerCase();
      if (rawKey.includes("fascia")) continue;
      if (rawKey.includes("categoria") || rawKey.includes("tipologia")) {
        hasCategoryNode = true;
      }
      if (rawKey.includes("gruppo botanico")) hasGruppoNode = true;

      const k = n.key ? md(n.key) : "";
      const v = n.key ? md(n.value) : md(n.text);
      if (k || v) {
        out += `<div class="tax-flow-item">
          ${k ? `<span class="tax-k">${k}</span>` : ""}
          <span class="tax-v">${v}</span>
        </div>`;
      }
      if (Array.isArray(n.children) && n.children.length) {
        out += renderFlatNodes(n.children);
      }
    }
    return out;
  };

  let inner = renderFlatNodes(items);

  if (categoriaBotanica && !hasCategoryNode) {
    inner = `<div class="tax-flow-item">
      <span class="tax-k">Categoria</span>
      <span class="tax-v">${esc(categoriaBotanica)}</span>
    </div>` + inner;
  }

  if (gruppoNutrizionale && !hasGruppoNode) {
    inner += `<div class="tax-flow-item">
      <span class="tax-k">Gruppo Botanico</span>
      <span class="tax-v">${esc(gruppoNutrizionale)}</span>
    </div>`;
  }

  if (!inner) return "";
  return `<div class="dhead-tax">
    <div class="tax-flow-grid">${inner}</div>
  </div>`;
}

async function renderDetail(id) {
  const [p] = await Promise.all([
    api(`/api/piante/${id}`),
    loadSubstratiPresets(),
    loadVasiPresets(),
  ]);
  if (current.id !== p.id) {
    activeDetailTab = "generale";
    slideIndex = 0;
  }
  current = { id: p.id, gal: await api(`/api/piante/${id}/galleria`) };
  const img = p.foto
    ? `<img src="/api/piante/${p.id}/foto?w=large&v=${encodeURIComponent(p.foto_v || "")}" alt="Foto di ${esc(p.titolo)}">`
    : PLANT_SILHOUETTE;

  const { secTassonomia, secRilevazioni, secSubstrato, secBonsaiHw, specificheOrdered } = classifyPlantSections(p.sezioni || []);
  const intCount = Array.isArray(p.interventi_utente) ? p.interventi_utente.length : 0;
  const { stileLbl, classeLbl, categoriaBotanica } = extractIdentityBadges(p, secTassonomia);

  const mergedTaxHtml = renderTaxonomyListUniform(secTassonomia, categoriaBotanica, p?.protocollo?.gruppo_label || "");

  const galCount = Array.isArray(current.gal?.foto) ? current.gal.foto.length : 0;

  const taxFields = extractTaxonomyFields(secTassonomia, p, categoriaBotanica);
  const taxSecTitle = secTassonomia?.title || "Tassonomia";

  const generaleHtml = `
    <div class="detail-stack">
      <div class="card dhead-merged" id="generale-tax-card" data-sec-title="${esc(taxSecTitle)}">
        <div class="dhead-top dhead-photo-right">
          <div class="dtxt id-meta-col">
            <div class="tax-head-actions">
              <h2 class="id-main-title">${esc(p.titolo)}</h2>
              <button type="button" class="icon-edit-btn" id="btn-edit-tax" title="Modifica informazioni botaniche e tassonomia" aria-label="Modifica informazioni botaniche">✎</button>
            </div>
            <div class="id-core-lines">
              ${stileLbl ? `<div class="id-core-line id-core-stile">${md(stileLbl)}</div>` : ""}
              ${classeLbl ? `<div class="id-core-line id-core-fascia">${md(classeLbl)}</div>` : ""}
            </div>
            ${p.prossimo_intervento ? `<div class="next id-next-clean"><span>Prossimo intervento</span><b>${esc(p.prossimo_intervento)}</b></div>` : ""}
          </div>
          <div class="thumb mobile-photo-frame${p.foto ? " zoomable" : ""}" id="hero-photo" ${p.foto ? 'role="button" tabindex="0" title="Ingrandisci"' : ""}>${img}</div>
        </div>

        <div id="tax-view-mode">
          ${mergedTaxHtml}
        </div>

        <form id="tax-edit-form" class="rel-edit-form tax-inline-form" hidden>
          <div class="rel-mode-bar tax-lookup-bar">
            <span class="sub">Modifica i dati botanici oppure premi <b>Cerca dati botanici</b> per compilare automaticamente tassonomia e nomi volgari.</span>
            <button type="button" class="tool" id="btn-detail-botanica-lookup">Cerca dati botanici</button>
          </div>
          <small class="hint" id="detail-botanica-status" style="display:block;margin:4px 0 10px"></small>

          <div class="wiz-grid-2" style="grid-template-columns:1fr">
            <label class="fld">Titolo Scheda / Nome Esemplare
              <input type="text" id="edit-tax-titolo" value="${esc(p.titolo || "")}" placeholder="es. Ginkgo Biloba Presidential Gold">
            </label>
          </div>

          <div class="wiz-grid-2">
            <label class="fld">Specie (completa)
              <input type="text" id="edit-tax-specie" value="${esc(taxFields.specie)}" placeholder="es. Chaenomeles speciosa (Sweet) Nakai">
            </label>
            <label class="fld">Nome Volgare / Soprannomi
              <input type="text" id="edit-tax-volgare" value="${esc(taxFields.nome_volgare)}" placeholder="es. Cotogno da fiore / Boke">
            </label>
          </div>

          <div class="wiz-grid-2">
            <label class="fld">Divisione
              <input type="text" id="edit-tax-divisione" value="${esc(taxFields.divisione)}" placeholder="es. Magnoliophyta (Latifoglia decidua da fiore)">
            </label>
            <label class="fld">Categoria botanica
              <input type="text" id="edit-tax-categoria" value="${esc(taxFields.categoria)}" placeholder="es. Conifera, Latifoglia da fiore, Acidofila">
            </label>
          </div>

          <div class="wiz-grid-2">
            <label class="fld">Famiglia
              <input type="text" id="edit-tax-famiglia" value="${esc(taxFields.famiglia)}" placeholder="es. Rosaceae, Pinaceae">
            </label>
            <label class="fld">Genere
              <input type="text" id="edit-tax-genere" value="${esc(taxFields.genere)}" placeholder="es. Chaenomeles, Pinus">
            </label>
          </div>

          <div class="wiz-grid-2">
            <label class="fld">Obiettivo di Stile
              <input type="text" id="edit-tax-stile" value="${esc(taxFields.obiettivo_stile)}" placeholder="es. Moyogi">
            </label>
            <label class="fld">Provenienza / Origine
              <input type="text" id="edit-tax-provenienza" value="${esc(taxFields.provenienza)}" placeholder="es. Crespi Bonsai / Propagazione Agamica">
            </label>
          </div>

          <div class="actions" style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap">
            <button type="submit" class="primary">Salva nel Markdown</button>
            <button type="button" class="tool" id="btn-cancel-tax">Annulla</button>
          </div>
        </form>
      </div>
      <div id="slide-box">${slideshowSection(p)}</div>
      <div class="card generale-danger-footer" id="generale-delete-box">
        <div class="generale-danger-row">
          <div>
            <strong>Elimina scheda</strong>
            <p class="hint" style="margin:2px 0 0">Rimuove definitivamente il file <code>${esc(p.file)}</code> dall'archivio e dai Kazari.</p>
          </div>
          <div class="generale-danger-actions" id="gen-del-idle">
            <button type="button" class="tool danger" id="btn-gen-delete-ask">Elimina scheda</button>
          </div>
          <div class="generale-danger-actions" id="gen-del-confirm" hidden>
            <span class="err" style="font-size:12.5px">Confermi l'eliminazione?</span>
            <button type="button" class="tool danger" id="btn-gen-delete-yes">Sì, elimina</button>
            <button type="button" class="tool" id="btn-gen-delete-no">Annulla</button>
          </div>
        </div>
      </div>
    </div>`;

  const exportBarHtml = `
    <div class="spec-export-bar">
      <span class="sub">Scheda completa in formato Markdown: <code>${esc(p.file || "")}</code></span>
      <a class="tool" href="/api/piante/${p.id}/md">${ICONS.download}<span>Esporta Markdown</span></a>
    </div>`;

  const classeCardHtml = renderClasseCard(secRilevazioni, p);
  const misurazioniCardHtml = renderMisurazioniCard(secRilevazioni, p);
  const stileSecObj = specificheOrdered.find(s => {
    const tl = (s.title || "").toLowerCase().trim();
    return tl === "stile" || tl.startsWith("stile ") || tl.includes("impostazione stilistica");
  }) || { title: "Stile", items: [] };
  const stileCardHtml = renderStileSectionCard(stileSecObj, p);
  const coltDati = extractColtivazioneData(secBonsaiHw, p);
  const vasoLitri = (coltDati.modalita || "In Vaso") === "In Vaso" ? litersFromCapacityText(coltDati.capacita) : null;
  const substratoCardHtml = renderSubstratoCard(secSubstrato || { title: "Substrato", items: [] }, p, vasoLitri);
  const coltivazioneCardHtml = renderColtivazioneCard(secBonsaiHw || { title: "Coltivazione", items: [] }, p);

  const otherSecsHtml = specificheOrdered
    .filter(s => {
      const tl = (s.title || "").toLowerCase().trim();
      const isSt = tl === "stile" || tl.startsWith("stile ") || tl.includes("impostazione stilistica");
      const isSub = tl.includes("substrato") || tl.includes("composizione miscela");
      const isColt = tl.includes("coltivazion") || tl.includes("bonsai") || tl.includes("hardware") || tl.includes("vaso");
      return !isSt && !isSub && !isColt;
    })
    .map(s => renderMdSectionCard(s, p))
    .join("");

  const specificheHtml = `
    <div class="detail-stack">
      ${classeCardHtml}
      ${misurazioniCardHtml}
      ${stileCardHtml}
      ${otherSecsHtml}
      ${exportBarHtml}
    </div>`;

  const coltivazioneTabHtml = `
    <div class="detail-stack">
      ${coltivazioneCardHtml}
      ${substratoCardHtml}
      ${renderProtocolloNutrizionaleCard(p)}
    </div>`;

  const interventiHtml = `<div class="detail-stack">${plantUserInterventionsSection(p)}</div>`;

  const galleriaHtml = `<div class="detail-stack"><div id="gal">${gallerySection()}</div></div>`;

  view.innerHTML = `
    <div class="detail-topbar">
      <a class="back" style="margin:0" href="#/">← Collezione</a>
      <div class="detail-subhead">${esc(p.titolo)}</div>
    </div>

    <div class="detail-tabs" role="tablist" aria-label="Aree della scheda">
      <button type="button" role="tab" class="detail-tab${activeDetailTab === "generale" ? " is-active" : ""}" aria-selected="${activeDetailTab === "generale"}" data-tab="generale">
        ${ICONS.tree}<span>Generale</span>
      </button>
      <button type="button" role="tab" class="detail-tab${activeDetailTab === "specifiche" ? " is-active" : ""}" aria-selected="${activeDetailTab === "specifiche"}" data-tab="specifiche">
        ${ICONS.potatura}<span>Specifiche</span>
      </button>
      <button type="button" role="tab" class="detail-tab${activeDetailTab === "coltivazione" ? " is-active" : ""}" aria-selected="${activeDetailTab === "coltivazione"}" data-tab="coltivazione">
        ${ICONS.semina}<span>Coltivazione</span>
      </button>
      <button type="button" role="tab" class="detail-tab${activeDetailTab === "interventi" ? " is-active" : ""}" aria-selected="${activeDetailTab === "interventi"}" data-tab="interventi">
        ${ICONS.calendar}<span>Interventi</span>
        <span class="tab-badge">${intCount}</span>
      </button>
      <button type="button" role="tab" class="detail-tab${activeDetailTab === "galleria" ? " is-active" : ""}" aria-selected="${activeDetailTab === "galleria"}" data-tab="galleria">
        ${ICONS.camera}<span>Galleria</span>
        <span class="tab-badge">${galCount}</span>
      </button>
    </div>

    <div class="detail-pane" data-pane="generale"${activeDetailTab === "generale" ? "" : " hidden"}>${generaleHtml}</div>
    <div class="detail-pane" data-pane="specifiche"${activeDetailTab === "specifiche" ? "" : " hidden"}>${specificheHtml}</div>
    <div class="detail-pane" data-pane="coltivazione"${activeDetailTab === "coltivazione" ? "" : " hidden"}>${coltivazioneTabHtml}</div>
    <div class="detail-pane" data-pane="interventi"${activeDetailTab === "interventi" ? "" : " hidden"}>${interventiHtml}</div>
    <div class="detail-pane" data-pane="galleria"${activeDetailTab === "galleria" ? "" : " hidden"}>${galleriaHtml}</div>`;

  function selectDetailTab(tabName) {
    activeDetailTab = tabName;
    view.querySelectorAll(".detail-tab[data-tab]").forEach(b => {
      const on = b.dataset.tab === activeDetailTab;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-selected", String(on));
    });
    view.querySelectorAll(".detail-pane[data-pane]").forEach(pane => {
      pane.hidden = pane.dataset.pane !== activeDetailTab;
    });
    if (activeDetailTab === "generale") {
      startSlideshowTimer(p);
    } else {
      stopSlideshowTimer();
    }
  }

  function startSlideshowTimer(plantObj) {
    stopSlideshowTimer();
    const foto = current.gal?.foto || [];
    if (foto.length <= 1) return;
    slideAutoTimer = setInterval(() => {
      if (activeDetailTab !== "generale" || !document.getElementById("slide-box")) {
        stopSlideshowTimer();
        return;
      }
      slideIndex = (slideIndex + 1) % foto.length;
      refreshSlideshow(plantObj);
    }, 4500);
  }

  function refreshSlideshow(plantObj) {
    const box = $("#slide-box");
    if (!box) return;
    box.innerHTML = slideshowSection(plantObj);
    bindSlideshow(plantObj);
  }

  function bindSlideshow(plantObj) {
    const foto = current.gal?.foto || [];
    if (!foto.length) return;
    const prevBtn = $("#slide-prev");
    const nextBtn = $("#slide-next");
    const openLbEl = $("#slide-open-lb");
    if (prevBtn) {
      prevBtn.onclick = () => {
        slideIndex = (slideIndex - 1 + foto.length) % foto.length;
        refreshSlideshow(plantObj);
        startSlideshowTimer(plantObj);
      };
    }
    if (nextBtn) {
      nextBtn.onclick = () => {
        slideIndex = (slideIndex + 1) % foto.length;
        refreshSlideshow(plantObj);
        startSlideshowTimer(plantObj);
      };
    }
    if (openLbEl) {
      const openCur = () => openLightbox(slideIndex);
      openLbEl.onclick = openCur;
      openLbEl.onkeydown = e => (e.key === "Enter" || e.key === " ") && openCur();
    }
    view.querySelectorAll(".slide-dot[data-s]").forEach(dot => {
      dot.onclick = () => {
        slideIndex = +dot.dataset.s;
        refreshSlideshow(plantObj);
        startSlideshowTimer(plantObj);
      };
    });
  }

  const goGalBtn = $("#btn-go-galleria");
  if (goGalBtn) {
    goGalBtn.onclick = () => {
      selectDetailTab("galleria");
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
  }
  bindSlideshow(p);
  if (activeDetailTab === "generale") {
    startSlideshowTimer(p);
  }

  view.querySelectorAll(".detail-tab[data-tab]").forEach(btn => {
    btn.onclick = () => selectDetailTab(btn.dataset.tab);
  });

  bindGallery();
  bindActionAccordions(view);

  const btnEditClasse = $("#btn-edit-classe");
  const classeHdrSel = $("#classe-header-select");
  if (btnEditClasse && classeHdrSel) {
    btnEditClasse.onclick = () => {
      classeHdrSel.hidden = !classeHdrSel.hidden;
      if (!classeHdrSel.hidden) classeHdrSel.focus();
    };
  }
  if (classeHdrSel) {
    classeHdrSel.onchange = async () => {
      const preset = BONSAI_SIZE_PRESETS.find(x => x.id === classeHdrSel.value);
      const classeVal = preset ? preset.taglia : "[Da definire]";
      const mData = extractMisurazioniData(secRilevazioni, p);
      const curAge = extractAgeInfoFromSection(secRilevazioni, p);
      const preservedAgeLine = curAge.mode === "certa"
        ? `  - **Età Certa:** ${curAge.rawCerta}`
        : `  - **Età Stimata:** ${computeEstimatedAgeText({ troncoRaw: mData.larghezzaTronco || "", specie: p.specie || "", titolo: p.titolo || "", categoria: classeVal })}`;
      const histLines = (mData.storico || []).map(h => `    - **${h.data || getTodayIsoDate()}:** ${h.sintesi || ""}`);
      const mdBody = [
        "- **Target:**",
        `  - **Taglia:** ${classeVal}`,
        `  - **Classe:** ${classeVal}`,
        `  - **Target Altezza Finale:** ${preset ? preset.altezza : "[Da definire]"}`,
        `  - **Target Calibro Tronco:** ${preset ? preset.tronco : "[Da definire]"}`,
        `  - **Larghezza Nebari:** ${preset ? preset.nebari : "[Da definire]"}`,
        "- **Rilevazioni Attuali:**",
        `  - **Data Rilevazione:** ${mData.dataRilevazione || getTodayIsoDate()}`,
        `  - **Altezza Totale:** ${mData.altezzaTotale || "[Da rilevare]"}`,
        `  - **Altezza Tronco:** ${mData.altezzaTronco || "[Da rilevare]"}`,
        `  - **Ingombro Orizzontale:** ${mData.ingombroOrizzontale || "[Da rilevare]"}`,
        `  - **Larghezza Tronco (Calibro):** ${mData.larghezzaTronco || "[Da rilevare]"}`,
        preservedAgeLine,
        `  - **Note Anatomiche:** ${mData.noteAnatomiche || "[Da rilevare]"}`,
        ...(histLines.length ? ["  - **Storico Misurazioni:**", ...histLines] : []),
      ].join("\n");
      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: "Rilevazioni & Target Dimensionale", markdown_sezione: mdBody }),
        });
        toast(`Classe impostata su ${classeVal}`);
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore aggiornamento Classe: " + err.message);
      }
    };
  }

  const stileHdrSel = $("#stile-header-select");
  if (stileHdrSel) {
    stileHdrSel.onchange = async () => {
      const chosenPreset = BONSAI_STYLE_PRESETS.find(s => s.id === stileHdrSel.value);
      const stileVal = chosenPreset ? chosenPreset.stile : "[Da definire]";
      const descVal = chosenPreset ? chosenPreset.descrizione : "[Inserisci descrizione dello stile]";
      const branchVal = computeStyleBranchHeightText(chosenPreset || null, getPlantReferenceHeightCm(p));
      const tcVal = computeStyleTrunkChopSummary(p, chosenPreset || null);
      const mdBody = [
        `- **Stile Scelto:** ${stileVal}`,
        `- **Descrizione Stile:** ${descVal}`,
        `- **Altezza Rami Principali:** ${branchVal}`,
        `- **Trunk Chop:** ${tcVal}`,
      ].join("\n");
      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: "Stile", markdown_sezione: mdBody }),
        });
        toast(`Stile impostato su ${stileVal}`);
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore aggiornamento Stile: " + err.message);
      }
    };
  }

  // ---- Sezioni generiche: modifica del Markdown della sezione ----
  document.querySelectorAll(".generic-spec-card").forEach(card => {
    const btn = card.querySelector(".btn-edit-generic-sec");
    const view = card.querySelector(".generic-sec-view");
    const form = card.querySelector(".generic-sec-form");
    if (!btn || !view || !form) return;
    const toggle = open => { form.hidden = !open; view.hidden = open; };
    btn.onclick = () => { toggle(form.hidden); if (!form.hidden) form.querySelector("textarea")?.focus(); };
    card.querySelector(".btn-generic-cancel")?.addEventListener("click", () => toggle(false));
    form.onsubmit = async ev => {
      ev.preventDefault();
      const body = form.querySelector(".generic-sec-ta").value;
      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: card.dataset.secTitle, markdown_sezione: body }),
        });
        toast(`${card.dataset.secTitle}: salvato`);
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore salvataggio sezione: " + err.message, 5000);
      }
    };
  });

  // ---- Substrato: modulo di modifica ----
  const btnEditSub = $("#btn-edit-substrato");
  const subForm = $("#substrato-edit-form");
  const subView = $("#substrato-view-mode");
  if (btnEditSub && subForm && subView) {
    const subToggle = open => { subForm.hidden = !open; subView.hidden = open; };
    const subRowHtml = (nome = "", pct = "") => `<div class="sub-edit-row">
      <input type="text" class="rel-val-inp sub-comp-name" value="${esc(nome)}" placeholder="Componente (es. Akadama)">
      <input type="number" min="0" max="100" step="1" class="rel-val-inp sub-comp-pct" value="${esc(String(pct))}" placeholder="%">
      <button type="button" class="tool danger sub-comp-del" title="Rimuovi">×</button>
    </div>`;
    btnEditSub.onclick = () => { subToggle(subForm.hidden); if (!subForm.hidden) $("#sub-ricetta-inp")?.focus(); };
    $("#btn-sub-cancel")?.addEventListener("click", () => subToggle(false));
    $("#btn-sub-add-comp")?.addEventListener("click", () => $("#sub-comp-list").insertAdjacentHTML("beforeend", subRowHtml()));
    $("#sub-comp-list")?.addEventListener("click", ev => {
      const b = ev.target.closest(".sub-comp-del");
      if (b) b.closest(".sub-edit-row")?.remove();
    });
    $("#btn-sub-apply-quick-preset")?.addEventListener("click", () => {
      const pr = (substratiPresetsCache || []).find(x => x.id === $("#sub-quick-preset-select")?.value);
      if (!pr) { toast("Seleziona un preset"); return; }
      $("#sub-ricetta-inp").value = pr.nome;
      $("#sub-comp-list").innerHTML = (pr.componenti || []).map(c => subRowHtml(c.name, c.pct)).join("");
      subForm.dataset.note = pr.note || "";
    });
    subForm.onsubmit = async ev => {
      ev.preventDefault();
      const nome = ($("#sub-ricetta-inp")?.value || "").trim();
      const comps = [...subForm.querySelectorAll(".sub-edit-row")].map(r => ({
        name: r.querySelector(".sub-comp-name").value.trim(),
        pct: parseFloat(r.querySelector(".sub-comp-pct").value) || 0,
      })).filter(c => c.name && c.pct > 0);
      if (!comps.length) { toast("Inserisci almeno un componente con percentuale", 4000); return; }
      // conserva le note della miscela presenti nella scheda (o quelle del preset appena caricato)
      let note = subForm.dataset.note;
      if (note == null) {
        const walk = nodes => { for (const n of nodes || []) { if (/^note\s+miscela/i.test(String(n.key || "").trim())) return String(n.value || "").trim(); const r = walk(n.children); if (r) return r; } return ""; };
        note = walk(secSubstrato?.items);
      }
      const body = [
        `- **Miscela:** ${nome || "Miscela personalizzata"}`,
        ...(note ? [`- **Note Miscela:** ${note}`] : []),
        "- **Composizione:**",
        ...comps.map(c => `  - **${c.name}:** ${String(c.pct).replace(",", ".")}%`),
      ].join("\n");
      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: secSubstrato?.title || "Substrato", markdown_sezione: body }),
        });
        toast("Substrato salvato");
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore salvataggio Substrato: " + err.message, 5000);
      }
    };
  }

  const btnEditColt = $("#btn-edit-coltivazione");
  const coltSel = $("#coltivazione-select");
  const coltView = $("#coltivazione-view-mode");
  const coltForm = $("#coltivazione-edit-form");
  if (btnEditColt) {
    btnEditColt.onclick = () => {
      if (coltForm && coltView) {
        const opening = coltForm.hidden;
        coltForm.hidden = !opening;
        coltView.hidden = opening;
      }
      if (coltSel) {
        coltSel.hidden = !coltSel.hidden;
      }
      if (coltForm && !coltForm.hidden) {
        $("#colt-tipologia")?.focus();
      }
    };
  }

  let capManuallyEdited = false;
  const recalcCapacityField = (force = false) => {
    if (capManuallyEdited && !force) return;
    const lVal = $("#colt-dim-l")?.value || "";
    const aVal = $("#colt-dim-a")?.value || "";
    const pVal = $("#colt-dim-p")?.value || "";
    const fVal = $("#colt-forma")?.value || "";
    const tVal = $("#colt-tipologia")?.value || "";
    const calc = computeVasoCapacityText(lVal, aVal, pVal, fVal, tVal);
    const capInp = $("#colt-capacita");
    if (capInp && calc) {
      capInp.value = calc;
    }
  };

  ["#colt-dim-l", "#colt-dim-a", "#colt-dim-p", "#colt-forma", "#colt-tipologia"].forEach(sel => {
    $(sel)?.addEventListener("input", () => {
      capManuallyEdited = false;
      recalcCapacityField(false);
    });
  });
  $("#colt-capacita")?.addEventListener("input", () => {
    capManuallyEdited = true;
  });

  const readColtFormState = () => {
    const l = ($("#colt-dim-l")?.value || "").trim();
    const a = ($("#colt-dim-a")?.value || "").trim();
    const pr = ($("#colt-dim-p")?.value || "").trim();
    const tip = ($("#colt-tipologia")?.value || "").trim();
    const frm = ($("#colt-forma")?.value || "").trim();
    const rawCap = ($("#colt-capacita")?.value || "").trim();
    const cap = rawCap || computeVasoCapacityText(l, a, pr, frm, tip);
    return {
      tipologia: tip,
      materiale: ($("#colt-materiale")?.value || "").trim(),
      forma: frm,
      larghezza: l,
      altezza: a,
      profondita: pr,
      capacita: cap,
      vasoKazari: ($("#colt-vaso-kazari")?.value || "").trim(),
    };
  };

  const syncPresetActionButtons = () => {
    const vid = $("#vaso-preset-select")?.value || "";
    const updBtn = $("#btn-vaso-update-preset");
    const delBtn = $("#btn-vaso-delete-preset");
    if (updBtn) updBtn.disabled = !vid;
    if (delBtn) delBtn.disabled = !vid;
  };

  $("#vaso-preset-select")?.addEventListener("change", syncPresetActionButtons);

  $("#btn-vaso-load-preset")?.addEventListener("click", () => {
    const vid = $("#vaso-preset-select")?.value || "";
    if (!vid) {
      toast("Seleziona prima un tipo di vaso dall'elenco", 3000);
      return;
    }
    const pr = (vasiPresetsCache || []).find(x => x.id === vid);
    if (!pr) return;
    if ($("#colt-tipologia")) $("#colt-tipologia").value = pr.tipologia || "";
    if ($("#colt-materiale")) $("#colt-materiale").value = pr.materiale || "";
    if ($("#colt-forma")) $("#colt-forma").value = pr.forma || "";
    if ($("#colt-dim-l")) $("#colt-dim-l").value = pr.larghezza || "";
    if ($("#colt-dim-a")) $("#colt-dim-a").value = pr.altezza || "";
    if ($("#colt-dim-p")) $("#colt-dim-p").value = pr.profondita || "";
    const capVal = pr.capacita || computeVasoCapacityText(pr.larghezza, pr.altezza, pr.profondita, pr.forma, pr.tipologia);
    if ($("#colt-capacita")) $("#colt-capacita").value = capVal;
    capManuallyEdited = false;
    if ($("#colt-vaso-kazari")) $("#colt-vaso-kazari").value = pr.vaso_kazari || pr.nome || "";
    syncPresetActionButtons();
    toast(`Tipo di vaso «${pr.nome}» caricato`);
  });

  $("#btn-vaso-save-preset")?.addEventListener("click", async () => {
    const st = readColtFormState();
    const defaultName = st.vasoKazari || [st.tipologia, st.forma, formatVasoDimensions(st.larghezza, st.altezza, st.profondita), st.capacita].filter(Boolean).join(" · ") || "Nuovo Vaso";
    const chosenName = await openVasoPresetDialog({
      title: "Salva nuovo preset vaso",
      subtitle: "Crea un nuovo preset riutilizzabile con le specifiche attuali del vaso.",
      submitLabel: "Salva nuovo preset",
      defaultName,
    });
    if (!chosenName) return;
    try {
      await api("/api/vasi-preset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: chosenName,
          tipologia: st.tipologia,
          materiale: st.materiale,
          forma: st.forma,
          larghezza: st.larghezza,
          altezza: st.altezza,
          profondita: st.profondita,
          capacita: st.capacita,
          vaso_kazari: st.vasoKazari || chosenName,
        }),
      });
      await loadVasiPresets(true);
      toast(`Preset vaso «${chosenName}» salvato`);
      await renderDetail(current.id);
    } catch (err) {
      toast("Errore salvataggio tipo di vaso: " + err.message, 5000);
    }
  });

  $("#btn-vaso-update-preset")?.addEventListener("click", async () => {
    const vid = $("#vaso-preset-select")?.value || "";
    const existing = (vasiPresetsCache || []).find(x => x.id === vid);
    if (!existing) return;
    const st = readColtFormState();
    const updatedName = await openVasoPresetDialog({
      title: "Aggiorna preset vaso",
      subtitle: "Modifica il nome se necessario e sovrascrivi le specifiche del preset selezionato.",
      submitLabel: "Aggiorna preset",
      defaultName: existing.nome,
    });
    if (!updatedName) return;
    try {
      await api(`/api/vasi-preset/${encodeURIComponent(existing.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          nome: updatedName,
          tipologia: st.tipologia,
          materiale: st.materiale,
          forma: st.forma,
          larghezza: st.larghezza,
          altezza: st.altezza,
          profondita: st.profondita,
          capacita: st.capacita,
          vaso_kazari: st.vasoKazari || updatedName,
        }),
      });
      await loadVasiPresets(true);
      toast(`Preset vaso «${updatedName}» aggiornato`);
      await renderDetail(current.id);
    } catch (err) {
      toast("Errore aggiornamento preset vaso: " + err.message, 5000);
    }
  });

  $("#btn-vaso-delete-preset")?.addEventListener("click", async () => {
    const vid = $("#vaso-preset-select")?.value || "";
    const existing = (vasiPresetsCache || []).find(x => x.id === vid);
    if (!existing) return;
    try {
      await api(`/api/vasi-preset/${encodeURIComponent(existing.id)}`, { method: "DELETE" });
      await loadVasiPresets(true);
      toast(`Preset vaso «${existing.nome}» rimosso`);
      await renderDetail(current.id);
    } catch (err) {
      toast("Errore rimozione preset vaso: " + err.message, 5000);
    }
  });

  $("#btn-colt-cancel")?.addEventListener("click", () => {
    if (coltForm && coltView) {
      coltForm.hidden = true;
      coltView.hidden = false;
    }
    if (coltSel) coltSel.hidden = true;
  });

  if (coltForm) {
    coltForm.onsubmit = async e => {
      e.preventDefault();
      const chosenMod = coltSel?.value || extractColtivazioneData(secBonsaiHw, p).modalita || "In Vaso";
      const cData = extractColtivazioneData(secBonsaiHw, p);
      const st = readColtFormState();
      const mdBody = buildInVasoMarkdownLines(chosenMod, st, []).join("\n");
      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: secBonsaiHw?.title || "Coltivazione", markdown_sezione: mdBody }),
        });
        toast("Coltivazione salvata");
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore salvataggio Coltivazione: " + err.message, 5000);
      }
    };
  }

  if (coltSel) {
    coltSel.onchange = async () => {
      const chosenMod = coltSel.value || "In Vaso";
      const cData = extractColtivazioneData(secBonsaiHw, p);
      const mdBody = buildInVasoMarkdownLines(chosenMod, cData, []).join("\n");
      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: secBonsaiHw?.title || "Coltivazione", markdown_sezione: mdBody }),
        });
        toast(`Coltivazione: ${chosenMod}`);
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore aggiornamento Coltivazione: " + err.message);
      }
    };
  }

  const editRelBtn = $("#btn-edit-rilevazioni");
  const relForm = $("#rilevazioni-edit-form");
  const relView = $("#rilevazioni-view-mode");
  const cancelRelBtn = $("#btn-cancel-rilevazioni");
  const toggleRawBtn = $("#btn-toggle-rel-raw");
  const structuredBox = $("#rel-structured-fields");
  const rawBox = $("#rel-raw-fields");
  let relRawMode = false;



  if (toggleRawBtn && structuredBox && rawBox && relForm) {
    toggleRawBtn.onclick = () => {
      relRawMode = !relRawMode;
      if (relRawMode) {
        const ta = $("#rilevazioni-textarea");
        if (ta) ta.value = serializeRilevazioniFormToMarkdown(relForm);
        structuredBox.hidden = true;
        rawBox.hidden = false;
        toggleRawBtn.textContent = "Modalità Campi guidati";
      } else {
        rawBox.hidden = true;
        structuredBox.hidden = false;
        toggleRawBtn.textContent = "Modalità Markdown grezzo";
      }
    };
  }

  const tagliaSelect = $("#rel-taglia-select");
  if (tagliaSelect) {
    tagliaSelect.onchange = () => {
      const preset = BONSAI_SIZE_PRESETS.find(p => p.id === tagliaSelect.value);
      const inpAlt = $("#rel-target-altezza");
      const inpTro = $("#rel-target-tronco");
      const inpNeb = $("#rel-target-nebari");
      if (preset) {
        if (inpAlt) inpAlt.value = preset.altezza;
        if (inpTro) inpTro.value = preset.tronco;
        if (inpNeb) inpNeb.value = preset.nebari;
      } else {
        if (inpAlt) inpAlt.value = "";
        if (inpTro) inpTro.value = "";
        if (inpNeb) inpNeb.value = "";
      }
    };
  }

  if (editRelBtn && relForm && relView) {
    editRelBtn.onclick = () => {
      relView.hidden = true;
      relForm.hidden = false;
      editRelBtn.hidden = true;
      (tagliaSelect || relForm.querySelector(".rel-val-inp"))?.focus();
    };
  }
  if (cancelRelBtn && relForm && relView && editRelBtn) {
    cancelRelBtn.onclick = () => {
      relForm.hidden = true;
      relView.hidden = false;
      editRelBtn.hidden = false;
    };
  }

  const editStileBtn = $("#btn-edit-stile");
  const stileForm = $("#stile-edit-form");
  const stileView = $("#stile-view-mode");
  const cancelStileBtn = $("#btn-cancel-stile");
  const stileSelect = $("#stile-select");

  if (stileSelect) {
    stileSelect.onchange = () => {
      const preset = BONSAI_STYLE_PRESETS.find(s => s.id === stileSelect.value) || null;
      const descInp = $("#stile-desc-inp");
      const branchInp = $("#stile-branch-inp");
      const tcInp = $("#stile-tc-inp");
      if (preset && descInp) {
        descInp.value = preset.descrizione;
      }
      if (branchInp) {
        branchInp.value = computeStyleBranchHeightText(preset, getPlantReferenceHeightCm(p));
      }
      if (tcInp) {
        tcInp.value = computeStyleTrunkChopSummary(p, preset);
      }
    };
  }

  if (editStileBtn && stileForm && stileView) {
    editStileBtn.onclick = () => {
      stileView.hidden = true;
      stileForm.hidden = false;
      editStileBtn.hidden = true;
      (stileSelect || stileForm.querySelector(".rel-val-inp"))?.focus();
    };
  }
  if (cancelStileBtn && stileForm && stileView && editStileBtn) {
    cancelStileBtn.onclick = () => {
      stileForm.hidden = true;
      stileView.hidden = false;
      editStileBtn.hidden = false;
    };
  }
  if (stileForm) {
    stileForm.onsubmit = async e => {
      e.preventDefault();
      const chosenPreset = BONSAI_STYLE_PRESETS.find(s => s.id === ($("#stile-select")?.value || ""));
      const stileVal = chosenPreset ? chosenPreset.stile : "[Da definire]";
      const descVal = ($("#stile-desc-inp")?.value || "").trim().replace(/\s*\n+\s*/g, " ") || "[Inserisci descrizione dello stile]";
      const branchVal = ($("#stile-branch-inp")?.value || "").trim() || "[Da calcolare]";
      const tcVal = ($("#stile-tc-inp")?.value || "").trim() || "[Da verificare]";
      const mdBody = [
        `- **Stile Scelto:** ${stileVal}`,
        `- **Descrizione Stile:** ${descVal}`,
        `- **Altezza Rami Principali:** ${branchVal}`,
        `- **Trunk Chop:** ${tcVal}`,
      ].join("\n");
      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: "Stile", markdown_sezione: mdBody }),
        });
        toast("Sezione Stile salvata nel file Markdown");
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore salvataggio Stile: " + err.message);
      }
    };
  }

  if (relForm) {
    relForm.onsubmit = async e => {
      e.preventDefault();
      const prevM = extractMisurazioniData(secRilevazioni, p);
      const prevSummaryParts = [
        prevM.altezzaTotale ? `Alt. tot: ${prevM.altezzaTotale}` : "",
        prevM.altezzaTronco ? `Alt. tronco: ${prevM.altezzaTronco}` : "",
        prevM.ingombroOrizzontale ? `Ingombro: ${prevM.ingombroOrizzontale}` : "",
        prevM.larghezzaTronco ? `Tronco: ${prevM.larghezzaTronco}` : "",
        prevM.noteAnatomiche ? `Note: ${prevM.noteAnatomiche}` : "",
      ].filter(Boolean);

      const newHist = [...(prevM.storico || [])];
      if (prevSummaryParts.length) {
        const archiveEntry = {
          data: prevM.dataRilevazione || getTodayIsoDate(),
          sintesi: prevSummaryParts.join(" · "),
        };
        const alreadyTop = newHist[0] && newHist[0].data === archiveEntry.data && newHist[0].sintesi === archiveEntry.sintesi;
        if (!alreadyTop) newHist.unshift(archiveEntry);
      }
      saveLocalHistory(current.id, "misurazioni", newHist);

      const newDate = ($("#mis-data-inp")?.value || getTodayIsoDate()).trim();
      const newAltTot = ($("#mis-alt-tot-inp")?.value || "").trim() || "[Da rilevare]";
      const newAltTro = ($("#mis-alt-tronco-inp")?.value || "").trim() || "[Da rilevare]";
      const newIng = ($("#mis-ingombro-inp")?.value || "").trim() || "[Da rilevare]";
      const newTroCal = ($("#mis-tronco-cal-inp")?.value || "").trim() || "[Da rilevare]";
      const newEtaCerta = ($("#mis-eta-certa-inp")?.value || "").trim();
      const newNote = ($("#mis-note-inp")?.value || "").trim().replace(/\s*\n+\s*/g, " ") || "[Da rilevare]";

      const cInfo = extractClasseFromSection(secRilevazioni, p);
      const preset = cInfo.preset;
      const classeTag = preset ? preset.taglia : (cInfo.classeLabel || "[Da definire]");
      const ageLineMis = newEtaCerta
        ? `  - **Età Certa:** ${newEtaCerta}`
        : `  - **Età Stimata:** ${computeEstimatedAgeText({ troncoRaw: newTroCal === "[Da rilevare]" ? "" : newTroCal, specie: p.specie || "", titolo: p.titolo || "", categoria: classeTag })}`;
      const histLines = newHist.map(h => `    - **${h.data || getTodayIsoDate()}:** ${h.sintesi || ""}`);

      const mdBody = [
        "- **Target:**",
        `  - **Taglia:** ${classeTag}`,
        `  - **Classe:** ${classeTag}`,
        `  - **Target Altezza Finale:** ${preset ? preset.altezza : "[Da definire]"}`,
        `  - **Target Calibro Tronco:** ${preset ? preset.tronco : "[Da definire]"}`,
        `  - **Larghezza Nebari:** ${preset ? preset.nebari : "[Da definire]"}`,
        "- **Rilevazioni Attuali:**",
        `  - **Data Rilevazione:** ${newDate}`,
        `  - **Altezza Totale:** ${newAltTot}`,
        `  - **Altezza Tronco:** ${newAltTro}`,
        `  - **Ingombro Orizzontale:** ${newIng}`,
        `  - **Larghezza Tronco (Calibro):** ${newTroCal}`,
        ageLineMis,
        `  - **Note Anatomiche:** ${newNote}`,
        ...(histLines.length ? ["  - **Storico Misurazioni:**", ...histLines] : []),
      ].join("\n");

      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sezione_titolo: "Rilevazioni & Target Dimensionale", markdown_sezione: mdBody }),
        });
        calCache = null;
        toast("Misurazioni e storico salvati nel Markdown", 3000);
        await refreshDetail();
      } catch (err) {
        toast(err.message, 6000);
      }
    };
  }

  const intForm = $("#int-add-form");
  if (intForm) {
    intForm.onsubmit = async e => {
      e.preventDefault();
      const chosenDate = $("#int-date").value;
      const fd = new FormData();
      fd.append("data", chosenDate);
      fd.append("tipo", $("#int-tipo").value);
      fd.append("descrizione", $("#int-desc").value);
      fd.append("stato", $("#int-stato").value);
      try {
        await api(`/api/piante/${current.id}/interventi`, { method: "POST", body: fd });
        calCache = null;
        toast("Intervento registrato nel Markdown", 3000);
        await refreshDetail();
        const dateInp = $("#int-date");
        if (dateInp && chosenDate) dateInp.value = chosenDate;
      } catch (err) {
        toast(err.message, 6000);
      }
    };
  }

  view.querySelectorAll("#user-interventi-sec .int-act-edit").forEach(btn => {
    btn.onclick = () => {
      openEditInterventoModal({
        pid: current.id,
        uid: btn.dataset.uid,
        piantaTitolo: p.titolo,
        dataIso: btn.dataset.date,
        tipo: btn.dataset.tipo,
        descrizione: btn.dataset.desc,
        stato: btn.dataset.stato,
        onSaved: async () => { await refreshDetail(); },
      });
    };
  });
  bindStatoAuto("#int-date", "#int-stato");
  $("#proto-toggle")?.addEventListener("change", async e => { setProtoOn(e.target.checked); await refreshDetail(); });
  $("#int-show-all")?.addEventListener("click", async () => {
    intShowAllPlanned = { pid: current.id, all: !(intShowAllPlanned.pid === current.id && intShowAllPlanned.all) };
    await refreshDetail();
  });
  bindStatoButtons(view.querySelector("#user-interventi-sec") || view, async () => { await refreshDetail(); });
  view.querySelectorAll("#user-interventi-sec .int-act-del").forEach(btn => {
    btn.onclick = () => {
      handleDeleteIntervento({
        pid: current.id,
        uid: btn.dataset.uid,
        tipo: btn.dataset.tipo,
        onDeleted: async () => { await refreshDetail(); },
      });
    };
  });

  const btnEditTax = $("#btn-edit-tax");
  const taxViewMode = $("#tax-view-mode");
  const taxEditForm = $("#tax-edit-form");
  const btnCancelTax = $("#btn-cancel-tax");
  const btnDetailLookup = $("#btn-detail-botanica-lookup");

  if (btnEditTax && taxViewMode && taxEditForm) {
    btnEditTax.onclick = () => {
      const opening = taxEditForm.hidden;
      taxEditForm.hidden = !opening;
      taxViewMode.hidden = opening;
      if (opening) {
        $("#detail-botanica-status").textContent = "";
      }
    };
  }
  if (btnCancelTax && taxViewMode && taxEditForm) {
    btnCancelTax.onclick = () => {
      taxEditForm.hidden = true;
      taxViewMode.hidden = false;
    };
  }
  if (btnDetailLookup) {
    btnDetailLookup.onclick = async () => {
      const queryStr = ($("#edit-tax-specie")?.value || p.specie || p.titolo || "").trim();
      const stEl = $("#detail-botanica-status");
      if (!queryStr) {
        stEl.textContent = "Inserisci prima il nome della specie da cercare.";
        return;
      }
      stEl.textContent = "Ricerca tassonomica in corso…";
      try {
        const res = await api(`/api/botanica?q=${encodeURIComponent(queryStr)}`);
        if (res.specie) $("#edit-tax-specie").value = res.specie;
        if (res.nome_volgare) $("#edit-tax-volgare").value = res.nome_volgare;
        if (res.divisione) $("#edit-tax-divisione").value = res.divisione;
        if (res.famiglia) $("#edit-tax-famiglia").value = res.famiglia;
        if (res.genere) $("#edit-tax-genere").value = res.genere;
        if (res.categoria) $("#edit-tax-categoria").value = res.categoria;
        stEl.textContent = res.found
          ? `Informazioni compilate da: ${res.source} (puoi perfezionarle prima di salvare)`
          : `Dedotto solo il Genere (${res.genere || "—"}); completa manualmente gli altri campi.`;
      } catch (err) {
        stEl.textContent = "Errore durante la ricerca: " + err.message;
      }
    };
  }
  if (taxEditForm) {
    taxEditForm.onsubmit = async e => {
      e.preventDefault();
      const card = $("#generale-tax-card");
      const secTitle = card?.dataset.secTitle || "Tassonomia";

      const vTitolo = ($("#edit-tax-titolo")?.value || "").trim() || p.titolo || "";
      const vCat = ($("#edit-tax-categoria")?.value || "").trim();
      const vSpecie = ($("#edit-tax-specie")?.value || "").trim();
      const vVolgare = ($("#edit-tax-volgare")?.value || "").trim();
      const vDiv = ($("#edit-tax-divisione")?.value || "").trim();
      const vFam = ($("#edit-tax-famiglia")?.value || "").trim();
      const vGen = ($("#edit-tax-genere")?.value || "").trim();
      const vStile = ($("#edit-tax-stile")?.value || "").trim();
      const vProv = ($("#edit-tax-provenienza")?.value || "").trim();

      const keptExtras = (taxFields.extraLines || [])
        .map(x => x.key ? `- **${x.key}:** ${x.value}` : `- ${x.value}`);

      const lines = [
        ...(vCat ? [`- **Categoria:** ${vCat}`] : []),
        ...(vSpecie ? [`- **Specie:** ${vSpecie}`] : []),
        ...(vVolgare ? [`- **Nome Volgare / Soprannomi:** ${vVolgare}`] : []),
        ...(vDiv ? [`- **Divisione:** ${vDiv}`] : []),
        ...(vFam ? [`- **Famiglia:** ${vFam}`] : []),
        ...(vGen ? [`- **Genere:** ${vGen}`] : []),
        ...(vStile ? [`- **Obiettivo di Stile:** ${vStile}`] : []),
        ...(vProv ? [`- **Provenienza:** ${vProv}`] : []),
        ...keptExtras,
      ];

      try {
        await api(`/api/piante/${current.id}/sezione`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            titolo: vTitolo,
            sezione_titolo: secTitle,
            markdown_sezione: lines.join("\n"),
          }),
        });
        const cachedIdx = Array.isArray(cache) ? cache.findIndex(item => item.id === current.id) : -1;
        if (cachedIdx >= 0) {
          cache[cachedIdx] = {
            ...cache[cachedIdx],
            titolo: vTitolo,
            stile: vStile || cache[cachedIdx].stile,
            categoria: vCat || cache[cachedIdx].categoria,
          };
        }
        const h2El = card?.querySelector(".id-main-title");
        if (h2El) h2El.textContent = vTitolo;
        toast("Informazioni botaniche salvate nel Markdown", 3000);
        await renderDetail(current.id);
      } catch (err) {
        toast("Errore salvataggio tassonomia: " + err.message, 6000);
      }
    };
  }


  const btnDelAsk = $("#btn-gen-delete-ask");
  const delIdle = $("#gen-del-idle");
  const delConfirm = $("#gen-del-confirm");
  const btnDelNo = $("#btn-gen-delete-no");
  const btnDelYes = $("#btn-gen-delete-yes");

  if (btnDelAsk && delIdle && delConfirm) {
    btnDelAsk.onclick = () => {
      delIdle.hidden = true;
      delConfirm.hidden = false;
    };
  }
  if (btnDelNo && delIdle && delConfirm) {
    btnDelNo.onclick = () => {
      delConfirm.hidden = true;
      delIdle.hidden = false;
    };
  }
  if (btnDelYes) {
    btnDelYes.onclick = async () => {
      btnDelYes.disabled = true;
      try {
        await api(`/api/piante/${encodeURIComponent(current.id)}`, { method: "DELETE" });
        calCache = null;
        toast(`Scheda "${p.titolo}" eliminata`, 3200);
        location.hash = "#/";
      } catch (err) {
        btnDelYes.disabled = false;
        toast("Errore durante l'eliminazione: " + err.message, 6000);
      }
    };
  }

  const hp = $("#hero-photo");
  const openProfile = () => { const i = current.gal.foto.findIndex(f => f.id === current.gal.profilo); if (i >= 0) openLightbox(i); };
  if (p.foto && hp) { hp.onclick = openProfile; hp.onkeydown = e => (e.key === "Enter" || e.key === " ") && openProfile(); }
}

function bindGallery() {
  document.querySelectorAll(".g-item").forEach(b => b.onclick = () => openLightbox(+b.dataset.i));
  document.querySelectorAll(".up-foto").forEach(inp => inp.onchange = async e => {
    const files = [...e.target.files];
    e.target.value = "";
    if (!files.length) return;
    const fd = new FormData();
    files.forEach(f => fd.append("foto", f));
    fd.append("modificati", JSON.stringify(files.map(f => f.lastModified)));
    toast(`Caricamento di ${files.length} foto…`, 60000);
    try {
      const r = await api(`/api/piante/${current.id}/galleria`, { method: "POST", body: fd });
      const parts = [];
      if (r.aggiunte) parts.push(`${r.aggiunte} aggiunte`);
      if (r.duplicate) parts.push(`${r.duplicate} già presenti`);
      if (r.errori.length) parts.push(`${r.errori.length} non valide (${r.errori[0]})`);
      toast(parts.join(" · "));
      await refreshDetail();
    } catch (err) { toast(err.message, 8000); }
  });
}

async function refreshDetail() {
  const y = window.scrollY;
  await renderDetail(current.id);
  window.scrollTo(0, y);
}

/* ---------- Lightbox ---------- */
const lb = $("#lb");
let lbIndex = 0;

function openLightbox(i) {
  lbIndex = i;
  showLightbox();
  if (!lb.open) lb.showModal();
}

function showLightbox() {
  const foto = current.gal.foto;
  if (!foto.length) { lb.close(); return; }
  lbIndex = (lbIndex + foto.length) % foto.length;
  const f = foto[lbIndex];
  const [label, warn] = FONTI[f.fonte] || ["", false];
  $("#lb-img").src = photoUrl(f.id, "large");
  $("#lb-cap").innerHTML = `<b>${esc(fmtLong(f.data))}</b> · ${lbIndex + 1}/${foto.length}${f.id === current.gal.profilo ? " · Foto principale" : ""}<br><small class="${warn ? "warn" : ""}">${esc(label)}</small>`;
  $("#lb-date").value = f.data.slice(0, 10);
  $("#lb-orig").href = photoUrl(f.id);
  $("#lb-profile").disabled = f.id === current.gal.profilo;
  const multi = foto.length > 1;
  $("#lb-prev").style.visibility = $("#lb-next").style.visibility = multi ? "visible" : "hidden";
}

$("#lb-x").onclick = () => lb.close();
$("#lb-prev").onclick = () => { lbIndex--; showLightbox(); };
$("#lb-next").onclick = () => { lbIndex++; showLightbox(); };
lb.addEventListener("click", e => { if (e.target === lb) lb.close(); });
lb.addEventListener("keydown", e => {
  if (e.target.matches("input")) return;
  if (e.key === "ArrowLeft") { lbIndex--; showLightbox(); }
  if (e.key === "ArrowRight") { lbIndex++; showLightbox(); }
});
lb.addEventListener("close", () => refreshDetail().catch(() => {}));

async function lbAction(fn, okMsg) {
  const f = current.gal.foto[lbIndex];
  try {
    await fn(f);
    await loadGallery();
    if (okMsg) toast(okMsg, 2500);
    return f;
  } catch (err) { toast(err.message, 6000); }
}
$("#lb-profile").onclick = () => lbAction(
  f => api(`/api/piante/${current.id}/galleria/${encodeURIComponent(f.id)}/profilo`, { method: "PUT" }),
  "Foto principale aggiornata").then(showLightbox);
$("#lb-save-date").onclick = async () => {
  const day = $("#lb-date").value;
  if (!day) return;
  const f = await lbAction(f => {
    const fd = new FormData(); fd.append("data", day);
    return api(`/api/piante/${current.id}/galleria/${encodeURIComponent(f.id)}/data`, { method: "PUT", body: fd });
  }, "Data aggiornata");
  if (f) {
    lbIndex = Math.max(0, current.gal.foto.findIndex(x => x.id === f.id));
    showLightbox();
  }
};
$("#lb-del").onclick = async () => {
  if (!confirm("Eliminare questa fotografia dall'archivio? L'operazione è irreversibile.")) return;
  await lbAction(f => api(`/api/piante/${current.id}/galleria/${encodeURIComponent(f.id)}`, { method: "DELETE" }), "Foto eliminata");
  lbIndex = Math.min(lbIndex, current.gal.foto.length - 1);
  showLightbox();
};

/* ---------- Router ---------- */

/* ---------- Vista Globale Strumenti: Interventi, Substrati & Vasi (3 Tab) ---------- */
let globalIntSubTab = "interventi"; // "interventi" | "substrati" | "vasi"
let globalIntSelectedIds = new Set();
let globalIntKazariFilter = "all";
let globalOpMode = "intervento"; // "intervento" | "rinvaso"

function buildGlobalInterventiTabsHtml() {
  const isArch = globalIntSubTab === "substrati" || globalIntSubTab === "vasi";
  const tab = (key, active, ico, label) => `<button type="button" role="tab" class="detail-tab${active ? " is-active" : ""}" aria-selected="${active}" data-gint-tab="${key}">${ico}<span>${label}</span></button>`;
  return `
    <div class="detail-tabs" role="tablist" aria-label="Strumenti">
      ${tab("interventi", !isArch, ICONS.calendar, "Operazioni di gruppo")}
      ${tab("substrati", isArch, ICONS.grid, "Ricette e vasi")}
    </div>
    ${isArch ? `<div class="detail-tabs" role="tablist" aria-label="Archivio" style="margin-top:-6px">
      ${tab("substrati", globalIntSubTab === "substrati", ICONS.potatura, "Ricette di substrato")}
      ${tab("vasi", globalIntSubTab === "vasi", ICONS.grid, "Vasi e contenitori")}
    </div>` : ""}`;
}

function bindGlobalInterventiTabs() {
  view.querySelectorAll(".detail-tab[data-gint-tab]").forEach(btn => {
    btn.addEventListener("click", () => {
      const targetTab = btn.dataset.gintTab;
      if (!targetTab || targetTab === globalIntSubTab) return;
      globalIntSubTab = targetTab;
      if (targetTab === "substrati") {
        if (location.hash !== "#/strumenti/substrati") {
          history.replaceState(null, "", "#/strumenti/substrati");
        }
        renderSubstrati();
      } else if (targetTab === "vasi") {
        if (location.hash !== "#/strumenti/vasi") {
          history.replaceState(null, "", "#/strumenti/vasi");
        }
        renderVasi();
      } else {
        if (location.hash !== "#/strumenti") {
          history.replaceState(null, "", "#/strumenti");
        }
        renderGlobalInterventi();
      }
    });
  });
}

async function renderGlobalInterventi() {
  if (globalIntSubTab === "substrati") {
    return renderSubstrati();
  }
  if (globalIntSubTab === "vasi") {
    return renderVasi();
  }
  if (!Array.isArray(cache) || !cache.length) {
    await loadKazariAndPlants();
  }
  const todayIso = toIsoDay(CURRENT_YEAR, CURRENT_MONTH, now.getDate());
  const optionsHtml = INTERVENTO_GROUPS.map(g =>
    `<optgroup label="${esc(g.group)}">${g.items.map(opt => `<option value="${esc(opt)}">${esc(opt)}</option>`).join("")}</optgroup>`
  ).join("");

  const rinvaso = globalOpMode === "rinvaso";
  const subPresets = rinvaso ? await loadSubstratiPresets(true) : [];
  const vasoPresets = rinvaso ? await loadVasiPresets(true) : [];
  const qLow = (query || "").trim().toLowerCase();
  const kzObj = globalIntKazariFilter === "all"
    ? null
    : kazariStore.kazari.find(k => k.id === globalIntKazariFilter);
  const kzSet = kzObj ? new Set(kzObj.piante_ids || []) : null;

  const filteredPlants = cache.filter(p => {
    if (kzSet && !kzSet.has(p.id)) return false;
    if (!qLow) return true;
    const hay = `${p.titolo || ""} ${p.sottotitolo || ""} ${p.specie || ""} ${p.stile || ""} ${p.file || ""}`.toLowerCase();
    return hay.includes(qLow);
  });

  // Aggregate all user interventions across all plants
  const allEntries = [];
  for (const p of cache) {
    const uList = Array.isArray(p.interventi_utente) ? p.interventi_utente : [];
    for (const it of uList) {
      const refDate = (it.date && it.date[0]) || it.data_raw || "";
      allEntries.push({
        ...it,
        refDate,
        pianta_id: p.id,
        pianta_titolo: p.titolo,
        pianta_stile: p.stile || "",
      });
    }
  }
  allEntries.sort((a, b) => (b.refDate || "").localeCompare(a.refDate || ""));

  const oggiIso = todayIso;
  const pendingAll = allEntries.filter(x => intStato(x) !== "eseguito").sort((x, y) => (x.refDate || "").localeCompare(y.refDate || ""));
  const doneAll = allEntries.filter(x => intStato(x) === "eseguito");
  let protoRows = [];
  if (protoOn()) {
    try {
      const pr = await api("/api/protocollo/interventi");
      const ids = new Set(filteredPlants.map(p => p.id));
      protoRows = (pr.eventi || []).filter(e => ids.has(e.pianta_id)).map(e => ({
        protocollo: true, pianta_id: e.pianta_id, pianta_titolo: e.pianta_titolo, data_raw: e.data, date: [e.data],
        tipo: e.titolo, titolo: e.titolo, stato: "pianificato", refDate: e.data,
        dettaglio: (e.dettaglio || "") + (e.salta ? " (da saltare: crescita indisturbata)" : ""),
      }));
    } catch (err) { protoRows = []; }
  }
  const ordered = [...pendingAll, ...doneAll, ...protoRows];
  const PAGE_SIZE = 10;
  const pages = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE));
  if (globalIntPage >= pages) globalIntPage = pages - 1;
  if (globalIntPage < 0) globalIntPage = 0;
  const pageItems = ordered.slice(globalIntPage * PAGE_SIZE, (globalIntPage + 1) * PAGE_SIZE);

  const renderGlobalRow = (it) => {
    const dtLabel = it.data_raw || it.refDate || "Data n/d";
    const descText = it.dettaglio || it.descrizione || "";
    const isoDt = (it.date && it.date[0]) || it.data_raw || "";
    const stato = it.protocollo ? "protocollo" : intStato(it);
    const statoLbl = it.protocollo ? "Nutrizione" : stato === "scaduto" ? "Scaduto" : stato === "pianificato" ? "Da eseguire" : "Eseguito";
    const tipoTxt = (it.tipo || it.titolo || "").trim();
    const showTipo = tipoTxt && tipoTxt !== String(dtLabel).trim();
    const actionsHtml = it.uid
      ? `<span class="int-row-actions">
          ${statoButtonsHtml(it, { pid: it.pianta_id, plant: it.pianta_titolo })}
          <button type="button" class="icon-edit-btn gint-act-edit"
            data-pid="${esc(it.pianta_id)}" data-uid="${esc(it.uid)}" data-plant="${esc(it.pianta_titolo)}"
            data-date="${esc(isoDt)}" data-tipo="${esc(tipoTxt)}" data-desc="${esc(descText)}"
            data-stato="${stato === "eseguito" ? "eseguito" : "pianificato"}"
            title="Modifica intervento" aria-label="Modifica intervento">✎</button>
          <button type="button" class="icon-edit-btn gint-act-del"
            data-pid="${esc(it.pianta_id)}" data-uid="${esc(it.uid)}" data-tipo="${esc(tipoTxt)}"
            title="Elimina intervento" aria-label="Elimina intervento">🗑</button>
        </span>`
      : "";
    return `<tbody class="int-collapsible int-trow is-${stato}">
      <tr${descText ? ' class="int-toggle-row" data-int-toggle tabindex="0" role="button" aria-expanded="false"' : ""}>
        <td class="c-date">${esc(dtLabel)}</td>
        <td class="c-plant"><a class="int-plant-link" href="#/pianta/${esc(it.pianta_id)}">${esc(it.pianta_titolo)}</a></td>
        <td class="c-tipo">${showTipo ? esc(tipoTxt) : "—"}</td>
        <td class="c-stato"><span class="stato-pill is-${stato}">${statoLbl}</span></td>
        <td class="c-act">${actionsHtml}${descText ? `<span class="int-chevron" aria-hidden="true">▾</span>` : ""}</td>
      </tr>
      ${descText ? `<tr class="int-desc-row" hidden><td colspan="5" class="int-desc">${esc(descText)}</td></tr>` : ""}
    </tbody>`;
  };

  const pagerHtml = pages > 1
    ? `<div class="int-pager">
        <button type="button" class="ghost" id="gint-prev"${globalIntPage === 0 ? " disabled" : ""}>‹ Precedente</button>
        <span>Pagina ${globalIntPage + 1} di ${pages}</span>
        <button type="button" class="ghost" id="gint-next"${globalIntPage >= pages - 1 ? " disabled" : ""}>Successiva ›</button>
      </div>`
    : "";

  const kzFilterOpts = [
    `<option value="all"${globalIntKazariFilter === "all" ? " selected" : ""}>Tutti gli esemplari (${cache.length})</option>`,
    ...kazariStore.kazari.map(k =>
      `<option value="${esc(k.id)}"${globalIntKazariFilter === k.id ? " selected" : ""}>Kazari: ${esc(k.nome)}</option>`
    ),
  ].join("");

  const checklistHtml = filteredPlants.length
    ? filteredPlants.map(p => {
        const checked = globalIntSelectedIds.has(p.id) ? " checked" : "";
        return `<label class="kz-chk-item">
          <input type="checkbox" class="gint-plant-chk" value="${esc(p.id)}"${checked}>
          <div class="kz-chk-info">
            <strong>${esc(p.titolo)}</strong>
            <small>${esc([p.stile, p.categoria, p.sottotitolo].filter(Boolean).join(" · ") || p.file || "")}</small>
          </div>
        </label>`;
      }).join("")
    : `<p class="hint" style="padding:10px">Nessuna pianta corrisponde al filtro attivo.</p>`;

  const historyHtml = allEntries.length
    ? `<table class="int-table">
        <thead><tr><th>Data</th><th>Pianta</th><th>Intervento</th><th>Stato</th><th></th></tr></thead>
        ${pageItems.map(renderGlobalRow).join("")}
      </table>${pagerHtml}`
    : `<div class="g-empty">Nessun intervento registrato nelle schede della collezione.</div>`;

  view.innerHTML = `
    ${buildGlobalInterventiTabsHtml()}
    <div class="detail-stack">
      <section class="card sec" id="global-interventi-sec">
        <div class="gal-head" style="margin-bottom:12px">
          <h3 style="border:0;padding:0;margin:0;display:flex;align-items:center;gap:10px">${ICONS.calendar}<span>Operazioni di gruppo</span></h3>
          <span class="act-count" id="gint-selected-badge">${globalIntSelectedIds.size} selezionate</span>
        </div>
        <div class="detail-tabs" role="tablist" aria-label="Tipo di operazione" style="margin-bottom:12px">
          <button type="button" role="tab" class="detail-tab${rinvaso ? "" : " is-active"}" aria-selected="${!rinvaso}" data-op-mode="intervento"><span>Intervento</span></button>
          <button type="button" role="tab" class="detail-tab${rinvaso ? " is-active" : ""}" aria-selected="${rinvaso}" data-op-mode="rinvaso"><span>Rinvaso completo</span></button>
        </div>
        <p class="hint" style="margin:0 0 12px">${rinvaso
          ? "Scegli le piante qui sotto, poi vaso e ricetta: l'app aggiorna Coltivazione, Substrato e Interventi di ogni scheda in un solo passaggio. Lascia vuoto ciò che non cambia."
          : "Registra in un'unica operazione lo stesso intervento (es. sessione di filatura o trattamento) su più schede."}</p>

        <form id="gint-add-form" class="int-form">
          ${rinvaso ? `
          <div class="int-row">
            <label class="fld">Data
              <input type="date" id="gint-date" value="${todayIso}" required>
            </label>
            <label class="fld">Vaso
              <select id="gint-vaso" class="rel-val-inp">
                <option value="">— Non cambia —</option>
                ${vasoPresets.map(v => `<option value="${esc(v.id)}">${esc(v.nome)}${v.capacita ? ` (${esc(v.capacita)})` : ""}</option>`).join("")}
              </select>
            </label>
            <label class="fld">Ricetta di substrato
              <select id="gint-sub" class="rel-val-inp">
                <option value="">— Non cambia —</option>
                ${subPresets.map(x => `<option value="${esc(x.id)}">${esc(x.nome)}</option>`).join("")}
              </select>
            </label>
          </div>
          <label class="fld">Note (opzionale)
            <input type="text" id="gint-desc" placeholder="es. Radici accorciate di un terzo, drenaggio rifatto">
          </label>
          <div class="hint" id="gint-fabbisogno" style="margin:4px 0 8px"></div>` : `
          <div class="int-row">
            <label class="fld">Data
              <input type="date" id="gint-date" value="${todayIso}" required>
            </label>
            <label class="fld">Tipo di intervento
              <select id="gint-tipo" required>${optionsHtml}</select>
            </label>
            <label class="fld">Stato
              <select id="gint-stato"><option value="eseguito">Eseguito</option><option value="pianificato">Da eseguire</option></select>
            </label>
          </div>
          <label class="fld">Note / Descrizione
            <input type="text" id="gint-desc" placeholder="es. Filatura di impostazione rami primari con filo in rame ricotto 1,5 mm…">
          </label>`}

          <div class="gint-picker-box">
            <div class="gint-picker-toolbar">
              <select id="gint-kazari-filter" class="rel-val-inp" style="max-width:260px" aria-label="Filtra piante per Kazari">
                ${kzFilterOpts}
              </select>
              <div class="gint-picker-btns">
                <button type="button" class="ghost" id="gint-select-all">Seleziona visibili</button>
                <button type="button" class="ghost" id="gint-clear-all">Deseleziona</button>
              </div>
            </div>
            <div class="kz-checklist gint-checklist" id="gint-plants-checklist">
              ${checklistHtml}
            </div>
          </div>

          <div class="actions" style="margin-top:6px">
            <button type="submit" class="primary">${ICONS.plus}<span>${rinvaso ? "Applica il rinvaso alle selezionate" : "Registra sulle piante selezionate"}</span></button>
          </div>
        </form>
      </section>

      <section class="card sec">
        <div class="gal-head" style="margin-bottom:10px">
          <h3 style="border:0;padding:0;margin:0">Storico Interventi</h3>
          <span class="act-count">${pendingAll.length} da eseguire · ${doneAll.length} eseguiti</span>
        </div>
        <div class="int-priority"><span>${esc(PRIORITA_NOTA)}</span>${protoToggleHtml("gproto-toggle")}</div>
        <div class="int-list-wrap">${historyHtml}</div>
      </section>
    </div>`;

  bindGlobalInterventiTabs();
  $("#gproto-toggle")?.addEventListener("change", e => { setProtoOn(e.target.checked); globalIntPage = 0; renderGlobalInterventi(); });
  bindStatoAuto("#gint-date", "#gint-stato");

  view.querySelectorAll("[data-op-mode]").forEach(btn => btn.addEventListener("click", () => {
    globalOpMode = btn.dataset.opMode;
    renderGlobalInterventi();
  }));

  const updateFabbisogno = () => {
    const box = $("#gint-fabbisogno");
    if (!box) return;
    const n = globalIntSelectedIds.size;
    const vaso = vasoPresets.find(v => v.id === $("#gint-vaso")?.value);
    const ric = subPresets.find(x => x.id === $("#gint-sub")?.value);
    const lit = litersFromCapacityText(vaso?.capacita);
    if (!vaso || !lit) { box.textContent = vaso ? "Per questo vaso non c'è una capacità: inserisci le misure nell'archivio." : ""; return; }
    let txt = `Capacità ${vaso.capacita} × ${n} ${n === 1 ? "pianta" : "piante"} = ${fmtNum(lit * n, 2)} L di miscela`;
    if (ric) {
      const m = mixNeeds(ric, lit * n);
      txt += ` ≈ ${fmtGrams(m.totalG)} (stima a secco). ` + m.parts.map(p => `${p.name}: ${fmtNum(p.l, 2)} L / ${fmtGrams(p.g)}`).join(" · ");
    }
    box.textContent = txt;
  };
  $("#gint-vaso")?.addEventListener("change", updateFabbisogno);
  $("#gint-sub")?.addEventListener("change", updateFabbisogno);

  const updateSelectedCount = () => {
    const b = $("#gint-selected-badge");
    if (b) b.textContent = `${globalIntSelectedIds.size} selezionate`;
    updateFabbisogno();
  };
  updateFabbisogno();

  view.querySelectorAll(".gint-plant-chk").forEach(chk => {
    chk.onchange = () => {
      if (chk.checked) globalIntSelectedIds.add(chk.value);
      else globalIntSelectedIds.delete(chk.value);
      updateSelectedCount();
    };
  });

  $("#gint-kazari-filter")?.addEventListener("change", e => {
    globalIntKazariFilter = e.target.value;
    renderGlobalInterventi();
  });

  $("#gint-select-all")?.addEventListener("click", () => {
    view.querySelectorAll(".gint-plant-chk").forEach(chk => {
      chk.checked = true;
      globalIntSelectedIds.add(chk.value);
    });
    updateSelectedCount();
  });

  $("#gint-clear-all")?.addEventListener("click", () => {
    view.querySelectorAll(".gint-plant-chk").forEach(chk => {
      chk.checked = false;
      globalIntSelectedIds.delete(chk.value);
    });
    updateSelectedCount();
  });

  $("#gint-add-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const ids = Array.from(globalIntSelectedIds);
    if (!ids.length) {
      toast("Seleziona almeno una pianta prima di registrare l'intervento", 4000);
      return;
    }
    const chosenDate = $("#gint-date").value;
    if (rinvaso) {
      const vId = $("#gint-vaso").value, sId = $("#gint-sub").value;
      const v = vasoPresets.find(x => x.id === vId), r = subPresets.find(x => x.id === sId);
      const nomi = ids.map(id => (cache.find(p => p.id === id) || {}).titolo || id);
      const righe = [`Rinvaso del ${chosenDate} su ${ids.length} ${ids.length === 1 ? "pianta" : "piante"}:`,
        ...nomi.slice(0, 8).map(x => "• " + x), ...(nomi.length > 8 ? [`… e altre ${nomi.length - 8}`] : []), "",
        `Vaso: ${v ? v.nome : "invariato"}`, `Substrato: ${r ? r.nome : "invariato"}`, "",
        "Verranno aggiornate le schede (copia di sicurezza in .backup). Confermi?"];
      if (!window.confirm(righe.join("\n"))) return;
      try {
        const res = await api("/api/operazioni/rinvaso", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pianta_ids: ids, data: chosenDate, vaso_id: vId, substrato_id: sId, note: $("#gint-desc").value }),
        });
        calCache = null;
        await loadKazariAndPlants();
        toast(`Rinvaso registrato su ${res.updated_count} ${res.updated_count === 1 ? "pianta" : "piante"}`, 3500);
        await renderGlobalInterventi();
      } catch (err) {
        toast("Errore rinvaso: " + err.message, 5000);
      }
      return;
    }
    const tipoVal = $("#gint-tipo").value;
    const descVal = $("#gint-desc").value;
    const fd = new FormData();
    fd.append("data", chosenDate);
    fd.append("tipo", tipoVal);
    fd.append("descrizione", descVal);
    fd.append("stato", $("#gint-stato").value);
    fd.append("pianta_ids", JSON.stringify(ids));
    try {
      const res = await api("/api/interventi/batch", { method: "POST", body: fd });
      calCache = null;
      await loadKazariAndPlants();
      toast(`Intervento registrato su ${res.updated_count} ${res.updated_count === 1 ? "pianta" : "piante"}`, 3500);
      await renderGlobalInterventi();
      const dtEl = $("#gint-date");
      if (dtEl && chosenDate) dtEl.value = chosenDate;
    } catch (err) {
      toast("Errore registrazione multipla: " + err.message, 5000);
    }
  });

  view.querySelectorAll(".gint-act-edit").forEach(btn => {
    btn.onclick = () => {
      openEditInterventoModal({
        pid: btn.dataset.pid,
        uid: btn.dataset.uid,
        piantaTitolo: btn.dataset.plant,
        dataIso: btn.dataset.date,
        tipo: btn.dataset.tipo,
        descrizione: btn.dataset.desc,
        stato: btn.dataset.stato,
        onSaved: async () => {
          await loadKazariAndPlants();
          await renderGlobalInterventi();
        },
      });
    };
  });

  bindStatoButtons(view, async () => { await loadKazariAndPlants(); await renderGlobalInterventi(); });
  $("#gint-prev")?.addEventListener("click", () => { globalIntPage--; renderGlobalInterventi(); });
  $("#gint-next")?.addEventListener("click", () => { globalIntPage++; renderGlobalInterventi(); });

  view.querySelectorAll(".gint-act-del").forEach(btn => {
    btn.onclick = () => {
      handleDeleteIntervento({
        pid: btn.dataset.pid,
        uid: btn.dataset.uid,
        tipo: btn.dataset.tipo,
        onDeleted: async () => {
          await loadKazariAndPlants();
          await renderGlobalInterventi();
        },
      });
    };
  });
}


/* ---------- Vista Globale Substrati (DAW/Plugin Preset Selector & Assegnazione Multi-Pianta) ---------- */
let subActivePresetId = "";
let subEditorComponents = [
  { name: "Akadama", pct: 50 },
  { name: "Pomice", pct: 30 },
  { name: "Lapillo vulcanico", pct: 20 },
];
let subEditorInitialized = false;
let subSelectedPlantIds = new Set();
let subKazariFilter = "all";

async function renderSubstrati() {
  if (!Array.isArray(cache) || !cache.length) {
    await loadKazariAndPlants();
  }
  const presets = await loadSubstratiPresets(true);
  const activePreset = subActivePresetId
    ? presets.find(x => x.id === subActivePresetId) || null
    : null;

  if (subActivePresetId && !activePreset) {
    subActivePresetId = "";
  }

  if (!subEditorInitialized) {
    if (activePreset) {
      subEditorComponents = (activePreset.componenti || []).map(c => ({ name: c.name, pct: c.pct }));
    } else {
      subEditorComponents = [
        { name: "Akadama", pct: 50 },
        { name: "Pomice", pct: 30 },
        { name: "Lapillo vulcanico", pct: 20 },
      ];
    }
    subEditorInitialized = true;
  }

  const presetMenuOptions = [
    `<option value=""${!activePreset ? " selected" : ""}>+ Nuova miscela (vuota / da zero)</option>`,
    ...presets.map(pr => {
      const compSummary = (pr.componenti || []).map(c => `${c.name} ${c.pct}%`).join(" · ");
      return `<option value="${esc(pr.id)}"${activePreset && activePreset.id === pr.id ? " selected" : ""}>${esc(pr.nome)} — ${esc(compSummary)}</option>`;
    }),
  ].join("");

  const qLow = (query || "").trim().toLowerCase();
  const kzObj = subKazariFilter === "all"
    ? null
    : kazariStore.kazari.find(k => k.id === subKazariFilter);
  const kzSet = kzObj ? new Set(kzObj.piante_ids || []) : null;

  const filteredPlants = cache.filter(p => {
    if (kzSet && !kzSet.has(p.id)) return false;
    if (!qLow) return true;
    const hay = `${p.titolo || ""} ${p.sottotitolo || ""} ${p.specie || ""} ${p.stile || ""} ${p.file || ""}`.toLowerCase();
    return hay.includes(qLow);
  });

  const kzFilterOpts = [
    `<option value="all"${subKazariFilter === "all" ? " selected" : ""}>Tutti gli esemplari (${cache.length})</option>`,
    ...kazariStore.kazari.map(k =>
      `<option value="${esc(k.id)}"${subKazariFilter === k.id ? " selected" : ""}>Kazari: ${esc(k.nome)}</option>`
    ),
  ].join("");

  const checklistHtml = filteredPlants.length
    ? filteredPlants.map(p => {
        const checked = subSelectedPlantIds.has(p.id) ? " checked" : "";
        return `<label class="kz-chk-item">
          <input type="checkbox" class="sub-plant-chk" value="${esc(p.id)}"${checked}>
          <div class="kz-chk-info">
            <strong>${esc(p.titolo)}</strong>
            <small>${esc([p.stile, p.categoria, p.sottotitolo].filter(Boolean).join(" · ") || p.file || "")}</small>
          </div>
        </label>`;
      }).join("")
    : `<p class="hint" style="padding:10px">Nessuna pianta corrisponde al filtro attivo.</p>`;

  const livePreviewHtml = buildSubstrateBarChartHtml(subEditorComponents, "Ripartizione Miscela");

  const editorRowsHtml = (subEditorComponents.length ? subEditorComponents : [
    { name: "Akadama", pct: 50 },
    { name: "Pomice", pct: 30 },
    { name: "Lapillo vulcanico", pct: 20 },
  ]).map((c, idx) => `
    <div class="sub-edit-row" data-row-idx="${idx}">
      <input type="text" class="rel-val-inp sub-preset-comp-name" value="${esc(c.name)}" placeholder="Componente (es. Akadama, Pomice, Kiryuzuna…)">
      <input type="number" min="0" max="100" step="1" class="rel-val-inp sub-preset-comp-pct" value="${esc(String(c.pct))}" placeholder="%">
      <button type="button" class="tool danger sub-preset-comp-del" title="Rimuovi">×</button>
    </div>`).join("");

  const cardTitle = activePreset
    ? `Miscela Substrato: ${activePreset.nome}`
    : "Nuova Miscela Substrato (Preset)";

  view.innerHTML = `
    ${buildGlobalInterventiTabsHtml()}
    <div class="detail-stack">
      <section class="card sec" id="sub-builder-sec">
        <div class="gal-head" style="margin-bottom:10px">
          <h3 style="border:0;padding:0;margin:0;display:flex;align-items:center;gap:10px">
            ${ICONS.potatura}<span>${esc(cardTitle)}</span>
          </h3>
          <span class="act-count" id="sub-selected-badge">${subSelectedPlantIds.size} piante selezionate</span>
        </div>

        <div class="sub-daw-preset-bar" role="region" aria-label="Selettore Preset Substrati">
          <span class="sub-daw-label">PRESET</span>
          <div class="sub-daw-nav-group">
            <button type="button" class="tool sub-daw-step-btn" id="btn-preset-prev" title="Preset precedente" aria-label="Preset precedente" ${presets.length ? "" : "disabled"}>◀</button>
            <select id="sub-daw-preset-select" class="rel-val-inp" aria-label="Scegli un preset salvato o crea una nuova miscela">
              ${presetMenuOptions}
            </select>
            <button type="button" class="tool sub-daw-step-btn" id="btn-preset-next" title="Preset successivo" aria-label="Preset successivo" ${presets.length ? "" : "disabled"}>▶</button>
          </div>
          ${activePreset ? `
          <div class="sub-daw-actions">
            <button type="button" class="tool" id="btn-preset-save-as" title="Crea un nuovo preset partendo da questa miscela">Salva come nuovo…</button>
            <button type="button" class="icon-edit-btn int-act-del" id="btn-preset-delete-active" title="Elimina questo preset" aria-label="Elimina questo preset">🗑</button>
          </div>` : ""}
        </div>

        <p class="hint" style="margin:0 0 12px">${
          activePreset
            ? "Stai visualizzando questo preset: modifica proporzioni o nome e clicca «Aggiorna preset», oppure usa «Salva come nuovo…» per creare una variante con un altro nome."
            : "Scegli un preset dal menù a scorrimento in alto per visualizzarlo o modificarlo, oppure crea qui sotto una nuova miscela e assegnala alle piante selezionate."
        }</p>

        <form id="sub-preset-form" class="int-form">
          <div class="int-row">
            <label class="fld">Nome Preset Miscela
              <input type="text" id="sub-preset-nome" value="${esc(activePreset?.nome || "")}" placeholder="es. Miscela Conifere Drenante" required>
            </label>
            <label class="fld">Note / Granulometria / Utilizzo (opzionale)
              <input type="text" id="sub-preset-note" value="${esc(activePreset?.note || "")}" placeholder="es. Vaglio 3–6 mm, pini e ginepri">
            </label>
          </div>

          <div class="sub-builder-grid">
            <div>
              <div id="sub-preset-comp-list" class="sub-edit-list">
                ${editorRowsHtml}
              </div>
              <div style="margin-top:8px">
                <button type="button" class="tool" id="btn-preset-add-comp">+ Aggiungi componente</button>
              </div>
            </div>
            <div id="sub-live-preview-box">
              ${livePreviewHtml}
            </div>
          </div>

          <div class="gint-picker-box">
            <div class="gint-picker-toolbar">
              <select id="sub-kazari-filter" class="rel-val-inp" style="max-width:260px" aria-label="Filtra piante per Kazari">
                ${kzFilterOpts}
              </select>
              <div class="gint-picker-btns">
                <button type="button" class="ghost" id="sub-select-all">Seleziona visibili</button>
                <button type="button" class="ghost" id="sub-clear-all">Deseleziona</button>
              </div>
            </div>
            <div class="kz-checklist gint-checklist" id="sub-plants-checklist">
              ${checklistHtml}
            </div>
          </div>

          <div class="actions" style="margin-top:8px;justify-content:space-between;flex-wrap:wrap;gap:8px">
            <div>
              ${activePreset ? `<button type="button" class="tool" id="btn-preset-assign-only">Assegna solo alle selezionate (${subSelectedPlantIds.size})</button>` : ""}
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${activePreset ? `<button type="button" class="ghost" id="btn-preset-new-blank">Nuova miscela vuota</button>` : ""}
              <button type="submit" class="primary">${ICONS.plus}<span>${activePreset ? "Aggiorna preset" : "Salva nuovo preset"}${subSelectedPlantIds.size ? ` e assegna (${subSelectedPlantIds.size})` : ""}</span></button>
            </div>
          </div>
        </form>
      </section>
    </div>`;

  bindGlobalInterventiTabs();

  const selectPresetById = (targetId) => {
    subActivePresetId = targetId || "";
    subEditorInitialized = false;
    renderSubstrati();
  };

  $("#sub-daw-preset-select")?.addEventListener("change", e => {
    selectPresetById(e.target.value);
  });

  $("#btn-preset-prev")?.addEventListener("click", () => {
    if (!presets.length) return;
    if (!subActivePresetId) {
      selectPresetById(presets[presets.length - 1].id);
      return;
    }
    const idx = presets.findIndex(x => x.id === subActivePresetId);
    const prevIdx = idx <= 0 ? presets.length - 1 : idx - 1;
    selectPresetById(presets[prevIdx].id);
  });

  $("#btn-preset-next")?.addEventListener("click", () => {
    if (!presets.length) return;
    if (!subActivePresetId) {
      selectPresetById(presets[0].id);
      return;
    }
    const idx = presets.findIndex(x => x.id === subActivePresetId);
    const nextIdx = (idx + 1) % presets.length;
    selectPresetById(presets[nextIdx].id);
  });

  $("#btn-preset-new-blank")?.addEventListener("click", () => {
    selectPresetById("");
  });

  const syncEditorFromDom = () => {
    const rows = [...view.querySelectorAll("#sub-preset-comp-list .sub-edit-row")];
    subEditorComponents = rows.map(r => ({
      name: (r.querySelector(".sub-preset-comp-name")?.value || "").trim(),
      pct: parseFloat(r.querySelector(".sub-preset-comp-pct")?.value || "0") || 0,
    }));
    const prevBox = $("#sub-live-preview-box");
    if (prevBox) {
      prevBox.innerHTML = buildSubstrateBarChartHtml(subEditorComponents, "Ripartizione Miscela");
    }
  };

  $("#sub-preset-comp-list")?.addEventListener("input", syncEditorFromDom);

  $("#btn-preset-add-comp")?.addEventListener("click", () => {
    const list = $("#sub-preset-comp-list");
    if (!list) return;
    const row = document.createElement("div");
    row.className = "sub-edit-row";
    row.innerHTML = `<input type="text" class="rel-val-inp sub-preset-comp-name" placeholder="Componente"><input type="number" min="0" max="100" step="1" class="rel-val-inp sub-preset-comp-pct" value="10" placeholder="%"><button type="button" class="tool danger sub-preset-comp-del" title="Rimuovi">×</button>`;
    list.appendChild(row);
    syncEditorFromDom();
  });

  $("#sub-preset-comp-list")?.addEventListener("click", e => {
    if (e.target.closest(".sub-preset-comp-del")) {
      e.target.closest(".sub-edit-row")?.remove();
      syncEditorFromDom();
    }
  });

  const updateSubSelectedBadge = () => {
    const b = $("#sub-selected-badge");
    if (b) b.textContent = `${subSelectedPlantIds.size} piante selezionate`;
    const subBtn = view.querySelector("#sub-preset-form button[type='submit'] span");
    if (subBtn) {
      subBtn.textContent = `${activePreset ? "Aggiorna preset" : "Salva nuovo preset"}${subSelectedPlantIds.size ? ` e assegna (${subSelectedPlantIds.size})` : ""}`;
    }
    const assignOnlyBtn = $("#btn-preset-assign-only");
    if (assignOnlyBtn) {
      assignOnlyBtn.textContent = `Assegna solo alle selezionate (${subSelectedPlantIds.size})`;
    }
  };

  view.querySelectorAll(".sub-plant-chk").forEach(chk => {
    chk.onchange = () => {
      if (chk.checked) subSelectedPlantIds.add(chk.value);
      else subSelectedPlantIds.delete(chk.value);
      updateSubSelectedBadge();
    };
  });

  $("#sub-kazari-filter")?.addEventListener("change", e => {
    subKazariFilter = e.target.value;
    renderSubstrati();
  });

  $("#sub-select-all")?.addEventListener("click", () => {
    view.querySelectorAll(".sub-plant-chk").forEach(chk => {
      chk.checked = true;
      subSelectedPlantIds.add(chk.value);
    });
    updateSubSelectedBadge();
  });

  $("#sub-clear-all")?.addEventListener("click", () => {
    view.querySelectorAll(".sub-plant-chk").forEach(chk => {
      chk.checked = false;
      subSelectedPlantIds.delete(chk.value);
    });
    updateSubSelectedBadge();
  });

  // "Salva come nuovo..." (DAW Save Preset As...)
  $("#btn-preset-save-as")?.addEventListener("click", async () => {
    syncEditorFromDom();
    const validParts = subEditorComponents.filter(c => c.name && c.pct > 0);
    if (!validParts.length) {
      toast("Inserisci almeno un componente con percentuale > 0", 3500);
      return;
    }
    const currentNome = ($("#sub-preset-nome")?.value || activePreset?.nome || "Nuova Miscela").trim();
    const suggestedName = activePreset && currentNome.toLowerCase() === activePreset.nome.toLowerCase()
      ? `${currentNome} (Copia)`
      : currentNome;
    const newNomeRaw = window.prompt("Nome del nuovo preset substrato:", suggestedName);
    if (newNomeRaw === null) return;
    const newNome = newNomeRaw.trim();
    if (!newNome) {
      toast("Il nome del nuovo preset non può essere vuoto", 3500);
      return;
    }
    const note = ($("#sub-preset-note")?.value || "").trim();
    const selectedIds = Array.from(subSelectedPlantIds);
    try {
      const res = await api("/api/substrati", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome: newNome, note, componenti: validParts, piante_ids: selectedIds }),
      });
      await loadSubstratiPresets(true);
      await loadKazariAndPlants();
      subActivePresetId = res?.preset?.id || "";
      subEditorInitialized = false;
      toast(res.assigned_count
        ? `Nuovo preset «${newNome}» salvato e assegnato a ${res.assigned_count} piante`
        : `Nuovo preset «${newNome}» salvato`);
      await renderSubstrati();
    } catch (err) {
      toast("Errore creazione nuovo preset: " + err.message, 5000);
    }
  });

  // Elimina preset attivo dal menu
  $("#btn-preset-delete-active")?.addEventListener("click", async () => {
    if (!activePreset) return;
    if (!window.confirm(`Vuoi eliminare il preset "${activePreset.nome}"?`)) return;
    try {
      await api(`/api/substrati/${encodeURIComponent(activePreset.id)}`, { method: "DELETE" });
      subActivePresetId = "";
      subEditorInitialized = false;
      await loadSubstratiPresets(true);
      toast("Preset substrato eliminato");
      await renderSubstrati();
    } catch (err) {
      toast("Errore eliminazione preset: " + err.message, 5000);
    }
  });

  // Assegna preset attivo alle piante selezionate senza sovrascrivere il preset
  $("#btn-preset-assign-only")?.addEventListener("click", async () => {
    if (!activePreset) return;
    const selectedIds = Array.from(subSelectedPlantIds);
    if (!selectedIds.length) {
      toast("Seleziona prima una o più piante nella lista qui sopra", 4000);
      return;
    }
    try {
      const res = await api(`/api/substrati/${encodeURIComponent(activePreset.id)}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ piante_ids: selectedIds }),
      });
      await loadKazariAndPlants();
      toast(`Preset «${activePreset.nome}» assegnato a ${res.assigned_count} ${res.assigned_count === 1 ? "pianta" : "piante"}`);
    } catch (err) {
      toast("Errore assegnazione substrato: " + err.message, 5000);
    }
  });

  // Salva nuovo preset oppure aggiorna preset selezionato (+ assegnazione opzionale)
  $("#sub-preset-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    syncEditorFromDom();
    const nome = ($("#sub-preset-nome")?.value || "").trim();
    const note = ($("#sub-preset-note")?.value || "").trim();
    const validParts = subEditorComponents.filter(c => c.name && c.pct > 0);
    if (!nome) {
      toast("Inserisci il nome del preset", 3500);
      return;
    }
    if (!validParts.length) {
      toast("Inserisci almeno un componente con percentuale > 0", 3500);
      return;
    }
    const selectedIds = Array.from(subSelectedPlantIds);
    try {
      if (activePreset) {
        await api(`/api/substrati/${encodeURIComponent(activePreset.id)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nome, note, componenti: validParts }),
        });
        if (selectedIds.length) {
          await api(`/api/substrati/${encodeURIComponent(activePreset.id)}/assign`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ piante_ids: selectedIds }),
          });
        }
        toast(selectedIds.length
          ? `Preset aggiornato e applicato a ${selectedIds.length} piante`
          : "Preset substrato aggiornato");
        subEditorInitialized = false;
      } else {
        const res = await api("/api/substrati", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nome, note, componenti: validParts, piante_ids: selectedIds }),
        });
        subActivePresetId = res?.preset?.id || "";
        subEditorInitialized = false;
        toast(res.assigned_count
          ? `Preset salvato e assegnato a ${res.assigned_count} piante`
          : "Nuovo preset substrato salvato");
      }
      await loadSubstratiPresets(true);
      await loadKazariAndPlants();
      await renderSubstrati();
    } catch (err) {
      toast("Errore salvataggio preset: " + err.message, 5000);
    }
  });
}

/* ---------- Vista Globale Vasi (DAW/Plugin Preset Selector & Assegnazione Multi-Pianta) ---------- */
let vasoActivePresetId = "";
let vasoSelectedPlantIds = new Set();
let vasoKazariFilter = "all";

async function renderVasi() {
  if (!Array.isArray(cache) || !cache.length) {
    await loadKazariAndPlants();
  }
  const presets = await loadVasiPresets(true);
  const activePreset = vasoActivePresetId
    ? presets.find(x => x.id === vasoActivePresetId) || null
    : null;

  if (vasoActivePresetId && !activePreset) {
    vasoActivePresetId = "";
  }

  const presetMenuOptions = [
    `<option value=""${!activePreset ? " selected" : ""}>+ Nuovo vaso / contenitore (da zero)</option>`,
    ...presets.map(pr => {
      const dims = [pr.larghezza, pr.altezza, pr.profondita].filter(Boolean).join(" × ");
      const summary = [pr.tipologia, pr.materiale, dims].filter(Boolean).join(" · ");
      return `<option value="${esc(pr.id)}"${activePreset && activePreset.id === pr.id ? " selected" : ""}>${esc(pr.nome)}${summary ? ` — ${esc(summary)}` : ""}</option>`;
    }),
  ].join("");

  const qLow = (query || "").trim().toLowerCase();
  const kzObj = vasoKazariFilter === "all"
    ? null
    : kazariStore.kazari.find(k => k.id === vasoKazariFilter);
  const kzSet = kzObj ? new Set(kzObj.piante_ids || []) : null;

  const filteredPlants = cache.filter(p => {
    if (kzSet && !kzSet.has(p.id)) return false;
    if (!qLow) return true;
    const hay = `${p.titolo || ""} ${p.sottotitolo || ""} ${p.specie || ""} ${p.stile || ""} ${p.file || ""}`.toLowerCase();
    return hay.includes(qLow);
  });

  const kzFilterOpts = [
    `<option value="all"${vasoKazariFilter === "all" ? " selected" : ""}>Tutti gli esemplari (${cache.length})</option>`,
    ...kazariStore.kazari.map(k =>
      `<option value="${esc(k.id)}"${vasoKazariFilter === k.id ? " selected" : ""}>Kazari: ${esc(k.nome)}</option>`
    ),
  ].join("");

  const checklistHtml = filteredPlants.length
    ? filteredPlants.map(p => {
        const checked = vasoSelectedPlantIds.has(p.id) ? " checked" : "";
        return `<label class="kz-chk-item">
          <input type="checkbox" class="vaso-plant-chk" value="${esc(p.id)}"${checked}>
          <div class="kz-chk-info">
            <strong>${esc(p.titolo)}</strong>
            <small>${esc([p.stile, p.categoria, p.sottotitolo].filter(Boolean).join(" · ") || p.file || "")}</small>
          </div>
        </label>`;
      }).join("")
    : `<p class="hint" style="padding:10px">Nessuna pianta corrisponde al filtro attivo.</p>`;

  const cardTitle = activePreset
    ? `Preset Vaso: ${activePreset.nome}`
    : "Nuovo Preset Vaso / Contenitore";

  const makeSelectOpts = (items, currentVal) => {
    const val = (currentVal || "").trim();
    const list = val && !items.some(i => i.toLowerCase() === val.toLowerCase()) ? [val, ...items] : items;
    return [
      `<option value="">— Seleziona —</option>`,
      ...list.map(it => `<option value="${esc(it)}"${it.toLowerCase() === val.toLowerCase() ? " selected" : ""}>${esc(it)}</option>`),
    ].join("");
  };

  view.innerHTML = `
    ${buildGlobalInterventiTabsHtml()}
    <div class="detail-stack">
      <section class="card sec" id="vasi-builder-sec">
        <div class="gal-head" style="margin-bottom:10px">
          <h3 style="border:0;padding:0;margin:0;display:flex;align-items:center;gap:10px">
            ${ICONS.grid}<span>${esc(cardTitle)}</span>
          </h3>
          <span class="act-count" id="vaso-selected-badge">${vasoSelectedPlantIds.size} piante selezionate</span>
        </div>

        <div class="sub-daw-preset-bar" role="region" aria-label="Selettore Preset Vasi">
          <span class="sub-daw-label">PRESET</span>
          <div class="sub-daw-nav-group">
            <button type="button" class="tool sub-daw-step-btn" id="btn-vaso-preset-prev" title="Preset precedente" aria-label="Preset precedente" ${presets.length ? "" : "disabled"}>◀</button>
            <select id="vaso-daw-preset-select" class="rel-val-inp" aria-label="Scegli un preset vaso salvato o crea un nuovo modello">
              ${presetMenuOptions}
            </select>
            <button type="button" class="tool sub-daw-step-btn" id="btn-vaso-preset-next" title="Preset successivo" aria-label="Preset successivo" ${presets.length ? "" : "disabled"}>▶</button>
          </div>
          ${activePreset ? `
          <div class="sub-daw-actions">
            <button type="button" class="tool" id="btn-vaso-preset-save-as" title="Crea un nuovo preset partendo da questo vaso">Salva come nuovo…</button>
            <button type="button" class="icon-edit-btn int-act-del" id="btn-vaso-preset-delete-active" title="Elimina questo preset" aria-label="Elimina questo preset">🗑</button>
          </div>` : ""}
        </div>

        <p class="hint" style="margin:0 0 12px">${
          activePreset
            ? "Stai visualizzando questo preset vaso: modifica specifiche o dimensioni e clicca «Aggiorna preset», oppure usa «Salva come nuovo…» per creare una variante."
            : "Scegli un preset vaso dal menù in alto per visualizzarlo o modificarlo, oppure configura qui sotto un nuovo vaso e assegnalo alle piante selezionate."
        }</p>

        <form id="vaso-archive-form" class="int-form">
          <div class="int-row">
            <label class="fld">Nome Preset Vaso
              <input type="text" id="vaso-preset-nome" value="${esc(activePreset?.nome || "")}" placeholder="es. Certré Treviso Ovale 16×6 cm" required>
            </label>
            <label class="fld">Vaso da Kazari / Modello Espositivo
              <input type="text" id="vaso-preset-kazari" value="${esc(activePreset?.vaso_kazari || "")}" placeholder="es. Modello Certré Treviso — Ovale (16 cm, H 6 cm)">
            </label>
          </div>

          <div class="int-row" style="grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">
            <label class="fld">Tipologia
              <select id="vaso-preset-tipologia" class="rel-val-inp">
                ${makeSelectOpts(VASO_TIPOLOGIE, activePreset?.tipologia)}
              </select>
            </label>
            <label class="fld">Materiale
              <select id="vaso-preset-materiale" class="rel-val-inp">
                ${makeSelectOpts(VASO_MATERIALI, activePreset?.materiale)}
              </select>
            </label>
            <label class="fld">Forma
              <select id="vaso-preset-forma" class="rel-val-inp">
                ${makeSelectOpts(VASO_FORME, activePreset?.forma)}
              </select>
            </label>
          </div>

          <div class="int-row" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">
            <label class="fld">Larghezza (L)
              <input type="text" id="vaso-preset-larghezza" value="${esc(activePreset?.larghezza || "")}" placeholder="es. 16 cm">
            </label>
            <label class="fld">Altezza (H)
              <input type="text" id="vaso-preset-altezza" value="${esc(activePreset?.altezza || "")}" placeholder="es. 6 cm">
            </label>
            <label class="fld">Profondità (P)
              <input type="text" id="vaso-preset-profondita" value="${esc(activePreset?.profondita || "")}" placeholder="es. 12 cm">
            </label>
          </div>

          <div class="int-row" style="grid-template-columns:1fr">
            <label class="fld">Capacità (calcolata dalle misure)
              <input type="text" id="vaso-preset-capacita" value="${esc(activePreset?.capacita || "")}" readonly>
              <small class="hint" id="vaso-cap-hint"></small>
            </label>
          </div>

          <div class="int-row" style="grid-template-columns:1fr">
            <label class="fld">Note sul Vaso / Drenaggio / Finitura (opzionale)
              <input type="text" id="vaso-preset-note" value="${esc(activePreset?.note || "")}" placeholder="es. Grès non smaltato, piedi bassi, foro centrale ampio">
            </label>
          </div>

          <div class="gint-picker-box">
            <div class="gint-picker-toolbar">
              <select id="vaso-kazari-filter" class="rel-val-inp" style="max-width:260px" aria-label="Filtra piante per Kazari">
                ${kzFilterOpts}
              </select>
              <div class="gint-picker-btns">
                <button type="button" class="ghost" id="vaso-select-all">Seleziona visibili</button>
                <button type="button" class="ghost" id="vaso-clear-all">Deseleziona</button>
              </div>
            </div>
            <div class="kz-checklist gint-checklist" id="vaso-plants-checklist">
              ${checklistHtml}
            </div>
          </div>

          <div class="actions" style="margin-top:8px;justify-content:space-between;flex-wrap:wrap;gap:8px">
            <div>
              ${activePreset ? `<button type="button" class="tool" id="btn-vaso-preset-assign-only">Assegna solo alle selezionate (${vasoSelectedPlantIds.size})</button>` : ""}
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${activePreset ? `<button type="button" class="ghost" id="btn-vaso-preset-new-blank">Nuovo vaso vuoto</button>` : ""}
              <button type="submit" class="primary">${ICONS.plus}<span>${activePreset ? "Aggiorna preset" : "Salva nuovo preset"}${vasoSelectedPlantIds.size ? ` e assegna (${vasoSelectedPlantIds.size})` : ""}</span></button>
            </div>
          </div>
        </form>
      </section>
    </div>`;

  bindGlobalInterventiTabs();

  const selectVasoPresetById = (targetId) => {
    vasoActivePresetId = targetId || "";
    renderVasi();
  };

  $("#vaso-daw-preset-select")?.addEventListener("change", e => {
    selectVasoPresetById(e.target.value);
  });

  $("#btn-vaso-preset-prev")?.addEventListener("click", () => {
    if (!presets.length) return;
    if (!vasoActivePresetId) {
      selectVasoPresetById(presets[presets.length - 1].id);
      return;
    }
    const idx = presets.findIndex(x => x.id === vasoActivePresetId);
    const prevIdx = idx <= 0 ? presets.length - 1 : idx - 1;
    selectVasoPresetById(presets[prevIdx].id);
  });

  $("#btn-vaso-preset-next")?.addEventListener("click", () => {
    if (!presets.length) return;
    if (!vasoActivePresetId) {
      selectVasoPresetById(presets[0].id);
      return;
    }
    const idx = presets.findIndex(x => x.id === vasoActivePresetId);
    const nextIdx = (idx + 1) % presets.length;
    selectVasoPresetById(presets[nextIdx].id);
  });

  $("#btn-vaso-preset-new-blank")?.addEventListener("click", () => {
    selectVasoPresetById("");
  });

  const updateVasoSelectedBadge = () => {
    const b = $("#vaso-selected-badge");
    if (b) b.textContent = `${vasoSelectedPlantIds.size} piante selezionate`;
    const subBtn = view.querySelector("#vaso-archive-form button[type='submit'] span");
    if (subBtn) {
      subBtn.textContent = `${activePreset ? "Aggiorna preset" : "Salva nuovo preset"}${vasoSelectedPlantIds.size ? ` e assegna (${vasoSelectedPlantIds.size})` : ""}`;
    }
    const assignOnlyBtn = $("#btn-vaso-preset-assign-only");
    if (assignOnlyBtn) {
      assignOnlyBtn.textContent = `Assegna solo alle selezionate (${vasoSelectedPlantIds.size})`;
    }
  };

  view.querySelectorAll(".vaso-plant-chk").forEach(chk => {
    chk.onchange = () => {
      if (chk.checked) vasoSelectedPlantIds.add(chk.value);
      else vasoSelectedPlantIds.delete(chk.value);
      updateVasoSelectedBadge();
    };
  });

  $("#vaso-kazari-filter")?.addEventListener("change", e => {
    vasoKazariFilter = e.target.value;
    renderVasi();
  });

  $("#vaso-select-all")?.addEventListener("click", () => {
    view.querySelectorAll(".vaso-plant-chk").forEach(chk => {
      chk.checked = true;
      vasoSelectedPlantIds.add(chk.value);
    });
    updateVasoSelectedBadge();
  });

  $("#vaso-clear-all")?.addEventListener("click", () => {
    view.querySelectorAll(".vaso-plant-chk").forEach(chk => {
      chk.checked = false;
      vasoSelectedPlantIds.delete(chk.value);
    });
    updateVasoSelectedBadge();
  });

  const recalcVasoCapacity = () => {
    const g = id => ($(id)?.value || "").trim();
    const txt = computeVasoCapacityText(g("#vaso-preset-larghezza"), g("#vaso-preset-altezza"), g("#vaso-preset-profondita"), g("#vaso-preset-forma"), g("#vaso-preset-tipologia"));
    const out = $("#vaso-preset-capacita"), hint = $("#vaso-cap-hint");
    if (out) out.value = txt;
    const lit = litersFromCapacityText(txt);
    if (hint) hint.textContent = lit ? `Circa ${fmtGrams(lit * 800)} di miscela (densità media 0,8 g/mL, a secco)` : "Inserisci larghezza, altezza e profondità";
  };
  ["larghezza", "altezza", "profondita", "forma", "tipologia"].forEach(k => {
    $(`#vaso-preset-${k}`)?.addEventListener("input", recalcVasoCapacity);
    $(`#vaso-preset-${k}`)?.addEventListener("change", recalcVasoCapacity);
  });
  recalcVasoCapacity();

  const readVasoFormPayload = () => {
    const nome = ($("#vaso-preset-nome")?.value || "").trim();
    return {
      nome,
      vaso_kazari: ($("#vaso-preset-kazari")?.value || "").trim() || nome,
      tipologia: ($("#vaso-preset-tipologia")?.value || "").trim(),
      materiale: ($("#vaso-preset-materiale")?.value || "").trim(),
      forma: ($("#vaso-preset-forma")?.value || "").trim(),
      larghezza: ($("#vaso-preset-larghezza")?.value || "").trim(),
      altezza: ($("#vaso-preset-altezza")?.value || "").trim(),
      profondita: ($("#vaso-preset-profondita")?.value || "").trim(),
      note: ($("#vaso-preset-note")?.value || "").trim(),
      capacita: ($("#vaso-preset-capacita")?.value || "").trim(),
    };
  };

  $("#btn-vaso-preset-save-as")?.addEventListener("click", async () => {
    const data = readVasoFormPayload();
    const currentNome = data.nome || activePreset?.nome || "Nuovo Vaso";
    const suggestedName = activePreset && currentNome.toLowerCase() === activePreset.nome.toLowerCase()
      ? `${currentNome} (Copia)`
      : currentNome;
    const newNomeRaw = window.prompt("Nome del nuovo preset vaso:", suggestedName);
    if (newNomeRaw === null) return;
    const newNome = newNomeRaw.trim();
    if (!newNome) {
      toast("Il nome del nuovo preset non può essere vuoto", 3500);
      return;
    }
    const selectedIds = Array.from(vasoSelectedPlantIds);
    try {
      const res = await api("/api/vasi-preset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, nome: newNome }),
      });
      const createdId = res?.preset?.id || "";
      if (createdId && selectedIds.length) {
        await api(`/api/vasi-preset/${encodeURIComponent(createdId)}/assign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ piante_ids: selectedIds }),
        });
      }
      await loadVasiPresets(true);
      await loadKazariAndPlants();
      vasoActivePresetId = createdId;
      toast(selectedIds.length
        ? `Nuovo preset vaso «${newNome}» salvato e assegnato a ${selectedIds.length} piante`
        : `Nuovo preset vaso «${newNome}» salvato`);
      await renderVasi();
    } catch (err) {
      toast("Errore creazione nuovo preset vaso: " + err.message, 5000);
    }
  });

  $("#btn-vaso-preset-delete-active")?.addEventListener("click", async () => {
    if (!activePreset) return;
    if (!window.confirm(`Vuoi eliminare il preset vaso "${activePreset.nome}"?`)) return;
    try {
      await api(`/api/vasi-preset/${encodeURIComponent(activePreset.id)}`, { method: "DELETE" });
      vasoActivePresetId = "";
      await loadVasiPresets(true);
      toast("Preset vaso eliminato");
      await renderVasi();
    } catch (err) {
      toast("Errore eliminazione preset vaso: " + err.message, 5000);
    }
  });

  $("#btn-vaso-preset-assign-only")?.addEventListener("click", async () => {
    if (!activePreset) return;
    const selectedIds = Array.from(vasoSelectedPlantIds);
    if (!selectedIds.length) {
      toast("Seleziona prima una o più piante nella lista qui sopra", 4000);
      return;
    }
    try {
      const res = await api(`/api/vasi-preset/${encodeURIComponent(activePreset.id)}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ piante_ids: selectedIds }),
      });
      await loadKazariAndPlants();
      toast(`Preset vaso «${activePreset.nome}» assegnato a ${res.assigned_count} ${res.assigned_count === 1 ? "pianta" : "piante"}`);
    } catch (err) {
      toast("Errore assegnazione vaso: " + err.message, 5000);
    }
  });

  $("#vaso-archive-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const data = readVasoFormPayload();
    if (!data.nome) {
      toast("Inserisci il nome del preset vaso", 3500);
      return;
    }
    const selectedIds = Array.from(vasoSelectedPlantIds);
    try {
      if (activePreset) {
        await api(`/api/vasi-preset/${encodeURIComponent(activePreset.id)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        if (selectedIds.length) {
          await api(`/api/vasi-preset/${encodeURIComponent(activePreset.id)}/assign`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ piante_ids: selectedIds }),
          });
        }
        toast(selectedIds.length
          ? `Preset vaso aggiornato e applicato a ${selectedIds.length} piante`
          : "Preset vaso aggiornato");
      } else {
        const res = await api("/api/vasi-preset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        const createdId = res?.preset?.id || "";
        if (createdId && selectedIds.length) {
          await api(`/api/vasi-preset/${encodeURIComponent(createdId)}/assign`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ piante_ids: selectedIds }),
          });
        }
        vasoActivePresetId = createdId;
        toast(selectedIds.length
          ? `Preset vaso salvato e assegnato a ${selectedIds.length} piante`
          : "Nuovo preset vaso salvato");
      }
      await loadVasiPresets(true);
      await loadKazariAndPlants();
      await renderVasi();
    } catch (err) {
      toast("Errore salvataggio preset vaso: " + err.message, 5000);
    }
  });
}

function syncNav(activeKey) {
  $("#nav-collezione")?.classList.toggle("active", activeKey === "collezione");
  $("#nav-calendario")?.classList.toggle("active", activeKey === "calendario");
  $("#nav-interventi")?.classList.toggle("active", activeKey === "interventi");
}

async function route() {
  const h = location.hash || "#/";
  const mPlant = h.match(/^#\/pianta\/([\w-]+)/);
  const isCal = h.startsWith("#/calendario");
  const isIntSub = h.startsWith("#/strumenti/substrati") || h.startsWith("#/interventi/substrati") || h.startsWith("#/substrati");
  const isIntVasi = h.startsWith("#/strumenti/vasi") || h.startsWith("#/interventi/vasi") || h.startsWith("#/vasi");
  const isInt = (h.startsWith("#/strumenti") || h.startsWith("#/interventi")) && !isIntSub && !isIntVasi;
  try {
    if (mPlant) {
      syncNav("collezione");
      await renderDetail(mPlant[1]);
    } else if (isCal) {
      syncNav("calendario");
      await renderCalendar();
    } else if (isIntSub) {
      globalIntSubTab = "substrati";
      syncNav("interventi");
      await renderSubstrati();
    } else if (isIntVasi) {
      globalIntSubTab = "vasi";
      syncNav("interventi");
      await renderVasi();
    } else if (isInt) {
      globalIntSubTab = "interventi";
      syncNav("interventi");
      await renderGlobalInterventi();
    } else {
      syncNav("collezione");
      await renderList();
    }
  } catch (e) {
    view.innerHTML = `<p class="empty">${esc(e.message)}</p>`;
  }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
$("#q").addEventListener("input", e => {
  query = e.target.value;
  if (location.hash.startsWith("#/strumenti/substrati") || location.hash.startsWith("#/interventi/substrati") || location.hash.startsWith("#/substrati")) {
    globalIntSubTab = "substrati";
    renderSubstrati();
  } else if (location.hash.startsWith("#/strumenti/vasi") || location.hash.startsWith("#/interventi/vasi") || location.hash.startsWith("#/vasi")) {
    globalIntSubTab = "vasi";
    renderVasi();
  } else if (location.hash.startsWith("#/strumenti") || location.hash.startsWith("#/interventi")) {
    if (globalIntSubTab === "substrati") renderSubstrati();
    else if (globalIntSubTab === "vasi") renderVasi();
    else renderGlobalInterventi();
  } else if (location.hash.startsWith("#/calendario") || location.hash.startsWith("#/pianta/")) {
    location.hash = "#/";
  } else {
    renderList();
  }
});

/* ---------- Gestione Modale Kazari (Crea / Rinomina / Seleziona Schede) ---------- */
const kzDlg = $("#kazari-dlg");
let editingKazariId = null;

function updateKazariSelectionHint() {
  const hint = $("#kz-empty-selection-hint");
  if (!hint) return;
  const checkedCount = $("#kz-plants-checklist")?.querySelectorAll('input[type="checkbox"]:checked').length || 0;
  hint.hidden = checkedCount > 0 || cache.length === 0;
}

function renderKazariModalChecklist(selectedIds) {
  const box = $("#kz-plants-checklist");
  if (!box) return;
  const selSet = new Set(selectedIds || []);
  if (!cache.length) {
    box.innerHTML = `<p class="hint" style="padding:8px">Nessuna scheda pianta disponibile in archivio.</p>`;
    updateKazariSelectionHint();
    return;
  }
  box.innerHTML = cache.map(p => {
    const checked = selSet.has(p.id) ? " checked" : "";
    return `<label class="kz-chk-item">
      <input type="checkbox" value="${esc(p.id)}"${checked}>
      <div class="kz-chk-info">
        <strong>${esc(p.titolo)}</strong>
        <small>${esc(p.sottotitolo || p.file || "")}</small>
      </div>
    </label>`;
  }).join("");
  box.querySelectorAll('input[type="checkbox"]').forEach(cb => {
    cb.addEventListener("change", updateKazariSelectionHint);
  });
  updateKazariSelectionHint();
}

function populateKazariModalForm(targetId) {
  editingKazariId = targetId || null;
  const errEl = $("#kz-err");
  if (errEl) errEl.hidden = true;

  const tabsBar = $("#kazari-dlg-tabs");
  if (tabsBar) {
    tabsBar.innerHTML = [
      ...kazariStore.kazari.map(k =>
        `<button type="button" class="kz-tab-btn${k.id === editingKazariId ? " is-active" : ""}" data-edit-kz="${esc(k.id)}">${esc(k.nome)}</button>`
      ),
      `<button type="button" class="kz-tab-btn${editingKazariId === null ? " is-active" : ""}" data-edit-kz="__new__">+ Nuovo Kazari</button>`,
    ].join("");
    tabsBar.querySelectorAll("[data-edit-kz]").forEach(btn => {
      btn.onclick = () => {
        const val = btn.dataset.editKz;
        populateKazariModalForm(val === "__new__" ? null : val);
      };
    });
  }

  const targetKz = editingKazariId
    ? kazariStore.kazari.find(k => k.id === editingKazariId)
    : null;

  const titleEl = $("#kazari-dlg-title");
  const nomeInp = $("#kz-nome");
  const obInp = $("#kz-obiettivo");
  const delBtn = $("#kz-delete-btn");
  const saveBtn = $("#kz-save-btn");

  if (targetKz) {
    if (titleEl) titleEl.textContent = `Modifica Kazari · ${targetKz.nome}`;
    if (nomeInp) nomeInp.value = targetKz.nome || "";
    if (obInp) obInp.value = targetKz.obiettivo || "";
    if (delBtn) delBtn.hidden = kazariStore.kazari.length <= 1;
    if (saveBtn) saveBtn.textContent = "Salva modifiche";
    renderKazariModalChecklist(targetKz.piante_ids || []);
  } else {
    if (titleEl) titleEl.textContent = "Nuovo Kazari";
    if (nomeInp) nomeInp.value = "";
    if (obInp) obInp.value = "";
    if (delBtn) delBtn.hidden = true;
    if (saveBtn) saveBtn.textContent = "Crea Kazari";
    renderKazariModalChecklist([]);
  }
}

async function openKazariModal(targetId = null) {
  if (!cache.length || !kazariStore.kazari.length) {
    try { await loadKazariAndPlants(); } catch {}
  }
  populateKazariModalForm(targetId);
  if (kzDlg && !kzDlg.open) kzDlg.showModal();
}

$("#kazari-dlg-close")?.addEventListener("click", () => kzDlg?.close());
$("#kazari-dlg-cancel")?.addEventListener("click", () => kzDlg?.close());
kzDlg?.addEventListener("click", e => { if (e.target === kzDlg) kzDlg.close(); });

$("#kz-select-all")?.addEventListener("click", () => {
  $("#kz-plants-checklist")?.querySelectorAll('input[type="checkbox"]').forEach(cb => (cb.checked = true));
  updateKazariSelectionHint();
});
$("#kz-select-none")?.addEventListener("click", () => {
  $("#kz-plants-checklist")?.querySelectorAll('input[type="checkbox"]').forEach(cb => (cb.checked = false));
  updateKazariSelectionHint();
});

$("#kz-delete-btn")?.addEventListener("click", async () => {
  if (!editingKazariId) return;
  try {
    kazariStore = await api(`/api/kazari/${encodeURIComponent(editingKazariId)}`, { method: "DELETE" });
    if (activeKazariFilter === editingKazariId) activeKazariFilter = "all";
    kzDlg?.close();
    toast("Kazari eliminato", 2800);
    await renderList();
  } catch (err) {
    const errEl = $("#kz-err");
    if (errEl) { errEl.textContent = err.message; errEl.hidden = false; }
  }
});

$("#kazari-form")?.addEventListener("submit", async e => {
  e.preventDefault();
  const nome = ($("#kz-nome")?.value || "").trim();
  const obiettivo = ($("#kz-obiettivo")?.value || "").trim();
  const errEl = $("#kz-err");
  if (!nome) {
    if (errEl) { errEl.textContent = "Inserisci il nome del Kazari."; errEl.hidden = false; }
    $("#kz-nome")?.focus();
    return;
  }
  const checkedIds = [...($("#kz-plants-checklist")?.querySelectorAll('input[type="checkbox"]:checked') || [])]
    .map(cb => cb.value);

  try {
    if (editingKazariId) {
      kazariStore = await api(`/api/kazari/${encodeURIComponent(editingKazariId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome, obiettivo, piante_ids: checkedIds }),
      });
      toast(`Kazari "${nome}" aggiornato`, 2800);
    } else {
      kazariStore = await api("/api/kazari", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome, obiettivo, piante_ids: checkedIds, set_active: true }),
      });
      if (kazariStore.active_id) activeKazariFilter = kazariStore.active_id;
      toast(`Kazari "${nome}" creato`, 2800);
    }
    kzDlg?.close();
    await renderList();
  } catch (err) {
    if (errEl) { errEl.textContent = err.message; errEl.hidden = false; }
  }
});

/* ---------- Procedura Guidata "Nuova Essenza" ---------- */

const dlg = $("#dlg");
let mode = "wizard";
let wizStep = 1;

function setWizardStep(step) {
  wizStep = Math.max(1, Math.min(3, step));
  document.querySelectorAll(".wiz-panel").forEach(p => {
    p.hidden = Number(p.dataset.wizStep) !== wizStep;
  });
  document.querySelectorAll(".wiz-step-pill").forEach(pill => {
    pill.classList.toggle("is-active", Number(pill.dataset.stepPill) === wizStep);
  });
  const prevBtn = $("#wiz-prev");
  const nextBtn = $("#wiz-next");
  const indEl = $("#wiz-step-indicator");
  const subEl = $("#wiz-step-sub");
  if (prevBtn) prevBtn.disabled = wizStep === 1;
  if (nextBtn) nextBtn.hidden = wizStep === 3;
  if (indEl) indEl.textContent = `Passo ${wizStep} / 3`;
  const stepTitles = {
    1: "Procedura guidata · Passo 1 di 3: Identità & Tassonomia Botanica",
    2: "Procedura guidata · Passo 2 di 3: Classe & Misurazioni Complete",
    3: "Procedura guidata · Passo 3 di 3: Substrato & Kazari",
  };
  if (subEl) subEl.textContent = stepTitles[wizStep] || "";
}

document.querySelectorAll(".wiz-step-pill").forEach(pill => {
  pill.onclick = () => setWizardStep(Number(pill.dataset.stepPill));
});
$("#wiz-prev")?.addEventListener("click", () => setWizardStep(wizStep - 1));
$("#wiz-next")?.addEventListener("click", () => {
  if (wizStep === 1 && !($("#w-titolo")?.value || "").trim()) {
    const el = $("#f-err");
    el.textContent = "Inserisci il nome o l'essenza della pianta prima di proseguire.";
    el.hidden = false;
    $("#w-titolo")?.focus();
    return;
  }
  const el = $("#f-err");
  if (el) el.hidden = true;
  setWizardStep(wizStep + 1);
});

async function runBotanicalLookup() {
  const q = ($("#w-titolo")?.value || "").trim();
  const statusEl = $("#botanica-lookup-status");
  if (!q) {
    if (statusEl) statusEl.textContent = "Inserisci prima il nome scientifico o comune della pianta.";
    $("#w-titolo")?.focus();
    return;
  }
  if (statusEl) statusEl.textContent = "Ricerca tassonomica in corso…";
  try {
    const res = await api(`/api/botanica?q=${encodeURIComponent(q)}`);
    if (res.specie && !$("#w-specie").value.trim()) $("#w-specie").value = res.specie;
    else if (res.specie && res.found) $("#w-specie").value = res.specie;
    if (res.nome_volgare) $("#w-nome-volgare").value = res.nome_volgare;
    if (res.divisione) $("#w-divisione").value = res.divisione;
    if (res.famiglia) $("#w-famiglia").value = res.famiglia;
    if (res.genere) $("#w-genere").value = res.genere;
    if (res.categoria) $("#w-cat-botanica").value = res.categoria;
    if (statusEl) {
      statusEl.textContent = res.found
        ? `Dati compilati da: ${res.source} (puoi modificarli liberamente)`
        : `Trovato solo il Genere (${res.genere || "—"}); completa manualmente gli altri campi.`;
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = "Ricerca non riuscita: " + err.message;
  }
}

$("#btn-botanica-lookup")?.addEventListener("click", runBotanicalLookup);


function parseCaliperMm(rawStr) {
  if (!rawStr) return null;
  const s = String(rawStr).replace(",", ".");
  const mMm = s.match(/(\d+(?:\.\d+)?)\s*mm\b/i);
  if (mMm) return parseFloat(mMm[1]);
  const mCm = s.match(/(\d+(?:\.\d+)?)\s*cm\b/i);
  if (mCm) return parseFloat(mCm[1]) * 10;
  const mNum = s.match(/\b(\d+(?:\.\d+)?)\b/);
  if (mNum) {
    const val = parseFloat(mNum[1]);
    return val <= 12 ? val * 10 : val;
  }
  return null;
}

function getGenusGrowthFactor(p) {
  const txt = `${p?.specie || ""} ${p?.titolo || ""} ${p?.categoria || ""}`.toLowerCase();
  if (/pinus|larix|picea|juniperus|taxus|cedrus|cryptomeria|conifer/.test(txt)) {
    return { annualMm: 2.6, baseYears: 2, label: "conifera" };
  }
  if (/quercus|fagus|carpinus|ulmus|zelkova|castanea|fraxinus/.test(txt)) {
    return { annualMm: 3.4, baseYears: 2, label: "latifoglia strutturale" };
  }
  if (/acer|prunus|malus|chaenomeles|punica|ficus|salix|morus/.test(txt)) {
    return { annualMm: 4.2, baseYears: 1, label: "latifoglia" };
  }
  return { annualMm: 3.3, baseYears: 2, label: "essenza" };
}

function computeEstimatedAgeText(opts = {}) {
  const { troncoRaw = "", specie = "", titolo = "", categoria = "", coltivazione = "" } = opts;
  const mm = parseCaliperMm(troncoRaw);
  const gf = getGenusGrowthFactor({ specie, titolo, categoria });
  let mult = 1.0;
  if (/piena\s*terra|campo|ricovero|serra|vaso\s*coltivazione/i.test(coltivazione)) {
    mult = 1.25;
  } else if (/vaso/i.test(coltivazione)) {
    mult = 0.85;
  }
  const effRate = Math.max(1.2, gf.annualMm * mult);
  if (mm && mm > 0) {
    const est = Math.max(1, Math.round(mm / effRate + gf.baseYears * 0.5));
    const low = Math.max(1, est - 1);
    const high = est + 1;
    return low === high ? `~${est} anni (stima da calibro ${Math.round(mm * 10) / 10} mm)` : `~${low}–${high} anni (stima da calibro ${Math.round(mm * 10) / 10} mm)`;
  }
  return `~${3 + gf.baseYears}–${6 + gf.baseYears} anni (stima iniziale ${gf.label})`;
}

function extractAgeInfoFromSection(secRilevazioni, p) {
  const cleanVal = (v) => {
    const sv = String(v || "").trim();
    if (!sv || /^(\[da definire\]|\[da rilevare\]|da definire|da rilevare|n\/d|nd|-|—)$/i.test(sv)) return "";
    return sv;
  };
  let etaCerta = "";
  let etaStimataSalvata = "";
  let troncoVal = "";

  const walk = (nodes) => {
    for (const n of (nodes || [])) {
      const kl = String(n.key || "").trim().toLowerCase();
      const v = cleanVal(n.value);
      if (v) {
        if (kl === "età certa" || kl === "eta certa") etaCerta = v;
        else if (kl === "età stimata" || kl === "eta stimata") etaStimataSalvata = v;
        else if (kl.startsWith("larghezza tronco") || kl.startsWith("calibro tronco")) troncoVal = v;
      }
      if (n.children?.length) walk(n.children);
    }
  };
  walk(secRilevazioni?.items || []);
  for (const s of (p?.sezioni || [])) walk(s.items || []);

  if (etaCerta) {
    return { mode: "certa", label: "Età Certa", value: etaCerta, rawCerta: etaCerta };
  }
  const computed = etaStimataSalvata || computeEstimatedAgeText({
    troncoRaw: troncoVal,
    specie: p?.specie || "",
    titolo: p?.titolo || "",
    categoria: p?.categoria || "",
  });
  return { mode: "stimata", label: "Età Stimata", value: computed, rawCerta: "" };
}

function buildWizardMarkdown() {
  const titolo = ($("#w-titolo")?.value || "").trim() || "Nuova Essenza";
  const specie = ($("#w-specie")?.value || "").trim() || titolo;
  const nomeVolgare = ($("#w-nome-volgare")?.value || "").trim();
  const divisione = ($("#w-divisione")?.value || "").trim();
  const famiglia = ($("#w-famiglia")?.value || "").trim();
  const genere = ($("#w-genere")?.value || "").trim();
  const catBotanica = ($("#w-cat-botanica")?.value || "").trim();
  const stile = ($("#w-stile")?.value || "").trim() || "[Da definire]";
  const provenienza = ($("#w-provenienza")?.value || "").trim();

  const classe = ($("#w-classe")?.value || "").trim() || "[Da definire]";
  const dataRil = ($("#w-data-ril")?.value || "").trim() || getTodayIsoDate();
  const altezzaTot = ($("#w-altezza")?.value || "").trim() || "[Da rilevare]";
  const altezzaTronco = ($("#w-altezza-tronco")?.value || "").trim() || "[Da rilevare]";
  const ingombro = ($("#w-ingombro")?.value || "").trim() || "[Da rilevare]";
  const tronco = ($("#w-tronco")?.value || "").trim() || "[Da rilevare]";
  const note = ($("#w-note")?.value || "").trim().replace(/\s*\n+\s*/g, " ") || "[Da rilevare]";

  const etaCertaInput = ($("#w-eta-certa")?.value || "").trim();
  const gruppoSel = ($("#w-gruppo")?.value || "").trim();
  const stileDesc = ($("#w-stile-desc")?.value || "").trim().replace(/\s*\n+\s*/g, " ");
  const coltivazione = ($("#w-coltivazione")?.value || "In Vaso").trim();
  const ageLine = etaCertaInput
    ? `  - **Età Certa:** ${etaCertaInput}`
    : `  - **Età Stimata:** ${computeEstimatedAgeText({ troncoRaw: tronco, specie, titolo, categoria: classe, coltivazione })}`;
  const today = getTodayIsoDate();

  const taxLines = [
    ...(catBotanica ? [`- **Categoria:** ${catBotanica}`] : []),
    `- **Specie:** ${specie}`,
    ...(nomeVolgare ? [`- **Nome Volgare / Soprannomi:** ${nomeVolgare}`] : []),
    ...(divisione ? [`- **Divisione:** ${divisione}`] : []),
    ...(famiglia ? [`- **Famiglia:** ${famiglia}`] : []),
    ...(genere ? [`- **Genere:** ${genere}`] : []),
    `- **Obiettivo di Stile:** ${stile}`,
    ...(provenienza ? [`- **Provenienza:** ${provenienza}`] : []),
    ...(gruppoSel ? [`- **Gruppo Botanico:** ${gruppoSel}`] : []),
  ];

  return [
    `# ${[titolo, [stile, classe].filter(x => x !== "[Da definire]").join(" / ")].filter(Boolean).join(" — ")}`,
    "",
    "## 1. Tassonomia",
    ...taxLines,
    "",
    "## 2. Rilevazioni & Target Dimensionale",
    "- **Target:**",
    `  - **Taglia:** ${classe}`,
    `  - **Classe:** ${classe}`,
    "- **Rilevazioni Attuali:**",
    `  - **Data Rilevazione:** ${dataRil}`,
    `  - **Altezza Totale:** ${altezzaTot}`,
    `  - **Altezza Tronco:** ${altezzaTronco}`,
    `  - **Ingombro Orizzontale:** ${ingombro}`,
    `  - **Larghezza Tronco (Calibro):** ${tronco}`,
    ageLine,
    `  - **Note Anatomiche:** ${note}`,
    "",
    "## 3. Stile",
    `- **Stile Scelto:** ${stile}`,
    ...(stileDesc ? [`- **Descrizione Stile:** ${stileDesc}`] : []),
    "",
    "## 4. Substrato",
    "- **Miscela:** [Da definire]",
    "",
    "## 5. Coltivazione",
    `- **Modalità Coltivazione:** ${coltivazione}`,
    "",
    "## 6. Interventi",
    "",
  ].join("\n");
}

// ---- Procedura guidata: preset di substrato e vaso ----
let wizPresets = { substrati: [], vasi: [] };

function wizSubRowHtml(nome = "", pct = "") {
  return `<div class="wiz-sub-row">
    <input type="text" class="w-sub-c-nome" placeholder="Componente (es. Akadama)" value="${esc(nome)}">
    <input type="number" class="w-sub-c-pct" min="0" max="100" step="1" placeholder="%" value="${esc(String(pct))}">
    <button type="button" class="tool w-sub-c-del" title="Rimuovi">×</button>
  </div>`;
}

function wizSubNewTotal() {
  const tot = [...document.querySelectorAll("#w-sub-new-rows .w-sub-c-pct")].reduce((a, i) => a + (parseFloat(i.value) || 0), 0);
  const el = $("#w-sub-new-tot");
  if (el) el.textContent = `Totale ${fmtNum(tot, 1)}%${Math.abs(tot - 100) > 0.05 ? " (consigliato 100%)" : " ✓"}`;
}

function wizSubRefresh() {
  const sel = $("#w-sub-preset");
  const nuovo = sel.value === "__new__";
  $("#w-sub-new").hidden = !nuovo;
  const pr = wizPresets.substrati.find(x => x.id === sel.value);
  $("#w-sub-preview").innerHTML = pr
    ? `<ul class="wiz-sub-list">${pr.componenti.map(c => `<li><span>${esc(c.name)}</span><b>${esc(String(c.pct).replace(".", ","))}%</b></li>`).join("")}</ul>${pr.note ? `<small class="hint">${esc(pr.note)}</small>` : ""}`
    : "";
}

function wizVasoRefresh() {
  const inVaso = ($("#w-coltivazione")?.value || "In Vaso") === "In Vaso";
  $("#w-vaso-fld").hidden = !inVaso;
  const pr = wizPresets.vasi.find(x => x.id === $("#w-vaso-preset").value);
  $("#w-vaso-info").textContent = pr ? [pr.tipologia, pr.materiale, pr.forma, pr.capacita ? `capacità ${pr.capacita}` : ""].filter(Boolean).join(" · ") : "";
}

async function loadWizardPresets() {
  try {
    const [sub, vasi] = await Promise.all([api("/api/substrati"), api("/api/vasi-preset")]);
    wizPresets = { substrati: sub.presets || [], vasi: vasi.presets || [] };
  } catch (e) {
    wizPresets = { substrati: [], vasi: [] };
  }
  $("#w-sub-preset").innerHTML =
    `<option value="">— Nessuno / lo definisco più tardi —</option>` +
    wizPresets.substrati.map(x => `<option value="${esc(x.id)}">${esc(x.nome)}</option>`).join("") +
    `<option value="__new__">＋ Crea un nuovo preset…</option>`;
  $("#w-vaso-preset").innerHTML =
    `<option value="">— Nessuno / lo definisco più tardi —</option>` +
    wizPresets.vasi.map(x => `<option value="${esc(x.id)}">${esc(x.nome)}${x.capacita ? ` (${esc(x.capacita)})` : ""}</option>`).join("");
  $("#w-sub-new-rows").innerHTML = wizSubRowHtml("", "") + wizSubRowHtml("", "") + wizSubRowHtml("", "");
  $("#w-sub-new-nome").value = "";
  $("#w-sub-new-note").value = "";
  wizSubNewTotal();
  wizSubRefresh();
  wizVasoRefresh();
}

$("#w-sub-preset")?.addEventListener("change", wizSubRefresh);
$("#w-vaso-preset")?.addEventListener("change", wizVasoRefresh);
$("#w-coltivazione")?.addEventListener("change", wizVasoRefresh);
$("#w-sub-new-add")?.addEventListener("click", () => {
  $("#w-sub-new-rows").insertAdjacentHTML("beforeend", wizSubRowHtml("", ""));
});
$("#w-sub-new-rows")?.addEventListener("input", wizSubNewTotal);
$("#w-sub-new-rows")?.addEventListener("click", e => {
  const b = e.target.closest(".w-sub-c-del");
  if (b) { b.closest(".wiz-sub-row").remove(); wizSubNewTotal(); }
});

async function openDialog() {
  $("#form").reset();
  setMode("wizard");
  setWizardStep(1);
  await loadWizardPresets();
  if ($("#w-data-ril")) $("#w-data-ril").value = getTodayIsoDate();
  if ($("#botanica-lookup-status")) $("#botanica-lookup-status").textContent = "";
  $("#f-err").hidden = true;
  if (!kazariStore.kazari.length) {
    try { kazariStore = await api("/api/kazari"); } catch {}
  }
  const kzSel = $("#f-kazari");
  if (kzSel) {
    const defaultId = activeKazariFilter !== "all" ? activeKazariFilter : (kazariStore.active_id || kazariStore.kazari[0]?.id || "");
    kzSel.innerHTML = [
      ...kazariStore.kazari.map(k =>
        `<option value="${esc(k.id)}"${k.id === defaultId ? " selected" : ""}>${esc(k.nome)}</option>`
      ),
      `<option value="__none__">— Nessun Kazari (solo archivio generale) —</option>`,
    ].join("");
  }
  dlg.showModal();
}

function setMode(m) {
  mode = m;
  document.querySelectorAll(".seg button").forEach(b => b.classList.toggle("on", b.dataset.mode === m));
  $("#mode-wizard").hidden = m !== "wizard";
  $("#mode-file").hidden = m !== "file";
  $("#mode-testo").hidden = m !== "testo";
  const subBtn = $("#wiz-submit-btn");
  if (subBtn) {
    subBtn.textContent = m === "wizard" ? "Genera e salva .md" : "Salva scheda";
  }
}

document.querySelectorAll(".seg button").forEach(b => b.onclick = () => setMode(b.dataset.mode));
$("#dlg-close").onclick = $("#dlg-cancel").onclick = () => dlg.close();
$("#f-file").onchange = e => {
  const f = e.target.files[0];
  if (f && !$("#f-nome").value) $("#f-nome").value = f.name.replace(/\.md$/i, "");
};

$("#form")?.addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") {
    const inWizard = Boolean(e.target.closest("#mode-wizard"));
    if (inWizard) {
      e.preventDefault();
      if (e.target.id === "w-titolo" || e.target.id === "w-specie") {
        $("#btn-botanica-lookup")?.click();
      }
    }
  }
});

$("#form").onsubmit = async e => {
  e.preventDefault();
  const submitter = e.submitter;
  if (mode === "wizard" && submitter && submitter.id !== "wiz-submit-btn") {
    return;
  }
  const fd = new FormData();
  if (mode === "wizard") {
    const titolo = ($("#w-titolo")?.value || "").trim();
    if (!titolo) {
      const el = $("#f-err");
      el.textContent = "Inserisci almeno il nome o l'essenza della pianta.";
      el.hidden = false;
      setWizardStep(1);
      $("#w-titolo")?.focus();
      return;
    }
    fd.append("testo", buildWizardMarkdown());
    if (!$("#f-nome").value.trim()) {
      const yearNow = new Date().getFullYear();
      const cl = ($("#w-classe")?.value || "").replace(/[^a-zA-Z0-9]+/g, "_");
      const st = ($("#w-stile")?.value || "").replace(/[^a-zA-Z0-9]+/g, "_");
      const es = titolo.normalize("NFKD").replace(/[^\x00-\x7F]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
      fd.append("nome_file", [yearNow, cl, st, es || "Essenza"].filter(Boolean).join("_"));
    }
  } else if (mode === "file") {
    const f = $("#f-file").files[0];
    if (f) fd.append("file", f);
  } else {
    fd.append("testo", $("#f-testo").value);
  }

  const rawNome = $("#f-nome").value.trim();
  if (rawNome) {
    const cleanNome = rawNome.replace(/\.md$/i, "").replace(/[\s\-|']+/g, "_").replace(/\u2019/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "");
    fd.append("nome_file", cleanNome);
  }
  const foto = [...$("#f-foto").files];
  foto.forEach(f => fd.append("foto", f));
  if (foto.length) fd.append("modificati", JSON.stringify(foto.map(f => f.lastModified)));
  fd.append("sovrascrivi", $("#f-over").checked);
  const chosenKzId = $("#f-kazari")?.value;
  if (chosenKzId && chosenKzId !== "__none__") {
    fd.append("kazari_id", chosenKzId);
  }
  try {
    if (mode === "wizard") {
      let subId = $("#w-sub-preset")?.value || "";
      if (subId === "__new__") {
        const nome = ($("#w-sub-new-nome")?.value || "").trim();
        const componenti = [...document.querySelectorAll("#w-sub-new-rows .w-sub-row, #w-sub-new-rows .wiz-sub-row")].map(r => ({
          name: r.querySelector(".w-sub-c-nome").value.trim(),
          pct: parseFloat(r.querySelector(".w-sub-c-pct").value) || 0,
        })).filter(c => c.name && c.pct > 0);
        if (!nome || !componenti.length) {
          setWizardStep(3);
          throw new Error("Nuovo preset di substrato: inserisci un nome e almeno un componente con percentuale.");
        }
        const created = await api("/api/substrati", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nome, note: ($("#w-sub-new-note")?.value || "").trim(), componenti }),
        });
        subId = created.preset.id;
      }
      if (subId) fd.append("substrato_id", subId);
      const vasoId = ($("#w-coltivazione")?.value || "In Vaso") === "In Vaso" ? ($("#w-vaso-preset")?.value || "") : "";
      if (vasoId) fd.append("vaso_id", vasoId);
    }
    const r = await api("/api/piante", { method: "POST", body: fd });
    if (chosenKzId && chosenKzId !== "__none__") {
      try {
        const kStore = await api("/api/kazari");
        const targetKz = (kStore.kazari || []).find(k => k.id === chosenKzId);
        if (targetKz) {
          const nextIds = [...new Set([...(targetKz.piante_ids || []), r.id])];
          kazariStore = await api(`/api/kazari/${chosenKzId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ piante_ids: nextIds, set_active: true }),
          });
          activeKazariFilter = chosenKzId;
        }
      } catch (kzErr) {
        console.warn("Sincronizzazione Kazari fallback:", kzErr);
      }
    }
    calCache = null;
    dlg.close();
    if (r.foto?.errori?.length) toast(`Scheda salvata. Foto non valide: ${r.foto.errori.join("; ")}`, 9000);
    location.hash = `#/pianta/${r.id}`;
  } catch (err) {
    const el = $("#f-err"); el.textContent = err.message; el.hidden = false;
  }
};

route();


// Righe interventi comprimibili: la descrizione compare solo da espansa
function toggleIntRow(head) {
  const row = head.closest(".int-collapsible");
  const desc = row && row.querySelector(":scope > .int-desc, :scope > .act-item-main > .int-desc, :scope > .int-desc-row");
  if (!desc) return;
  const open = desc.hidden;
  desc.hidden = !open;
  row.classList.toggle("is-open", open);
  head.setAttribute("aria-expanded", String(open));
}
document.addEventListener("click", e => {
  const head = e.target.closest("[data-int-toggle]");
  if (!head || e.target.closest("a, button")) return;
  toggleIntRow(head);
});
document.addEventListener("keydown", e => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-int-toggle]")) {
    e.preventDefault();
    toggleIntRow(e.target);
  }
});
