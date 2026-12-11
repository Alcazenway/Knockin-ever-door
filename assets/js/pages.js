function getJobsExperienceFilterValues() {
  return Array.from(document.querySelectorAll(".exp-pill.active"))
    .map(btn => btn.dataset.value)
    .filter(Boolean);
}

// ============================================================
// PAGES.JS — Rendu de chaque page de l'application
// ============================================================

// ── Helpers UI ────────────────────────────────────────────────


function formatDate(dateStr) {
  if (!dateStr) return "—";
  return new Date(dateStr).toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
}


function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}


function showToast(message, type = "success") {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.className = `toast toast-${type} show`;
  setTimeout(() => toast.classList.remove("show"), type === "warning" ? 6000 : 3500);
}

// ── Système UNDO — historique persistant (10 dernières actions) ──
const _undoHistory = [];
const UNDO_MAX = 10;


// ===== FLOW : NOUVELLE DÉMARCHE (entonnoir 4 étapes) =====


// ── Entretien : helpers partagés (mode + notes) ──────────────────────────────


// ===== FLOW : AJOUTER UNE INTERACTION (sur une piste existante) =====


// ── Helpers de rendu pipeline ──────────────────────────────


// ── Helpers entretien (utilisés dashboard + briefing) ────────


// ── PAGE : DASHBOARD ─────────────────────────────────────────


const _INLINE_NOTE_PH = {
  call:      "Ce qui a été dit, nom de l'interlocuteur, suite prévue…",
  email:     "Objet du message, contenu principal, suite attendue…",
  followup:  "Comment vous avez relancé, réponse obtenue…",
  interview: "Comment ça s'est passé, points abordés, impression générale…",
  default:   "Notes libres sur cette interaction…",
};


// ── Badges "Prochaine action" et "Dernier fait" — format unifié ──────────────


// ===== FLOW : RÉPONSE REÇUE (standardisé 4 étapes) =====


// ── Nouveau modèle : appointments & tasks ─────────────────────


// ── CRM Flow — Arbres décisionnels ───────────────────────────

// Labels des groupes UX pour les outcomes prospection
var PROSPECTION_OUTCOME_GROUPS = {
  no_contact:    'Pas de contact',
  contact_made:  'Contact \u00e9tabli',
  waiting:       'Attente / plus tard',
  next_step:     'Suite \u00e0 donner',
  closed:        'Ferm\u00e9',
};


// ── CRM Flow Prospection ─────────────────────────────────────


// ── Briefing entretien ────────────────────────────────────────


// ── PAGE : CRITÈRES ───────────────────────────────────────────


//// ── Autocomplétion métiers (source : job_taxonomy_fr_pro_pack) ────────────────



let _metierHighlight = -1;


// ── PAGE : OFFRES TROUVÉES ────────────────────────────────────


// ══════════════════════════════════════════════════════════════
// INGESTION MULTI-SOURCES v1.1.0 — Adaptateur France Travail
// Scanne les offres FT et les stocke dans job_offers (nouveau modèle),
// AVANT toute décision. Dédoublonnage par source_offer_id.
// ══════════════════════════════════════════════════════════════

// Transforme une offre FT (mapping Edge Function) en ligne job_offers
function _mapFTOfferToRow(userId, job) {
  return {
    user_id:         userId,
    source:          "france_travail",
    source_offer_id: String(job.external_id || ""),
    title:           job.title || "Offre sans titre",
    company_name:    job.company || null,
    location:        job.location || null,
    // Note : commune_code (INSEE) non inséré pour l'instant — le filtrage se fait par
    // NOM de commune (présent dans `location`). Activable plus tard si la colonne existe
    // et que l'Edge Function renvoie `commune`.
    lat:             job.latitude  ?? null,
    lng:             job.longitude ?? null,
    contract_type:   job.contract_type || null,
    working_hours:   job.working_hours || null,
    salary:          job.salary || null,
    experience:      job.experience || null,
    url:             job.url || null,
    description:     job.description || null,
    published_at:    job.published_at || null,
    status:          "new",
    raw:             job,
  };
}

// Distance max (km) entre une offre et le centre d'une commune retenue pour
// la considérer "dans" cette commune (FT géolocalise au centroïde communal).
const COMMUNE_MATCH_KM = 6;

// Normalise un nom de commune pour comparaison (minuscule, sans accents/espaces/tirets,
// St→Saint pour gérer les abréviations).
function _normCommune(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\bste\b/g, "sainte").replace(/\bst\b/g, "saint")
    .replace(/[^a-z0-9]/g, "");
}

// Normalise le lieu Adzuna au format France Travail "NN - Commune".
// Les coordonnées Adzuna étant imprécises, on s'appuie sur le NOM de commune
// fourni par Adzuna ("Frontignan, Montpellier" → "Frontignan") et on récupère
// le n° de département par géocodage du nom (les coords servent uniquement à
// lever l'ambiguïté entre communes homonymes de départements différents).
async function _adzunaLocationLabel(displayName, lat, lng) {
  const name = _communeNameFromLocation(displayName);
  if (!name) return null;
  try {
    const r = await fetch(`https://geo.api.gouv.fr/communes?nom=${encodeURIComponent(name)}&fields=nom,codeDepartement,centre&boost=population&limit=5`);
    const d = await r.json();
    if (!d.length) return null;
    let best = d[0];
    if (lat != null && lng != null && d.length > 1) {
      let bd = Infinity;
      for (const c of d) {
        const co = c.centre?.coordinates;
        if (!co) continue;
        const dist = haversineKm(lat, lng, co[1], co[0]);
        if (dist < bd) { bd = dist; best = c; }
      }
    }
    return `${best.codeDepartement} - ${best.nom}`;
  } catch (_) {}
  return null;
}

// Retire les accents d'un nom (garde espaces/tirets). L'Edge Function France
// Travail ne résout pas correctement les communes accentuées (Mèze, Fabrègues…).
function _stripAccents(s) {
  return (s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Extrait le nom de commune d'un libellé de lieu, multi-formats :
//  • France Travail : "34 - Balaruc-le-Vieux"          → "Balaruc-le-Vieux"
//  • Adzuna         : "Saint-Jean-de-Védas, Hérault"   → "Saint-Jean-de-Védas"
function _communeNameFromLocation(loc) {
  loc = (loc || "").trim();
  const m = loc.match(/^\s*\d{2,3}\s*-\s*(.+)$/);
  if (m) return m[1].trim();
  if (loc.includes(",")) return loc.split(",")[0].trim();
  return loc;
}

// Filtre anti-bruit source-agnostique (réutilisable par toute source).
// Renvoie true si l'offre passe le filtre. row = ligne job_offers mappée.
// opts : { excluded:[mots], communes:[{lat,lng}], cityCenter:{lat,lng}, radius }
function _offerPassesFilter(row, f = {}) {
  // 1. Mots exclus (sur titre + entreprise + description)
  if (f.excluded && f.excluded.length) {
    const text = `${row.title || ""} ${row.company_name || ""} ${row.description || ""}`.toLowerCase();
    if (f.excluded.some(w => w && text.includes(w))) return false;
  }
  // 2. Zone géographique — sélection de communes (par code INSEE OU par nom)
  const hasCommuneFilter = (f.communeCodes && f.communeCodes.size) || (f.communeNames && f.communeNames.size);
  if (hasCommuneFilter) {
    // 2a. Code INSEE exact si disponible (le plus fiable)
    if (row.commune_code && f.communeCodes && f.communeCodes.has(String(row.commune_code))) return true;
    // 2b. Sinon match par nom de commune extrait du libellé ("34 - Balaruc-le-Vieux")
    if (f.communeNames && f.communeNames.size) {
      const nm = _normCommune(_communeNameFromLocation(row.location));
      if (nm && f.communeNames.has(nm)) return true;
    }
    return false; // hors zone
  } else if (f.cityCenter && f.radius && row.lat != null && row.lng != null) {
    // 2bis. Sinon, rayon simple autour d'un centre
    if (haversineKm(f.cityCenter.lat, f.cityCenter.lng, row.lat, row.lng) > f.radius) return false;
  }
  return true;
}

// Ingestion FT → job_offers. criteria : { job_title, location, radius, contract_type, keywords }
// opts.maxPages : nombre de pages de 50 à scanner (défaut 1)
// opts.excludeKeywords : chaîne "mot1,mot2" — filtre dur anti-bruit
// opts.cityCenter / opts.radius : filtre rayon réel (haversine)
// Renvoie { scanned, inserted, duplicates, filtered }
async function ingestFranceTravailOffers(userId, criteria, opts = {}) {
  const maxPages = Math.max(1, opts.maxPages || 1);
  const existingIds = await getJobOfferSourceIds(userId, "france_travail");
  const filterCfg = {
    excluded:     (opts.excludeKeywords || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
    communes:     opts.communes || null,
    communeCodes: opts.communes ? new Set(opts.communes.map(c => String(c.code))) : null,
    communeNames: opts.communes ? new Set(opts.communes.map(c => _normCommune(c.nom))) : null,
    cityCenter:   opts.cityCenter || null,
    radius:       opts.radius || null,
  };

  let scanned = 0;
  let duplicates = 0;
  let filtered = 0;
  const seenThisRun = new Set();
  const toInsert = [];

  // Lieux à interroger : soit une liste (1 requête par commune), soit le lieu unique.
  const locations = (opts.searchLocations && opts.searchLocations.length)
    ? opts.searchLocations
    : [criteria.location];
  const searchRadius = opts.searchRadius != null ? opts.searchRadius : criteria.radius;

  for (const loc of locations) {
    // Chaque commune est isolée : une erreur réseau sur l'une n'interrompt pas les autres
    try {
      for (let page = 0; page < maxPages; page++) {
        const { jobs, hasMore } = await searchFranceTravailJobs({ ...criteria, location: loc, radius: searchRadius }, page * 50);
        scanned += jobs.length;

        for (const job of jobs) {
          const sid = String(job.external_id || "");
          if (!sid || existingIds.has(sid) || seenThisRun.has(sid)) { duplicates++; continue; }
          const row = _mapFTOfferToRow(userId, job);
          if (!_offerPassesFilter(row, filterCfg)) { filtered++; continue; }
          seenThisRun.add(sid);
          toInsert.push(row);
        }

        if (!hasMore) break;   // pagination complète : on s'arrête quand FT n'a plus rien
      }
    } catch (e) {
      console.warn(`[FT] échec commune "${loc}" :`, e.message || e);
    }
  }

  const inserted = await insertJobOffers(toInsert);
  return { scanned, inserted: inserted.length, duplicates, filtered };
}

// Transforme une offre Adzuna en ligne job_offers
function _mapAdzunaOfferToRow(userId, job) {
  return {
    user_id:         userId,
    source:          "adzuna",
    source_offer_id: String(job.external_id || ""),
    title:           job.title || "Offre sans titre",
    company_name:    job.company || null,
    location:        job.location || null,
    lat:             job.latitude  ?? null,
    lng:             job.longitude ?? null,
    contract_type:   job.contract_type || null,
    salary:          job.salary || null,
    url:             job.url || null,
    description:     job.description || null,
    published_at:    job.published_at || null,
    status:          "new",
    raw:             job,
  };
}

// Ingestion Adzuna → job_offers (même moule que FT, mêmes filtres).
async function ingestAdzunaOffers(userId, criteria, opts = {}) {
  const maxPages = Math.max(1, opts.maxPages || 1);
  const existingIds = await getJobOfferSourceIds(userId, "adzuna");
  const filterCfg = {
    excluded:     (opts.excludeKeywords || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean),
    communes:     opts.communes || null,
    communeCodes: opts.communes ? new Set(opts.communes.map(c => String(c.code))) : null,
    communeNames: opts.communes ? new Set(opts.communes.map(c => _normCommune(c.nom))) : null,
    cityCenter:   opts.cityCenter || null,
    radius:       opts.radius || null,
  };

  let scanned = 0, duplicates = 0, filtered = 0;
  const seenThisRun = new Set();
  const toInsert = [];

  const locations = (opts.searchLocations && opts.searchLocations.length)
    ? opts.searchLocations
    : [criteria.location];
  const searchRadius = opts.searchRadius != null ? opts.searchRadius : criteria.radius;

  for (const loc of locations) {
    try {
      for (let page = 0; page < maxPages; page++) {
        const { jobs, hasMore } = await searchAdzunaJobs({ ...criteria, location: loc, radius: searchRadius }, page * 50);
        scanned += jobs.length;
        for (const job of jobs) {
          const sid = String(job.external_id || "");
          if (!sid || existingIds.has(sid) || seenThisRun.has(sid)) { duplicates++; continue; }
          const row = _mapAdzunaOfferToRow(userId, job);
          if (!_offerPassesFilter(row, filterCfg)) { filtered++; continue; }
          seenThisRun.add(sid);
          toInsert.push(row);
        }
        if (!hasMore) break;
      }
    } catch (e) {
      console.warn(`[Adzuna] échec "${loc}" :`, e.message || e);
    }
  }

  // Normalise le lieu au format France Travail ("34 - Frontignan") à partir du
  // NOM de commune Adzuna (les coords seules sont imprécises).
  await Promise.all(toInsert.map(async (row) => {
    const loc = await _adzunaLocationLabel(row.location, row.lat, row.lng);
    if (loc) row.location = loc;
  }));

  const inserted = await insertJobOffers(toInsert);
  return { scanned, inserted: inserted.length, duplicates, filtered };
}


// ── PAGE : OFFRES (nouveau modèle — ingestion multi-sources) ──

// Affiche un panneau animé dans #off-list pendant un scan long.
function _offScanShow(icon, title, sub) {
  const el = document.getElementById("off-list");
  if (!el) return;
  el.innerHTML = `
    <div class="off-scan-panel">
      <div class="oscan-icon">${icon}</div>
      <div class="oscan-title">${title}</div>
      <div class="oscan-sub">${sub}</div>
      <div class="off-scan-bar-wrap"><div class="off-scan-bar" id="off-scan-bar-fill"></div></div>
      <div class="off-scan-pct" id="off-scan-pct">0 %</div>
      <ul class="off-scan-steps" id="off-scan-steps"></ul>
    </div>`;
}

// Ajoute une ligne d'étape au panneau de scan. Retourne l'élément <li>.
function _offScanStep(icon, text, cls = "oscan-active") {
  const ul = document.getElementById("off-scan-steps");
  if (!ul) return null;
  const li = document.createElement("li");
  li.className = cls;
  li.innerHTML = `<span class="oscan-ico">${icon}</span><span>${text}</span>`;
  ul.appendChild(li);
  return li;
}

// Extrait la durée en mois d'une offre.
// Retourne : Infinity (CDI/permanent), nombre de mois (CDD/MIS/…), null (inconnu → ne pas écarter).
function _parseOfferDurationMonths(o) {
  const ct = (o.contract_type || "").toUpperCase();
  if (/\bCDI\b/.test(ct)) return Infinity;

  // 1. working_hours = dureeTravailLibelleConverti côté FT ("1 Mois", "6 Mois"…)
  const wh = (o.working_hours || (o.raw && o.raw.working_hours) || "").trim();
  if (wh) {
    const m = wh.match(/^(\d+(?:[.,]\d+)?)\s*[Mm]ois/i);
    if (m) return parseFloat(m[1].replace(",", "."));
  }

  // 2. salary, en retirant "sur X mois" (période de paie, pas durée de contrat)
  const sal = (o.salary || (o.raw && o.raw.salary) || "")
    .replace(/sur\s+\d+[.,]?\d*\s*mois/gi, "");
  const m2 = sal.match(/(\d+(?:[.,]\d+)?)\s*[Mm]ois/i);
  if (m2) return parseFloat(m2[1].replace(",", "."));

  // 3. Scan défensif : contract_type + tous les champs string de raw
  //    Cherche "X Mois" n'importe où dans la valeur, en ignorant "sur X mois" (période de paie)
  const candidates = [
    o.contract_type,
    ...(o.raw && typeof o.raw === "object" ? Object.values(o.raw) : []),
  ];
  for (const val of candidates) {
    if (typeof val !== "string") continue;
    const clean = val.replace(/sur\s+\d+[.,]?\d*\s*mois/gi, "");
    const m3 = clean.match(/\b(\d+(?:[.,]\d+)?)\s*[Mm]ois\b/i);
    if (m3) return parseFloat(m3[1].replace(",", "."));
  }

  return null;
}

// Sélectionne une durée minimale dans le formulaire de filtre.
function _sfDurSelect(v) {
  document.getElementById("sf-min-duration").value = v;
  document.querySelectorAll(".sf-dur-opt").forEach(b => {
    const active = parseInt(b.dataset.val) === v;
    b.classList.toggle("btn-primary",   active);
    b.classList.toggle("btn-secondary", !active);
  });
}

// Met à jour la barre de progression (0–100).
function _offScanProgress(pct) {
  const bar = document.getElementById("off-scan-bar-fill");
  const lbl = document.getElementById("off-scan-pct");
  if (bar) bar.style.width = pct + "%";
  if (lbl) lbl.textContent = Math.round(pct) + " %";
}

// Met à jour une ligne existante du panneau de scan.
function _offScanStepDone(li, icon, text, cls = "oscan-done") {
  if (!li) return;
  li.className = cls;
  li.innerHTML = `<span class="oscan-ico">${icon}</span><span>${text}</span>`;
}

// Active/désactive un bouton de la barre de scan.
function _offBtnBusy(id, busy, label) {
  const btn = document.getElementById(id);
  if (!btn) return;
  btn.disabled = busy;
  if (label) btn.textContent = label;
  btn.style.opacity = busy ? "0.6" : "";
  btn.style.cursor  = busy ? "not-allowed" : "";
}

async function renderOffres(userId) {
  const main = document.getElementById("main-content");

  // Le scan est entièrement piloté par le profil de filtres (bouton ⚙️ Filtres)
  let filter = null;
  try { filter = await getSearchFilter(userId); } catch (_) {}
  window._offFilterCfg = filter;

  const nbCommunes  = (filter && filter.communes || []).filter(c => c.selected !== false).length;
  const query       = (filter && filter.keywords_include) || "";
  const contracts   = (filter && filter.contract_types) || [];
  const hasProfile  = !!(filter && (nbCommunes || filter.location));

  // Résumé du profil sur une ligne (pastilles claires sur fond bleu)
  const pill = (txt) => `<span style="display:inline-flex;align-items:center;background:rgba(255,255,255,0.18);padding:0.2rem 0.55rem;border-radius:999px;font-size:0.8rem;font-weight:500;white-space:nowrap">${txt}</span>`;
  const summaryPills = [
    nbCommunes ? pill(`📍 ${nbCommunes} commune${nbCommunes > 1 ? "s" : ""}`)
      : (filter && filter.location ? pill(`📍 ${escapeHtml(filter.location)} · ${filter.radius_km || 30} km`) : pill("📍 zone non définie")),
    pill(query ? `🔎 ${escapeHtml(query)}` : "🔎 tous métiers"),
    pill(contracts.length ? `📄 ${contracts.join(" · ")}` : "📄 tous contrats"),
    (filter && filter.keywords_exclude) ? pill(`🔇 ${escapeHtml(filter.keywords_exclude)}`) : "",
  ].filter(Boolean).join("");

  window._offSelected  = new Set();
  window._offUserId    = userId;   // référence pour la barre flottante

  // Barre flottante d'actions (fixée au viewport, créée une seule fois dans le body)
  if (!document.getElementById("off-float-bar")) {
    const fb = document.createElement("div");
    fb.id = "off-float-bar";
    fb.className = "off-float-bar";
    document.body.appendChild(fb);
  }

  main.innerHTML = `
    <div class="page-header offres-page">
      <div style="flex:1;min-width:0">
        <h1>🔎 Offres</h1>
      </div>
    </div>

    <!-- BARRE DE RECHERCHE (proéminente, avant les contrôles) -->
    <div style="position:relative;margin-bottom:0.85rem">
      <input id="off-keyword-input" aria-label="Rechercher une offre" type="search" autocomplete="off"
        placeholder="Rechercher dans toutes les offres (titre, entreprise, ville, référence…)"
        style="width:100%;padding:0.6rem 0.9rem 0.6rem 2.3rem;border:1.5px solid #D1D5DB;border-radius:8px;font-size:0.9rem;outline:none;box-sizing:border-box;color:#111827;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,0.06)"
        onfocus="this.style.borderColor='#2563EB';this.style.boxShadow='0 0 0 3px rgba(37,99,235,0.12)'"
        onblur="this.style.borderColor='#D1D5DB';this.style.boxShadow='0 1px 3px rgba(0,0,0,0.06)'"
        oninput="window._offKeyword=this.value.trim();window._offSelected=new Set();_refreshOffres('${userId}')"
        value="${escapeHtml(window._offKeyword || '')}">
      <span style="position:absolute;left:0.7rem;top:50%;transform:translateY(-50%);font-size:1rem;pointer-events:none">🔍</span>
    </div>

    <!-- BARRE D'OUTILS (panneau de contrôle, distinct des cartes d'offres) -->
    <div style="background:linear-gradient(135deg,#2563EB,#1E40AF);color:#fff;border-radius:14px;padding:0.85rem 1.25rem;margin-bottom:1.75rem;box-shadow:0 6px 16px rgba(37,99,235,0.28)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:1rem;flex-wrap:wrap">
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">
          ${summaryPills}
        </div>
        <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">
          <button onclick="showSearchFilterForm('${userId}')"
            style="background:rgba(255,255,255,0.12);color:#fff;border:1px solid rgba(255,255,255,0.5);font-weight:600;padding:0.5rem 0.95rem;border-radius:8px;cursor:pointer">
            ⚙️ Filtrer
          </button>
          <button id="off-scan-btn" onclick="scanOffresFT('${userId}')" ${hasProfile ? "" : "disabled"}
            style="background:#fff;color:#1E40AF;border:1px solid #fff;font-weight:700;padding:0.5rem 0.95rem;border-radius:8px;cursor:pointer;${hasProfile ? "" : "opacity:0.5;cursor:not-allowed"}">
            🔄 Scanner les offres
          </button>
          <button id="off-email-btn" onclick="scanEmailOffres('${userId}')"
            style="background:rgba(255,255,255,0.12);color:#fff;border:1px solid rgba(255,255,255,0.5);font-weight:600;padding:0.5rem 0.95rem;border-radius:8px;cursor:pointer">
            📧 Email
          </button>
          <button onclick="resetOffres('${userId}')"
            style="background:rgba(255,255,255,0.12);color:#fff;border:1px solid rgba(255,255,255,0.5);font-weight:600;padding:0.5rem 0.95rem;border-radius:8px;cursor:pointer">
            🗑 Vider
          </button>
        </div>
      </div>
    </div>

    <!-- RÉSULTATS -->
    <div id="off-filters" style="display:flex;gap:0.5rem;flex-wrap:wrap;margin:0 0 0.75rem;align-items:center"></div>
    <div id="off-list"><div class="loading"><div class="spinner"></div></div></div>`;

  await _refreshOffres(userId);
}

async function scanOffresFT(userId) {
  const filter = window._offFilterCfg || null;
  if (!filter) { showToast("Configurez d'abord vos filtres (⚙️ Filtres)", "error"); return; }

  const communes = (filter.communes || []).filter(c => c.selected !== false);  // seules les cochées
  const query    = filter.keywords_include || "";
  // Contrat envoyé à FT seulement si UN seul est coché (FT gère mal le multi) ;
  // si plusieurs (ou aucun), on récupère tout pour ne rien rater.
  const ctList   = filter.contract_types || [];
  const contract = ctList.length === 1 ? ctList[0] : "";

  if (!communes.length && !filter.location) {
    showToast("Définissez une zone dans ⚙️ Filtres (carte ou lieu)", "error");
    return;
  }

  _offBtnBusy("off-scan-btn", true, "⏳ Scan…");
  _offBtnBusy("off-email-btn", true);
  _offScanShow("🔄", "Scan des offres en cours…", "France Travail + Adzuna — cela peut prendre 30 à 60 secondes");

  try {
    let ftCriteria, ftOpts, azCriteria, azOpts;

    if (communes.length) {
      // FT : on interroge CHAQUE commune individuellement, nom sans accent (bug
      // Edge Function sur les accents) + rayon 0 = offres propres à la commune,
      // sans être noyé par une grande ville voisine (ex : Montpellier).
      ftCriteria = { job_title: query, location: _stripAccents(communes[0].nom), radius: 0, contract_type: contract };
      ftOpts = {
        maxPages:        10,   // pagination complète par commune (cap de sécurité 500 offres)
        excludeKeywords: filter.keywords_exclude,
        // PAS de filtre commune ici : la recherche cible déjà la commune (rayon 0),
        // donc tout ce que FT renvoie est gardé → aucune offre de la commune n'est ratée.
        searchLocations: communes.map(c => _stripAccents(c.nom)),
        searchRadius:    0,
      };
      // Adzuna : volume plus faible, pas de rayon 0 possible → une requête unique
      // sur le cercle englobant, filtrée ensuite par nom de commune.
      const cLat = communes.reduce((s, c) => s + c.lat, 0) / communes.length;
      const cLng = communes.reduce((s, c) => s + c.lng, 0) / communes.length;
      let central = communes[0], best = Infinity, cover = 0;
      communes.forEach(c => {
        const d = haversineKm(cLat, cLng, c.lat, c.lng);
        if (d < best) { best = d; central = c; }
        if (d > cover) cover = d;
      });
      azCriteria = { job_title: query, location: _stripAccents(central.nom), radius: Math.ceil(cover) + COMMUNE_MATCH_KM, contract_type: contract };
      azOpts = { maxPages: 10, excludeKeywords: filter.keywords_exclude, communes };  // pagination complète
    } else {
      // Pas de communes → rayon simple autour du lieu de référence
      const zone = filter.location;
      const radius = filter.radius_km || 30;
      let cityCenter = null;
      try { cityCenter = await geocodeCity(zone); } catch (_) {}
      ftCriteria = azCriteria = { job_title: query, location: zone, radius, contract_type: contract };
      ftOpts = azOpts = { maxPages: 2, excludeKeywords: filter.keywords_exclude, cityCenter, radius };
    }

    // NB : Jooble désactivé — son pare-feu bloque les IP de datacenter (403),
    // Sources actives : France Travail + Adzuna (Jooble désactivé — WAF 403 datacenter).
    const nbCommunes = communes.length;
    const stepFT = _offScanStep("⏳", `France Travail — ${nbCommunes > 0 ? nbCommunes + " commune(s)…" : "zone en cours…"}`);
    const stepAZ = _offScanStep("⏳", "Adzuna — recherche en cours…");

    // Progression simulée : monte vers 85 % pendant le scan parallèle (~50s estimés)
    let _scanPct = 2;
    _offScanProgress(_scanPct);
    const _scanTimer = setInterval(() => {
      _scanPct = Math.min(85, _scanPct + (85 - _scanPct) * 0.05);
      _offScanProgress(_scanPct);
    }, 900);

    const [ftRes, azRes] = await Promise.allSettled([
      ingestFranceTravailOffers(userId, ftCriteria, ftOpts),
      ingestAdzunaOffers(userId, azCriteria, azOpts),
    ]);

    let inserted = 0, duplicates = 0, scanned = 0;
    const sourceMsgs = [];
    if (ftRes.status === "fulfilled") {
      const r = ftRes.value; inserted += r.inserted; duplicates += r.duplicates; scanned += r.scanned;
      sourceMsgs.push(`FT +${r.inserted}`);
      _offScanStepDone(stepFT, "✅", `France Travail — ${r.scanned} scannée(s), ${r.inserted} nouvelle(s), ${r.duplicates} déjà connue(s)`);
    } else {
      sourceMsgs.push("FT indispo");
      _offScanStepDone(stepFT, "❌", "France Travail — indisponible", "oscan-error");
    }
    if (azRes.status === "fulfilled") {
      const r = azRes.value; inserted += r.inserted; duplicates += r.duplicates; scanned += r.scanned;
      sourceMsgs.push(`Adzuna +${r.inserted}`);
      _offScanStepDone(stepAZ, "✅", `Adzuna — ${r.scanned} scannée(s), ${r.inserted} nouvelle(s), ${r.duplicates} déjà connue(s)`);
    } else {
      sourceMsgs.push("Adzuna indispo");
      _offScanStepDone(stepAZ, "❌", "Adzuna — indisponible", "oscan-error");
    }
    clearInterval(_scanTimer);
    _offScanProgress(100);
    const stepDone = _offScanStep("✅", `Terminé — ${inserted} nouvelle(s) offre(s) importée(s)`, "oscan-done");
    showToast(`${inserted} nouvelle(s) offre(s) (${sourceMsgs.join(" · ")}) — ${duplicates} déjà connue(s) sur ${scanned} scannée(s).`);
    window._offFilter = "new";
    await _refreshOffres(userId);
  } catch (e) {
    clearInterval(_scanTimer);
    _offScanStep("❌", "Erreur : " + (e.message || e), "oscan-error");
    showToast("Erreur de scan : " + (e.message || e), "error");
    setTimeout(() => _refreshOffres(userId), 3000);
  } finally {
    _offBtnBusy("off-scan-btn", false, "🔄 Scanner les offres");
    _offBtnBusy("off-email-btn", false);
  }
}

// Ingestion des offres depuis les emails d'alerte (Gmail)
async function scanEmailOffres(userId) {
  _offBtnBusy("off-email-btn", true, "⏳ Lecture…");
  _offBtnBusy("off-scan-btn", true);
  _offScanShow("📧", "Lecture des alertes email…", "Connexion à Gmail en cours — cela peut prendre 30 secondes");

  try {
    let filter = window._offFilterCfg || null;
    if (!filter) {
      try { filter = await getSearchFilter(userId); } catch (_) {}
      window._offFilterCfg = filter;
    }
    const selectedCommunes = ((filter && filter.communes) || []).filter(c => c.selected !== false);
    if (!selectedCommunes.length) {
      showToast("Email : coche au moins une commune dans ⚙️ Filtrer avant d'importer les alertes.", "error");
      _offBtnBusy("off-email-btn", false, "📧 Email");
      _offBtnBusy("off-scan-btn", false);
      await _refreshOffres(userId);
      return;
    }

    _offScanProgress(5);
    const stepGmail = _offScanStep("⏳", "Connexion Gmail — lecture des alertes emploi…");
    const data = await gmailIngestJobEmails(60);
    const offers = data.offers || [];

    if (!offers.length) {
      _offScanProgress(100);
      _offScanStepDone(stepGmail, "⚠️", `${data.inspected} emails lus — aucune offre extraite`, "oscan-warn");
      _offScanStep("ℹ️", "Vérifie que tes alertes emploi arrivent bien dans ta boîte Gmail.", "oscan-warn");
      showToast(`Aucune offre extraite (${data.inspected} emails lus). Vérifie que tes alertes arrivent bien.`);
      await _refreshOffres(userId);
      return;
    }
    _offScanProgress(40);
    _offScanStepDone(stepGmail, "✅", `${data.inspected} emails lus — ${offers.length} offre(s) candidate(s) extraite(s)`);

    const stepFilter = _offScanStep("⏳", "Filtrage par zone géographique…");
    // Dédoublonnage + enrichissement des offres déjà connues.
    const existingRows = await getJobOffers(userId, { limit: 2000 });
    const existingByKey = new Map(existingRows.map(r => [`${r.source}:${String(r.source_offer_id || "")}`, r]));
    const rows = [];
    const seen = new Set();
    let enrichedExisting = 0;
    let filteredOut = 0;
    for (const o of offers) {
      const k = o.source + ":" + o.source_offer_id;
      if (seen.has(k)) continue;
      seen.add(k);
      const enriched = _normalizeEmailOfferRow(o);
      const rowForFilter = {
        source: o.source,
        title: enriched.title,
        company_name: enriched.company_name,
        location: enriched.location,
        contract_type: enriched.contract_type,
        salary: enriched.salary,
        raw: enriched,
      };
      if (!_emailOfferPassesSearchProfile(rowForFilter, filter)) {
        filteredOut++;
        continue;
      }
      const existing = existingByKey.get(k);
      if (existing) {
        const patch = {};
        if (_shouldReplaceEmailField(existing.company_name, enriched.company_name, existing.source, "company")) patch.company_name = enriched.company_name;
        if (_shouldReplaceEmailField(existing.location, enriched.location, existing.source, "location")) patch.location = enriched.location;
        if (_shouldReplaceEmailField(existing.contract_type, enriched.contract_type, existing.source, "contract")) patch.contract_type = enriched.contract_type;
        if (_shouldReplaceEmailField(existing.salary, enriched.salary, existing.source, "salary")) patch.salary = enriched.salary;
        if (enriched.raw_context && !(existing.raw && existing.raw.raw_context)) patch.raw = { ...(existing.raw || {}), ...enriched };
        if (Object.keys(patch).length) {
          await updateJobOffer(existing.id, patch);
          enrichedExisting++;
        }
        continue;
      }
      rows.push({
        user_id: userId, source: o.source, source_offer_id: String(o.source_offer_id),
        title: enriched.title, url: enriched.url || null, published_at: enriched.published_at || null,
        company_name: enriched.company_name || null,
        location: enriched.location || null,
        contract_type: enriched.contract_type || null,
        salary: enriched.salary || null,
        status: "new", raw: enriched,
      });
    }
    _offScanProgress(70);
    _offScanStepDone(stepFilter, "✅", `${rows.length} nouvelle(s) en zone — ${filteredOut} hors zone écartée(s), ${enrichedExisting} enrichie(s)`);

    const stepImport = _offScanStep("⏳", `Import de ${rows.length} offre(s) en base de données…`);
    const inserted = await insertJobOffers(rows);
    _offScanProgress(100);
    _offScanStepDone(stepImport, "✅", `${inserted.length} offre(s) importée(s) avec succès`);
    _offScanStep("✅", "Terminé — affichage des offres en cours…", "oscan-done");

    showToast(`${inserted.length} offre(s) email importée(s), ${enrichedExisting} enrichie(s), ${filteredOut} hors zone — ${data.inspected} emails lus.`);
    window._offFilter = "new";
    await _refreshOffres(userId);
  } catch (e) {
    const msg = (e.message || e || "").toString();
    _offScanStep("❌", "Erreur : " + msg, "oscan-error");
    if (/not_connected|insufficient|scope|403|401|google calendar|google/i.test(msg)) {
      showToast("Google non connecté ou token expiré — va dans Paramètres → Google → Reconnecter", "error");
    } else {
      showToast("Erreur email : " + msg, "error");
    }
    // Restaurer la vue offres après un délai pour que l'étape erreur soit lisible
    setTimeout(() => _refreshOffres(userId), 3000);
  } finally {
    _offBtnBusy("off-email-btn", false, "📧 Email");
    _offBtnBusy("off-scan-btn", false);
  }
}


// Vide uniquement les offres "Nouvelles" (préserve ton travail trié)
async function resetOffres(userId) {
  const nbNew = (window._offres || []).filter(o => o.status === "new").length;
  if (!confirm(`Vider les ${nbNew} offre(s) « Nouvelles » (non triées) ?\n\n✅ Tes offres Gardées, Candidatées et Ignorées sont CONSERVÉES.\n✅ Tes candidatures (page Candidatures) ne sont pas touchées.\n\nTu pourras relancer un scan pour récupérer de nouvelles offres.`)) return;
  try {
    await deleteNewJobOffers(userId);
    showToast(`${nbNew} offre(s) « Nouvelles » vidée(s) ✓ — ton travail trié est conservé`);
    window._offFilter = "new";
    await _refreshOffres(userId);
  } catch (e) {
    showToast("Erreur : " + (e.message || e), "error");
  }
}

const OFFRE_EMAIL_SOURCES = new Set(["indeed", "hellowork", "meteojob", "linkedin", "randstad", "email"]);
const OFFRE_SOURCE_META = {
  france_travail: { l: "France Travail", bg: "#DBEAFE", col: "#1E40AF" },
  adzuna:         { l: "Adzuna",         bg: "#FEF3C7", col: "#92400E" },
  jooble:         { l: "Jooble",         bg: "#EDE9FE", col: "#5B21B6" },
  indeed:         { l: "Indeed",         bg: "#E0E7FF", col: "#3730A3" },
  hellowork:      { l: "HelloWork",      bg: "#FCE7F3", col: "#9D174D" },
  meteojob:       { l: "MétéoJob",       bg: "#CCFBF1", col: "#115E59" },
  linkedin:       { l: "LinkedIn",       bg: "#DBEAFE", col: "#075985" },
  randstad:       { l: "Randstad",       bg: "#FFE4E6", col: "#9F1239" },
  lbb:            { l: "La Bonne Boîte", bg: "#DCFCE7", col: "#065F46" },
  email:          { l: "Email",          bg: "#EDE9FE", col: "#5B21B6" },
  manuel:         { l: "Manuel",         bg: "#F3F4F6", col: "#374151" },
};

function _offreSourceLabel(source) {
  return (OFFRE_SOURCE_META[source] || { l: source || "Source" }).l;
}

function _offreChannel(o) {
  return OFFRE_EMAIL_SOURCES.has(o.source) ? "email" : "api";
}

function _offreChannelLabel(channel) {
  return channel === "email" ? "Email" : "API";
}

function _offreDateKey(o) {
  if (!o.published_at) return "";
  const d = new Date(o.published_at);
  if (Number.isNaN(d.getTime())) return "";
  return `${_offreChannel(o)}:${d.toISOString().slice(0, 10)}`;
}

function _offreDateLabel(o) {
  if (!o.published_at) return "";
  const prefix = OFFRE_EMAIL_SOURCES.has(o.source) ? "Reçue" : "Publiée";
  const d = new Date(o.published_at);
  const days = Number.isNaN(d.getTime()) ? null : Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
  const age = days === 0 ? "aujourd'hui" : `il y a ${days} j`;
  return `${prefix} ${formatDate(o.published_at)} · ${age}`;
}

function _offreSelectOption(value, label, selectedValue) {
  return `<option value="${escapeHtml(value)}" ${String(selectedValue || "") === String(value) ? "selected" : ""}>${escapeHtml(label)}</option>`;
}

function _offreSecondaryValue(o, key) {
  if (key === "source") return o.source || "";
  if (key === "city") return _communeNameFromLocation(_offreDisplayLocation(o) || "");
  if (key === "channel") return _offreChannel(o);
  if (key === "contract") return o.contract_type || (o.raw && o.raw.contract_type) || "";
  if (key === "date") return _offreDateKey(o);
  if (key === "title") return o.title || "";
  return "";
}

// Détecteur unifié de nom d'entreprise invalide (URL, HTML résiduel, vide, trop long).
// Utilisé à 3 endroits : normalisation à l'import, décision de remplacement, affichage.
function _isBadCompany(v) {
  const s = String(v || "").trim();
  if (!s) return true;
  if (s.length > 100) return true;
  if (s.includes("<") || s.includes(">")) return true;
  if (s.includes("://") || /href\s*=/i.test(s)) return true;
  if (/^https?:/i.test(s) || s.includes("www.")) return true;
  // CTA parasites collés au nom d'entreprise (anciennes valeurs en base à corriger au rescan)
  if (/candidature\s+(?:facile|simplifiée|simplifiee)|postuler|voir l'offre/i.test(s)) return true;
  return false;
}

// Détecteur de salaire invalide / vide de sens (ex Adzuna : "0k–0k €/an", "0 - 0 EUR").
function _isBadSalary(v) {
  const s = String(v || "").trim();
  if (!s) return true;
  // Tous les nombres présents sont nuls → salaire non renseigné côté source
  const nums = s.match(/\d+(?:[.,]\d+)?/g);
  if (nums && nums.every(n => parseFloat(n.replace(",", ".")) === 0)) return true;
  return false;
}

function _normalizeEmailOfferRow(o) {
  const title = (o.title || "").replace(/\s+/g, " ").trim();
  const rawText = [title, o.raw_context, o.context, o.company_name, o.location].filter(Boolean).join(" ");
  return {
    ...o,
    title,
    company_name: _isBadCompany(o.company_name)
      ? (_inferCompanyFromEmailText(rawText) || null)
      : o.company_name,
    location: _normalizeEmailLocation(o.location || _inferLocationFromEmailText(rawText) || ""),
    contract_type: o.contract_type || _inferContractFromEmailText(rawText) || null,
    salary: o.salary || _inferSalaryFromEmailText(rawText) || null,
  };
}

function _shouldReplaceEmailField(current, next, source, field) {
  if (!next) return false;
  if (!current) return true;
  const cur = String(current).trim();
  const nxt = String(next).trim();
  if (!cur || cur === nxt) return false;
  const sourceLabel = _offreSourceLabel(source);
  // Remplacer si la valeur actuelle est : le nom de plateforme générique, OU invalide (URL/HTML)
  if (field === "company" && (_normCommune(cur) === _normCommune(sourceLabel) || _isBadCompany(cur))) return true;
  if (field === "location" && /ville\s+à\s+confirmer/i.test(cur)) return true;
  if (field === "contract" && /contrat\s+à\s+confirmer/i.test(cur)) return true;
  return false;
}

function _inferContractFromEmailText(text) {
  const m = String(text || "").match(/\b(CDI|CDD|INTERIM|INTÉRIM|ALTERNANCE|APPRENTISSAGE|STAGE|SAISONNIER|EXTRA)\b/i);
  return m ? m[1].toUpperCase().replace("INTERIM", "INTÉRIM") : "";
}

function _inferCompanyFromEmailText(text) {
  const m = String(text || "").match(/\b(?:chez|entreprise|société|societe)\s*:?\s*([A-Z0-9À-Ÿ][A-Za-z0-9À-ÿ'&(). -]{2,55})(?=\s*(?:-|,|·|\||$))/i);
  return m ? m[1].trim() : "";
}

function _inferSalaryFromEmailText(text) {
  const m = String(text || "").match(/(\d[\d\s.,]*\s*€\s*(?:brut\s*)?(?:par|\/)\s*(?:mois|heure|an|jour|semaine)?)/i);
  return m ? m[1].replace(/\s+/g, " ").trim() : "";
}

function _inferLocationFromEmailText(text) {
  const s = String(text || "").replace(/\s+/g, " ");
  const filterCommunes = ((window._offFilterCfg && window._offFilterCfg.communes) || []).filter(c => c.selected !== false);
  const normText = _normCommune(s);
  for (const c of filterCommunes) {
    if (c && c.nom && normText.includes(_normCommune(c.nom))) {
      return c.nom;
    }
  }
  const patterns = [
    /\b(?:à|a|sur|près de|proche de)\s+([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'-]+(?:[ -][A-Za-zÀ-ÿ'-]+){0,3})(?=\s*(?:\(|-|,|·|\/|\d|$))/i,
    /\b(?:lieu|localisation|ville)\s*:?\s*([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'-]+(?:[ -][A-Za-zÀ-ÿ'-]+){0,3})(?=\s*(?:\(|-|,|·|\/|\d|$))/i,
    /\b(?:34|30|11|66|13|31|81|12|48|84|83|07|26)\d{3}\s+([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'-]+(?:-[A-Za-zÀ-ÿ'-]+)*)/i,
    /(?<![A-Za-zÀ-ÿ -])([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'-]+(?:-[A-Za-zÀ-ÿ'-]+)*)\s*\((?:34|30|11|66|13|31|81|12|48|84|83|07|26)\)/i,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m && m[1]) return m[1].trim().replace(/\s+/g, " ");
  }
  return "";
}

function _normalizeEmailLocation(location) {
  const loc = String(location || "").trim();
  if (!loc) return "";
  if (/^\d{2,3}\s*-/.test(loc)) return loc;
  const filterCommunes = ((window._offFilterCfg && window._offFilterCfg.communes) || []).filter(c => c.selected !== false);
  const match = filterCommunes.find(c => c && c.nom && _normCommune(c.nom) === _normCommune(loc));
  if (match && match.code) return `${String(match.code).slice(0, 2)} - ${match.nom}`;
  return loc;
}

function _offreDisplayLocation(o) {
  const direct = o.location || (o.raw && o.raw.location) || "";
  if (direct) return _normalizeEmailLocation(direct);
  if (OFFRE_EMAIL_SOURCES.has(o.source)) {
    return _normalizeEmailLocation(_inferLocationFromEmailText([
      o.title, o.company_name, o.description, o.raw && (o.raw.raw_context || o.raw.context),
    ].filter(Boolean).join(" ")));
  }
  return "";
}

function _emailOfferPassesSearchProfile(o, filter = window._offFilterCfg) {
  if (!OFFRE_EMAIL_SOURCES.has(o.source)) return true;
  const selectedCommunes = ((filter && filter.communes) || []).filter(c => c.selected !== false);
  if (!selectedCommunes.length) return false;

  const selectedNames = new Set(selectedCommunes.map(c => _normCommune(c.nom)).filter(Boolean));
  const loc = _offreDisplayLocation(o);
  const city = _normCommune(_communeNameFromLocation(loc));
  if (!city) return false;
  return selectedNames.has(city);
}

function _offreBuildSecondaryOptions(offers, key) {
  const map = new Map();
  offers.forEach(o => {
    const value = _offreSecondaryValue(o, key);
    if (!value) return;
    let label = value;
    if (key === "source") label = (OFFRE_SOURCE_META[value] || { l: value }).l;
    if (key === "channel") label = _offreChannelLabel(value);
    if (key === "date") label = _offreDateLabel(o);
    map.set(value, label);
  });
  const items = Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  if (key === "date") return items.sort((a, b) => String(b.value.split(":")[1] || "").localeCompare(String(a.value.split(":")[1] || "")));
  return items.sort((a, b) => String(a.label).localeCompare(String(b.label), "fr", { sensitivity: "base" }));
}

function _offreApplySecondaryFilters(offers, filters) {
  return offers.filter(o => {
    if (filters.source && _offreSecondaryValue(o, "source") !== filters.source) return false;
    if (filters.city && _offreSecondaryValue(o, "city") !== filters.city) return false;
    if (filters.channel && _offreSecondaryValue(o, "channel") !== filters.channel) return false;
    if (filters.contract && _offreSecondaryValue(o, "contract") !== filters.contract) return false;
    if (filters.date && _offreSecondaryValue(o, "date") !== filters.date) return false;
    if (filters.title && _offreSecondaryValue(o, "title") !== filters.title) return false;
    return true;
  });
}

function _offreSetSecondaryFilter(key, value, userId) {
  window._offSecondaryFilters = window._offSecondaryFilters || {};
  if (value) window._offSecondaryFilters[key] = value;
  else delete window._offSecondaryFilters[key];
  _refreshOffres(userId);
}

function _offreResetSecondaryFilters(userId) {
  window._offSecondaryFilters = {};
  _refreshOffres(userId);
}

function _offToggleFilters(userId) {
  window._offFiltersExpanded = !window._offFiltersExpanded;
  _refreshOffres(userId);
}

function _renderOffreSecondaryFilters(statusOffers, visibleCount, userId) {
  if (!statusOffers.length) return "";
  const filters = window._offSecondaryFilters || {};
  const expanded = !!window._offFiltersExpanded;
  const config = [
    { key: "source", label: "Plateforme", all: "Toutes les plateformes" },
    { key: "city",   label: "Ville",      all: "Toutes les villes" },
    { key: "channel",label: "Canal",      all: "Email et API" },
    { key: "contract",label:"Contrat",    all: "Tous les contrats" },
    { key: "date",   label: "Date",       all: "Toutes les dates" },
    { key: "title",  label: "Titre",      all: "Tous les titres" },
  ];
  const activeCount = Object.values(filters).filter(Boolean).length;
  const activeBadge = activeCount ? `<span class="osfh-active">${activeCount} filtre${activeCount > 1 ? "s" : ""}</span>` : "";
  const controls = expanded ? config.map(c => {
    const options = _offreBuildSecondaryOptions(statusOffers, c.key);
    const disabled = options.length <= 1 ? "disabled" : "";
    return `
      <label class="off-secondary-control">
        <span>${c.label}</span>
        <select ${disabled} onchange="_offreSetSecondaryFilter('${c.key}', this.value, '${userId}')">
          ${_offreSelectOption("", c.all, filters[c.key])}
          ${options.map(o => _offreSelectOption(o.value, o.label, filters[c.key])).join("")}
        </select>
      </label>`;
  }).join("") : "";
  return `
    <div class="off-secondary-panel${expanded ? " expanded" : ""}">
      <div class="off-secondary-head" onclick="_offToggleFilters('${userId}')">
        <div class="osfh-left">
          <strong>⚙️ Affiner</strong>
          <span class="osfh-count">${visibleCount} / ${statusOffers.length} offre${statusOffers.length > 1 ? "s" : ""}</span>
          ${activeBadge}
        </div>
        <div class="osfh-right">
          ${(window._offSort || "date_desc") === "date_desc"
            ? `<button class="btn btn-sm btn-secondary" onclick="event.stopPropagation();_offSetSort('date_asc','${userId}')" title="Trier : plus récentes en premier">📅 Récentes</button>`
            : `<button class="btn btn-sm btn-secondary" onclick="event.stopPropagation();_offSetSort('date_desc','${userId}')" title="Trier : plus anciennes en premier">📅 Anciennes</button>`}
          ${activeCount ? `<button class="btn btn-sm btn-secondary" onclick="event.stopPropagation();_offreResetSecondaryFilters('${userId}')">✕ Réinitialiser</button>` : ""}
          <span class="off-secondary-arrow">▼</span>
        </div>
      </div>
      ${expanded ? `<div class="off-secondary-body"><div class="off-secondary-grid">${controls}</div></div>` : ""}
    </div>`;
}

function _offSetSort(sort, userId) { window._offSort = sort; _refreshOffres(userId); }

// ─── Sélection en masse — système unifié ────────────────────

// Applique le style visuel d'une carte selon son état sélectionné
function _offCardStyle(id, selected) {
  const card = document.getElementById(`off-card-${id}`);
  if (!card) return;
  if (selected) card.classList.add("off-card-selected");
  else          card.classList.remove("off-card-selected");
}

// Clic simple OU Shift+clic sur la checkbox d'une carte
function _offreClickCb(event, id, idx, userId) {
  event.stopPropagation();
  window._offSelected = window._offSelected || new Set();
  const cb = event.target;

  if (event.shiftKey && window._offLastCbIdx !== undefined) {
    // Effacer la sélection de texte que shift+clic peut provoquer,
    // SANS preventDefault (qui annulerait le toggle natif du checkbox de borne).
    window.getSelection()?.removeAllRanges();

    const from       = Math.min(window._offLastCbIdx, idx);
    const to         = Math.max(window._offLastCbIdx, idx);
    const applyState = window._offLastCbState;

    document.querySelectorAll(".off-card-cb[data-idx]").forEach(el => {
      const i = parseInt(el.dataset.idx);
      if (i < from || i > to) return;
      const eid = el.dataset.id;
      if (applyState) window._offSelected.add(eid);
      else            window._offSelected.delete(eid);
      el.checked = applyState;   // écrase le toggle natif du navigateur si nécessaire
      _offCardStyle(eid, applyState);
    });
  } else {
    // Clic normal : lire l'état après le toggle natif du navigateur
    const newState = cb.checked;
    if (newState) window._offSelected.add(id);
    else          window._offSelected.delete(id);
    _offCardStyle(id, newState);
    // Mémoriser comme nouveau point d'ancre pour le prochain shift+clic
    window._offLastCbIdx   = idx;
    window._offLastCbState = newState;
  }
  _offBulkBarUpdate();
}

// Cochier/décocher toutes les cartes visibles (uniquement les cartes, pas la checkbox "Tout")
function _offreSelectAll(userId) {
  window._offSelected = window._offSelected || new Set();
  const cbs = document.querySelectorAll(".off-card-cb[data-idx]"); // exclut #off-sel-all
  const allChecked = [...cbs].every(cb => window._offSelected.has(cb.dataset.id));
  cbs.forEach(cb => {
    const eid = cb.dataset.id;
    if (allChecked) { window._offSelected.delete(eid); cb.checked = false; }
    else            { window._offSelected.add(eid);    cb.checked = true;  }
    _offCardStyle(eid, !allChecked);
  });
  _offBulkBarUpdate();
}

// Met à jour la barre inline + la barre flottante
function _offBulkBarUpdate() {
  const sel   = window._offSelected || new Set();
  const n     = sel.size;
  const cbs   = document.querySelectorAll(".off-card-cb[data-idx]");
  const total = cbs.length;

  // ── Barre inline (en tête de liste) ──────────────────────
  const selAll = document.getElementById("off-sel-all");
  if (selAll) {
    selAll.indeterminate = n > 0 && n < total;
    selAll.checked       = total > 0 && n === total;
  }
  const label = document.getElementById("off-sel-label");
  if (label) label.textContent = n > 0 ? `${n} sélectionnée${n > 1 ? "s" : ""}` : "Sélectionner tout";
  const actions = document.getElementById("off-bulk-actions");
  if (actions) actions.style.display = n > 0 ? "flex" : "none";

  // ── Barre flottante (fixée en bas du viewport) ────────────
  const fb  = document.getElementById("off-float-bar");
  const uid = window._offUserId || "";
  if (!fb) return;

  if (n === 0) {
    fb.classList.remove("off-float-visible");
    return;
  }

  const activeFilter = window._offFilter || "new";
  // Boutons = ACTIONS (verbes). Les onglets sont des espaces de rangement (statuts).
  const BTN = {
    new:     `<button class="off-fb-btn" onclick="offreBulkAction('new','${uid}')">↩ Remettre dans Nouvelles</button>`,
    applied: `<button class="off-fb-btn" onclick="offreBulkAction('applied','${uid}')">📋 Candidater</button>`,
    ignored: `<button class="off-fb-btn" onclick="offreBulkAction('ignored','${uid}')">🗑 Ignorer</button>`,
  };
  // Depuis chaque onglet, on peut basculer vers les deux autres piles
  const ACTIONS = {
    new:     ["applied", "ignored"],
    applied: ["new", "ignored"],
    ignored: ["new", "applied"],
  };
  const btns = (ACTIONS[activeFilter] || []).map(a => BTN[a]).join("");

  fb.innerHTML = `
    <span class="off-fb-count">${n}</span>
    <span style="font-size:0.82rem">sélectionnée${n > 1 ? "s" : ""}</span>
    <span class="off-fb-sep"></span>
    ${btns}
    <button class="off-fb-btn off-fb-close"
      onclick="window._offSelected=new Set();window._offLastCbIdx=undefined;document.querySelectorAll('.off-card-cb[data-idx]').forEach(el=>{el.checked=false;_offCardStyle(el.dataset.id,false)});_offBulkBarUpdate()"
      title="Désélectionner tout">✕</button>`;
  fb.classList.add("off-float-visible");
}

// Applique une action en masse : mise à jour mémoire immédiate + sauvegarde DB async
async function offreBulkAction(action, userId) {
  const sel = window._offSelected || new Set();
  if (!sel.size) return;
  const ids = [...sel];

  // 1. Mise à jour en mémoire → re-render instantané avec nouveaux compteurs
  (window._offres || []).forEach(o => { if (sel.has(o.id)) o.status = action; });
  window._offSelected    = new Set();
  window._offLastCbIdx   = undefined;
  window._offLastCbState = undefined;
  // Masquer la barre flottante immédiatement
  const fb = document.getElementById("off-float-bar");
  if (fb) fb.classList.remove("off-float-visible");
  // Rendu depuis la mémoire (sans re-fetch DB) → compteurs et liste mis à jour instantanément
  _renderOffresFromCache(userId);

  // 2. Persistance DB en arrière-plan
  const LABEL = { ignored: "🗑 Ignorées", new: "↩ Remises dans Nouvelles", applied: "📋 À candidater" };
  showToast(`${LABEL[action] || action} — ${ids.length} offre${ids.length > 1 ? "s" : ""}`);
  for (const id of ids) {
    updateJobOffer(id, { status: action }).catch(() => {});
  }
}

// Rendu pur depuis window._offres (sans fetch DB)
function _renderOffresFromCache(userId) {
  const listEl    = document.getElementById("off-list");
  const filtersEl = document.getElementById("off-filters");
  if (!listEl) return;
  const offers = window._offres || [];
  _renderOffresUI(userId, offers, listEl, filtersEl);
}

async function _refreshOffres(userId) {
  const listEl    = document.getElementById("off-list");
  const filtersEl = document.getElementById("off-filters");
  if (!listEl) return;

  try {
    const offers = await getJobOffers(userId, { limit: 2000 });
    window._offres = offers;
    _renderOffresUI(userId, offers, listEl, filtersEl);
  } catch (e) { listEl.innerHTML = `<div class="error-msg">Erreur : ${e.message}</div>`; }
}

function _renderOffresUI(userId, offers, listEl, filtersEl) {
  if (!listEl) return;
  try {
    const visibleOffers = offers.filter(o => _emailOfferPassesSearchProfile(o, window._offFilterCfg));
    const hiddenEmailOutOfZone = offers.length - visibleOffers.length;

    // Filtre par mot-clé (tous les mots doivent apparaître quelque part dans l'offre)
    const kwRaw = (window._offKeyword || "").trim();
    const kwWords = kwRaw ? kwRaw.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const keywordOffers = kwWords.length
      ? visibleOffers.filter(o => {
          const hay = [
            o.title, o.company_name, o.location, o.description,
            o.contract_type, o.salary, o.source_offer_id,
            o.raw && o.raw.company_name, o.raw && o.raw.contract_type,
            o.raw && o.raw.salary, o.raw && o.raw.city,
          ].filter(Boolean).join(" ").toLowerCase();
          return kwWords.every(w => hay.includes(w));
        })
      : visibleOffers;

    // Filtre mots exclus à l'affichage (complémente le filtre appliqué à l'import)
    const excludeWords = ((window._offFilterCfg || {}).keywords_exclude || "")
      .split(",").map(w => w.trim().toLowerCase()).filter(Boolean);
    const excludedOffers = excludeWords.length
      ? keywordOffers.filter(o => {
          const text = `${o.title || ""} ${o.company_name || ""} ${o.description || ""}`.toLowerCase();
          return !excludeWords.some(w => text.includes(w));
        })
      : keywordOffers;

    // Filtre durée minimale (appliqué globalement — CDI et durée inconnue passent toujours)
    const minDur = parseInt((window._offFilterCfg || {}).min_duration_months || 0);
    console.log("[durée] min_duration_months =", (window._offFilterCfg || {}).min_duration_months, "→ minDur =", minDur);
    const durationOffers = minDur > 0
      ? excludedOffers.filter(o => {
          const dur = _parseOfferDurationMonths(o);
          if (dur !== null && dur < minDur)
            console.log("[durée] ÉCARTÉ", o.title, "| working_hours:", o.working_hours, "| salary:", o.salary, "| dur:", dur);
          return dur === null || dur >= minDur;
        })
      : excludedOffers;

    const counts = {
      new:     durationOffers.filter(o => o.status === "new").length,
      // "Candidater" = offres à envoyer (la candidature déjà envoyée porte un appointment_id → exclue)
      applied: durationOffers.filter(o => o.status === "applied" && !o.appointment_id).length,
      ignored: durationOffers.filter(o => o.status === "ignored").length,
    };
    const activeFilter = window._offFilter || "new";
    const FILTERS = [
      { v:"new",     l:`🆕 Nouvelles (${counts.new})` },
      { v:"applied", l:`📋 Candidater (${counts.applied})` },
      { v:"ignored", l:`🗑 Ignorées (${counts.ignored})` },
    ];
    // statusOffers déclaré ici (avant filtersEl) pour éviter la TDZ
    // Onglet "Candidater" : on masque les offres dont la candidature a déjà été envoyée (appointment_id présent)
    const statusOffers = durationOffers.filter(o =>
      o.status === activeFilter && !(activeFilter === "applied" && o.appointment_id));

    if (filtersEl) {
      const kwBadge = kwWords.length
        ? `<span style="font-size:0.75rem;color:#1D4ED8;background:#EFF6FF;padding:0.2rem 0.6rem;border-radius:999px;align-self:center">
             🔍 "${escapeHtml(kwRaw)}" — ${keywordOffers.length} résultat${keywordOffers.length > 1 ? "s" : ""} sur ${visibleOffers.length}
           </span>` : "";
      filtersEl.innerHTML = FILTERS.map(f => {
        // Onglet "Candidater" mis en avant tant qu'il contient des offres à traiter
        const cta = f.v === "applied" && counts.applied > 0 ? " off-tab-cta" : "";
        return `<button class="btn btn-sm ${activeFilter === f.v ? 'btn-primary' : 'btn-secondary'}${cta}"
          onclick="window._offFilter='${f.v}';window._offSecondaryFilters={};window._offSelected=new Set();window._offLastCbIdx=undefined;_refreshOffres('${userId}')">${f.l}</button>`;
      }).join("") + kwBadge;
    }
    const secondaryFilters = window._offSecondaryFilters || {};
    const filtered = _offreApplySecondaryFilters(statusOffers, secondaryFilters);
    const secondaryHtml = _renderOffreSecondaryFilters(statusOffers, filtered.length, userId);
    if (statusOffers.length === 0) {
      listEl.innerHTML = `
        <div class="card" style="text-align:center;padding:2.5rem 1.5rem">
          <div style="font-size:2.5rem;margin-bottom:0.75rem">🔎</div>
          <p style="color:#6B7280;margin:0;font-size:0.95rem">
            ${activeFilter === "new" ? "Aucune offre à traiter. Lancez un scan ci-dessus." : "Aucune offre dans ce filtre."}
          </p>
        </div>`;
      return;
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `
        ${secondaryHtml}
        <div class="card" style="text-align:center;padding:2.5rem 1.5rem">
          <div style="font-size:2.5rem;margin-bottom:0.75rem">🔎</div>
          <p style="color:#6B7280;margin:0;font-size:0.95rem">
            Aucune offre ne correspond à ces filtres secondaires.
          </p>
        </div>`;
      return;
    }

    // Barre de sélection en masse (style Gmail)
    const sel = window._offSelected || new Set();

    // Barre de sélection — structure stable dans le DOM, mise à jour dynamique par _offBulkBarUpdate
    const selectAllRow = `
      <div style="display:flex;align-items:center;gap:0.6rem;padding:0.3rem 0.1rem 0.55rem;flex-wrap:wrap">
        <label style="display:flex;align-items:center;gap:0.35rem;cursor:pointer;flex-shrink:0">
          <input type="checkbox" id="off-sel-all" style="width:1rem;height:1rem;accent-color:#2563EB;cursor:pointer"
            onchange="_offreSelectAll('${userId}')">
          <span id="off-sel-label" style="font-size:0.82rem;color:#6B7280">Sélectionner tout</span>
        </label>
        <div id="off-bulk-actions" style="display:none;align-items:center;gap:0.45rem;flex-wrap:wrap">
          <button class="btn btn-sm btn-secondary" style="color:#9CA3AF"
            onclick="window._offSelected=new Set();window._offLastCbIdx=undefined;_offBulkBarUpdate()">✕</button>
        </div>
      </div>`;

    const DAY = 86400000;
    const sort = window._offSort || "date_desc";
    filtered.sort((a, b) => {
      const da = a.published_at ? new Date(a.published_at).getTime() : 0;
      const db = b.published_at ? new Date(b.published_at).getTime() : 0;
      if (!da && !db) return 0;
      if (!da) return 1;
      if (!db) return -1;
      return sort === "date_asc" ? da - db : db - da;
    });
    const cardsHtml = filtered.map((o, cardIdx) => {
      const joobleOrigin = (o.source === "jooble" && o.raw && o.raw.origin) ? `via ${o.raw.origin}` : "";
      const displayLocation = _offreDisplayLocation(o);
      const _rawCo = o.company_name || (o.raw && o.raw.company_name) || "";
      const displayCompany = !_isBadCompany(_rawCo) ? _rawCo : (OFFRE_EMAIL_SOURCES.has(o.source) ? _offreSourceLabel(o.source) : "Entreprise non précisée");
      // Format de sortie harmonisé pour toutes les sources : chaque champ a un libellé "non précisé(e)" si vide
      const _rawSalary   = (o.salary || (o.raw && o.raw.salary) || "").trim();
      const _rawContract = (o.contract_type || (o.raw && o.raw.contract_type) || "").trim();
      const _durMonths   = _parseOfferDurationMonths(o);
      const metaParts = [
        displayLocation || "Ville non précisée",
        _rawContract || "Contrat non précisé",
        !_isBadSalary(_rawSalary) ? _rawSalary : "Salaire non précisé",
      ];
      // Durée : masquée pour les CDI (redondant avec le type de contrat)
      if (_durMonths !== Infinity) {
        metaParts.push(_durMonths != null
          ? `${_durMonths % 1 === 0 ? _durMonths : _durMonths.toFixed(1)} mois`
          : "Durée non précisée");
      }
      if (joobleOrigin) metaParts.push(joobleOrigin);
      const meta = metaParts.map(part => `<span class="kd-field">${escapeHtml(part)}</span>`).join("");
      const created   = o.published_at ? new Date(o.published_at) : null;
      const refreshed = (o.raw && o.raw.refreshed_at) ? new Date(o.raw.refreshed_at) : null;
      const ageDays   = created ? Math.floor((Date.now() - created.getTime()) / DAY) : null;
      // Bloc dates : création (trace historique) + âge + actualisation si connue
      const dateLines = [];
      if (created) {
        const age = ageDays >= 1 ? ` · il y a ${ageDays} j` : " · aujourd'hui";
        const oldFlag = ageDays >= 30 ? ` <span style="color:#B45309">⚠️ ancienne</span>` : "";
        // "Reçue" pour les offres email (date = réception de l'alerte), "Publiée" pour l'API
        const verb = OFFRE_EMAIL_SOURCES.has(o.source) ? "Reçue" : "Publiée";
        dateLines.push(`<div>${verb} ${formatDate(o.published_at)}${age}${oldFlag}</div>`);
      }
      if (refreshed && (!created || Math.abs(refreshed - created) > DAY)) {
        dateLines.push(`<div style="color:#6B7280">Actualisée ${formatDate(o.raw.refreshed_at)}</div>`);
      }
      const dateStr = dateLines.join("");
      const sm = OFFRE_SOURCE_META[o.source] || { l: o.source || "Source", bg: "#F3F4F6", col: "#374151" };
      const sourceBadge = `<span style="display:inline-block;font-size:0.66rem;font-weight:600;padding:0.1rem 0.45rem;border-radius:999px;background:${sm.bg};color:${sm.col}">${sm.l}</span>`;
      // Pastille de canal d'acquisition : email (alertes) vs API (plateforme directe)
      const ch = OFFRE_EMAIL_SOURCES.has(o.source)
        ? { l: "📧 email", bg: "#FEF3C7", col: "#92400E" }
        : { l: "🔌 API",   bg: "#ECFDF5", col: "#065F46" };
      const channelBadge = `<span style="display:inline-block;font-size:0.62rem;font-weight:600;padding:0.1rem 0.4rem;border-radius:999px;background:${ch.bg};color:${ch.col}">${ch.l}</span>`;
      const isChecked = sel.has(o.id);
      const cardClick = o.url ? `onclick="window.open('${escapeHtml(o.url)}','_blank','noopener')"` : "";
      const cardCursor = o.url ? "cursor:pointer" : "";
      // Onglet "Candidater" : action à réaliser = postuler (atelier CV + lettre) → page Candidatures
      const sentBtn = ""; // Les candidatures se créent depuis le formulaire CRM.
      return `
        <div id="off-card-${o.id}" class="card off-offer-card${isChecked ? ' off-card-selected' : ''}" style="position:relative;padding:0.85rem 0.85rem 0.85rem 2.8rem;margin-bottom:0.6rem;${cardCursor}" ${cardClick}>
          <label style="position:absolute;left:0;top:0;bottom:0;width:2.8rem;cursor:pointer;display:flex;align-items:center;justify-content:center" onclick="event.stopPropagation()">
            <input type="checkbox" class="off-card-cb" aria-label="Sélectionner ${escapeHtml(displayCompany)} : ${escapeHtml(o.title || "")}" data-id="${o.id}" data-idx="${cardIdx}"
              ${isChecked ? 'checked' : ''}
              onclick="_offreClickCb(event,'${o.id}',${cardIdx},'${userId}')">
          </label>
          <div style="display:flex;justify-content:space-between;gap:0.75rem;align-items:flex-start">
            <div style="min-width:0;flex:1">
              <strong class="kd-field">${escapeHtml(displayCompany)}</strong>
              <div class="kd-field" style="font-size:.95rem">${escapeHtml(o.title || "")}</div>
              <div class="kd-field">
                ${sourceBadge}
                ${channelBadge}
              </div>
              <div style="font-size:0.74rem;color:#6B7280;margin-top:0.15rem">${meta}</div>
            </div>
            <div style="font-size:0.7rem;color:#9CA3AF;white-space:nowrap;text-align:right">
              ${o.source_offer_id ? `<div style="color:#6B7280">Offre : ${escapeHtml(String(o.source_offer_id))}</div>` : ""}${dateStr}
              ${o.url ? `<a class="kd-field" href="${escapeHtml(o.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Ouvrir l’offre</a>` : ""}${sentBtn}
            </div>
          </div>
        </div>`;
    }).join("");
    listEl.innerHTML = `${secondaryHtml}${selectAllRow}${cardsHtml}`;
  } catch (e) {
    listEl.innerHTML = `<div class="error-msg">Erreur : ${e.message}</div>`;
  }
}


// Plateformes acceptées par appointments.platform
const _POST_PLATS = [["", "— Plateforme —"], ["france_travail", "France Travail"], ["linkedin", "LinkedIn"], ["indeed", "Indeed"], ["apec", "APEC"], ["hellowork", "HelloWork"], ["welcome", "Welcome to the Jungle"], ["monster", "Monster"], ["cadremploi", "Cadremploi"], ["spontanee", "Candidature spontanée"], ["reseau", "Réseau"], ["autre", "Autre"]];

// Atelier "Postuler" : choisir CV + lettre, ouvrir l'offre, puis enregistrer la candidature.
// La candidature (appt_type=candidature) apparaît dans la page Candidatures et l'offre quitte la pile "Candidater".
async function offrePostuler(offerId, userId) {
  const offer = (window._offres || []).find(o => o.id === offerId);
  if (!offer) { showToast("Offre introuvable", "error"); return; }
  window._postulerOfferId = offerId;
  window._postulerUserId  = userId;
  window._suiteSel = null;   // pas d'héritage de suite d'un flux précédent

  let cvs = [], letters = [], profile = null, robotOk = false;
  try { [cvs, letters, profile, robotOk] = await Promise.all([getCvs(userId), getCoverLetters(userId), getProfile(userId), robotPing()]); } catch (_) {}
  window._postulerCvText  = profile?.cv_text || "";
  window._postulerCvs     = cvs;
  window._postulerLetters = letters;
  window._postulerOffer   = offer;
  window._postulerProfile = profile || {};
  window._robotAvailable  = robotOk;

  const companyName = !_isBadCompany(offer.company_name || "") ? (offer.company_name || "") : "";
  const loc = _offreDisplayLocation(offer) || "";
  const PLAT_MAP = { france_travail:"france_travail", indeed:"indeed", linkedin:"linkedin", hellowork:"hellowork" };
  const platform = PLAT_MAP[offer.source] || "autre";
  const today = new Date();
  const defDate = new Date(today - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);

  const cvOptions = cvs.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  const letterOptions = `<option value="">— Aucune / plus tard —</option>` + letters.map(l => `<option value="${l.id}">${escapeHtml(l.name)}</option>`).join("");

  openModalNav("Postuler", `
    <div style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:0.6rem;padding:0.7rem 0.85rem;margin-bottom:0.9rem">
      <div style="font-weight:600">${escapeHtml(offer.title || "")}</div>
      <div style="font-size:0.85rem;color:#374151">${escapeHtml(companyName || "Entreprise non précisée")}${loc ? ` · ${escapeHtml(loc)}` : ""}</div>
      ${offer.url ? `<button class="btn btn-sm btn-secondary" style="margin-top:0.5rem" onclick="window.open('${escapeHtml(offer.url)}','_blank','noopener')">🔗 Ouvrir l'offre</button>` : ""}
    </div>

    <div class="rdv-section-label">Mon CV</div>
    ${cvs.length ? `<select id="post-cv" style="width:100%;margin-bottom:0.5rem"><option value="">— Choisir un CV déjà importé —</option>${cvOptions}</select>` : ""}
    <input type="file" id="post-cv-file" accept=".pdf,.doc,.docx" style="width:100%;box-sizing:border-box;margin-bottom:0.25rem">
    <div style="font-size:0.78rem;color:#9CA3AF;margin-bottom:0.7rem">Importe ton CV (PDF) — il sera joint à cette candidature.</div>

    <div class="rdv-section-label">Lettre de motivation <span style="color:#9CA3AF;font-weight:400">(opt.)</span></div>
    ${letters.length ? `<select id="post-letter" style="width:100%;margin-bottom:0.5rem">${letterOptions}</select>` : ""}
    <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap;margin-bottom:0.5rem">
      <button class="btn btn-sm btn-secondary" id="post-ai-btn" onclick="_postulerGenerateAI()"${window._postulerCvText ? "" : " disabled title=\"Ajoute le texte de ton CV dans Paramètres pour activer la génération IA\""}>🤖 Générer avec l'IA</button>
      <span id="post-ai-status" style="font-size:0.8rem;color:#6B7280"></span>
    </div>
    <textarea id="post-ai-text" rows="6" placeholder="La lettre générée par l'IA apparaîtra ici (modifiable)…" style="width:100%;box-sizing:border-box;display:none;margin-bottom:0.7rem"></textarea>

    <div style="display:grid;grid-template-columns:1fr 1fr;gap:0.6rem">
      <div><div class="rdv-section-label">Plateforme</div><select id="post-platform" style="width:100%">${_POST_PLATS.map(([v, l]) => `<option value="${v}"${platform === v ? " selected" : ""}>${l}</option>`).join("")}</select></div>
      <div><div class="rdv-section-label">Date</div><input type="date" id="post-date" value="${defDate}" style="width:100%;box-sizing:border-box"></div>
    </div>

    <div class="rdv-section-label" style="margin-top:0.6rem">Téléphone <span style="color:#9CA3AF;font-weight:400">(pour le remplissage auto)</span></div>
    <input type="tel" id="post-phone" value="${escapeHtml(profile?.phone || "")}" placeholder="06 12 34 56 78" style="width:100%;box-sizing:border-box;margin-bottom:0.6rem">

    <div class="rdv-section-label">Notes <span style="color:#9CA3AF;font-weight:400">(opt.)</span></div>
    <textarea id="post-notes" rows="2" style="width:100%;box-sizing:border-box" placeholder="Contact, remarques…"></textarea>

    ${_suiteChipsHtml({ context: "candidature" })}

    ${robotOk
      ? `<div style="border-top:1px dashed #E5E7EB;margin-top:1rem;padding-top:0.85rem">
           <button class="btn btn-primary" id="post-robot-btn" style="width:100%;background:#7C3AED;border-color:#7C3AED" onclick="_postulerRobot()">🤖 Remplir &amp; postuler automatiquement</button>
           <div id="post-robot-status" style="font-size:0.82rem;color:#6B7280;margin-top:0.55rem;line-height:1.4"></div>
           <div style="font-size:0.74rem;color:#9CA3AF;margin-top:0.35rem">Une fenêtre de navigateur s'ouvre. Le robot remplit et tente l'envoi ; s'il bute (captcha, connexion, question), termine dans cette fenêtre puis clique « J'ai postulé ».</div>
         </div>`
      : `<div style="font-size:0.76rem;color:#9CA3AF;margin-top:0.9rem;border-top:1px dashed #E5E7EB;padding-top:0.7rem">🤖 Le remplissage automatique n'est disponible que lorsque l'app est lancée en local via <code>serveur.py</code>.</div>`}

    <div class="modal-actions" style="margin-top:1.1rem">
      <button class="btn btn-secondary" onclick="closeModal()">Annuler</button>
      <button class="btn btn-primary" id="post-save" onclick="_postulerSave()">✅ J'ai postulé</button>
    </div>`);
}

// Lit un File en base64 (sans le préfixe data:)
function _fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

// Lance le robot local : remplit le formulaire de la plateforme, dépose CV/lettre, tente l'envoi.
async function _postulerRobot() {
  const offer  = window._postulerOffer;
  const userId = window._postulerUserId;
  const st  = document.getElementById("post-robot-status");
  const btn = document.getElementById("post-robot-btn");
  const setSt = (html, color) => { if (st) { st.innerHTML = html; st.style.color = color || "#6B7280"; } };

  if (!offer || !offer.url) { setSt("❌ Pas d'URL d'offre — impossible d'automatiser.", "#EF4444"); return; }

  // CV : fichier importé (prioritaire) sinon CV de la bibliothèque (URL signée)
  const payload = { applyUrl: offer.url };
  const cvFileEl = document.getElementById("post-cv-file");
  const cvFile = cvFileEl && cvFileEl.files && cvFileEl.files[0];
  if (cvFile) {
    payload.cvFile = { name: cvFile.name, dataBase64: await _fileToBase64(cvFile) };
  } else {
    const cvId = (document.getElementById("post-cv") || {}).value;
    const rec = (window._postulerCvs || []).find(c => c.id === cvId);
    if (rec) { try { payload.cvUrl = await getCvDownloadUrl(rec.storage_path); } catch (_) {} }
  }
  if (!payload.cvFile && !payload.cvUrl) { setSt("❌ Choisis d'abord ton CV (le robot doit le déposer).", "#EF4444"); return; }

  // Lettre : bibliothèque (URL) ou texte IA
  const letterId = (document.getElementById("post-letter") || {}).value;
  const recL = (window._postulerLetters || []).find(l => l.id === letterId);
  if (recL) { try { payload.letterUrl = await getCoverLetterDownloadUrl(recL.storage_path); } catch (_) {} }
  const aiText = ((document.getElementById("post-ai-text") || {}).value || "").trim();
  if (aiText) payload.letterText = aiText;

  // Coordonnées (pour remplir le formulaire)
  const p = window._postulerProfile || {};
  const parts = (p.full_name || "").trim().split(/\s+/);
  payload.profile = {
    firstName: parts[0] || "",
    lastName:  parts.slice(1).join(" ") || "",
    email:     p.email || "",
    phone:     (document.getElementById("post-phone") || {}).value || p.phone || "",
  };

  if (btn) btn.disabled = true;
  setSt("⏳ Ouverture du navigateur et remplissage en cours… surveille la fenêtre qui s'ouvre.", "#6B7280");

  let res;
  try { res = await robotApply(payload); }
  catch (e) { setSt("❌ Robot indisponible : " + (e.message || e), "#EF4444"); if (btn) btn.disabled = false; return; }
  if (btn) btn.disabled = false;

  switch (res.status) {
    case "submitted":
      setSt("✅ Candidature envoyée par la plateforme ! Enregistrement…", "#10B981");
      await _postulerSave(true);
      return;
    case "submitted_unconfirmed":
      setSt("🟡 Envoi cliqué mais non confirmé. Vérifie dans le navigateur ouvert, puis clique <b>✅ J'ai postulé</b> si c'est bon.", "#B45309");
      return;
    case "needs_cover_letter":
      setSt("✉️ Cette offre demande une <b>lettre de motivation</b>. Ajoute-en une ci-dessus (bibliothèque ou IA) puis relance.", "#B45309");
      return;
    case "needs_user_login":
    case "needs_user_action":
      setSt("🔐 " + escapeHtml(res.message || "Action requise dans le navigateur ouvert") + "<br>Termine la candidature dans la fenêtre, puis clique <b>✅ J'ai postulé</b>.", "#B45309");
      return;
    default:
      setSt("❌ " + escapeHtml(res.message || ("Échec : " + (res.status || "inconnu"))), "#EF4444");
      return;
  }
}

// Génère une lettre de motivation IA depuis le texte du CV (profil) + l'offre
async function _postulerGenerateAI() {
  const offer = (window._offres || []).find(o => o.id === window._postulerOfferId);
  if (!offer) return;
  if (!window._postulerCvText) { showToast("Ajoute le texte de ton CV dans Paramètres pour la génération IA", "error"); return; }
  const btn = document.getElementById("post-ai-btn");
  const st  = document.getElementById("post-ai-status");
  const ta  = document.getElementById("post-ai-text");
  if (btn) btn.disabled = true;
  if (st)  { st.textContent = "⏳ Génération…"; st.style.color = "#6B7280"; }
  try {
    const company = !_isBadCompany(offer.company_name || "") ? (offer.company_name || "") : "";
    const desc = offer.description || (offer.raw && offer.raw.description) || "";
    const txt = await generateCoverLetter({ jobTitle: offer.title || "", company, jobDescription: desc, cvText: window._postulerCvText, userName: "" });
    if (ta) { ta.style.display = "block"; ta.value = txt; }
    if (st) { st.textContent = "✅ Lettre générée — modifiable ci-dessous"; st.style.color = "#10B981"; }
  } catch (e) {
    if (st) { st.textContent = "❌ " + (e.message || e); st.style.color = "#EF4444"; }
  } finally {
    if (btn) btn.disabled = false;
  }
}

// Enregistre la candidature préparée → page Candidatures, et retire l'offre de la pile "Candidater"
async function _postulerSave(autoSubmitted) {
  const offer  = (window._offres || []).find(o => o.id === window._postulerOfferId);
  const userId = window._postulerUserId;
  if (!offer) { showToast("Offre introuvable", "error"); return; }
  const g = (id) => (document.getElementById(id) || {}).value;
  const choice = _suiteCollect();   // lire la suite tant que la modale est ouverte
  const btn = document.getElementById("post-save");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }

  // Résoudre / créer l'entreprise
  let companyId = offer.company_id || null;
  const companyName = !_isBadCompany(offer.company_name || "") ? (offer.company_name || "").trim() : "";
  if (!companyId && companyName) {
    try {
      const { source, companies } = await _loadCompanyNamesV2(userId);
      if (source === "new") {
        const found = (companies || []).find(c => c.name.toLowerCase() === companyName.toLowerCase());
        if (found) companyId = found.id;
      }
      if (!companyId) { const c = await createCompany(userId, { name: companyName }); companyId = c.id; }
    } catch (_) {}
  }

  let cvId       = g("post-cv") || null;
  const letterId = g("post-letter") || null;
  const aiText   = ((document.getElementById("post-ai-text") || {}).value || "").trim();
  const dateVal  = g("post-date");
  const platform = g("post-platform") || "autre";
  const userNotes = (g("post-notes") || "").trim();

  // CV importé directement dans la modale : on tente de le stocker (bucket "cvs"),
  // sinon on garde au moins le nom du fichier dans les notes (zéro config requise).
  let cvNameNote = "";
  const cvFileEl = document.getElementById("post-cv-file");
  const cvFile = cvFileEl && cvFileEl.files && cvFileEl.files[0];
  if (cvFile) {
    try {
      const path = await uploadCvStorageFile(userId, cvFile);
      const name = cvFile.name.replace(/\.(pdf|docx?)$/i, "");
      const rec = await saveCvRecord({ user_id: userId, name, storage_path: path });
      cvId = rec.id;
    } catch (_) {
      cvNameNote = cvFile.name;   // bucket non configuré → trace par le nom
    }
  }

  const notesParts = [];
  if (autoSubmitted)       notesParts.push("✅ Envoyée automatiquement via le robot");
  if (offer.contract_type) notesParts.push(`Contrat : ${offer.contract_type}`);
  if (offer.salary)        notesParts.push(`Salaire : ${offer.salary}`);
  if (offer.url)           notesParts.push(`Lien : ${offer.url}`);
  if (cvNameNote)          notesParts.push(`CV : ${cvNameNote}`);
  if (userNotes)           notesParts.push(userNotes);
  if (aiText)              notesParts.push("\n--- Lettre de motivation (IA) ---\n" + aiText);
  const notes = notesParts.join("\n") || null;
  const title = (offer.title || "Candidature") + (companyName ? " · " + companyName : "");

  try {
    const saved = await createAppointment(userId, {
      company_id: companyId || null,
      title,
      appt_type: "candidature",
      channel: offer.source === "france_travail" ? "france_travail" : "site_web",
      status: "done",
      result: "en_attente",
      scheduled_at: dateVal ? new Date(dateVal + "T09:00").toISOString() : new Date().toISOString(),
      job_url: offer.url || null,
      platform,
      cv_id: cvId,
      cover_letter_id: letterId,
      notes,
    }, []);
    await updateJobOffer(window._postulerOfferId, { appointment_id: saved.id, company_id: companyId || null });
    const suite = await _suiteExecute(userId, choice, { appt: saved, companyId, companyName });
    // MAJ mémoire → l'offre quitte instantanément l'onglet "Candidater"
    offer.appointment_id = saved.id;
    if (companyId) offer.company_id = companyId;
    closeModal();
    _renderOffresFromCache(userId);
    const base = autoSubmitted
      ? "Candidature envoyée ✓ — elle apparaît dans Mon suivi"
      : "Candidature enregistrée ✓ — elle apparaît dans Mon suivi";
    showToast(suite.kind === "task" ? `${base} · tâche « ${suite.task?.title || "suivi"} » créée` : base);
    if (suite.kind === "rdv") setTimeout(() => crmNouvelEchange(companyName), 80);
  } catch (e) {
    showToast("Erreur : " + (e.message || e), "error");
    if (btn) { btn.disabled = false; btn.textContent = "✅ J'ai postulé"; }
  }
}


// ── Sélection géographique de communes (carte + dessin) ───────

// Test point-dans-polygone (ray casting). points = [[lat,lng], …]
function _pointInPolygon(lat, lng, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const yi = points[i][0], xi = points[i][1];
    const yj = points[j][0], xj = points[j][1];
    const intersect = ((yi > lat) !== (yj > lat)) &&
      (lng < (xj - xi) * (lat - yi) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

// True si un point est dans la forme (cercle ou polygone)
function _pointInShape(lat, lng, shape) {
  if (!shape) return false;
  if (shape.type === "circle") {
    return haversineKm(shape.lat, shape.lng, lat, lng) <= shape.radius;
  }
  if (shape.type === "polygon") {
    return _pointInPolygon(lat, lng, shape.points || []);
  }
  return false;
}

// Récupère les communes dont le centre tombe dans la forme dessinée.
// Renvoie [{code, nom, lat, lng}].
async function _communesInShape(shape) {
  if (!shape) return [];

  // 1. Bounding box de la forme
  let pts = [];
  if (shape.type === "circle") {
    const dLat = shape.radius / 111;
    const dLng = shape.radius / (111 * Math.cos(shape.lat * Math.PI / 180) || 1);
    pts = [[shape.lat, shape.lng], [shape.lat + dLat, shape.lng], [shape.lat - dLat, shape.lng],
           [shape.lat, shape.lng + dLng], [shape.lat, shape.lng - dLng]];
  } else {
    pts = (shape.points || []).slice();
    const lats = pts.map(p => p[0]), lngs = pts.map(p => p[1]);
    pts.push([(Math.min(...lats) + Math.max(...lats)) / 2, (Math.min(...lngs) + Math.max(...lngs)) / 2]);
  }

  // 2. Départements concernés (commune contenant chaque point d'échantillon)
  const depts = new Set();
  await Promise.all(pts.map(async ([la, ln]) => {
    try {
      const r = await fetch(`https://geo.api.gouv.fr/communes?lat=${la}&lon=${ln}&fields=codeDepartement&limit=1`);
      const d = await r.json();
      if (d[0]?.codeDepartement) depts.add(d[0].codeDepartement);
    } catch (_) {}
  }));
  if (depts.size === 0) return [];

  // 3. Communes de ces départements, filtrées par appartenance à la forme
  const out = [];
  const seen = new Set();
  for (const dep of depts) {
    try {
      const r = await fetch(`https://geo.api.gouv.fr/departements/${dep}/communes?fields=nom,code,centre&format=json`);
      const communes = await r.json();
      for (const c of communes) {
        const coords = c.centre?.coordinates;
        if (!coords) continue;
        const lng = coords[0], lat = coords[1];
        if (seen.has(c.code)) continue;
        if (_pointInShape(lat, lng, shape)) {
          seen.add(c.code);
          out.push({ code: c.code, nom: c.nom, lat, lng });
        }
      }
    } catch (_) {}
  }
  out.sort((a, b) => a.nom.localeCompare(b.nom));
  return out;
}

// Init de la carte du filtre + outils de dessin (cercle / polygone)
async function _initFilterMap(userId) {
  const mapEl = document.getElementById("sf-map");
  if (!mapEl || typeof L === "undefined") return;

  if (window._sfMap) { try { window._sfMap.remove(); } catch (_) {} window._sfMap = null; }
  const map = L.map("sf-map");
  window._sfMap = map;
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '© <a href="https://openstreetmap.org">OpenStreetMap</a>', maxZoom: 19,
  }).addTo(map);

  const drawn = new L.FeatureGroup();
  map.addLayer(drawn);
  window._sfDrawn = drawn;

  const drawControl = new L.Control.Draw({
    draw: {
      polygon: { showArea: false, allowIntersection: false, shapeOptions: { color: "#3B82F6" } },
      circle:  { shapeOptions: { color: "#3B82F6" } },
      rectangle: false, polyline: false, marker: false, circlemarker: false,
    },
    // edit activé : poignées de sommets (déformer), poignées intermédiaires
    // (ajouter des points) et redimensionnement du cercle
    edit: { featureGroup: drawn, remove: true },
  });
  map.addControl(drawControl);

  // Centre : domicile du profil, sinon Poussan
  const homeZone = (window._sfState && window._sfState.location) || "Poussan";
  let cc = null;
  try { cc = await geocodeCity(homeZone); } catch (_) {}
  map.setView(cc ? [cc.lat, cc.lng] : [43.49, 3.67], 11);

  // Re-dessiner une forme déjà enregistrée
  const existing = window._sfState && window._sfState.geo_shape;
  if (existing) _drawExistingShape(existing, drawn, map);

  // Création d'une forme → calcul des communes
  map.on(L.Draw.Event.CREATED, async (e) => {
    drawn.clearLayers();
    drawn.addLayer(e.layer);
    const shape = _layerToShape(e.layer);
    window._sfState.geo_shape = shape;
    await _sfApplyShape(shape);
  });
  // Édition d'une forme (poignées tirées / points ajoutés) → recalcul
  map.on(L.Draw.Event.EDITED, async (e) => {
    let shape = null;
    e.layers.eachLayer(l => { shape = _layerToShape(l); });
    if (shape) { window._sfState.geo_shape = shape; await _sfApplyShape(shape); }
  });
  map.on(L.Draw.Event.DELETED, () => {
    window._sfState.geo_shape = null;
    window._sfState.communes = [];
    _renderSfCommunes();
  });

  setTimeout(() => map.invalidateSize(), 200);
}

// Convertit un layer Leaflet dessiné en forme sérialisable
function _layerToShape(layer) {
  if (layer instanceof L.Circle) {
    const c = layer.getLatLng();
    return { type: "circle", lat: c.lat, lng: c.lng, radius: layer.getRadius() / 1000 };
  }
  const latlngs = layer.getLatLngs()[0] || [];
  return { type: "polygon", points: latlngs.map(p => [p.lat, p.lng]) };
}

// Redessine une forme enregistrée sur la carte
function _drawExistingShape(shape, drawn, map) {
  let layer = null;
  if (shape.type === "circle") {
    layer = L.circle([shape.lat, shape.lng], { radius: shape.radius * 1000, color: "#3B82F6" });
  } else if (shape.type === "polygon") {
    layer = L.polygon(shape.points, { color: "#3B82F6" });
  }
  if (layer) { drawn.addLayer(layer); try { map.fitBounds(layer.getBounds(), { padding: [20, 20] }); } catch (_) {} }
}

// Forme dessinée → récupère les communes et les ajoute à la sélection
async function _sfApplyShape(shape) {
  const listEl = document.getElementById("sf-communes");
  if (listEl) listEl.innerHTML = '<div style="padding:0.5rem;color:#6B7280;font-size:0.82rem">Recherche des communes dans la zone…</div>';
  const found = await _communesInShape(shape);

  // La forme redéfinit la sélection : on garde l'état coché/décoché des communes
  // déjà connues, mais on retire celles qui sont sorties de la nouvelle forme.
  const prev = new Map((window._sfState.communes || []).map(c => [c.code, c.selected !== false]));
  window._sfState.communes = found.map(c => ({ ...c, selected: prev.has(c.code) ? prev.get(c.code) : true }));
  _renderSfCommunes();
  showToast(`${found.length} commune(s) dans la zone`);
}

// Affiche la liste des communes avec cases à cocher
function _renderSfCommunes() {
  const el = document.getElementById("sf-communes");
  if (!el) return;
  const list = window._sfState.communes || [];
  if (list.length === 0) {
    el.innerHTML = '<div style="padding:0.5rem;color:#9CA3AF;font-size:0.82rem">Dessinez un cercle ou un polygone sur la carte pour sélectionner des communes.</div>';
    return;
  }
  const selCount = list.filter(c => c.selected).length;
  el.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:0.4rem">
      <strong style="font-size:0.82rem">${selCount} commune(s) retenue(s) / ${list.length}</strong>
      <button class="btn btn-sm btn-secondary" onclick="_sfClearCommunes()">Tout effacer</button>
    </div>
    <div style="max-height:140px;overflow-y:auto;border:1px solid var(--border,#E5E7EB);border-radius:6px;padding:0.4rem">
      ${list.map(c => `
        <label style="display:inline-flex;align-items:center;gap:0.3rem;font-size:0.8rem;margin:0.1rem 0.6rem 0.1rem 0">
          <input type="checkbox" ${c.selected ? "checked" : ""} onchange="_sfToggleCommune('${c.code}')">
          ${escapeHtml(c.nom)}
        </label>`).join("")}
    </div>`;
}

function _sfToggleCommune(code) {
  const c = (window._sfState.communes || []).find(x => x.code === code);
  if (c) { c.selected = !c.selected; _renderSfCommunes(); }
}

function _sfClearCommunes() {
  window._sfState.communes = [];
  window._sfState.geo_shape = null;
  if (window._sfDrawn) window._sfDrawn.clearLayers();
  _renderSfCommunes();
}

// Formulaire du profil de filtres global (anti-bruit, multi-sources)
// ── Mots exclus — gestion des tags ───────────────────────────

function _sfRenderExcludeTags() {
  const container = document.getElementById("sf-exclude-tags");
  if (!container) return;
  const tags = window._sfExcludeTags || [];
  if (tags.length === 0) {
    container.innerHTML = `<span style="font-size:0.78rem;color:#9CA3AF;font-style:italic">Aucun mot exclu pour l'instant</span>`;
    return;
  }
  container.innerHTML = tags.map(tag => {
    const safe = escapeHtml(tag).replace(/'/g, "&#39;");
    return `
    <span style="display:inline-flex;align-items:center;gap:0.3rem;background:#FEF2F2;color:#B91C1C;border:1px solid #FECACA;border-radius:999px;padding:0.18rem 0.55rem 0.18rem 0.7rem;font-size:0.8rem;font-weight:500">
      ${escapeHtml(tag)}
      <button type="button"
        onclick="_sfRemoveExcludeTag('${safe}')"
        style="background:none;border:none;cursor:pointer;color:#EF4444;font-size:0.9rem;line-height:1;padding:0;margin-left:0.1rem"
        title="Supprimer">✕</button>
    </span>`;
  }).join("");
}

function _sfAddExcludeTag() {
  const input = document.getElementById("sf-exclude-input");
  if (!input) return;
  const raw = input.value.trim().toLowerCase();
  if (!raw) return;
  window._sfExcludeTags = window._sfExcludeTags || [];
  // Ajouter chaque mot/expression séparé par des virgules en une seule saisie
  raw.split(",").map(w => w.trim()).filter(Boolean).forEach(word => {
    if (!window._sfExcludeTags.includes(word)) window._sfExcludeTags.push(word);
  });
  input.value = "";
  _sfRenderExcludeTags();
  input.focus();
}

function _sfRemoveExcludeTag(tag) {
  const decoded = tag.replace(/&#39;/g, "'");
  window._sfExcludeTags = (window._sfExcludeTags || []).filter(t => t !== decoded);
  _sfRenderExcludeTags();
}

async function showSearchFilterForm(userId) {
  let f = null;
  try { f = await getSearchFilter(userId); } catch (_) {}
  f = f || {};

  // État de travail du formulaire (communes + forme)
  window._sfState = {
    location:  f.location || "",
    communes:  (f.communes || []).map(c => ({ ...c, selected: c.selected !== false })),
    geo_shape: f.geo_shape || null,
  };

  const selContracts = new Set(f.contract_types || []);
  const contractBoxes = (CONFIG.CONTRACT_TYPES || [])
    .filter(c => c.value)
    .map(c => `
      <label style="display:inline-flex;align-items:center;gap:0.3rem;font-size:0.85rem;margin-right:0.75rem">
        <input type="checkbox" class="sf-contract" value="${c.value}" ${selContracts.has(c.value) ? "checked" : ""}>
        ${c.label}
      </label>`).join("");

  showModal(`
    <h2>⚙️ Mon profil de recherche</h2>
    <p style="color:#6B7280;font-size:0.85rem;margin:0 0 1rem">
      Ces filtres s'appliquent à <strong>toutes les sources</strong> : ils pré-remplissent la recherche et écartent le bruit.
    </p>
    <div style="display:flex;flex-direction:column;gap:0.75rem">
      <div>
        <label style="font-size:0.78rem;color:#374151">Métier / mots-clés recherchés</label>
        <input id="sf-include" class="input" value="${escapeHtml(f.keywords_include || "")}" placeholder="ex : magasinier, cariste, vente">
      </div>
      <div style="display:grid;grid-template-columns:2fr 1fr;gap:0.6rem">
        <div>
          <label style="font-size:0.78rem;color:#374151">Domicile (centre de la carte)</label>
          <input id="sf-location" class="input" value="${escapeHtml(f.location || "")}" placeholder="ex : 34560 ou Poussan">
        </div>
        <div>
          <label style="font-size:0.78rem;color:#374151">Rayon défaut (km)</label>
          <input id="sf-radius" class="input" type="number" min="1" max="100" value="${escapeHtml(String(f.radius_km || 30))}">
        </div>
      </div>

      <div>
        <label style="font-size:0.78rem;color:#374151;display:block;margin-bottom:0.3rem">
          🗺️ Zone géographique — dessinez un cercle ou un polygone pour sélectionner les communes
        </label>
        <div id="sf-map" style="height:300px;border-radius:8px;border:1px solid var(--border,#E5E7EB);z-index:0"></div>
        <div id="sf-communes" style="margin-top:0.5rem"></div>
      </div>

      <div>
        <label style="font-size:0.78rem;color:#374151;display:block;margin-bottom:0.3rem">Types de contrat</label>
        ${contractBoxes || '<span style="font-size:0.8rem;color:#9CA3AF">Aucun type configuré</span>'}
      </div>
      <div>
        <label style="font-size:0.78rem;color:#374151;display:block;margin-bottom:0.4rem">Durée minimale du contrat</label>
        <div style="display:flex;gap:0.4rem;flex-wrap:wrap">
          ${[0,1,3,6,12].map(v => {
            const cur = parseInt(f.min_duration_months || 0);
            const active = cur === v;
            const lbl = v === 0 ? "Toutes durées" : `≥ ${v} mois`;
            return `<button type="button" class="btn btn-sm ${active ? "btn-primary" : "btn-secondary"} sf-dur-opt"
              data-val="${v}" onclick="_sfDurSelect(${v})">${lbl}</button>`;
          }).join("")}
        </div>
        <input type="hidden" id="sf-min-duration" value="${parseInt(f.min_duration_months || 0)}">
        <span style="font-size:0.72rem;color:#9CA3AF;margin-top:0.3rem;display:block">
          Les CDI et les offres sans durée précisée (email…) ne sont jamais écartés.
        </span>
      </div>
      <div>
        <label style="font-size:0.78rem;color:#374151;display:block;margin-bottom:0.4rem">
          🔇 Mots à exclure
          <span style="font-weight:400;color:#9CA3AF;margin-left:0.3rem">— toute offre contenant l'un de ces mots sera écartée</span>
        </label>
        <div id="sf-exclude-tags" style="display:flex;flex-wrap:wrap;gap:0.35rem;margin-bottom:0.45rem;min-height:1.6rem"></div>
        <div style="display:flex;gap:0.4rem">
          <input id="sf-exclude-input" class="input" placeholder="ex : aide-soignant, serveur, infirmier…"
            style="flex:1"
            onkeydown="if(event.key==='Enter'){event.preventDefault();_sfAddExcludeTag();}">
          <button type="button" class="btn btn-secondary" onclick="_sfAddExcludeTag()" style="padding:0 0.75rem;font-size:1rem">＋</button>
        </div>
        <span style="font-size:0.72rem;color:#9CA3AF;margin-top:0.2rem;display:block">
          Tapez un mot et appuyez sur Entrée ou ＋ pour l'ajouter. Cliquez sur ✕ pour le supprimer.
        </span>
      </div>
    </div>
    <div class="modal-actions">
      <button class="btn btn-secondary" onclick="closeModal()">Annuler</button>
      <button class="btn btn-primary" onclick="saveSearchFilterForm('${userId}')">✓ Enregistrer</button>
    </div>
  `);

  // Initialiser la liste des mots exclus depuis le profil sauvegardé
  window._sfExcludeTags = (f.keywords_exclude || "")
    .split(",").map(w => w.trim()).filter(Boolean);
  _sfRenderExcludeTags();
  _renderSfCommunes();
  requestAnimationFrame(() => _initFilterMap(userId));
}

async function saveSearchFilterForm(userId) {
  const contract_types = Array.from(document.querySelectorAll(".sf-contract"))
    .filter(cb => cb.checked).map(cb => cb.value);
  // On garde TOUTES les communes de la zone (cochées et décochées) avec leur état,
  // pour les réafficher et pouvoir recocher facilement. Seules les `selected` filtrent.
  const communes = (window._sfState?.communes || [])
    .map(c => ({ code: c.code, nom: c.nom, lat: c.lat, lng: c.lng, selected: c.selected !== false }));
  const fields = {
    keywords_include:    (document.getElementById("sf-include")       || {}).value?.trim() || null,
    location:            (document.getElementById("sf-location")      || {}).value?.trim() || null,
    radius_km:           parseInt((document.getElementById("sf-radius") || {}).value) || 30,
    contract_types,
    keywords_exclude:    (window._sfExcludeTags || []).join(", ") || null,
    min_duration_months: parseInt((document.getElementById("sf-min-duration") || {}).value || 0) || 0,
    communes,
    geo_shape:           window._sfState?.geo_shape || null,
  };
  const btn = document.querySelector(".modal-actions .btn-primary");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }
  try {
    await saveSearchFilter(userId, fields);
    if (window._sfMap) { try { window._sfMap.remove(); } catch (_) {} window._sfMap = null; }
    closeModal();
    const selCount = communes.filter(c => c.selected).length;
    showToast(`Profil enregistré ✓${selCount ? ` — ${selCount} commune(s) retenue(s)` : ""}`);
    if (document.querySelector(".offres-page")) renderOffres(userId);
  } catch (e) {
    showToast("Erreur : " + (e.message || e), "error");
    if (btn) { btn.disabled = false; btn.textContent = "✓ Enregistrer"; }
  }
}


// ── PAGE : CANDIDATURES ───────────────────────────────────────


function clearExcelHistoryCache(userId) {
  try {
    localStorage.removeItem(`ked_excel_history_cache_${userId}`);
  } catch {}
}


// ── PAGE : CANDIDATURES (nouveau modèle) ─────────────────────


// ── Candidatures sans retour (31 jours) ──────────────────────


// ── Planifier une relance ─────────────────────────────────────


// ── Préparer une candidature depuis une offre ─────────────────


// ── PAGE : SUIVI ──────────────────────────────────────────────


function actionTypeLabel(type) {
  const labels = {
    found:     "🔍 Offre trouvée",
    reviewed:  "👁️ Offre examinée",
    applied:   "✉️ Candidature envoyée",
    acknowledged: "📩 Retour employeur",
    followup:  "📞 Relance",
    call:      "📞 Appel",
    email:     "✉️ Email",
    task:      "📋 Action",
    interview: "🤝 Entretien",
    offer:     "🎉 Offre reçue",
    rejected:  "❌ Refus",
  };
  return labels[type] || type;
}


// ── Calendrier Google ─────────────────────────────────────────


// ── PAGE : PARAMÈTRES ─────────────────────────────────────────

async function renderSettings(userId) {
  // Détecter le retour OAuth Google Calendar
  const gcalParam = window._initSearch?.get("gcal");
  window._initSearch?.delete("gcal");   // consommé : ne pas rejouer à chaque visite des Paramètres
  if (gcalParam === "connected") {
    window._gcalConnected = null;
    showToast("Google Calendar connecté ✅");
    history.replaceState(null, null, "#settings");
    // Reconnexion réussie : efface l'alerte et relance une synchro complète immédiate.
    window._gcalReconnectWarned = false;
    document.getElementById("gcal-reconnect-banner")?.remove();
    window._lastAutoSync = 0;
    setTimeout(() => _autoSyncGoogle(userId), 1500);
  } else if (gcalParam === "error") {
    showToast("Erreur de connexion Google Calendar.", "error");
    history.replaceState(null, null, "#settings");
  }

  const main = document.getElementById("main-content");
  main.innerHTML = `<div class="page-header"><h1>Paramètres</h1></div><div id="settings-content"><div class="loading"><div class="spinner"></div></div></div>`;

  try {
    const profile = await getProfile(userId);

    // Synchroniser l'adresse domicile dans le cache local (utile pour la carte de prospection)
    if (profile?.home_address) localStorage.setItem("cs-home-address", profile.home_address);

    document.getElementById("settings-content").innerHTML = `
<div class="card">
        <h3>Mon profil</h3>
        <form id="profile-form">
          <div class="form-group">
            <label for="s-name">Nom complet</label>
            <input type="text" id="s-name" value="${profile?.full_name || ""}" placeholder="Prénom Nom">
          </div>
          <div class="form-group">
            <label for="s-email">Email</label>
            <input type="email" id="s-email" value="${profile?.email || ""}" readonly style="opacity:0.6">
          </div>
          <div class="form-group">
            <label for="s-phone">Téléphone <small style="color:#6B7280;font-weight:normal">— utilisé pour le remplissage automatique des candidatures</small></label>
            <input type="tel" id="s-phone" value="${escapeHtml(profile?.phone || "")}" placeholder="06 12 34 56 78">
          </div>
          <button type="submit" class="btn btn-primary">Sauvegarder</button>
        </form>
      </div>

      <div class="card">
        <h3>Mon CV <small style="color:#6B7280;font-weight:normal">(utilisé pour générer les lettres de motivation)</small></h3>

        <div class="form-group" style="margin-bottom:1.5rem">
          <label for="cv-pdf-input">Importer votre CV en PDF</label>
          <input type="file" id="cv-pdf-input" accept=".pdf" style="padding:0.4rem 0;border:none;background:none">
          <div id="pdf-status" style="font-size:0.85rem;color:#6B7280;margin-top:0.25rem"></div>
        </div>

        <form id="cv-form">
          <div class="form-group">
            <label for="s-cv">Contenu du CV <small style="color:#6B7280;font-weight:normal">(extrait automatiquement du PDF, ou à saisir manuellement)</small></label>
            <textarea id="s-cv" rows="15" placeholder="Le texte de votre CV apparaîtra ici après import du PDF…">${profile?.cv_text || ""}</textarea>
          </div>
          <button type="submit" class="btn btn-primary">💾 Sauvegarder le CV</button>
        </form>
      </div>

      <div class="card" id="platform-profiles-card">
        <h3>Mes plateformes <small style="color:#6B7280;font-weight:normal;font-size:0.8rem">— dépôt du CV sur les sites d'emploi</small></h3>
        <div id="platform-profiles-list"><div class="loading"><div class="spinner"></div></div></div>
      </div>

      <div class="card">
        <h3>Mes CV <small style="color:#6B7280;font-weight:normal;font-size:0.8rem">— fichiers à joindre (.pdf, .doc, .docx)</small></h3>
        <p style="color:#6B7280;font-size:0.85rem;margin-bottom:0.75rem">Téléverse un ou plusieurs CV (ex : CV commercial, CV logistique). Tu choisiras lequel joindre au moment de postuler.</p>
        <div class="form-group">
          <label for="cv-file-input">Importer un CV (.pdf, .doc, .docx)</label>
          <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">
            <input type="file" id="cv-file-input" accept=".pdf,.doc,.docx" style="flex:1;min-width:200px;padding:0.4rem 0;border:none;background:none">
            <button class="btn btn-primary" onclick="uploadCvFile('${userId}')">⬆️ Importer</button>
          </div>
          <div id="cv-upload-status" style="font-size:0.85rem;color:#6B7280;margin-top:0.25rem"></div>
        </div>
        <div id="cvs-list"><div class="loading"><div class="spinner"></div></div></div>
      </div>

      <div class="card">
        <h3>Mes lettres de motivation <small style="color:#6B7280;font-weight:normal;font-size:0.8rem">— fichiers Word (.docx)</small></h3>
        <div class="form-group">
          <label for="letter-file-input">Importer une lettre Word (.doc, .docx)</label>
          <div style="display:flex;gap:0.5rem;align-items:center;flex-wrap:wrap">
            <input type="file" id="letter-file-input" accept=".doc,.docx" style="flex:1;min-width:200px;padding:0.4rem 0;border:none;background:none">
            <button class="btn btn-primary" onclick="uploadLetterFile('${userId}')">⬆️ Importer</button>
          </div>
          <div id="letter-upload-status" style="font-size:0.85rem;color:#6B7280;margin-top:0.25rem"></div>
        </div>
        <div id="letters-list"><div class="loading"><div class="spinner"></div></div></div>
      </div>

      <div class="card">
        <h3>🚶 Prospection</h3>
        <form id="prospection-form">
          <div class="form-group">
            <label for="s-home-address">Adresse de domicile <small style="color:#6B7280;font-weight:normal">— utilisée pour centrer la carte de prospection</small></label>
            <input type="text" id="s-home-address" value="${escapeHtml(profile?.home_address || '')}"
              placeholder="ex. 17 rue des Cyprès, 34560 Poussan">
          </div>
          <button type="submit" class="btn btn-primary">💾 Sauvegarder</button>
        </form>
      </div>

      <div class="card">
        <h3>📅 Google Calendar</h3>
        <div id="gcal-settings-zone"><div class="loading"><div class="spinner"></div></div></div>
      </div>

      <div class="card">
        <h3>📍 Photos de lieu</h3>
        <div id="crm-geo-zone"><div class="loading"><div class="spinner"></div></div></div>
      </div>

      <div class="card">
        <h3>Informations</h3>
        <p>Version : <strong>${typeof APP_VERSION !== "undefined" ? APP_VERSION.version : "—"}</strong></p>
        <p>Application : <strong>Knockin ever Door</strong></p>
        <div style="margin-top:1.25rem;padding-top:1.25rem;border-top:1px solid #F3F4F6">
          <p style="font-size:0.88rem;color:#6B7280;margin-bottom:0.75rem">
            Réinitialiser toutes les offres, candidatures et actions sans toucher à votre profil ni à vos critères.
          </p>
          <div style="display:flex;gap:0.75rem;flex-wrap:wrap">
            <button class="btn btn-danger" onclick="confirmResetData('${userId}')">🗑️ Réinitialiser les données</button>
            <button class="btn btn-danger" onclick="confirmLogout()">Se déconnecter</button>
          </div>
        </div>
      </div>`;

    document.getElementById("profile-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await upsertProfile({
          id: userId,
          full_name: document.getElementById("s-name").value.trim(),
          phone: document.getElementById("s-phone").value.trim() || null,
        });
        showToast("Profil sauvegardé !");
      } catch (err) { showToast("Erreur : " + err.message, "error"); }
    });

    // Import PDF
    document.getElementById("cv-pdf-input").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const statusEl = document.getElementById("pdf-status");
      statusEl.textContent = "⏳ Extraction du texte en cours…";

      try {
        pdfjsLib.GlobalWorkerOptions.workerSrc =
          "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";

        const arrayBuffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
        let fullText = "";

        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          const pageText = content.items.map(item => item.str).join(" ");
          fullText += pageText + "\n";
        }

        document.getElementById("s-cv").value = fullText.trim();
        statusEl.style.color = "#10B981";
        statusEl.textContent = `✅ ${pdf.numPages} page(s) extraite(s) — vérifiez le texte ci-dessous puis cliquez Sauvegarder`;
      } catch (err) {
        statusEl.style.color = "#EF4444";
        statusEl.textContent = "❌ Erreur : " + err.message;
      }
    });

    renderPlatformProfiles(userId);

    document.getElementById("cv-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        await upsertProfile({ id: userId, cv_text: document.getElementById("s-cv").value });
        showToast("CV sauvegardé !");
      } catch (err) { showToast("Erreur : " + err.message, "error"); }
    });

    document.getElementById("prospection-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const addr = document.getElementById("s-home-address").value.trim();
      try {
        await upsertProfile({ id: userId, home_address: addr });
        // Mise en cache locale pour la carte de prospection
        if (addr) localStorage.setItem("cs-home-address", addr);
        else       localStorage.removeItem("cs-home-address");
        showToast("Adresse domicile sauvegardée !");
      } catch (err) { showToast("Erreur : " + err.message, "error"); }
    });

    // Charger la liste des CV (fichiers) et des lettres
    await loadCvsList(userId);
    await loadLettersList(userId);

    // Charger le statut Google Calendar
    loadGcalSettingsZone(userId);
    if (typeof crmGeoZone === "function") crmGeoZone();

  } catch (e) {
    document.getElementById("settings-content").innerHTML = `<div class="error-msg">Erreur : ${e.message}</div>`;
  }
}


async function loadCvsList(userId) {
  const listEl = document.getElementById("cvs-list");
  if (!listEl) return;
  try {
    const cvs = await getCvs(userId);
    if (cvs.length === 0) {
      listEl.innerHTML = `<p class="empty-msg">Aucun CV importé. Utilise le bouton ci-dessus pour ajouter tes CV.</p>`;
      return;
    }
    listEl.innerHTML = cvs.map(c => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:0.6rem 0;border-bottom:1px solid #F3F4F6">
        <span style="font-weight:500">📎 ${escapeHtml(c.name)}</span>
        <div style="display:flex;gap:0.5rem">
          <button class="btn btn-sm btn-secondary" onclick="downloadCv('${c.storage_path}', '${escapeHtml(c.name)}')">⬇️ Tester</button>
          <button class="btn btn-sm btn-danger" onclick="confirmDeleteCv('${c.id}', '${c.storage_path}', '${userId}')">🗑️</button>
        </div>
      </div>`).join("");
  } catch (e) {
    listEl.innerHTML = `<p style="color:#EF4444">Erreur : ${e.message}</p>`;
  }
}

async function uploadCvFile(userId) {
  const fileInput = document.getElementById("cv-file-input");
  const file = fileInput.files[0];
  if (!file) { showToast("Sélectionne un fichier d'abord.", "error"); return; }

  const statusEl = document.getElementById("cv-upload-status");
  statusEl.textContent = "⏳ Importation en cours…";
  statusEl.style.color = "#6B7280";

  try {
    const storagePath = await uploadCvStorageFile(userId, file);
    const name = file.name.replace(/\.(pdf|docx?|PDF|DOCx?)$/i, "");
    await saveCvRecord({ user_id: userId, name, storage_path: storagePath });
    statusEl.textContent = `✅ "${name}" importé avec succès !`;
    statusEl.style.color = "#10B981";
    fileInput.value = "";
    await loadCvsList(userId);
  } catch (err) {
    statusEl.textContent = "❌ Erreur : " + err.message;
    statusEl.style.color = "#EF4444";
  }
}

async function downloadCv(storagePath, name) {
  try {
    const url = await getCvDownloadUrl(storagePath);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast(`Téléchargement de "${name}"…`);
  } catch (e) {
    showToast("Erreur téléchargement : " + e.message, "error");
  }
}

async function confirmDeleteCv(cvId, storagePath, userId) {
  if (!confirm("Supprimer ce CV ?")) return;
  try {
    await deleteCv(cvId, storagePath);
    showToast("CV supprimé.");
    await loadCvsList(userId);
  } catch (e) {
    showToast("Erreur : " + e.message, "error");
  }
}

async function loadLettersList(userId) {
  const listEl = document.getElementById("letters-list");
  if (!listEl) return;
  try {
    const letters = await getCoverLetters(userId);
    if (letters.length === 0) {
      listEl.innerHTML = `<p class="empty-msg">Aucune lettre importée. Utilisez le bouton ci-dessus pour importer vos fichiers Word.</p>`;
      return;
    }
    listEl.innerHTML = letters.map(l => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:0.6rem 0;border-bottom:1px solid #F3F4F6">
        <span style="font-weight:500">📄 ${l.name}</span>
        <div style="display:flex;gap:0.5rem">
          <button class="btn btn-sm btn-secondary" onclick="downloadLetter('${l.storage_path}', '${l.name}')">⬇️ Tester</button>
          <button class="btn btn-sm btn-danger" onclick="confirmDeleteLetter('${l.id}', '${l.storage_path}', '${userId}')">🗑️</button>
        </div>
      </div>`).join("");
  } catch (e) {
    listEl.innerHTML = `<p style="color:#EF4444">Erreur : ${e.message}</p>`;
  }
}

async function uploadLetterFile(userId) {
  const fileInput = document.getElementById("letter-file-input");
  const file = fileInput.files[0];
  if (!file) { showToast("Sélectionnez un fichier d'abord.", "error"); return; }

  const statusEl = document.getElementById("letter-upload-status");
  statusEl.textContent = "⏳ Importation en cours…";
  statusEl.style.color = "#6B7280";

  try {
    const storagePath = await uploadCoverLetterFile(userId, file);
    const name = file.name.replace(/\.(docx?|DOCx?)$/i, "");
    await saveCoverLetterRecord({ user_id: userId, name, storage_path: storagePath });
    statusEl.textContent = `✅ "${name}" importée avec succès !`;
    statusEl.style.color = "#10B981";
    fileInput.value = "";
    await loadLettersList(userId);
  } catch (err) {
    statusEl.textContent = "❌ Erreur : " + err.message;
    statusEl.style.color = "#EF4444";
  }
}

async function downloadLetter(storagePath, name) {
  try {
    const url = await getCoverLetterDownloadUrl(storagePath);
    const a = document.createElement("a");
    a.href = url;
    a.download = name + ".docx";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast(`Téléchargement de "${name}"…`);
  } catch (e) {
    showToast("Erreur téléchargement : " + e.message, "error");
  }
}

async function confirmDeleteLetter(letterId, storagePath, userId) {
  if (!confirm("Supprimer cette lettre ?")) return;
  try {
    await deleteCoverLetter(letterId, storagePath);
    showToast("Lettre supprimée.");
    await loadLettersList(userId);
  } catch (e) {
    showToast("Erreur : " + e.message, "error");
  }
}

function confirmLogout() {
  if (confirm("Se déconnecter ?")) {
    getSupabase().auth.signOut().then(() => location.reload());
  }
}

// Override stable de la page Mes sélections : preparation simple des candidatures


async function confirmResetData(userId) {
  if (!confirm("⚠️ Réinitialiser toutes les données de test ?\n\nCette remise à zéro supprimera les critères, offres, candidatures, actions, lettres et le CV importé.")) return;
  if (!confirm("Dernière confirmation — votre compte restera accessible, mais les données de test seront effacées.")) return;

  try {
    const sb = getSupabase();
    const letters = await getCoverLetters(userId);

    for (const letter of letters) {
      await deleteCoverLetter(letter.id, letter.storage_path);
    }

    await sb.from("actions").delete().eq("user_id", userId);
    await sb.from("applications").delete().eq("user_id", userId);
    await sb.from("jobs").delete().eq("user_id", userId);
    await sb.from("search_criteria").delete().eq("user_id", userId);
    await upsertProfile({ id: userId, cv_text: null, cv_filename: null });
    clearExcelHistoryCache(userId);

    window._jobsCriteriaFocus = "";
    window._jobsCriteriaLabel = "";
    window._campaignJobs = {};
    window._jobLocationCoordsCache = {};

    showToast("Données de test réinitialisées.");
    navigate("suivi");
  } catch (e) {
    showToast("Erreur : " + e.message, "error");
  }
}

// ── Mes plateformes (dépôt du CV par plateforme) ──────────────

const PLATFORM_PROFILE_PRESETS = [
  ["hellowork", "HelloWork"], ["indeed", "Indeed"], ["linkedin", "LinkedIn"],
  ["meteojob", "MétéoJob"], ["welcome", "Welcome to the Jungle"], ["apec", "APEC"],
  ["france_travail", "France Travail"], ["monster", "Monster"], ["cadremploi", "Cadremploi"],
];

async function renderPlatformProfiles(userId) {
  const zone = document.getElementById("platform-profiles-list");
  if (!zone) return;
  let rows = [];
  try {
    rows = await getPlatformProfiles(userId);
  } catch (err) {
    zone.innerHTML = `<p style="color:#EF4444;font-size:0.85rem">Impossible de charger les plateformes : ${escapeHtml(err.message)}</p>`;
    return;
  }
  window._platformProfiles = rows;
  const done = rows.filter(r => r.cv_deposited).length;
  const fmt = d => d ? new Date(d + "T12:00:00").toLocaleDateString("fr-FR") : "";
  const list = rows.map(r => `
    <div class="platform-profile-row" style="display:flex;gap:0.75rem;align-items:flex-start;padding:0.6rem 0;border-bottom:1px solid #F3F4F6">
      <div style="flex:1;min-width:0">
        <div style="font-weight:600">${escapeHtml(r.platform_label || r.platform)}
          ${r.profile_url ? `<a href="${escapeHtml(r.profile_url)}" target="_blank" rel="noopener" class="kd-field" style="font-size:0.78rem;font-weight:normal">profil ↗</a>` : ""}
        </div>
        ${r.notes ? `<div style="font-size:0.8rem;color:#6B7280;margin-top:0.15rem">${escapeHtml(r.notes)}</div>` : ""}
      </div>
      <span style="white-space:nowrap;font-size:0.78rem;padding:0.15rem 0.5rem;border-radius:999px;${r.cv_deposited ? "background:#D1FAE5;color:#047857" : "background:#FEF3C7;color:#92400E"}"
        title="${r.cv_deposited ? "CV déposé (téléchargé) sur la plateforme" : "CV pas encore déposé"}">${r.cv_deposited ? "✅ CV déposé" : "⏳ À faire"}</span>${r.deposited_at ? `<span class="kd-field">${fmt(r.deposited_at)}</span>` : ""}
      <button type="button" class="btn btn-sm btn-secondary" onclick="showPlatformProfileForm('${userId}','${r.id}')">Modifier</button>
    </div>`).join("");
  zone.innerHTML = `
    <p style="color:#6B7280;font-size:0.85rem;margin:0 0 0.5rem">${done} / ${rows.length} plateforme(s) avec CV déposé.</p>
    ${list || `<p style="color:#6B7280;font-size:0.85rem">Aucune plateforme enregistrée.</p>`}
    <button type="button" class="btn btn-secondary" style="margin-top:0.75rem" onclick="showPlatformProfileForm('${userId}')">＋ Ajouter une plateforme</button>`;
}

function showPlatformProfileForm(userId, id) {
  const r = (window._platformProfiles || []).find(x => x.id === id) || {};
  const isEdit = !!r.id;
  const used = new Set((window._platformProfiles || []).map(x => x.platform));
  const presets = PLATFORM_PROFILE_PRESETS.filter(([k]) => !used.has(k));
  const options = presets.map(([k, l]) => `<option value="${k}">${escapeHtml(l)}</option>`).join("")
    + `<option value="__autre">Autre…</option>`;
  showModal(`
    <h2 style="margin-top:0">${isEdit ? "Modifier " + escapeHtml(r.platform_label || r.platform) : "Ajouter une plateforme"}</h2>
    <form id="platform-profile-form">
      ${isEdit ? "" : `
      <div class="form-group"><label for="pp-platform">Plateforme</label>
        <select id="pp-platform" onchange="document.getElementById('pp-custom-wrap').style.display=this.value==='__autre'?'':'none'">${options}</select>
      </div>
      <div class="form-group" id="pp-custom-wrap" style="display:${presets.length ? "none" : ""}"><label for="pp-custom">Nom de la plateforme</label>
        <input type="text" id="pp-custom" placeholder="ex : Jobteaser">
      </div>`}
      <div class="form-group"><label style="display:flex;gap:0.5rem;align-items:center">
        <input type="checkbox" id="pp-deposited" ${r.cv_deposited ? "checked" : ""} style="width:auto"> CV déposé (téléchargé) sur la plateforme</label>
      </div>
      <div class="form-group"><label for="pp-date">Date du dépôt</label>
        <input type="date" id="pp-date" value="${r.deposited_at || ""}">
      </div>
      <div class="form-group"><label for="pp-url">Lien vers mon profil <small style="color:#6B7280;font-weight:normal">(optionnel)</small></label>
        <input type="text" inputmode="url" id="pp-url" value="${escapeHtml(r.profile_url || "")}" placeholder="https://…">
      </div>
      <div class="form-group"><label for="pp-notes">Notes</label>
        <textarea id="pp-notes" rows="3">${escapeHtml(r.notes || "")}</textarea>
      </div>
      <div style="display:flex;gap:0.5rem;justify-content:flex-end">
        <button type="button" class="btn btn-secondary" onclick="closeModal()">Annuler</button>
        <button type="submit" class="btn btn-primary">💾 Enregistrer</button>
      </div>
    </form>`);
  const dep = document.getElementById("pp-deposited");
  dep.addEventListener("change", () => {
    const d = document.getElementById("pp-date");
    if (dep.checked && !d.value) d.value = new Date().toISOString().slice(0, 10);
  });
  document.getElementById("platform-profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    let platform = r.platform, label = r.platform_label;
    if (!isEdit) {
      const sel = document.getElementById("pp-platform").value;
      if (sel === "__autre") {
        label = document.getElementById("pp-custom").value.trim();
        if (!label) { showToast("Indiquez le nom de la plateforme.", "error"); return; }
        platform = label.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
          .replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "autre";
        if (used.has(platform)) { showToast("Cette plateforme existe déjà : utilisez Modifier.", "error"); return; }
      } else {
        platform = sel;
        label = (PLATFORM_PROFILE_PRESETS.find(([k]) => k === sel) || [sel, sel])[1];
      }
    }
    try {
      await savePlatformProfile(userId, {
        platform, platform_label: label,
        cv_deposited: dep.checked,
        deposited_at: document.getElementById("pp-date").value || null,
        profile_url: document.getElementById("pp-url").value.trim() || null,
        notes: document.getElementById("pp-notes").value.trim() || null,
      });
      closeModal();
      showToast("Plateforme enregistrée ✅");
      renderPlatformProfiles(userId);
    } catch (err) { showToast("Erreur : " + err.message, "error"); }
  });
}

// ── Navigation modale fil de l'eau ────────────────────────────
window._modalNavStack = [];

function _modalNavHeader(canGoBack, title) {
  const backBtn = canGoBack
    ? `<button class="modal-nav-back" onclick="popModalNav()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg> Retour</button>`
    : `<div style="min-width:4.5rem"></div>`;
  return `<div class="modal-nav-header">
    ${backBtn}
    <div class="modal-nav-title">${escapeHtml(title)}</div>
    <button class="modal-nav-close" onclick="closeModal()" title="Fermer">✕</button>
  </div>`;
}

function openModalNav(title, html) {
  window._modalNavStack = [{ title, html }];
  document.getElementById("modal-body").innerHTML = _modalNavHeader(false, title) + html;
  document.getElementById("modal-overlay").classList.add("show");
  uiDialogOpen(document.getElementById("modal-overlay"), closeModal);
}


function popModalNav() {
  if (window._modalNavStack.length <= 1) { closeModal(); return; }
  window._modalNavStack.pop();
  const prev = window._modalNavStack[window._modalNavStack.length - 1];
  const canGoBack = window._modalNavStack.length > 1;
  document.getElementById("modal-body").innerHTML = _modalNavHeader(canGoBack, prev.title) + prev.html;
}

// ── Modal générique ───────────────────────────────────────────

function showModal(html) {
  document.getElementById("modal-body").innerHTML = html;
  const overlay = document.getElementById("modal-overlay");
  overlay.classList.add("show");
  uiDialogOpen(overlay, closeModal);
}

function closeModal() {
  document.getElementById("modal-overlay").classList.remove("show");
  uiDialogClose(document.getElementById("modal-overlay"));
  document.getElementById("modal-body").innerHTML = "";
  window._modalNavStack = [];
}

// Fiches et formulaires partagent le même cycle clavier et retour de focus.
function uiDialogOpen(box, close) {
  if (!box._dialogActive) {
    box._returnFocus = document.activeElement;
    box._parentDialog = document.activeElement && document.activeElement.closest('[role="dialog"]');
    if (box._parentDialog && box._parentDialog !== box) box._parentDialog.inert = true;
  }
  box._dialogActive = true;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  const heading = box.querySelector("h2, h3");
  if (heading) {
    heading.id = heading.id || box.id + "-title";
    box.setAttribute("aria-labelledby", heading.id);
  } else box.setAttribute("aria-label", "Détails");
  box.onkeydown = event => {
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      // Les formulaires gardent la protection existante contre la fermeture accidentelle.
      if (box.id !== "modal-overlay") close();
      return;
    }
    if (event.key !== "Tab") return;
    const controls = [...box.querySelectorAll('button, a[href], input, select, textarea, summary, [tabindex="0"]')]
      .filter(el => !el.disabled && el.getClientRects().length && !el.closest("[hidden]"));
    if (!controls.length) { event.preventDefault(); return; }
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || !box.contains(document.activeElement))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !box.contains(document.activeElement))) {
      event.preventDefault(); first.focus();
    }
  };
  const first = box.querySelector("button, input, select, textarea, [tabindex='0']");
  if (first) first.focus();
}
function uiDialogClose(box) {
  box._dialogActive = false;
  if (box._parentDialog && box._parentDialog !== box) box._parentDialog.inert = false;
  box._parentDialog = null;
  if (box._returnFocus && box._returnFocus.isConnected) box._returnFocus.focus();
  box._returnFocus = null;
}


// ============================================================
// PAGE : PROSPECTION
// ============================================================


// ── Vue principale : liste des tournées ───────────────────────

// ── Hub Offres & Candidatures (canal réactif) ─────────────────


// ── Hub Prospection (canaux proactifs) ────────────────────────


// ════════════════════════════════════════════════════════════════════
//  BILAN — Section repliable « 📧 Activité Gmail »
//  Snapshot indexé des emails emploi (table job_emails), alimenté par
//  l'action Edge index_job_emails. Stats calculées côté client →
//  filtre temporel instantané (sans re-scan Gmail).
// ════════════════════════════════════════════════════════════════════

// Métadonnées d'affichage des catégories (libellé, couleur, emoji)
const EMAIL_CAT_META = {
  alerte_offre:        { l: "Alertes d'offres",      c: "#2563EB", e: "🔔" },
  candidature_envoyee: { l: "Candidatures",          c: "#7C3AED", e: "📤" },
  convocation:         { l: "Convocations entretien", c: "#059669", e: "📅" },
  reponse_positive:    { l: "Réponses positives",    c: "#16A34A", e: "🎉" },
  refus:               { l: "Refus",                 c: "#DC2626", e: "🚫" },
  relance:             { l: "Relances",              c: "#D97706", e: "🔁" },
  formation:           { l: "Formations",            c: "#0891B2", e: "🎓" },
  compte_notif:        { l: "Notifications comptes", c: "#6B7280", e: "🔧" },
  autre_emploi:        { l: "Autres (emploi)",       c: "#9CA3AF", e: "✉️" },
};

// Seuil de détection des « offres fantômes » : une même offre vue ≥ minCount
// fois sur une période d'au moins minSpanDays jours.
const GHOST_THRESHOLD = { minCount: 3, minSpanDays: 30 };

const EMAIL_PLATFORM_LABELS = {
  linkedin: "LinkedIn", indeed: "Indeed", hellowork: "HelloWork", meteojob: "MétéoJob",
  welcome: "Welcome to the Jungle", apec: "APEC", france_travail: "France Travail",
  randstad: "Randstad", monster: "Monster", cadremploi: "Cadremploi",
  glassdoor: "Glassdoor", jobteaser: "JobTeaser", talent: "Talent.com", keljob: "Keljob",
  autre: "Autres",
};

// Périodes disponibles pour le filtre temporel
const EMAIL_PERIODS = [
  { k: "all",  l: "Tout" },
  { k: "2023", l: "2023" },
  { k: "2024", l: "2024" },
  { k: "2025", l: "2025" },
  { k: "2026", l: "2026" },
  { k: "12m",  l: "12 mois" },
  { k: "6m",   l: "6 mois" },
  { k: "3m",   l: "3 mois" },
];


// ── Vue détail d'une tournée ──────────────────────────────────


// ── Formulaire tournée ────────────────────────────────────────


// ── Formulaire ajout d'entreprise ─────────────────────────────


// ── Formulaire enregistrement du résultat de visite ───────────


// ── Conversion visite → candidature ──────────────────────────


// ============================================================
// RECHERCHE D'ENTREPRISES POUR PROSPECTION (Leaflet + API Gov)
// ============================================================


// ── Géocodage ville (communes) ────────────────────────────────
async function geocodeCity(zone) {
  try {
    const r = await fetch("https://api-adresse.data.gouv.fr/search/?q=" + encodeURIComponent(zone) + "&type=municipality&limit=1");
    const d = await r.json();
    if (d.features?.length > 0) {
      const [lng, lat] = d.features[0].geometry.coordinates;
      const props = d.features[0].properties;
      // Extraire le code département (2 premiers chiffres du code INSEE ou du CP)
      const code  = props.citycode || props.postcode || "";
      const dept  = code.slice(0, 2);
      return { lat, lng, label: props.label || zone, dept };
    }
  } catch (_) {}
  return null;
}


// ── Distance haversine (km) ───────────────────────────────────
function haversineKm(lat1, lng1, lat2, lng2) {
  const R    = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a    = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180)
    * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.asin(Math.sqrt(a));
}

// ── Correspondance taxonomique ────────────────────────────────
/**
 * Recherche dans PROSPECTION_TAXONOMY les entrées correspondant au terme saisi.
 * Retourne : { matches, allNaf (top codes par fréquence), allKeywords }
 */

// ── Page recherche (layout Google Maps) ──────────────────────


// ── Moteur de recherche multi-sources ────────────────────────


// ── Liste des offres ──────────────────────────────────────────


// ── Carte des offres ──────────────────────────────────────────


// ── Sélection d'une offre ─────────────────────────────────────


// ── Focus sur la carte ────────────────────────────────────────


// ── Ajouter les offres sélectionnées à une tournée ────────────


// ── Appel API + géocodage + filtrage rayon ────────────────────


// ── Pills filtres taxonomie ───────────────────────────────────


function _getVisibleCompanies() {
  var active = window._csTaxoActive;
  return (window._csCompanies || []).filter(function(c) {
    if (!active) return true;
    if (!c.matchIdxs || !c.matchIdxs.length) return active.has("others");
    return c.matchIdxs.some(function(i) { return active.has(i); });
  });
}

function _updateCountLabel() {
  var el  = document.getElementById("cs-count");
  if (!el) return;
  var tab = window._csActiveTab || 'companies';

  if (tab === 'jobs') {
    var n = (window._csJobOffers || []).length;
    el.textContent = n + " offre" + (n > 1 ? "s" : "") + " d\u2019emploi publi\u00e9e" + (n > 1 ? "s" : "");
  } else if (tab === 'selection') {
    var n = window._csSelected ? window._csSelected.size : 0;
    el.textContent = n + " entreprise" + (n > 1 ? "s" : "") + " s\u00e9lectionn\u00e9e" + (n > 1 ? "s" : "");
  } else {
    var visible = _getVisibleCompanies();
    var geo     = visible.filter(function(c){ return c.lat; }).length;
    el.textContent =
      visible.length + " entreprise" + (visible.length > 1 ? "s" : "") +
      (window._csCityCenter ? " dans " + window._csRadius + "\u00a0km" : "") +
      " \u00b7 " + geo + " g\u00e9olocalis\u00e9e" + (geo > 1 ? "s" : "");
  }
}


// ── Carte Leaflet ─────────────────────────────────────────────

function _makeCompanyIcon(bg, txt, size) {
  return L.divIcon({
    className: "",
    html: '<div style="background:' + bg + ';color:white;border-radius:50%;width:' + size + 'px;height:' + size + 'px;display:flex;align-items:center;justify-content:center;font-size:' + Math.floor(size * 0.48) + 'px;box-shadow:0 2px 6px rgba(0,0,0,0.3);border:2px solid white">' + txt + '</div>',
    iconSize:   [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function initCompanyMap(companies, existingVisits, cityCenter, radius) {
  var mapEl = document.getElementById("cs-map");
  if (!mapEl) return;

  if (typeof L === "undefined") {
    mapEl.innerHTML = '<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted)">Leaflet non charg\u00e9.</div>';
    return;
  }

  if (window._leafletMap) { window._leafletMap.remove(); window._leafletMap = null; }

  var map = L.map("cs-map");
  window._leafletMap = map;

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '\u00a9 <a href="https://openstreetmap.org">OpenStreetMap</a>',
    maxZoom: 19,
  }).addTo(map);

  if (cityCenter && radius) {
    L.circle([cityCenter.lat, cityCenter.lng], {
      radius: radius * 1000, color: "#3B82F6", fillColor: "#3B82F6",
      fillOpacity: 0.06, weight: 1.5, dashArray: "6 4",
    }).addTo(map);
    L.circleMarker([cityCenter.lat, cityCenter.lng], {
      radius: 5, color: "#1D4ED8", fillColor: "#1D4ED8", fillOpacity: 0.9, weight: 2,
    }).addTo(map).bindTooltip(cityCenter.label || "Centre");
  }

  var iconBlue     = _makeCompanyIcon("#3B82F6", "\uD83C\uDFE2", 28);
  var iconGreen    = _makeCompanyIcon("#10B981", "\u2705", 28);
  var iconSelected = _makeCompanyIcon("#1D4ED8", "\u2713", 32);

  window._csMarkers = {};
  var bounds = cityCenter ? [[cityCenter.lat, cityCenter.lng]] : [];

  companies.filter(function(c){ return c.lat && c.lng; }).forEach(function(c) {
    var icon  = c.alreadyAdded ? iconGreen : iconBlue;
    var dist  = c.dist != null ? " \u00b7 " + c.dist.toFixed(1) + " km" : "";
    var popup = L.popup({ maxWidth: 230 }).setContent(function() {
      var div = document.createElement("div");
      div.innerHTML =
        '<strong style="font-size:0.84rem">' + escapeHtml(c.name) + '</strong><br>' +
        '<span style="font-size:0.74rem;color:#6B7280">' + escapeHtml(c.address) + dist + '</span>' +
        '<div style="margin-top:0.38rem">' +
        (c.alreadyAdded
          ? '<span style="color:#10B981;font-size:0.78rem">\u2705 D\u00e9j\u00e0 dans la tourn\u00e9e</span>'
          : '<button onclick="toggleCompanySelection(' + c.idx + ')" style="padding:0.26rem 0.55rem;background:#3B82F6;color:white;border:none;border-radius:4px;cursor:pointer;font-size:0.77rem">' +
            ((window._csSelected && window._csSelected.has(c.idx)) ? '\u2713 S\u00e9lectionn\u00e9e' : 'S\u00e9lectionner') +
            '</button>') +
        '</div>';
      return div;
    });
    var marker = L.marker([c.lat, c.lng], { icon: icon }).addTo(map).bindPopup(popup);
    marker.on("click", function() {
      var el = document.getElementById("cs-item-" + c.idx);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    bounds.push([c.lat, c.lng]);
    window._csMarkers[c.idx] = { marker: marker, iconBlue: iconBlue, iconGreen: iconGreen, iconSelected: iconSelected };
  });

  if (bounds.length > 1) {
    map.fitBounds(bounds, { padding: [50, 50], maxZoom: 13 });
  } else if (cityCenter) {
    map.setView([cityCenter.lat, cityCenter.lng], 12);
  } else {
    map.setView([46.2, 2.2], 6);
  }
}

// ── Géocodage différé des entreprises sans coordonnées ────────
// Appelée après initCompanyMap — ajoute les markers manquants
// au fur et à mesure que l'API Adresse répond (non bloquant).


// ── Toggle source (Registre / La Bonne Boite) ─────────────────


// ── Couche offres France Travail sur la carte ─────────────────


// ── Onglets et barre de résumé ────────────────────────────────


// ── Liste des offres d'emploi ─────────────────────────────────


// ── Liste des entreprises sélectionnées ───────────────────────

function renderSelectionList() {
  var listEl = document.getElementById("cs-list");
  if (!listEl) return;

  var companies = window._csCompanies || [];
  var selected  = window._csSelected  || new Set();
  var toShow    = Array.from(selected).map(function(i){ return companies[i]; }).filter(Boolean);

  if (toShow.length === 0) {
    listEl.innerHTML =
      '<div style="padding:1.5rem 1rem;text-align:center;color:var(--text-muted)">' +
      '<div style="font-size:2rem;margin-bottom:0.5rem">\uD83D\uDCCB</div>' +
      '<p style="font-size:0.82rem;margin:0 0 0.75rem">Aucune entreprise s\u00e9lectionn\u00e9e.</p>' +
      '<p style="font-size:0.76rem;color:#9CA3AF">Cochez des entreprises dans l\u2019onglet \u00ab\u00a0Entreprises\u00a0\u00bb.</p>' +
      '</div>';
    return;
  }

  listEl.innerHTML = toShow.map(function(c) {
    var dist = c.dist != null ? '<span style="font-size:0.68rem;color:#3B82F6;font-weight:500">' + c.dist.toFixed(1) + ' km</span>' : "";
    return '<div class="card" style="padding:0.42rem 0.55rem;flex-shrink:0;display:flex;align-items:center;gap:0.5rem">' +
      '<div style="min-width:0;flex:1">' +
      '<div style="font-weight:600;font-size:0.8rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(c.name) + '</div>' +
      (c.address ? '<div style="font-size:0.7rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escapeHtml(c.address) + '</div>' : '') +
      '<div style="display:flex;gap:0.3rem;flex-wrap:wrap;margin-top:0.1rem">' + dist + '</div>' +
      '</div>' +
      '<button onclick="toggleCompanySelection(' + c.idx + ')" style="flex-shrink:0;font-size:0.72rem;padding:0.2rem 0.45rem;border:1px solid #FCA5A5;border-radius:6px;background:#FEF2F2;color:#DC2626;cursor:pointer">\u00d7 Retirer</button>' +
      '</div>';
  }).join("");
}

// ── Focus offre sur la carte ──────────────────────────────────


// ── Prospecter depuis une offre ───────────────────────────────


// ── Liste latérale ────────────────────────────────────────────


// ── Sélection / désélection ───────────────────────────────────

function toggleCompanySelection(idx) {
  if (!window._csCompanies || !window._csSelected) return;
  var c = window._csCompanies[idx];
  if (!c || c.alreadyAdded) return;

  if (window._csSelected.has(idx)) window._csSelected.delete(idx);
  else                              window._csSelected.add(idx);

  var selected = window._csSelected.has(idx);
  var cb   = document.getElementById("cs-check-" + idx);
  var card = document.getElementById("cs-item-" + idx);
  if (cb)   cb.checked = selected;
  if (card) {
    card.style.background = selected ? "#EFF6FF" : "";
    card.style.border     = selected ? "1px solid #3B82F6" : "";
  }

  var m = window._csMarkers && window._csMarkers[idx];
  if (m) {
    m.marker.setIcon(selected ? m.iconSelected : (c.alreadyAdded ? m.iconGreen : m.iconBlue));
    if (selected) m.marker.openPopup();
  }

  var count = window._csSelected.size;
  var btn   = document.getElementById("cs-add-btn");
  if (btn) {
    btn.style.display = count > 0 ? "" : "none";
    btn.textContent   = (window._csTourId ? "Ajouter (" : "Cr\u00e9er une tourn\u00e9e (") + count + ")";
  }

  // Rafraîchir l'onglet Sélection si actif
  if (window._csActiveTab === 'selection') {
    renderSelectionList();
    _updateCountLabel();
  }
}

// ── Ajout groupé dans la tournée ──────────────────────────────


// ── Modal nommage + création tournée depuis sélection ─────────


// ── Breadcrumb prospection ────────────────────────────────────
// items : [{ label, onclick? }]  — dernier item = page courante (non cliquable)
// compact : true pour les panneaux pleine hauteur


// ── Liste des tournées ────────────────────────────────────────


// ── Mode terrain : carte + actions rapides ────────────────────


// ── Auto-complétion de tournée ────────────────────────────────


// ── Saisie rapide en mode terrain ─────────────────────────────


// ── Série AT : Tournée terrain & relances ─────────────────────


// ============================================================
// INBOX EMPLOI — Gmail -> CRM
// ============================================================


// ============================================================
// IMPORT EXCEL — Série AV
// ============================================================


// ============================================================
// CRM DRAWER — Panel latéral fiche entreprise
// ============================================================


// ─────────────────────────────────────────────────────────────────
// CRM Drawer — Nouveau modèle (table companies)
// ─────────────────────────────────────────────────────────────────


// ── SVG icônes directionnelles ────────────────────────────────
const _ICON = {
  // Appel sortant : combiné + flèche diagonale ↗ (vert)
  callOut: `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#16A34A" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.14 12 19.79 19.79 0 0 1 1.07 3.4 2 2 0 0 1 3.04 1.22h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L7.09 9.1a16 16 0 0 0 6 6l1.24-1.2a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7a2 2 0 0 1 1.75 2.03z"/>
    <polyline points="16 2 22 2 22 8"/><line x1="17" y1="7" x2="22" y2="2"/>
  </svg>`,
  // Appel entrant : combiné + flèche diagonale ↙ (rouge) — miroir exact de callOut
  callIn: `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#DC2626" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.14 12 19.79 19.79 0 0 1 1.07 3.4 2 2 0 0 1 3.04 1.22h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L7.09 9.1a16 16 0 0 0 6 6l1.24-1.2a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7a2 2 0 0 1 1.75 2.03z"/>
    <polyline points="22 7 17 7 17 2"/><line x1="22" y1="2" x2="17" y2="7"/>
  </svg>`,
  // Email sortant : enveloppe + flèche ↑ (bleu)
  emailOut: `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#2563EB" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
    <polyline points="22 6 12 13 2 6"/>
    <line x1="12" y1="3" x2="12" y2="9"/><polyline points="9 6 12 3 15 6"/>
  </svg>`,
  // Email entrant : enveloppe + flèche ↓ (violet)
  emailIn: `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#7C3AED" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/>
    <polyline points="22 6 12 13 2 6"/>
    <line x1="12" y1="10" x2="12" y2="16"/><polyline points="9 13 12 16 15 13"/>
  </svg>`,
  // Relance sortante
  followup: `<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#D97706" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>
    <line x1="12" y1="2" x2="12" y2="4"/>
  </svg>`,
};


// ============================================================
// GOOGLE CALENDAR — Connexion OAuth + sync silencieux
// ============================================================

async function loadGcalSettingsZone(userId) {
  const zone = document.getElementById("gcal-settings-zone");
  if (!zone) return;
  try {
    const status = await gcalStatus();
    window._gcalConnected = !!status.connected;
    if (status.connected) {
      zone.innerHTML = `
        <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap">
          <span style="color:#059669;font-weight:700">✅ Connecté</span>
          <span style="color:#6B7280;font-size:0.88rem">Un calendrier dédié "Knockin Every Door" est actif dans ton Google Calendar.</span>
        </div>
        <p style="color:#6B7280;font-size:0.85rem;margin-top:0.5rem">Tous tes rendez-vous et actions planifiées se synchronisent automatiquement.</p>
        <button class="btn btn-secondary" style="margin-top:0.75rem" onclick="disconnectGcal('${userId}')">Déconnecter</button>`;
    } else if (status.needsReconnect) {
      zone.innerHTML = `
        <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap">
          <span style="color:#B45309;font-weight:700">⚠️ Connexion expirée</span>
          <span style="color:#6B7280;font-size:0.88rem">Google a invalidé l'autorisation — la synchronisation est en pause.</span>
        </div>
        <p style="color:#6B7280;font-size:0.85rem;margin-top:0.5rem">Reconnecte ton compte pour relancer la synchronisation (tes données dans l'app sont intactes).</p>
        <button class="btn btn-primary" style="margin-top:0.75rem" onclick="connectGcal('${userId}')">🔗 Reconnecter Google Calendar</button>`;
    } else {
      zone.innerHTML = `
        <p style="color:#6B7280;font-size:0.88rem;margin-bottom:0.75rem">Connecte ton Google Calendar pour synchroniser automatiquement tous tes rendez-vous (entretiens, appels, relances…) dans un calendrier dédié.</p>
        <button class="btn btn-primary" onclick="connectGcal('${userId}')">🔗 Connecter Google Calendar</button>`;
    }
  } catch (_) {
    zone.innerHTML = `<p style="color:#9CA3AF;font-size:0.85rem">Service temporairement indisponible.</p>`;
  }
}

// Alerte « reconnexion Google requise » : bandeau dans l'agenda (si visible) + toast (1×/session).
// Sans ça, un refresh token mort rend la synchro silencieusement inopérante.
function _gcalWarnReconnect() {
  const zone = document.getElementById("calendar-zone");
  if (zone && !document.getElementById("gcal-reconnect-banner")) {
    const div = document.createElement("div");
    div.id = "gcal-reconnect-banner";
    div.style.cssText = "background:#FEF3C7;border:1px solid #F59E0B;color:#92400E;padding:0.6rem 0.9rem;border-radius:8px;margin-bottom:0.75rem;display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;font-size:0.9rem";
    div.innerHTML = `⚠️ La connexion Google a expiré — la synchronisation est en pause.
      <button class="btn btn-primary btn-sm" onclick="navigate('settings')">Reconnecter dans Paramètres</button>`;
    zone.parentNode.insertBefore(div, zone);
  }
  if (!window._gcalReconnectWarned) {
    window._gcalReconnectWarned = true;
    showToast("⚠️ Connexion Google expirée — reconnecte Google dans Paramètres.", "error");
  }
}

async function connectGcal(userId) {
  try {
    const returnUrl = window.location.href.split(/[#?]/)[0];
    const url = await gcalGetAuthUrl(returnUrl);
    window.location.href = url;
  } catch (e) {
    showToast("Erreur : " + e.message, "error");
  }
}

async function disconnectGcal(userId) {
  if (!confirm("Déconnecter Google Calendar ?")) return;
  try {
    await gcalDisconnect();
    window._gcalConnected = false;
    showToast("Google Calendar déconnecté.");
    await renderSettings(userId);
  } catch (e) {
    showToast("Erreur : " + e.message, "error");
  }
}


// ============================================================
// CALENDRIER — Vue mensuelle des actions planifiées
// ============================================================

const _CAL_COLORS = {
  interview:    { bg: "#EDE9FE", color: "#5B21B6", border: "#7C3AED" },
  call:         { bg: "#DBEAFE", color: "#1E40AF", border: "#2563EB" },
  email:        { bg: "#D1FAE5", color: "#065F46", border: "#059669" },
  followup:     { bg: "#FEF3C7", color: "#92400E", border: "#D97706" },
  task:         { bg: "#F3F4F6", color: "#374151", border: "#9CA3AF" },
  acknowledged: { bg: "#FCE7F3", color: "#9D174D", border: "#DB2777" },
  offer:        { bg: "#ECFDF5", color: "#064E3B", border: "#10B981" },
  rejected:     { bg: "#FEE2E2", color: "#991B1B", border: "#EF4444" },
};

function _calColor(type) {
  return _CAL_COLORS[type] || _CAL_COLORS.task;
}

// Style additionnel d'une pastille selon l'état (frise CRM passé/futur).
function _calStateStyle(state) {
  switch (state) {
    case "done":        return { css: "opacity:0.55;",                        prefix: "✓ ", prefixTitle: "Fait — " };
    case "cancelled":   return { css: "opacity:0.5;text-decoration:line-through;", prefix: "",   prefixTitle: "Annulé — " };
    case "rescheduled": return { css: "",                                      prefix: "🔄 ", prefixTitle: "Reporté — " };
    default:            return { css: "",                                      prefix: "",   prefixTitle: "À venir — " };  // upcoming
  }
}

// ── Synchronisation Google Calendar « Knockin Every Door » (bidirectionnelle) ──

// Types d'appointment qui méritent une place dans l'agenda Google (vrais créneaux datés).
// Exclut candidatures, emails loggés et le fourre-tout « autre » (suivi CRM, pas des rendez-vous).
const _SYNC_APPT_TYPES = new Set(["entretien", "appel_sortant", "appel_entrant", "visite_terrain", "salon"]);
function _isSyncableAppt(a) {
  return !!a && _SYNC_APPT_TYPES.has(a.appt_type);
}

// PUSH : envoie un appointment vers Google (création ou mise à jour), stocke google_event_id.
// Si l'appointment n'est pas un vrai RDV (ex : candidature), il n'est pas poussé — et s'il
// avait déjà été synchronisé, son event Google est retiré.
async function _syncPushAppt(a) {
  if (typeof CONFIG !== "undefined" && !CONFIG.GOOGLE_SYNC_ACTIF) return;   // v1.25 : synchro désactivée
  if (!a || !a.scheduled_at) return;
  if (!_isSyncableAppt(a)) {
    if (a.google_event_id) {
      try { await gcalDeleteEvent(a.google_event_id); } catch (_) {}
      try { await updateAppointment(a.id, { google_event_id: null }); } catch (_) {}
    }
    return;
  }
  // Charge la fiche complète (entreprise + contacts) pour un événement Google riche.
  let full = a;
  try { full = await getAppointment(a.id) || a; } catch (_) {}
  const payload = _gcalPayloadFromAppt(full);
  try {
    if (a.google_event_id) {
      await gcalUpdateEvent({ googleEventId: a.google_event_id, ...payload });
      // Rafraîchit updated_at local : sans ça, l'event Google paraît « plus récent » au
      // prochain pull et son titre décoré écraserait le titre du RDV (écho).
      try { await updateAppointment(a.id, { google_event_id: a.google_event_id }); } catch (_) {}
    } else {
      const id = await gcalCreateEvent(payload);
      if (id) await updateAppointment(a.id, { google_event_id: id });
    }
  } catch (_) { /* synchro non bloquante */ }
}

// PUSH : envoie une tâche datée vers Google.
async function _syncPushTask(t) {
  if (typeof CONFIG !== "undefined" && !CONFIG.GOOGLE_SYNC_ACTIF) return;   // v1.25 : synchro désactivée
  if (!t || !t.due_date) return;
  const payload = {
    title:       (t.title || "Tâche") + " (à faire)",
    date:        t.due_date,
    durationMin: 30,
    description: t.notes || undefined,
  };
  try {
    if (t.google_event_id) {
      await gcalUpdateEvent({ googleEventId: t.google_event_id, ...payload });
      // Même anti-écho que pour les RDV : le local redevient la version la plus récente.
      try { await updateTask(t.id, { google_event_id: t.google_event_id }); } catch (_) {}
    } else {
      const id = await gcalCreateEvent(payload);
      if (id) await updateTask(t.id, { google_event_id: id });
    }
  } catch (_) {}
}

// PUSH : supprime l'event Google lié (sur suppression d'un RDV dans l'app).
async function _syncDeleteAppt(googleEventId) {
  if (typeof CONFIG !== "undefined" && !CONFIG.GOOGLE_SYNC_ACTIF) return;   // v1.25 : synchro désactivée
  if (!googleEventId) return;
  try { await gcalDeleteEvent(googleEventId); } catch (_) {}
}

// PULL : importe/maj/supprime les events depuis le calendrier Google KED (bilatéral).
async function _syncPullFromGoogle(userId) {
  let events = [];
  try { events = await gcalListEvents(); } catch (_) { return { imported: 0, updated: 0, deleted: 0 }; }
  const [appts, tasks] = await Promise.all([
    getAppointments(userId).catch(() => []),
    getTasks(userId).catch(() => []),
  ]);
  const byGid = new Map(appts.filter(a => a.google_event_id).map(a => [a.google_event_id, a]));
  const taskByGid = new Map(tasks.filter(t => t.google_event_id).map(t => [t.google_event_id, t]));
  const presentIds = new Set(events.map(e => e.googleEventId));
  const nowIso = new Date().toISOString();
  // Tolérance entre l'horloge Google et celle de Supabase : un event n'est considéré
  // « plus récent » que s'il dépasse la version locale d'au moins 60 s.
  const CLOCK_TOLERANCE_MS = 60_000;
  let imported = 0, updated = 0, deleted = 0;

  for (const ev of events) {
    if (!ev.start) continue;
    // Event « journée entière » (date sans heure) : interprété à minuit LOCAL
    // (new Date("2026-06-15") donnerait minuit UTC → le RDV glisserait d'un jour à l'affichage).
    const startIso = (/^\d{4}-\d{2}-\d{2}$/.test(ev.start)
      ? new Date(ev.start + "T00:00:00")
      : new Date(ev.start)).toISOString();

    // Event issu d'une TÂCHE de l'app : maj éventuelle de l'échéance, jamais réimporté en RDV
    // (sans ce garde-fou, chaque tâche datée revenait en doublon « entretien » à chaque pull).
    const linkedTask = taskByGid.get(ev.googleEventId);
    if (linkedTask) {
      const gUpd = ev.updated ? new Date(ev.updated).getTime() : 0;
      const lUpd = linkedTask.updated_at ? new Date(linkedTask.updated_at).getTime() : 0;
      if (gUpd > lUpd + CLOCK_TOLERANCE_MS &&
          (linkedTask.due_date || "").slice(0, 16) !== startIso.slice(0, 16)) {
        await updateTask(linkedTask.id, { due_date: startIso }).catch(() => {});
        updated++;
      }
      continue;
    }

    const existing = byGid.get(ev.googleEventId);

    if (existing) {
      // Event déjà lié : dernière écriture gagne (Google plus récent que le local).
      const gUpd = ev.updated ? new Date(ev.updated).getTime() : 0;
      const lUpd = existing.updated_at ? new Date(existing.updated_at).getTime() : 0;
      if (gUpd > lUpd + CLOCK_TOLERANCE_MS) {
        const changed = {};
        // Le titre poussé vers Google est décoré (« 🎙 Entretien · ACME ») : il n'écrase le
        // titre local que si l'utilisateur a réellement renommé l'event dans Google.
        const pushedTitle = _gcalPayloadFromAppt(existing).title;
        if (ev.summary && ev.summary !== pushedTitle && (existing.title || "") !== ev.summary) changed.title = ev.summary;
        if ((existing.scheduled_at || "").slice(0, 16) !== startIso.slice(0, 16)) changed.scheduled_at = startIso;
        if ((existing.address || "") !== (ev.location || "")) changed.address = ev.location || null;
        if (Object.keys(changed).length) { await updateAppointment(existing.id, changed).catch(() => {}); updated++; }
      }
      continue;
    }

    // Event créé directement dans Google → créer un appointment lié (anti-réécho via google_event_id).
    try {
      await createAppointment(userId, {
        title:        ev.summary || "Rendez-vous",
        appt_type:    "entretien",   // type RDV synchronisable → round-trip stable Google ↔ app
        channel:      "autre",
        status:       startIso < nowIso ? "done" : "scheduled",
        scheduled_at: startIso,
        address:      ev.location || null,
        notes:        ev.description || null,
        google_event_id: ev.googleEventId,
      }, []);
      imported++;
    } catch (_) {}
  }

  // Suppression bilatérale : un RDV/tâche lié dont l'event Google a disparu (dans la fenêtre
  // de synchro) est supprimé dans l'app. Garde-fou : on ne touche à rien si Google renvoie 0 event
  // (anomalie réseau probable plutôt qu'un calendrier réellement vidé).
  if (events.length > 0) {
    const now = Date.now();
    const winMin = now - 1095 * 86400_000, winMax = now + 365 * 86400_000;
    const inWindow = (iso) => { const t = new Date(iso).getTime(); return !isNaN(t) && t >= winMin && t <= winMax; };
    for (const a of appts) {
      if (!a.google_event_id || presentIds.has(a.google_event_id)) continue;
      if (!a.scheduled_at || !inWindow(a.scheduled_at)) continue;
      try { await deleteAppointment(a.id); deleted++; } catch (_) {}
    }
    for (const t of tasks) {
      if (!t.google_event_id || presentIds.has(t.google_event_id)) continue;
      if (!t.due_date || !inWindow(t.due_date)) continue;
      try { await deleteTask(t.id); deleted++; } catch (_) {}
    }
  }
  return { imported, updated, deleted };
}

// Cœur de la synchro : backfill PUSH (RDV + tâches datées), retrait des non-RDV, puis PULL.
// onProgress(msg) optionnel. Retourne les compteurs, ou null si une synchro est déjà en cours
// (verrou : deux synchros simultanées — manuelle + auto — poussaient les mêmes RDV deux fois
// avant que google_event_id ne soit stocké → events dupliqués dans Google).
async function _doGoogleSync(userId, onProgress) {
  if (window._gSyncBusy) return null;
  window._gSyncBusy = true;
  try {
    const setMsg = (m) => { if (onProgress) onProgress(m); };
    const [appts, tasks] = await Promise.all([
      getAppointments(userId).catch(() => []),
      getTasks(userId).catch(() => []),
    ]);
    const toPush = [
      ...appts.filter(a => a.scheduled_at && _isSyncableAppt(a) && !a.google_event_id).map(a => ({ item: a, isTask: false })),
      ...tasks.filter(t => t.due_date && !t.google_event_id).map(t => ({ item: t, isTask: true })),
    ];
    const toRemove = appts.filter(a => !_isSyncableAppt(a) && a.google_event_id);

    let pushed = 0;
    for (const { item, isTask } of toPush) {
      if (isTask) await _syncPushTask(item); else await _syncPushAppt(item);
      pushed++; setMsg(`Envoi vers Google… ${pushed}/${toPush.length}`);
    }
    let removed = 0;
    for (const a of toRemove) {
      await _syncDeleteAppt(a.google_event_id);
      await updateAppointment(a.id, { google_event_id: null }).catch(() => {});
      removed++; setMsg(`Nettoyage des candidatures dans Google… ${removed}/${toRemove.length}`);
    }
    setMsg("Récupération depuis Google…");
    const { imported, updated, deleted } = await _syncPullFromGoogle(userId);
    return { pushed, removed, imported, updated, deleted };
  } finally {
    window._gSyncBusy = false;
  }
}

// Synchro manuelle (bouton) : avec modale + toast.
async function syncGoogleCalendar(userId) {
  let status = null;
  try { status = await gcalStatus(); } catch (_) {}
  if (status && status.needsReconnect) {
    _gcalWarnReconnect();
    showToast("⚠️ La connexion Google a expiré — reconnecte Google dans Paramètres → Google.", "error");
    return;
  }
  if (!status || !status.connected) {
    showToast("Connectez d'abord Google dans Paramètres → Google.", "error");
    return;
  }
  showModal(`<div style="text-align:center;padding:1.75rem"><div class="spinner"></div><p style="margin-top:0.75rem;color:#6B7280" id="sync-msg">Synchronisation en cours…</p></div>`);
  try {
    const c = await _doGoogleSync(userId, (m) => { const el = document.getElementById("sync-msg"); if (el) el.textContent = m; });
    closeModal();
    if (!c) { showToast("Une synchronisation est déjà en cours, réessayez dans un instant.", "info"); return; }
    showToast(`Synchronisation Google ✓ — ${c.pushed} envoyé(s), ${c.imported} importé(s)${c.deleted ? `, ${c.deleted} supprimé(s)` : ""}${c.removed ? `, ${c.removed} candidature(s) retirée(s)` : ""}`);
  } catch (e) {
    closeModal();
    showToast("Erreur de synchronisation : " + (e.message || e), "error");
  }
  renderCalendar(userId);
}

// Synchro AUTOMATIQUE en arrière-plan : silencieuse, throttlée (90 s), au chargement de l'agenda.
async function _autoSyncGoogle(userId) {
  if (typeof CONFIG !== "undefined" && !CONFIG.GOOGLE_SYNC_ACTIF) return;   // v1.25 : synchro désactivée
  if (window._gSyncBusy) return;   // une synchro (manuelle ou auto) est déjà en cours
  if (Date.now() - (window._lastAutoSync || 0) < 90_000) return;   // throttle
  let status = null;
  try { status = await gcalStatus(); } catch (_) { return; }
  if (status && status.needsReconnect) { _gcalWarnReconnect(); return; }
  if (!status || !status.connected) return;
  window._lastAutoSync = Date.now();
  try {
    const c = await _doGoogleSync(userId);
    // Re-render seulement si du nouveau est arrivé et qu'on est toujours sur l'agenda.
    if (c && (c.imported || c.updated || c.removed || c.deleted) && document.getElementById("calendar-zone")) {
      renderCalendar(userId);
    }
  } catch (_) {}
}

// Supprime les événements en double dans le calendrier Google KED.
// Doublon = même titre + même horaire (à la minute). Garde le 1er, supprime les autres,
// et relie les RDV de l'app à l'événement conservé (évite la recréation au prochain sync).
async function nettoyerDoublonsGoogle(userId) {
  let status = null;
  try { status = await gcalStatus(); } catch (_) {}
  if (!status || !status.connected) { showToast("Connectez d'abord Google dans Paramètres → Google.", "error"); return; }

  showModal(`<div style="text-align:center;padding:1.75rem"><div class="spinner"></div><p style="margin-top:0.75rem;color:#6B7280" id="dedup-msg">Recherche des doublons…</p></div>`);
  const setMsg = (m) => { const el = document.getElementById("dedup-msg"); if (el) el.textContent = m; };

  let events = [];
  try { events = await gcalListEvents(); }
  catch (e) { closeModal(); showToast("Erreur : " + (e.message || e), "error"); return; }

  const keptByKey = new Map();   // clé → googleEventId conservé
  const dups = [];               // { id, keptId }
  for (const ev of events) {
    if (!ev.start) continue;
    const key = (ev.summary || "").trim().toLowerCase() + "|" + new Date(ev.start).toISOString().slice(0, 16);
    if (keptByKey.has(key)) dups.push({ id: ev.googleEventId, keptId: keptByKey.get(key) });
    else keptByKey.set(key, ev.googleEventId);
  }

  if (!dups.length) { closeModal(); showToast("Aucun doublon trouvé dans Google ✓"); return; }

  const [appts, tasks] = await Promise.all([
    getAppointments(userId).catch(() => []),
    getTasks(userId).catch(() => []),
  ]);
  const apptByGid = new Map(appts.filter(a => a.google_event_id).map(a => [a.google_event_id, a]));
  const taskByGid = new Map(tasks.filter(t => t.google_event_id).map(t => [t.google_event_id, t]));

  let done = 0;
  for (const d of dups) {
    try {
      await gcalDeleteEvent(d.id);
      const a = apptByGid.get(d.id);                       // RDV app pointant vers le doublon supprimé
      if (a) await updateAppointment(a.id, { google_event_id: d.keptId }).catch(() => {});
      const t = taskByGid.get(d.id);                       // idem pour une tâche (sinon supprimée au prochain pull)
      if (t) await updateTask(t.id, { google_event_id: d.keptId }).catch(() => {});
    } catch (_) {}
    done++; setMsg(`Suppression des doublons… ${done}/${dups.length}`);
  }

  closeModal();
  showToast(`${done} doublon(s) supprimé(s) dans Google ✓`);
}

// ── Import .ics (iCalendar) — RDV France Travail / Google / Outlook ──

// Déplie les lignes (RFC 5545 : une ligne pliée commence par espace/tab) et découpe.
function _icsUnfold(text) {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

// Déséchappe une valeur ICS (\n \, \; \\).
function _icsUnescape(v) {
  return (v || "").replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\");
}

// Convertit une date ICS (20260629T110000 ou ...Z) en Date.
function _icsParseDate(val) {
  if (!val) return null;
  const m = val.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?(Z)?/);
  if (!m) return null;
  const [, y, mo, d, hh = "0", mi = "0", ss = "0", z] = m;
  if (z) return new Date(Date.UTC(+y, +mo - 1, +d, +hh, +mi, +ss));
  return new Date(+y, +mo - 1, +d, +hh, +mi, +ss);   // heure locale
}

// Parse un fichier .ics → tableau d'événements {summary, start, end, location, description, url}.
function _parseICS(text) {
  const lines = _icsUnfold(text);
  const events = [];
  let cur = null;
  for (const line of lines) {
    if (line.startsWith("BEGIN:VEVENT")) { cur = {}; continue; }
    if (line.startsWith("END:VEVENT"))   { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).split(";")[0].toUpperCase();
    const val = line.slice(idx + 1);
    if (key === "DTSTART") cur.start = _icsParseDate(val);
    else if (key === "DTEND") cur.end = _icsParseDate(val);
    else if (key === "SUMMARY") cur.summary = _icsUnescape(val);
    else if (key === "LOCATION") cur.location = _icsUnescape(val);
    else if (key === "DESCRIPTION") cur.description = _icsUnescape(val);
    else if (key === "URL") cur.url = val;
  }
  return events;
}

// Lit le fichier choisi, parse, et crée le(s) RDV correspondant(s).
async function _icsImportFile(input, userId) {
  const file = input.files && input.files[0];
  input.value = "";   // réautorise la ré-sélection du même fichier
  if (!file) return;
  let text;
  try { text = await file.text(); }
  catch (_) { showToast("Lecture du fichier impossible", "error"); return; }

  const events = _parseICS(text).filter(e => e.start);
  if (!events.length) { showToast("Aucun rendez-vous trouvé dans ce fichier .ics", "error"); return; }

  let created = 0, skipped = 0;
  for (const ev of events) {
    const scheduledIso = ev.start.toISOString();
    // Anti-doublon : même titre + même horaire déjà présent
    const dup = (window._calEvents || []).some(c =>
      c.kind === "appointment" && c.raw?.scheduled_at?.slice(0, 16) === scheduledIso.slice(0, 16) &&
      (c.title || "").includes((ev.summary || "").slice(0, 20)));
    if (dup) { skipped++; continue; }

    const durMin = (ev.end && ev.start) ? Math.max(0, Math.round((ev.end - ev.start) / 60000)) : null;
    const isFT = /france\s*travail|pole-?emploi/i.test((ev.summary || "") + " " + (ev.description || ""));
    const urlMatch = (ev.description || "").match(/https?:\/\/\S+/);
    try {
      const saved = await createAppointment(userId, {
        title:        ev.summary || "Rendez-vous",
        appt_type:    "entretien",   // RDV importé (.ics) = vrai créneau → synchronisable Google
        channel:      "en_personne",
        platform:     isFT ? "france_travail" : null,
        status:       "scheduled",
        scheduled_at: scheduledIso,
        duration_min: durMin,
        address:      ev.location || null,
        notes:        ev.description || null,
        job_url:      ev.url || (urlMatch ? urlMatch[0] : null),
      }, []);
      _syncPushAppt(saved);   // pousse vers Google (non bloquant)
      created++;
    } catch (_) { /* ignore */ }
  }

  if (created) showToast(`${created} rendez-vous importé${created > 1 ? "s" : ""}${skipped ? ` — ${skipped} déjà présent(s)` : ""} ✓`);
  else showToast(skipped ? "Ce rendez-vous est déjà dans votre agenda." : "Import impossible.", skipped ? "info" : "error");
  renderCalendar(userId);
}

async function calendarNouveauRdv(userId) {
  try { await crmLoad(userId); crmEchangeForm(null, null, { canal: "entretien" }); }
  catch (_) { showToast("Impossible de charger le rendez-vous. Réessayez.", "error"); }
}

async function renderCalendar(userId) {
  const main = document.getElementById("main-content");
  main.innerHTML = `
    <div class="page-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:0.5rem">
      <h1>📅 Agenda</h1>
      <div style="display:flex;gap:0.5rem;flex-wrap:wrap;align-items:center">
        <input type="file" id="ics-file-input" accept=".ics,text/calendar" style="display:none" onchange="_icsImportFile(this,'${userId}')">
        ${CONFIG.GOOGLE_SYNC_ACTIF ? `<button class="btn btn-secondary btn-sm" onclick="syncGoogleCalendar('${userId}')" title="Synchroniser dans les deux sens avec votre agenda Google « Knockin Every Door »">🔄 Synchroniser Google</button>
        <button class="btn btn-secondary btn-sm" onclick="nettoyerDoublonsGoogle('${userId}')" title="Supprimer les événements en double dans votre agenda Google">🧹 Doublons Google</button>` : ""}
        <button class="btn btn-secondary btn-sm" onclick="document.getElementById('ics-file-input').click()" title="Importer un rendez-vous depuis un fichier .ics (France Travail, Google, Outlook…)">📥 Importer un RDV (.ics)</button>
        <button class="btn btn-primary btn-sm" onclick="calendarNouveauRdv('${userId}')">＋ Nouveau RDV</button>
      </div>
    </div>
    <div id="cal-filter-bar" style="display:flex;gap:0.4rem;margin-bottom:0.85rem;flex-wrap:wrap"></div>
    <div id="calendar-zone"><div class="loading"><div class="spinner"></div></div></div>`;

  try {
    const [{ data: actions }, { data: visits }, appts, tasks] = await Promise.all([
      // Toutes les actions (tous statuts) : terminées = passé, todo/in_progress = à venir
      getSupabase().from("actions")
        .select("id, action_type, action_status, action_date, due_date, notes, application_id, visit_id, google_event_id, jobs(title, company), prospecting_visits(company_name)")
        .eq("user_id", userId),
      // Toutes les visites : la visite elle-même (visited_at) + une éventuelle relance (follow_up_date)
      getSupabase().from("prospecting_visits")
        .select("id, company_name, visited_at, visit_notes, follow_up_date, result, tour_id")
        .eq("user_id", userId),
      getAppointments(userId).catch(() => []),
      getTasks(userId).catch(() => []),
    ]);

    window._calEvents  = _buildCalEvents(actions || [], visits || [], appts, tasks);
    window._calUserId  = userId;
    window._calFilter  = window._calFilter || "all";
    window._calView    = window._calView || "month";
    window._calCursor  = window._calCursor || new Date();

    _renderCalControls();
    _renderCalView();

    // Synchronisation automatique en arrière-plan (silencieuse, throttlée).
    _autoSyncGoogle(userId);
  } catch (e) {
    document.getElementById("calendar-zone").innerHTML = `<div class="error-msg">Erreur chargement : ${escapeHtml(e.message)}</div>`;
  }
}

function _buildCalEvents(actions, visits, appts = [], tasks = []) {
  const evs = [];

  // ── Ancien modèle : actions (tous statuts) ────────────────
  // Terminée → événement passé sur action_date ; à faire → événement futur sur due_date.
  for (const a of actions) {
    const isDone = a.action_status === "done";
    const date = (isDone ? (a.action_date || a.due_date) : (a.due_date || a.action_date)) || null;
    if (!date) continue;
    const company = a.jobs?.company || a.prospecting_visits?.company_name || "";
    evs.push({
      id:    a.id,
      date:  date.slice(0, 10),
      title: (actionTypeLabel(a.action_type) || a.action_type) + (company ? ` · ${company}` : ""),
      type:  a.action_type,
      kind:  "action",
      state: isDone ? "done" : "upcoming",
      raw:   a,
    });
  }

  // ── Ancien modèle : visites ───────────────────────────────
  for (const v of visits) {
    const company = v.company_name || "Prospection";
    // La visite réalisée (dernier fait) sur visited_at
    if (v.visited_at) {
      evs.push({
        id:    v.id,
        date:  v.visited_at.slice(0, 10),
        title: `Visite terrain · ${company}`,
        type:  "followup",
        kind:  "visit",
        state: "done",
        raw:   v,
      });
    }
    // La relance planifiée sur follow_up_date (à venir)
    if (v.follow_up_date) {
      evs.push({
        id:    v.id,
        date:  v.follow_up_date.slice(0, 10),
        title: `Relance · ${company}`,
        type:  "followup",
        kind:  "visit",
        state: "upcoming",
        raw:   v,
      });
    }
  }

  // ── Nouveau modèle : appointments (planifiés, sans legacy_action_id) ──
  const APPT_TYPE_MAP = {
    entretien:      "interview",
    appel_sortant:  "call",
    appel_entrant:  "call",
    email_envoye:   "email",
    email_recu:     "email",
    visite_terrain: "followup",
    salon:          "followup",
    candidature:    "task",
    autre:          "task",
  };
  // États normalisés pour le style des pastilles (frise CRM passé + futur)
  const APPT_STATE = {
    done:        "done",
    scheduled:   "upcoming",
    cancelled:   "cancelled",
    rescheduled: "rescheduled",
  };
  for (const a of appts) {
    // Sources legacy déjà affichées directement (actions + visites) → éviter le doublon.
    // (Les candidatures legacy `applications` ne sont pas affichées en direct : on garde leur appointment.)
    if (a.legacy_action_id || a.legacy_visit_id) continue;
    const date = a.scheduled_at?.slice(0, 10);
    if (!date) continue;
    const company = a.companies?.name || "";
    evs.push({
      id:    a.id,
      date,
      title: a.title || (company ? `RDV · ${company}` : "RDV"),
      type:  APPT_TYPE_MAP[a.appt_type] || "task",
      kind:  "appointment",
      state: APPT_STATE[a.status] || "upcoming",
      raw:   a,
    });
  }

  // ── Nouveau modèle : tâches (tous statuts — frise CRM) ──
  const TASK_STATE = { done: "done", cancelled: "cancelled" };
  for (const t of tasks) {
    if (t.legacy_action_id) continue;
    const date = t.due_date?.slice(0, 10);
    if (!date) continue;
    const company = t.companies?.name || "";
    evs.push({
      id:    t.id,
      date,
      title: t.title || (company ? `Tâche · ${company}` : "Tâche"),
      type:  "task",
      kind:  "task_new",
      state: TASK_STATE[t.status] || "upcoming",
      raw:   t,
    });
  }

  return evs.sort((a, b) => a.date.localeCompare(b.date));
}

// Barre de filtre Tout / À venir / Passé
const _CAL_MONTHS = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
const _CAL_DAYS   = ["Lun","Mar","Mer","Jeu","Ven","Sam","Dim"];

// Barre de contrôles : sélecteur de vue + filtre Tout/À venir/Passé.
function _renderCalControls() {
  const bar = document.getElementById("cal-filter-bar");
  if (!bar) return;
  const view = window._calView || "month";
  const filt = window._calFilter || "all";
  const VIEWS = [["month","🗓️ Mois"],["week","Semaine"],["day","Jour"],["planning","📋 Planning"]];
  const FILTERS = [["all","Tout"],["upcoming","À venir"],["past","Passé"]];
  bar.innerHTML = `
    <div style="display:flex;gap:0.3rem;flex-wrap:wrap">
      ${VIEWS.map(([v,l]) => `<button class="btn btn-sm ${view===v?"btn-primary":"btn-secondary"}" onclick="_calSetView('${v}')">${l}</button>`).join("")}
    </div>
    <div style="width:1px;background:#E5E7EB;margin:0 0.3rem"></div>
    <div style="display:flex;gap:0.3rem;flex-wrap:wrap">
      ${FILTERS.map(([v,l]) => `<button class="btn btn-sm ${filt===v?"btn-primary":"btn-secondary"}" onclick="_calSetFilter('${v}')">${l}</button>`).join("")}
    </div>`;
  bar.style.alignItems = "center";
}

function _calSetView(v)   { window._calView = v; _renderCalControls(); _renderCalView(); }
function _calSetFilter(v) { window._calFilter = v; _renderCalControls(); _renderCalView(); }
function _calToday()      { window._calCursor = new Date(); _renderCalView(); }
function _calNav(dir) {
  const d = new Date(window._calCursor || new Date());
  const view = window._calView || "month";
  if (view === "month") d.setMonth(d.getMonth() + dir);
  else if (view === "week") d.setDate(d.getDate() + 7 * dir);
  else d.setDate(d.getDate() + dir);   // day
  window._calCursor = d;
  _renderCalView();
}
// Va sur un jour précis en vue Jour (clic depuis le mois/semaine).
function _calGoToDay(dateStr) {
  const [y, m, dd] = dateStr.split("-").map(Number);
  window._calCursor = new Date(y, m - 1, dd);
  window._calView = "day";
  _renderCalControls();
  _renderCalView();
}

// Clé jour locale YYYY-MM-DD (cohérente avec ev.date de _buildCalEvents).
function _calDayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// Heure "HH:MM" d'un événement (null = toute la journée).
function _calEventTime(ev) {
  const r = ev.raw || {};
  const ts = ev.kind === "appointment" ? r.scheduled_at
           : ev.kind === "task_new"    ? r.due_date
           : ev.kind === "visit"       ? (r.visited_at || r.follow_up_date)
           : (r.action_date || r.due_date);
  if (!ts) return null;
  const d = new Date(ts);
  if (isNaN(d.getTime())) return null;
  if (d.getHours() === 0 && d.getMinutes() === 0) return null;
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// Événements filtrés (Tout/À venir/Passé), triés par date puis heure.
function _calFilteredEvents() {
  const todayStr = new Date().toISOString().slice(0, 10);
  return (window._calEvents || [])
    .filter(ev => _calEventPassesFilter(ev, todayStr))
    .slice()
    .sort((a, b) => (a.date.localeCompare(b.date)) || ((_calEventTime(a) || "99") .localeCompare(_calEventTime(b) || "99")));
}

function _calEventPassesFilter(ev, todayStr) {
  const f = window._calFilter || "all";
  if (f === "all") return true;
  if (f === "upcoming") return ev.state === "upcoming" || ev.date >= todayStr;
  if (f === "past")     return ev.state === "done" || ev.date < todayStr;
  return true;
}

// En-tête de navigation commun (‹  titre  Aujourd'hui  ›).
function _calNavHeader(title) {
  return `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:1rem;flex-wrap:wrap;gap:0.5rem">
    <button class="btn btn-secondary btn-sm" onclick="_calNav(-1)" title="Précédent">‹</button>
    <div style="display:flex;align-items:center;gap:0.6rem">
      <strong style="font-size:1.05rem;text-transform:capitalize">${title}</strong>
      <button class="btn btn-secondary btn-sm" onclick="_calToday()">Aujourd'hui</button>
    </div>
    <button class="btn btn-secondary btn-sm" onclick="_calNav(1)" title="Suivant">›</button>
  </div>`;
}

// Ligne d'événement (vues Jour / Planning).
function _calEventRow(ev, userId) {
  const c = _calColor(ev.type);
  const st = _calStateStyle(ev.state);
  const time = _calEventTime(ev);
  const company = ev.raw && (ev.raw.company_name || (ev.raw.companies && ev.raw.companies.name)) || "";
  const title = company && typeof _crmTitreCourt === "function" ? _crmTitreCourt(ev.title, company) : ev.title;
  const typeLabel = typeof CRM_CANAL !== "undefined" && ev.raw && CRM_CANAL[ev.raw.appt_type]
    ? CRM_CANAL[ev.raw.appt_type].label : (actionTypeLabel(ev.type) || ev.type);
  return `<button class="kd-cal-row" onclick="calEventClick('${ev.id}','${ev.kind}','${userId}')"
    style="display:flex;align-items:center;gap:0.6rem;width:100%;text-align:left;background:#fff;border:1px solid #E5E7EB;border-left:3px solid ${c.border};border-radius:6px;padding:0.5rem 0.7rem;margin-bottom:0.4rem;cursor:pointer;${st.css}">
    ${company ? `<strong class="kd-field">${escapeHtml(company)}</strong>` : ""}
    <span style="font-size:0.78rem;padding:0.1rem 0.4rem;border-radius:4px;background:${c.bg};color:${c.color}">${st.prefix}${escapeHtml(typeLabel)}</span>
    ${title !== typeLabel ? `<span class="kd-cal-title">${escapeHtml(title)}</span>` : ""}
    <span class="kd-field" style="font-size:0.78rem;color:#526174">${time || "Journée"}</span>
  </button>`;
}

// Légende des couleurs par type.
function _calLegend() {
  return `<div style="margin-top:1rem;display:flex;flex-wrap:wrap;gap:0.5rem">
    ${Object.entries(_CAL_COLORS).map(([type, c]) => `<span style="font-size:0.75rem;padding:0.15rem 0.5rem;border-radius:4px;background:${c.bg};color:${c.color};border-left:2px solid ${c.border}">${actionTypeLabel(type) || type}</span>`).join("")}
  </div>`;
}

// Dispatcher de vue.
function _renderCalView() {
  const view = window._calView || "month";
  if (view === "week")      return _renderCalWeek();
  if (view === "day")       return _renderCalDay();
  if (view === "planning")  return _renderCalPlanning();
  return _renderCalMonth();
}

// ── Vue MOIS ──────────────────────────────────────────────────
function _renderCalMonth() {
  const zone = document.getElementById("calendar-zone");
  if (!zone) return;
  const cur = window._calCursor || new Date();
  const year = cur.getFullYear(), month = cur.getMonth();
  const userId = window._calUserId || "";
  const todayStr = _calDayKey(new Date());

  const byDate = {};
  for (const ev of _calFilteredEvents()) (byDate[ev.date] = byDate[ev.date] || []).push(ev);

  const firstDow = ((new Date(year, month, 1).getDay() + 6) % 7);
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  let cells = "", day = 1;
  for (let row = 0; row < 6; row++) {
    if (day > daysInMonth) break;
    cells += "<tr>";
    for (let col = 0; col < 7; col++) {
      const idx = row * 7 + col;
      if (idx < firstDow || day > daysInMonth) {
        cells += `<td style="background:#FAFAFA;border:1px solid #F3F4F6;padding:0.3rem;height:78px"></td>`;
        if (idx >= firstDow) day++;
        continue;
      }
      const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const isToday = dateStr === todayStr;
      const dayEvs  = byDate[dateStr] || [];
      const pills = dayEvs.slice(0, 2).map(ev => {
        const c = _calColor(ev.type), st = _calStateStyle(ev.state);
        const t = escapeHtml(ev.title.length > 22 ? ev.title.slice(0, 20) + "…" : ev.title);
        return `<div onclick="event.stopPropagation();calEventClick('${ev.id}','${ev.kind}','${userId}')"
          style="font-size:0.68rem;padding:0.1rem 0.35rem;border-radius:3px;background:${c.bg};color:${c.color};border-left:2px solid ${c.border};margin-top:0.15rem;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;${st.css}"
          title="${st.prefixTitle}${t}">${st.prefix}${t}</div>`;
      }).join("");
      const more = dayEvs.length > 2
        ? `<div style="font-size:0.65rem;color:#6B7280;margin-top:0.1rem;font-weight:600">+${dayEvs.length - 2} autre${dayEvs.length - 2 > 1 ? "s" : ""}</div>` : "";
      cells += `<td onclick="_calGoToDay('${dateStr}')" title="Voir la journée"
        style="border:1px solid #E5E7EB;padding:0.35rem 0.4rem;vertical-align:top;height:78px;cursor:pointer;${isToday ? "background:#EFF6FF;" : "background:white;"}">
        <div style="font-size:0.82rem;font-weight:${isToday ? "700" : "400"};color:${isToday ? "#1D4ED8" : "#374151"}">${day}</div>
        ${pills}${more}
      </td>`;
      day++;
    }
    cells += "</tr>";
  }

  zone.innerHTML = `
    ${_calNavHeader(`${_CAL_MONTHS[month]} ${year}`)}
    <div style="overflow-x:auto">
      <table style="width:100%;border-collapse:collapse;table-layout:fixed">
        <thead><tr>${_CAL_DAYS.map(d => `<th style="padding:0.4rem;font-size:0.78rem;font-weight:700;color:#6B7280;text-align:center;border-bottom:2px solid #E5E7EB">${d}</th>`).join("")}</tr></thead>
        <tbody>${cells}</tbody>
      </table>
    </div>
    ${_calLegend()}`;
}

// ── Vue SEMAINE ───────────────────────────────────────────────
function _renderCalWeek() {
  const zone = document.getElementById("calendar-zone");
  if (!zone) return;
  const userId = window._calUserId || "";
  const cur = new Date(window._calCursor || new Date());
  const monday = new Date(cur);
  monday.setDate(cur.getDate() - ((cur.getDay() + 6) % 7));   // lundi de la semaine
  const todayStr = _calDayKey(new Date());

  const byDate = {};
  for (const ev of _calFilteredEvents()) (byDate[ev.date] = byDate[ev.date] || []).push(ev);

  const cols = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const key = _calDayKey(d);
    const isToday = key === todayStr;
    const evs = (byDate[key] || []);
    const pills = evs.map(ev => {
      const c = _calColor(ev.type), st = _calStateStyle(ev.state), time = _calEventTime(ev);
      const t = escapeHtml(ev.title.length > 26 ? ev.title.slice(0, 24) + "…" : ev.title);
      return `<div onclick="calEventClick('${ev.id}','${ev.kind}','${userId}')"
        style="font-size:0.7rem;padding:0.2rem 0.35rem;border-radius:4px;background:${c.bg};color:${c.color};border-left:2px solid ${c.border};margin-bottom:0.25rem;cursor:pointer;${st.css}"
        title="${st.prefixTitle}${t}">${time ? `<strong>${time}</strong> ` : ""}${st.prefix}${t}</div>`;
    }).join("") || `<div style="font-size:0.7rem;color:#C7CBD1;text-align:center;margin-top:0.5rem">—</div>`;
    cols.push(`<div style="flex:1;min-width:130px;border:1px solid #E5E7EB;border-radius:8px;overflow:hidden;background:${isToday ? "#EFF6FF" : "#fff"}">
      <div onclick="_calGoToDay('${key}')" style="text-align:center;padding:0.4rem;border-bottom:1px solid #E5E7EB;cursor:pointer;background:${isToday ? "#DBEAFE" : "#F9FAFB"}">
        <div style="font-size:0.72rem;color:#6B7280;font-weight:600">${_CAL_DAYS[i]}</div>
        <div style="font-size:1.05rem;font-weight:${isToday ? "700" : "500"};color:${isToday ? "#1D4ED8" : "#374151"}">${d.getDate()}</div>
      </div>
      <div style="padding:0.4rem">${pills}</div>
    </div>`);
  }

  const sun = new Date(monday); sun.setDate(monday.getDate() + 6);
  const title = `Semaine du ${monday.getDate()} ${_CAL_MONTHS[monday.getMonth()].slice(0,3).toLowerCase()}. au ${sun.getDate()} ${_CAL_MONTHS[sun.getMonth()].slice(0,3).toLowerCase()}.`;
  zone.innerHTML = `${_calNavHeader(title)}
    <div style="display:flex;gap:0.5rem;overflow-x:auto;padding-bottom:0.3rem">${cols.join("")}</div>
    ${_calLegend()}`;
}

// ── Vue JOUR ──────────────────────────────────────────────────
function _renderCalDay() {
  const zone = document.getElementById("calendar-zone");
  if (!zone) return;
  const userId = window._calUserId || "";
  const cur = new Date(window._calCursor || new Date());
  const key = _calDayKey(cur);
  const evs = _calFilteredEvents().filter(e => e.date === key);
  const title = cur.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  const body = evs.length
    ? evs.map(ev => _calEventRow(ev, userId)).join("")
    : `<div class="card" style="text-align:center;padding:2.5rem 1.5rem">
        <div style="font-size:2.2rem;margin-bottom:0.5rem">🗓️</div>
        <p style="color:#6B7280;margin:0">Aucun rendez-vous ce jour-là.</p>
        <button class="btn btn-primary btn-sm" style="margin-top:1rem" onclick="crmNouvelEchange('','${key}T09:00')">＋ Ajouter un RDV</button>
      </div>`;
  zone.innerHTML = `${_calNavHeader(title)}<div>${body}</div>`;
}

// ── Vue PLANNING (liste chronologique, sections repliables par période) ───────
function _calSetPlanSort(s) { window._calPlanSort = s; _renderCalPlanning(); }
function _calPlanToggle(key) {
  window._calPlanCollapsed = window._calPlanCollapsed || new Set();
  if (window._calPlanCollapsed.has(key)) window._calPlanCollapsed.delete(key);
  else window._calPlanCollapsed.add(key);
  _renderCalPlanning();
}

// Période relative d'une date (clé YYYY-MM-DD) → bucket.
function _calPlanBucket(dateStr, ref) {
  const today = _calDayKey(ref);
  const k = (off) => { const d = new Date(ref); d.setDate(d.getDate() + off); return _calDayKey(d); };
  if (dateStr > today)      return "future";
  if (dateStr === today)    return "today";
  if (dateStr === k(-1))    return "yesterday";
  if (dateStr >= k(-7))     return "week";
  if (dateStr >= k(-31))    return "month";
  return "old";
}

function _renderCalPlanning() {
  const zone = document.getElementById("calendar-zone");
  if (!zone) return;
  const userId = window._calUserId || "";
  const sort = window._calPlanSort || "upcoming";   // "upcoming" = à venir d'abord
  if (!window._calPlanCollapsed) window._calPlanCollapsed = new Set(["month", "old"]);  // passé lointain replié par défaut
  const collapsed = window._calPlanCollapsed;

  const sortBar = `
    <div style="display:flex;gap:0.4rem;align-items:center;margin-bottom:1rem;flex-wrap:wrap">
      <span style="font-size:0.8rem;color:#6B7280">Trier :</span>
      <button class="btn btn-sm ${sort === "upcoming" ? "btn-primary" : "btn-secondary"}" onclick="_calSetPlanSort('upcoming')">⬆ À venir d'abord</button>
      <button class="btn btn-sm ${sort === "past" ? "btn-primary" : "btn-secondary"}" onclick="_calSetPlanSort('past')">⬇ Passé d'abord</button>
    </div>`;

  const evs = _calFilteredEvents();
  if (!evs.length) {
    zone.innerHTML = `${sortBar}<div class="card" style="text-align:center;padding:2.5rem 1.5rem"><div style="font-size:2.2rem;margin-bottom:0.5rem">📋</div><p style="color:#6B7280;margin:0">Aucun événement pour ce filtre.</p></div>`;
    return;
  }

  const now = new Date();
  const BUCKETS = {
    future:    { label: "🔜 À venir" },
    today:     { label: "📍 Aujourd'hui" },
    yesterday: { label: "Hier" },
    week:      { label: "Cette semaine" },
    month:     { label: "Ce mois-ci" },
    old:       { label: "Il y a longtemps" },
  };
  const ORDER = sort === "upcoming"
    ? ["future", "today", "yesterday", "week", "month", "old"]
    : ["old", "month", "week", "yesterday", "today", "future"];

  // Regroupe les événements par bucket puis par jour.
  const byBucket = {};
  for (const ev of evs) {
    const b = _calPlanBucket(ev.date, now);
    (byBucket[b] = byBucket[b] || {});
    (byBucket[b][ev.date] = byBucket[b][ev.date] || []).push(ev);
  }

  const sections = ORDER.filter(b => byBucket[b]).map(b => {
    const days = Object.keys(byBucket[b]);
    // Ordre des jours dans le bucket : futur = du + proche au + lointain ; passé = du + récent au + ancien.
    const asc = (sort === "past") || (b === "future" && sort === "upcoming");
    days.sort((x, y) => asc ? x.localeCompare(y) : y.localeCompare(x));
    const count = days.reduce((n, d) => n + byBucket[b][d].length, 0);
    const isCollapsed = collapsed.has(b);

    const daysHtml = isCollapsed ? "" : days.map(dateStr => {
      const [yy, mm, dd] = dateStr.split("-").map(Number);
      const label = new Date(yy, mm - 1, dd).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
      return `<div style="margin:0.5rem 0 0.9rem">
        <div onclick="_calGoToDay('${dateStr}')" style="cursor:pointer;font-weight:600;font-size:0.85rem;color:#374151;text-transform:capitalize;margin-bottom:0.35rem">${label}</div>
        ${byBucket[b][dateStr].map(ev => _calEventRow(ev, userId)).join("")}
      </div>`;
    }).join("");

    return `<div style="margin-bottom:1rem;border:1px solid #E5E7EB;border-radius:10px;overflow:hidden">
      <button onclick="_calPlanToggle('${b}')" style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:0.5rem;background:#F9FAFB;border:none;padding:0.65rem 0.9rem;cursor:pointer;text-align:left">
        <span style="font-weight:700;font-size:0.92rem;color:#111827">${isCollapsed ? "▸" : "▾"} ${BUCKETS[b].label}</span>
        <span style="font-size:0.75rem;color:#374151;background:#E5E7EB;padding:0.1rem 0.5rem;border-radius:999px">${count}</span>
      </button>
      ${isCollapsed ? "" : `<div style="padding:0.5rem 0.9rem">${daysHtml}</div>`}
    </div>`;
  }).join("");

  zone.innerHTML = `${sortBar}${sections}`;
}


function calEventClick(id, kind, userId) {
  const ev = (window._calEvents || []).find(e => e.id === id);
  if (!ev) return;
  // RDV et tâches : le formulaire unique de « Mon suivi ».
  if (kind === "appointment") { crmEditerAppt(id); return; }
  if (kind === "task_new")    { crmEditerTache(id); return; }
  // Éléments d'historique (actions/visites importées, non modifiables) :
  // on ouvre la fiche de l'entreprise concernée.
  const nom = (ev.raw && (ev.raw.company_name
            || (ev.raw.jobs && ev.raw.jobs.company)
            || (ev.raw.prospecting_visits && ev.raw.prospecting_visits.company_name))) || "";
  if (nom) crmVoirDossier(nom);
  else showToast("Élément d'historique sans entreprise identifiée.", "error");
}


// ══════════════════════════════════════════════════════════════
// FORMULAIRES UNIVERSELS v1.0.0 — RDV & Tâche
// ══════════════════════════════════════════════════════════════

// ── Menu d'ajout rapide (FAB ＋) ──────────────────────────────


// ── Helpers partagés ──────────────────────────────────────────

async function _loadCompanyNamesV2(userId) {
  let companies = [];
  try { companies = await getCompanies(userId); } catch (_) {}
  if (companies.length > 0) return { source: 'new', companies };

  // Fallback anciens noms
  const [{ data: visits }, { data: jobs }] = await Promise.all([
    getSupabase().from("prospecting_visits").select("company_name").eq("user_id", userId),
    getSupabase().from("jobs").select("company").eq("user_id", userId),
  ]);
  const names = [...new Set([
    ...(visits || []).map(v => v.company_name),
    ...(jobs   || []).map(j => j.company),
  ].filter(Boolean))].sort();
  return { source: 'legacy', names };
}


// ══════════════════════════════════════════════════════════════
// ASSISTANT RDV (fil de l'eau) — réunions uniquement, adaptatif passé/futur
// ══════════════════════════════════════════════════════════════

const _RDV_TYPES = [
  { v: "entretien",      l: "Entretien",         e: "🎯" },
  { v: "appel_sortant",  l: "Appel sortant",     e: "📞" },
  { v: "appel_entrant",  l: "Appel reçu",        e: "📲" },
  { v: "visite_terrain", l: "Visite terrain",    e: "🚶" },
  { v: "salon",          l: "Salon / Événement", e: "🎫" },
  { v: "autre",          l: "Autre",             e: "💬" },
];
const _RDV_CHANNEL_LABEL = { telephone: "Téléphone", en_personne: "En personne", visio: "Visio", email: "Email", linkedin: "LinkedIn", site_web: "Site web", france_travail: "France Travail", autre: "Autre" };
const _RDV_RESULTS = [
  { v: "positif",    l: "Positif",     e: "✅" },
  { v: "en_attente", l: "En attente",  e: "⏳" },
  { v: "negatif",    l: "Négatif",     e: "❌" },
  { v: "info",       l: "Information",  e: "ℹ️" },
];
function _rdvTypeMeta(v) { return _RDV_TYPES.find(t => t.v === v) || { v, l: v || "RDV", e: "📅" }; }


// ══════════════════════════════════════════════════════════════
// MODULE COMMUN « ET MAINTENANT ? » — suite systématique des flux
// Chaque enregistrement (candidature, RDV, compte-rendu, réponse
// reçue, relance) se termine par un choix de suite qui crée une
// vraie tâche liée (company_id + appointment_id). Remplace les
// cases à cocher dispersées : plus aucune démarche sans suivi.
// ══════════════════════════════════════════════════════════════

// Délai de relance par défaut d'une candidature sans réponse (décision produit : J+14).
const RELANCE_DEFAULT_DAYS = 14;

function _suiteDatePlus(days) { return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10); }

// Catalogue des suites possibles. days = délai par défaut de la tâche créée.
const _SUITE_CHIPS = {
  relance:  { e: "🔔", l: "Relancer",               task_type: "relance",     days: RELANCE_DEFAULT_DAYS },
  rappel:   { e: "📞", l: "Rappeler",               task_type: "appel",       days: 1 },
  email:    { e: "📧", l: "Envoyer email / docs",   task_type: "email",       days: 1 },
  preparer: { e: "📚", l: "Préparer le RDV",        task_type: "preparation", days: null },   // veille du RDV (ctx.rdvDateISO)
  rdv:      { e: "🗓️", l: "Planifier un entretien", special: "rdv" },
  rien:     { e: "💤", l: "Rien pour l'instant",    special: "none" },
  cloturer: { e: "🔒", l: "Clôturer la piste",      special: "close" },
};

// Chips proposées selon le contexte du flux appelant + chip présélectionnée.
function _suiteChipsForContext(ctx) {
  switch (ctx.context) {
    case "candidature":   // candidature manuelle + atelier Postuler
      return { chips: ["rappel", "email", "rien", "cloturer"], def: "rien" }; // 1.32 : plus de « Relancer »
    case "rdv_futur":     // création d'un RDV à venir
      return { chips: ["preparer", "rappel", "email", "rien"], def: "rien" };
    case "compte_rendu":  // édition d'un RDV passé / réponse reçue — dépend du résultat
    case "reponse":
      switch (ctx.result) {
        case "positif": return { chips: ["rdv", "rappel", "email", "rien", "cloturer"], def: "rien" };
        case "negatif": return { chips: ["cloturer", "rien", "email"], def: "cloturer" };
        case "info":    return { chips: ["email", "rappel", "rien", "cloturer"], def: "email" };
        default:        return { chips: ["rappel", "email", "rien", "cloturer"], def: "rien" };
      }
    case "relance":       // mini-flow « Relancer » (page Candidatures + Aujourd'hui)
      return { chips: ["rdv", "rien", "cloturer"], def: "rien" };
    default:
      return { chips: ["rien"], def: "rien" };
  }
}

// Date par défaut de la tâche selon la chip et le contexte.
function _suiteDefaultDue(chipKey, ctx) {
  const cfg = _suiteChipsForContext(ctx || {});
  const chip = _SUITE_CHIPS[chipKey];
  if (!chip || chip.special) return "";
  if (chipKey === "preparer" && ctx && ctx.rdvDateISO) {
    // Veille du RDV, jamais avant aujourd'hui.
    const eve = new Date(new Date(ctx.rdvDateISO).getTime() - 86400000);
    const today = new Date();
    const d = eve > today ? eve : today;
    return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }
  const days = (cfg.days && cfg.days[chipKey] != null) ? cfg.days[chipKey] : chip.days;
  return _suiteDatePlus(days == null ? 1 : days);
}

// Rend le bloc « Et maintenant ? » (à insérer dans le HTML d'un formulaire).
// ctx = { context, result?, isEdit?, rdvDateISO? } — mémorisé dans window._suiteCtx.
// L'état (chip, date, note) vit dans window._suiteSel pour survivre aux re-renders
// (le wizard RDV ré-injecte tout son HTML à chaque étape).
// ⚠️ L'appelant doit faire `window._suiteSel = null` à l'OUVERTURE de son flux.
function _suiteChipsHtml(ctx) {
  window._suiteCtx = ctx;
  const cfg = _suiteChipsForContext(ctx);
  let sel = window._suiteSel;
  if (!sel || !cfg.chips.includes(sel.chip)) {
    sel = window._suiteSel = { chip: cfg.def, due: _suiteDefaultDue(cfg.def, ctx), note: "" };
  }
  const chipBtns = cfg.chips.map(k => {
    const c = _SUITE_CHIPS[k];
    const label = (cfg.labels && cfg.labels[k]) || c.l;
    return `<button type="button" class="rdv-type-btn${sel.chip === k ? " active" : ""}" style="min-width:auto;padding:0.35rem 0.7rem" onclick="_suitePick('${k}')">${c.e} ${label}</button>`;
  }).join("");
  const isTask = !(_SUITE_CHIPS[sel.chip] || {}).special;
  return `<div id="suite-block" style="border:1px solid #E5E7EB;background:#F9FAFB;border-radius:10px;padding:0.75rem;margin-top:0.9rem">
    <div style="font-weight:700;font-size:0.92rem;color:#374151;margin-bottom:0.5rem">👉 Et maintenant ?</div>
    <div style="display:flex;gap:0.4rem;flex-wrap:wrap">${chipBtns}</div>
    ${isTask ? `<div style="display:grid;grid-template-columns:auto 1fr;gap:0.5rem;margin-top:0.6rem;align-items:center">
      <input type="date" id="suite-due" value="${sel.due || ""}" style="box-sizing:border-box">
      <input type="text" id="suite-note" value="${escapeHtml(sel.note || "")}" placeholder="Précision (devient le titre de la tâche)" style="box-sizing:border-box;width:100%">
    </div>` : ""}
  </div>`;
}

// Capture la saisie courante (date/note) AVANT toute ré-injection du bloc.
function _suiteCapture() {
  const sel = window._suiteSel;
  if (!sel) return;
  const due = document.getElementById("suite-due");
  const note = document.getElementById("suite-note");
  if (due) sel.due = due.value;
  if (note) sel.note = note.value.trim();
}

// Clic sur une chip : mémorise + recalcule la date par défaut + re-rend le bloc seul.
function _suitePick(chipKey) {
  _suiteCapture();
  const sel = window._suiteSel || (window._suiteSel = { note: "" });
  sel.chip = chipKey;
  sel.due = _suiteDefaultDue(chipKey, window._suiteCtx || {});
  const block = document.getElementById("suite-block");
  if (block) block.outerHTML = _suiteChipsHtml(window._suiteCtx || {});
}

// Lit la sélection finale { chip, due, note } (toujours renseignée grâce à la présélection).
function _suiteCollect() {
  _suiteCapture();
  return window._suiteSel ? { ...window._suiteSel } : null;
}


// Exécute le choix APRÈS la sauvegarde du flux appelant.
// args = { appt, companyId, companyName, skipApptUpdate }
// Retourne { kind: "none"|"close"|"task"|"rdv", task? }.
async function _suiteExecute(userId, choice, { appt, companyId, companyName, skipApptUpdate } = {}) {
  if (!choice || !choice.chip) return { kind: "none" };
  const chip = _SUITE_CHIPS[choice.chip];
  if (!chip || chip.special === "none") return { kind: "none" };

  if (chip.special === "close") {
    // Clôture de la piste : résultat négatif + annulation des tâches encore ouvertes.
    if (appt && !skipApptUpdate) { try { await updateAppointment(appt.id, { result: "negatif" }); } catch (_) {} }
    if (companyId) {
      try {
        const open = await getTasks(userId, { company_id: companyId, status: "todo" });
        for (const t of open) {
          try {
            await updateTask(t.id, { status: "cancelled" });
            if (t.google_event_id) { _syncDeleteAppt(t.google_event_id); updateTask(t.id, { google_event_id: null }).catch(() => {}); }
          } catch (_) {}
        }
      } catch (_) {}
    }
    return { kind: "close" };
  }

  if (chip.special === "rdv") return { kind: "rdv" };   // l'appelant ouvre le wizard pré-rempli

  // Chips « tâche » : créer la tâche liée (le cœur du suivi).
  try {
    const t = await createTask(userId, {
      company_id: companyId || null,
      appointment_id: appt ? appt.id : null,
      title: (choice.note || `${chip.l}${companyName ? " · " + companyName : ""}`).slice(0, 200),
      task_type: chip.task_type,
      due_date: choice.due ? new Date(choice.due + "T09:00").toISOString() : null,
      status: "todo",
    });
    if (t && t.due_date) await _syncPushTask(t);
    return { kind: "task", task: t };
  } catch (_) {
    return { kind: "none" };
  }
}


// Construit le payload Google enrichi depuis une fiche appointment complète (companies + contacts).
function _gcalPayloadFromAppt(full) {
  const meta = _rdvTypeMeta(full.appt_type);
  const company = full.companies?.name || "";
  const contacts = (full.appointment_contacts || []).map(ac => ac.contacts).filter(Boolean);
  const summary = `${meta.e} ${meta.l}${company ? " · " + company : (contacts[0]?.full_name ? " · " + contacts[0].full_name : "")}`;
  const lines = [];
  if (full.channel) lines.push(`Canal : ${_RDV_CHANNEL_LABEL[full.channel] || full.channel}`);
  if (contacts.length) lines.push("Contact : " + contacts.map(c => [c.full_name, c.phone, c.email].filter(Boolean).join(" · ")).join(" | "));
  if (lines.length) lines.push("─────────");
  if (full.notes) lines.push(full.notes);
  if (full.next_step) lines.push(`\n▶ Suite : ${full.next_step}`);
  if (full.result) { const r = _RDV_RESULTS.find(x => x.v === full.result); if (r) lines.push(`Résultat : ${r.e} ${r.l}`); }
  return {
    title:       summary,
    date:        full.scheduled_at,
    durationMin: full.duration_min || 60,
    location:    full.address || undefined,
    description: lines.join("\n") || undefined,
  };
}

// ── MIGRATION vers le nouveau modèle (v1.0.0) ────────────────


// ── FORMULAIRE TÂCHE ──────────────────────────────────────────

