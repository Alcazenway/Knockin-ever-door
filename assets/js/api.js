// ============================================================
// API.JS — Appels aux Edge Functions Supabase
// ============================================================

// Récupère l'URL de base des Edge Functions depuis l'URL Supabase
function getEdgeFunctionUrl(fnName) {
  const base = CONFIG.SUPABASE_URL.replace("https://", "https://").replace(/\/$/, "");
  return `${base}/functions/v1/${fnName}`;
}

// En-têtes communs pour les Edge Functions (authentification Supabase)
async function getAuthHeaders() {
  const { data: { session } } = await getSupabase().auth.getSession();
  return {
    "Content-Type": "application/json",
    "Authorization": `Bearer ${session?.access_token || CONFIG.SUPABASE_ANON_KEY}`,
    "apikey": CONFIG.SUPABASE_ANON_KEY,
  };
}

// ── France Travail ────────────────────────────────────────────

async function searchFranceTravailJobs(criteria, offset = 0) {
  const headers = await getAuthHeaders();

  const res = await fetch(getEdgeFunctionUrl("france-travail"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      jobTitle:     criteria.job_title     || "",
      location:     criteria.location      || "",
      radius:       String(criteria.radius != null ? criteria.radius : 30),
      contractType: criteria.contract_type || "",
      keywords:     criteria.keywords      || "",
      offset:       offset,
    }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Erreur API France Travail");
  return {
    jobs:        data.jobs        || [],
    geoFallback: data.geo_fallback || false,
    hasMore:     data.has_more    || false,
  };
}

// ── Génération lettre de motivation ───────────────────────────

async function generateCoverLetter({ jobTitle, company, jobDescription, cvText, userName }) {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl("generate-cover-letter"), {
    method: "POST",
    headers,
    body: JSON.stringify({ jobTitle, company, jobDescription, cvText, userName }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Erreur génération lettre");
  return data.cover_letter || "";
}

// ── Robot de candidature local (serveur.py + Playwright) ──────
// Disponible uniquement quand l'app est servie en local par serveur.py.

async function robotPing() {
  // App hébergée (GitHub Pages) : pas de robot, inutile de sonder (évite un 404).
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return false;
  try {
    const res = await fetch("/api/ping", { cache: "no-store" });
    if (!res.ok) return false;
    const data = await res.json();
    return !!data.robot;
  } catch (_) {
    return false;   // app hébergée → pas de robot local
  }
}

async function robotApply(payload) {
  const res = await fetch("/api/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json().catch(() => ({ ok: false, status: "bad_response", message: "Réponse du robot illisible." }));
}

// ── La Bonne Boite ────────────────────────────────────────────
// Requiert le scope "api_labonneboitev2" sur votre app France Travail

async function searchLBBCompanies(zone, radius, romeCode = "") {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl("france-travail"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      action:   "lbb",
      location: zone,
      radius:   String(radius || 20),
      romeCode: romeCode || "",
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Erreur La Bonne Boite");
  return data; // { companies: [...], total: N }
}

// ── Offres FT pour la carte prospection ──────────────────────
// Réutilise la même Edge Function en mode "jobs" avec lat/lng

async function searchJobOffersForMap(zone, radius, query) {
  return searchFranceTravailJobs({
    job_title:     query        || "",
    location:      zone         || "",
    radius:        radius       || 20,
    contract_type: "",
    keywords:      "",
  });
}

// ── Adzuna ────────────────────────────────────────────────────
// API gratuite d'offres d'emploi — developer.adzuna.com

async function searchAdzunaJobs(criteria, offset = 0) {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl("adzuna"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      jobTitle: criteria.job_title || "",
      location: criteria.location  || "",
      radius:   criteria.radius != null ? criteria.radius : 30,
      offset:   offset,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Erreur API Adzuna");
  return {
    jobs:    data.jobs     || [],
    total:   data.total    || 0,
    hasMore: data.has_more || false,
  };
}

// ── Jooble ────────────────────────────────────────────────────
// API gratuite d'agrégation d'offres — jooble.org/api/about

async function searchJoobleJobs(criteria, offset = 0) {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl("jooble"), {
    method: "POST",
    headers,
    body: JSON.stringify({
      jobTitle: criteria.job_title || "",
      location: criteria.location  || "",
      radius:   criteria.radius != null ? criteria.radius : 25,
      offset:   offset,
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Erreur API Jooble");
  return {
    jobs:    data.jobs     || [],
    total:   data.total    || 0,
    hasMore: data.has_more || false,
  };
}

// ── Google Calendar API (OAuth — synchro automatique) ─────────

async function gcalPost(body) {
  const headers = await getAuthHeaders();
  const res = await fetch(getEdgeFunctionUrl("google-calendar"), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  let data;
  try { data = await res.json(); } catch (_) { data = {}; }
  if (!res.ok) {
    // Expose le message réel pour le diagnostic (Supabase peut utiliser error/message/msg)
    const msg = data.error || data.message || data.msg || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

async function gcalGetAuthUrl(returnUrl) {
  const data = await gcalPost({ action: "auth_url", returnUrl });
  return data.url;
}

async function gcalStatus() {
  return gcalPost({ action: "status" });
}

async function gcalDisconnect() {
  return gcalPost({ action: "disconnect" });
}

async function gcalCreateEvent({ title, date, durationMin = 60, location, description }) {
  const data = await gcalPost({ action: "create_event", title, date, durationMin, location, description });
  return data.googleEventId || null;
}

async function gcalUpdateEvent({ googleEventId, title, date, durationMin = 60, location, description }) {
  return gcalPost({ action: "update_event", googleEventId, title, date, durationMin, location, description });
}

async function gcalDeleteEvent(googleEventId) {
  return gcalPost({ action: "delete_event", googleEventId });
}

async function gcalListEvents() {
  const data = await gcalPost({ action: "list_events" });
  return data.events || [];
}

async function gmailSendApplicationEmail({ to, subject, text, attachments = [] }) {
  const data = await gcalPost({ action: "send_email", to, subject, text, attachments });
  return data.messageId || null;
}

async function gmailExtractApplyLinks({ messageId, channel }) {
  const data = await gcalPost({ action: "extract_apply_links", messageId, channel });
  return data.links || [];
}

// Diagnostic : liste les emails d'alerte emploi groupés par expéditeur
async function gmailListJobAlerts(days = 45) {
  const data = await gcalPost({ action: "list_job_alerts", days });
  return { senders: data.senders || [], totalEstimate: data.totalEstimate || 0, inspected: data.inspected || 0 };
}

// Ingestion : extrait les offres des emails d'alerte (Indeed, HelloWork, MétéoJob, LinkedIn, Randstad)
async function gmailIngestJobEmails(days = 60) {
  const data = await gcalPost({ action: "ingest_job_emails", days });
  return { offers: data.offers || [], inspected: data.inspected || 0 };
}

// Indexation : snapshot des emails emploi pour le Bilan "Activité Gmail".
// Résumable par batch : passer `pageToken` pour la page suivante ; `after`
// (YYYY/MM/DD) pour un scan incrémental. Renvoie un lot classé + le curseur.
async function gmailIndexJobEmails({ pageToken = null, after = null } = {}) {
  const data = await gcalPost({ action: "index_job_emails", pageToken, after });
  return {
    rows: data.rows || [],
    nextPageToken: data.nextPageToken || null,
    inspected: data.inspected || 0,
    totalEstimate: data.totalEstimate || 0,
  };
}

// Indexation des occurrences d'offres (détection des « offres fantômes »).
// Résumable par batch (`pageToken`), incrémental via `after` (YYYY/MM/DD).
async function gmailIndexOfferSightings({ pageToken = null, after = null } = {}) {
  const data = await gcalPost({ action: "index_offer_sightings", pageToken, after });
  return {
    rows: data.rows || [],
    nextPageToken: data.nextPageToken || null,
    inspected: data.inspected || 0,
    totalEstimate: data.totalEstimate || 0,
  };
}

// ── Google Calendar (lien simple, sans OAuth complexe) ────────

function createGoogleCalendarLink({ title, description, startDate, endDate }) {
  const fmt = (d) => d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const start = fmt(startDate);
  const end   = fmt(endDate || new Date(startDate.getTime() + 60 * 60 * 1000)); // +1h par défaut

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: title,
    details: description || "",
    dates: `${start}/${end}`,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
