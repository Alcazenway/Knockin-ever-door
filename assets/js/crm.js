/* ================================================================
   CRM SIMPLE — Knockin ever Door (v1.18)
   ----------------------------------------------------------------
   Un seul écran, trois onglets qui répondent aux trois questions :
     📌 À faire   → ce que je dois faire
     🔄 En cours  → ce que je fais (dossiers vivants)
     ✅ Fait      → ce que j'ai fait (journal complet, tous canaux)

   Principes :
   - Aucune migration : on lit companies / appointments / tasks / contacts
     et l'historique legacy (actions, applications, prospecting_visits, journal).
   - Tout est chargé UNE fois puis filtré/trié EN MÉMOIRE → réponse instantanée.
   - Deux formulaires seulement : « + Échange » et « + Action à faire ».

   Dépendances externes (pages.js) : showModal, closeModal, showToast,
   _syncPushAppt, _syncPushTask, _syncDeleteAppt (synchro Google inchangée).
   ================================================================ */

// ── Canaux d'échange ──────────────────────────────────────────
// Clé = appointments.appt_type. Le formulaire n'en expose que 5.
const CRM_CANAL = {
  appel_sortant:  { emoji: "📞", label: "Appel",       court: "Appel" },
  appel_entrant:  { emoji: "📞", label: "Appel reçu",  court: "Appel" },
  email_envoye:   { emoji: "✉️", label: "Email",       court: "Email" },
  email_recu:     { emoji: "✉️", label: "Email reçu",  court: "Email" },
  entretien:      { emoji: "🤝", label: "Rendez-vous", court: "RDV" },
  visite_terrain: { emoji: "🚪", label: "Visite",      court: "Visite" },
  salon:          { emoji: "🎪", label: "Salon",       court: "Salon" },
  candidature:    { emoji: "📨", label: "Candidature", court: "Candidature" },
  autre:          { emoji: "•",  label: "Échange",     court: "Échange" },
};

// Les 5 choix du formulaire « + Échange » → appt_type + channel.
const CRM_ECHANGE_CHOIX = [
  { key: "appel_sortant",  emoji: "📞", label: "Téléphone",   channel: "telephone" },
  { key: "email_envoye",   emoji: "✉️", label: "Email",       channel: "email" },
  { key: "entretien",      emoji: "🤝", label: "Rendez-vous", channel: "en_personne" },
  { key: "visite_terrain", emoji: "🚪", label: "Visite",      channel: "en_personne" },
  { key: "candidature",    emoji: "📨", label: "Candidature", channel: "site_web" },
];

const CRM_RESULTAT = {
  positif:    { emoji: "✅", label: "Positif",   color: "var(--green)" },
  en_attente: { emoji: "⏳", label: "En attente", color: "var(--orange)" },
  negatif:    { emoji: "❌", label: "Négatif",   color: "var(--red)" },
  info:       { emoji: "ℹ️", label: "Info",      color: "var(--gray)" },
};

// Types d'échange qui remontent dans Google Calendar (aligné sur pages.js).
const CRM_SYNC_TYPES = ["entretien", "appel_sortant", "appel_entrant", "visite_terrain", "salon"];

// ── État global ───────────────────────────────────────────────
window._crm      = null;         // cache de données normalisées
window._crmTab   = "todo";       // todo | now | done
window._crmQuery = "";           // recherche libre
window._crmSel   = new Set();    // sélection en masse (ids d'items)
window._crmUser  = null;

// ── Utilitaires ───────────────────────────────────────────────
function _crmEsc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function _crmDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

function _crmJour(d) {
  if (!d) return "—";
  return d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
}

function _crmJourCourt(d) {
  if (!d) return "—";
  const now = new Date();
  const opts = d.getFullYear() === now.getFullYear()
    ? { day: "numeric", month: "short" }
    : { day: "numeric", month: "short", year: "2-digit" };
  return d.toLocaleDateString("fr-FR", opts);
}

function _crmHeure(d) {
  if (!d) return "";
  if (d.getHours() === 0 && d.getMinutes() === 0) return "";
  return d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

// Nombre de jours entiers entre aujourd'hui et d (négatif = passé).
function _crmJoursDepuis(d) {
  if (!d) return null;
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(d); b.setHours(0, 0, 0, 0);
  return Math.round((b - a) / 86400000);
}

function _crmIlYA(d) {
  const j = _crmJoursDepuis(d);
  if (j === null) return "";
  if (j === 0)  return "aujourd'hui";
  if (j === -1) return "hier";
  if (j === 1)  return "demain";
  if (j < 0)    return "il y a " + (-j) + " j";
  return "dans " + j + " j";
}

function _crmNorm(s) {
  return String(s || "").toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}

// Résumé d'une note sur une ligne.
// 1.50 : texte affiché sans jargon d'agent — références Gmail/Orca, « item N », identifiants,
// empreintes, chemins de fichiers et bloc de traçabilité. La base garde la traçabilité (masquée).
const CRM_LIGNE_TECHNIQUE = /^\s*(id_envoi|sha-?256[^=:]*|gmail id|fil gmail|message-id|lettre|cv|offre|poste|source|destinataire|r[ée]f[ée]rence priv[ée]e|sources?)\s*[=]|^\s*(r[ée]f[ée]rence priv[ée]e|sources?)\s*:.*(https?:\/\/mail\.google|[a-z]:\\)/i;
function crmTexteLisible(txt) {
  return String(txt || "")
    .split(/\n\s*--- tra[çc]abilit[ée] ---/i)[0]
    .split(/\r?\n/).filter(l => !CRM_LIGNE_TECHNIQUE.test(l)).join("\n")
    .replace(/\[(?:src|gmail|ft|id|orca)\b[^\]\n]*\]/gi, "")
    .replace(/\[[^\]\n]*\b(?:item \d+|import du|ajout du|recoupement priv[ée]|home chat)[^\]\n]*\]/gi, "")
    .replace(/\s*\([^()\n]*\b(?:orca|item \d+|home chat)\b[^()\n]*\)/gi, "")
    .replace(/,?\s*(?:r[ée]f[ée]rence priv[ée]e|sources?)\s*:\s*[^\n]*?(?:https?:\/\/mail\.google|[a-z]:\\)[^\n]*/gi, "")
    .replace(/https?:\/\/mail\.google\.com\/\S+/gi, "")
    .replace(/[ \t]*·[ \t]*lot \d+\b/gi, "")
    .replace(/(?:^|\s)(?:[a-z]:|\.\.)\\[^\n;]*?\.(?:pdf|docx?|odt|json|csv|txt)\b/gi, "")
    .replace(/[ \t]+([.,)])/g, "$1").replace(/\(\s*\)/g, "").replace(/[ \t]{2,}/g, " ")
    .split("\n").map(l => l.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function _crmResume(txt, max = 140) {
  const t = crmTexteLisible(txt).replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function _crmDateInput(d) {
  const x = d || new Date();
  const p = n => String(n).padStart(2, "0");
  return x.getFullYear() + "-" + p(x.getMonth() + 1) + "-" + p(x.getDate());
}

function _crmPlusJours(n) {
  const d = new Date();
  d.setHours(9, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return d;
}

// ================================================================
// CHARGEMENT + NORMALISATION
// ================================================================
// Tout converge vers un seul type d'objet :
//   { id, src, kind, bucket, date, dossier, company, companyId,
//     canal, titre, resume, resultat, statut, url, legacy, raw }
// kind   : "echange" (ça s'est passé) | "action" (c'est à faire)
// bucket : "todo" (onglet À faire) | "done" (onglet Fait)

// Un RDV planifié mais passé depuis plus de N jours n'encombre plus « À faire ».
const CRM_DEBRIEF_JOURS = 14;
// Un dossier est « vivant » si un échange y a eu lieu dans les N derniers jours.
const CRM_VIVANT_JOURS = 60;
// Pseudo-dossier fourre-tout pour les items sans entreprise identifiée.
const CRM_SANS_DOSSIER = "n:(sans entreprise)";

// Un dossier réel = une entreprise nommée (le fourre-tout ne compte pas).
function _crmDossierReel(d) {
  return !!(d && d.key !== CRM_SANS_DOSSIER && _crmNorm(d.nom));
}

function _crmKeyDossier(companyId, nom) {
  if (companyId) return "c:" + companyId;
  const n = _crmNorm(nom);
  return n ? "n:" + n : "";
}

function _crmItem(o) {
  return Object.assign({
    id: "", src: "", kind: "echange", bucket: "done", date: null,
    dossier: "", company: "", companyId: null, canal: "autre",
    titre: "", resume: "", resultat: null, statut: "", url: "", qui: "",
    legacy: false, raw: null,
    // 1.44 : candidature (offre) à laquelle l'élément se rapporte ("appt:<id>"), sinon null = niveau entreprise.
    candId: null,
  }, o);
}

// ── appointments : tout échange, tous canaux ──────────────────
function _crmFromAppointment(a) {
  const nom   = (a.companies && a.companies.name) || "";
  const qui   = (a.appointment_contacts || [])
    .map(ac => ac.contacts && ac.contacts.full_name).filter(Boolean).join(", ");
  const date  = _crmDate(a.scheduled_at) || _crmDate(a.created_at);
  const jours = _crmJoursDepuis(date);
  // Planifié et à venir → à faire. Planifié et passé récemment → à débriefer.
  let bucket = "done";
  if (a.status === "scheduled") bucket = "todo";
  if (a.status === "cancelled") bucket = "done";
  return _crmItem({
    id: "appt:" + a.id,
    src: "appt",
    kind: bucket === "todo" ? "action" : "echange",
    bucket,
    date,
    dossier: _crmKeyDossier(a.company_id, nom),
    company: nom,
    companyId: a.company_id || null,
    canal: CRM_CANAL[a.appt_type] ? a.appt_type : "autre",
    titre: a.title || (CRM_CANAL[a.appt_type] || CRM_CANAL.autre).label,
    resume: _crmResume(a.notes || a.next_step || ""),
    resultat: a.result || null,
    statut: a.status || "",
    url: a.job_url || "",
    qui,
    candStatut: a.appt_type === "candidature" ? (a.cand_status || "envoyee") : null,
    candId: a.appt_type === "candidature" ? "appt:" + a.id : (a.candidature_id ? "appt:" + a.candidature_id : null),
    raw: a,
  });
}

// ── tasks : tout ce qui est à faire ───────────────────────────
function _crmFromTask(t) {
  const nom    = (t.companies && t.companies.name) || "";
  const ouvert = t.status === "todo" || t.status === "in_progress";
  return _crmItem({
    id: "task:" + t.id,
    src: "task",
    kind: "action",
    bucket: ouvert ? "todo" : "done",
    date: _crmDate(t.due_date) || _crmDate(t.created_at),
    dossier: _crmKeyDossier(t.company_id, nom),
    company: nom,
    companyId: t.company_id || null,
    canal: "autre",
    titre: t.title || "Action",
    resume: _crmResume(t.notes || ""),
    statut: t.status || "todo",
    // Lien existant tasks.appointment_id : retenu seulement s'il désigne une candidature (vérifié par _crmLierCandidatures).
    candId: t.appointment_id ? "appt:" + t.appointment_id : null,
    raw: t,
  });
}

// ── Legacy (lecture seule) — tout va dans « Fait » ────────────
function _crmFromLegacyAction(a) {
  const nom = a._linkedCompany || (a.jobs && a.jobs.company) || "";
  const t   = (a.jobs && a.jobs.title) || "";
  const map = { applied: "candidature", followup: "appel_sortant", interview: "entretien",
                rejected: "email_recu", offer: "email_recu", acknowledged: "email_recu" };
  return _crmItem({
    id: "la:" + a.id, src: "legacy-action", kind: ["todo", "in_progress"].includes(a.action_status) ? "action" : "echange", bucket: ["todo", "in_progress"].includes(a.action_status) ? "todo" : "done",
    date: _crmDate(a.action_date) || _crmDate(a.created_at),
    dossier: _crmKeyDossier(null, nom), company: nom,
    canal: map[a.action_type] || "autre",
    titre: t ? (t + " — " + (a.action_type || "suivi")) : (a.action_type || "Suivi"),
    resume: _crmResume(a.notes || ""),
    resultat: a.action_type === "rejected" ? "negatif" : (a.action_type === "offer" ? "positif" : null),
    statut: a.action_status || "", url: (a.jobs && a.jobs.url) || "",
    legacy: true, raw: a,
  });
}

function _crmFromLegacyApplication(ap) {
  const nom = (ap.jobs && ap.jobs.company) || "";
  const t   = (ap.jobs && ap.jobs.title) || "Candidature";
  const res = ap.status === "rejected" ? "negatif"
            : (ap.status === "offer" || ap.status === "interview") ? "positif"
            : "en_attente";
  return _crmItem({
    id: "lap:" + ap.id, src: "legacy-app", kind: "echange", bucket: "done",
    date: _crmDate(ap.applied_at) || _crmDate(ap.created_at),
    dossier: _crmKeyDossier(null, nom), company: nom,
    canal: "candidature", titre: t,
    resume: _crmResume(ap.notes || ""), resultat: res, statut: ap.status || "",
    url: (ap.jobs && ap.jobs.url) || "", legacy: true, raw: ap,
  });
}

function _crmFromLegacyVisit(v) {
  const nom = v.company_name || "";
  const map = { cv_left: "CV déposé", met_contact: "Contact rencontré",
                unavailable: "Personne absente", refused: "Refusé", planned: "Visite prévue" };
  return _crmItem({
    id: "lv:" + v.id, src: "legacy-visit", kind: "echange", bucket: "done",
    date: _crmDate(v.visited_at) || _crmDate(v.created_at),
    dossier: _crmKeyDossier(null, nom), company: nom,
    canal: "visite_terrain",
    titre: map[v.result] || "Visite",
    resume: _crmResume([v.contact_name, v.positions, v.visit_notes].filter(Boolean).join(" · ")),
    resultat: v.result === "refused" ? "negatif" : (v.result === "met_contact" ? "positif" : null),
    statut: v.result || "", legacy: true, raw: v,
  });
}

function _crmFromLegacyJournal(j) {
  return _crmItem({
    id: "lj:" + j.id, src: "legacy-journal", kind: "echange", bucket: "done",
    date: _crmDate(j.event_date), dossier: _crmKeyDossier(null, j.company || ""),
    company: j.company || "", canal: "autre", titre: j.title || "Journal",
    resume: _crmResume([j.contact, j.notes].filter(Boolean).join(" · ")),
    legacy: true, raw: j,
  });
}

// E-mails indexés du compte connecté : association par coordonnées vérifiées.
// Aucun rapprochement flou par sujet, nom voisin ou domaine de plateforme.
function _crmEmailItems(rows, companies, contacts, visits) {
  const exact = new Map(), domains = new Map();
  const domain = value => String(value || "").toLowerCase().trim().split("@")[1] || "";
  const generic = /^(gmail\.com|googlemail\.com|outlook\.(com|fr)|hotmail\.(com|fr)|live\.(com|fr)|yahoo\.(com|fr)|orange\.fr|free\.fr|laposte\.net|indeed\.com|linkedin\.com|hellowork\.com|francetravail\.fr)$/;
  const add = (map, key, cid) => { if (!key || !cid) return; if (!map.has(key)) map.set(key, new Set()); map.get(key).add(cid); };
  const names = new Map();
  companies.forEach(c => { const n = _crmNorm(c.name); names.set(n, names.has(n) ? null : c.id); });
  const address = (email, cid) => { email = String(email || "").toLowerCase().trim(); add(exact, email, cid); const d = domain(email); if (d && !generic.test(d)) add(domains, d, cid); };
  companies.forEach(c => address(c.email, c.id));
  contacts.forEach(c => address(c.email, c.company_id));
  visits.forEach(v => address(v.email, names.get(_crmNorm(v.company_name))));
  const seen = new Set(), out = [];
  rows.forEach(e => {
    if (!e.gmail_id || seen.has(e.gmail_id) || !["convocation", "candidature_envoyee", "reponse_positive", "refus", "relance"].includes(e.category)) return;
    const email = String(e.sender_email || "").toLowerCase().trim();
    const ids = exact.get(email) || domains.get(domain(email));
    if (!ids || ids.size !== 1) return;
    const cid = Array.from(ids)[0], company = companies.find(c => c.id === cid);
    if (!company) return;
    seen.add(e.gmail_id);
    out.push(_crmItem({id: "mail:" + e.gmail_id, src: "job-email", legacy: true,
      date: _crmDate(e.received_at), companyId: cid, company: company.name,
      dossier: "c:" + cid, canal: "email_recu", titre: e.subject || "E-mail emploi",
      resume: [e.sender_name, e.sender_email, e.category].filter(Boolean).join(" · "), raw: e}));
  });
  return out;
}

// ── Chargement unique ─────────────────────────────────────────
async function crmLoad(userId, force = false) {
  if (window._crm && window._crm.userId === userId && !force) return window._crm;

  const [companies, contacts, appts, tasks, lActions, lApps, lVisits, lJournal, temps] = await Promise.all([
    getCompanies(userId).catch(() => []),
    getContacts(userId).catch(() => []),
    crmGetAppointments(userId).catch(() => []),
    crmGetTasks(userId).catch(() => []),
    crmGetLegacyActions(userId).catch(() => []),
    crmGetLegacyApplications(userId).catch(() => []),
    crmGetLegacyVisits(userId).catch(() => []),
    crmGetLegacyJournal(userId).catch(() => []),
    (typeof crmGetTempsEstime === "function" ? crmGetTempsEstime(userId) : Promise.resolve([])).catch(() => []),
  ]);

  // Résolution des liens existants uniquement, sans écriture ni jointure hors compte.
  const appsById = new Map(lApps.map(a => [a.id, a]));
  const visitsById = new Map(lVisits.map(v => [v.id, v]));
  lActions.forEach(a => {
    const ap = appsById.get(a.application_id), v = visitsById.get(a.visit_id);
    const names = [a.jobs && a.jobs.company, ap && ap.jobs && ap.jobs.company, v && v.company_name].filter(Boolean);
    if (new Set(names.map(_crmNorm)).size === 1) a._linkedCompany = names[0];
  });
  // 1.43 : les classements automatiques « Classé sans réponse après 31 jours » (ancienne règle) ne sont ni des réponses
  // ni des refus ; l'état Ghosté est calculé par l'appli. Ignorés s'il en reste en base.
  const auto = r => CRM_CLASSE_AUTO.test((r && r.notes) || "");
  const items = []
    .concat(appts.filter(a => !auto(a)).map(_crmFromAppointment))
    .concat(tasks.filter(t => !_crmTacheRelance(t)).map(_crmFromTask))
    .concat(lActions.filter(a => !auto(a)).map(_crmFromLegacyAction))
    .concat(lApps.map(_crmFromLegacyApplication))
    .concat(lVisits.map(_crmFromLegacyVisit))
    .concat(lJournal.map(_crmFromLegacyJournal));

  window._crm = {
    userId, companies, contacts, items, temps,
    loadedAt: new Date(),
    dossiers: [], dossierByKey: new Map(), itemById: new Map(),
  };
  // Le helper existant utilise le client authentifié, user_id et la pagination.
  // Un échec est visible et ne fait pas disparaître le reste du dossier.
  try {
    const emails = await getJobEmails(userId);
    window._crm.items.push(..._crmEmailItems(emails, companies, contacts, lVisits));
  } catch (_) { window._crm.emailError = true; }
  _crmBuildDossiers();
  return window._crm;
}

// 1.32 : les tâches « Relancer » encore ouvertes ne s'affichent plus nulle part (demande d'Alain).
// Elles restent en base jusqu'au nettoyage par sql/nettoyage_v1.32.0_relances.sql (non exécuté) ; les relances faites restent dans l'historique.
function _crmTacheRelance(t) {
  return !!t && t.status !== "done"
      && (t.task_type === "relance" || (t.task_type !== "autre" && /^\s*relancer\b/i.test(t.title || "")));
}

// 1.44 — Un historique par offre : rattache chaque élément à SA candidature, sur preuve seulement.
// - candidature (appt) : elle-même ; échange (appt) : appointments.candidature_id ; action (task) : tasks.appointment_id
//   s'il désigne une candidature ;
// - ancienne candidature (import) : appointments.legacy_application_id de la candidature = sa copie (jumelle) ;
// - ancienne action : son application_id (→ jumelle), sinon le lien exact de l'annonce (job url) d'une seule candidature ;
// - e-mail indexé : la seule candidature du dossier envoyée avant lui ; s'il y en a plusieurs, celle dont le poste
//   figure dans l'objet du mail (une seule) ; sinon niveau entreprise.
// Tout le reste (visite, recherche, appel général, élément antérieur à la candidature) reste au niveau entreprise.
function _crmLierCandidatures(items) {
  const cands = items.filter(i => i.src === "appt" && i.canal === "candidature");
  const parId = new Map(cands.map(c => [c.id, c]));
  const parAncienne = new Map(), parUrl = new Map(), parDossier = new Map();
  cands.forEach(c => {
    const r = c.raw || {};
    if (r.legacy_application_id) parAncienne.set(r.legacy_application_id, c);
    if (c.url) { if (!parUrl.has(c.url)) parUrl.set(c.url, []); parUrl.get(c.url).push(c); }
    if (c.dossier && c.dossier !== CRM_SANS_DOSSIER) {
      if (!parDossier.has(c.dossier)) parDossier.set(c.dossier, []);
      parDossier.get(c.dossier).push(c);
    }
  });
  const jour = d => (d ? _crmCleJour(d) : "");
  const posteDe = c => _crmNorm(String(c.titre || "").split(/\s[—·]\s/)[0].replace(/\((cdi|cdd|interim|intérim|stage|alternance)[^)]*\)/i, ""));
  items.forEach(it => {
    if (it.src === "appt" && it.canal === "candidature") { it.candId = it.id; return; }
    if (it.src === "appt" || it.src === "task") {
      if (it.candId && !parId.has(it.candId)) it.candId = null;
      return;
    }
    it.candId = null;
    const r = it.raw || {};
    if (it.src === "legacy-app") {
      const c = parAncienne.get(r.id);
      if (c) { it.candId = c.id; it._jumelle = true; }
    } else if (it.src === "legacy-action") {
      const c = (r.application_id && parAncienne.get(r.application_id))
        || ((parUrl.get(r.jobs && r.jobs.url) || []).length === 1 ? parUrl.get(r.jobs.url)[0] : null);
      if (c) it.candId = c.id;
    } else if (it.src === "job-email" && it.date) {
      const avant = (parDossier.get(it.dossier) || []).filter(c => c.date && jour(c.date) <= jour(it.date));
      if ((parDossier.get(it.dossier) || []).length === 1 && avant.length === 1) it.candId = avant[0].id;
      else if (avant.length > 1) {
        const objet = _crmNorm(it.titre);
        const ok = avant.filter(c => { const p = posteDe(c); return p.length >= 6 && objet.includes(p); });
        if (ok.length === 1) it.candId = ok[0].id;
      }
    }
  });
  return items;
}

// Historique d'une candidature : elle-même et les éléments rattachés, récent → ancien (pas les copies fusionnées).
// Les copies (même événement en double : ancien et nouveau modèle, ou copie « autre » de la candidature le même jour
// pour le même poste) sont rangées sous l'élément principal (« copies associées »), jamais supprimées.
function crmHistoriqueCandidature(items, candId) {
  const liste = items.filter(i => i.candId === candId && !i._copie && !i._jumelle)
    .sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));
  const cand = liste.find(i => i.id === candId);
  const jour = d => (d ? _crmCleJour(d) : "");
  const poste = t => _crmNorm(String(t || "").split(/\s[—·]\s/)[0].replace(/\s*\([^)]*\)\s*$/, ""));
  const note = i => String((i.raw && i.raw.notes) || "").trim();
  const extra = new Map(), range = new Set();
  liste.forEach(it => {
    if (it === cand) return;
    let princ = null;
    if (cand && it.src === "appt" && jour(it.date) === jour(cand.date) && poste(it.titre) && poste(it.titre) === poste(cand.titre)) princ = cand;
    else if (it.legacy && note(it)) princ = liste.find(x => x !== it && !x.legacy && !range.has(x) && jour(x.date) === jour(it.date) && note(x) === note(it)) || null;
    if (!princ) return;
    range.add(it);
    extra.set(princ, (extra.get(princ) || []).concat(it));
  });
  return liste.filter(i => !range.has(i))
    .map(i => extra.has(i) ? Object.assign(Object.create(Object.getPrototypeOf(i)), i, { copies: (i.copies || []).concat(extra.get(i)) }) : i);
}

// Choix « Offre concernée » (1.44) : rattache l'échange ou l'action à une candidature de l'entreprise,
// ou à l'entreprise seule (« Aucune offre précise »). Affiché seulement si l'entreprise a au moins une candidature.
function _crmChoixOffre(idSel, dossierKey, valeur, cache) {
  const cands = _crmCandidaturesDossier(dossierKey);
  if (!cands.length) return "";
  return `<div id="${idSel}-bloc" ${cache ? "hidden" : ""}>
    <label for="${idSel}">Offre concernée <span class="crm-opt">— l'élément n'apparaîtra que dans l'historique de cette offre</span></label>
    <select id="${idSel}">
      <option value="">Aucune offre précise (entreprise)</option>
      ${cands.map(c => `<option value="${_crmEsc(c.id)}" ${c.id === valeur ? "selected" : ""}>${_crmEsc(_crmResume(String(_simplePoste(c, c.company) || "Candidature"), 60))} · ${_crmJour(c.date)}</option>`).join("")}
    </select></div>`;
}
// Valeur choisie, gardée seulement si la candidature appartient bien à l'entreprise enregistrée.
function _crmOffreChoisie(idSel, companyId) {
  const v = _crmVal(idSel), c = v && window._crm ? window._crm.itemById.get(v) : null;
  return c && c.src === "appt" && c.canal === "candidature" && (!companyId || c.companyId === companyId) ? c : null;
}

// Candidatures d'une entreprise (pour le choix « Offre concernée »), récentes d'abord.
function _crmCandidaturesDossier(key) {
  const S = window._crm;
  const d = S && key ? S.dossierByKey.get(key) : null;
  return d ? d.items.filter(i => i.src === "appt" && i.canal === "candidature").sort((a, b) => (b.date || 0) - (a.date || 0)) : [];
}

// Regroupe les items par entreprise, calcule dernier échange et prochaine action.
function _crmBuildDossiers() {
  const S = window._crm;
  if (!S) return;
  const map = new Map();

  // Les entreprises connues existent même sans échange.
  S.companies.forEach(c => {
    const key = _crmKeyDossier(c.id, c.name);
    map.set(key, { key, nom: c.name || "(sans nom)", companyId: c.id,
                   city: c.city || "", status: c.status || "prospect", items: [] });
  });

  // Index nom normalisé → id d'entreprise, pour rattacher l'historique importé.
  const parNom = new Map();
  S.companies.forEach(c => { const k = _crmNorm(c.name); if (k) parNom.set(k, parNom.has(k) ? null : c.id); });

  S.itemById = new Map();
  S.items.forEach(it => {
    // Une copie sans lien doit donner un nom exact et unique après le séparateur.
    if (!it.companyId && !it.company && it.src === "appt") {
      const suffix = (it.titre.split(" · ").slice(1).join(" · ") || "").trim();
      const cid = parNom.get(_crmNorm(suffix));
      if (cid) { it.company = S.companies.find(c => c.id === cid).name; }
      // Autre preuve : date et notes intégrales identiques à un seul dossier legacy.
      const matches = S.items.filter(x => x.legacy && x.company && x.date && it.date
        && x.date.toISOString().slice(0, 10) === it.date.toISOString().slice(0, 10)
        && x.raw.notes && it.raw.notes && x.raw.notes.trim() === it.raw.notes.trim());
      const names = new Set(matches.map(x => _crmNorm(x.company)));
      if (!it.company && names.size === 1) it.company = matches[0].company;
    }
    if (!it.companyId && it.company) {
      const cid = parNom.get(_crmNorm(it.company));
      if (cid) { it.companyId = cid; it.dossier = "c:" + cid; }
    }
    S.itemById.set(it.id, it);
    const key = it.dossier || CRM_SANS_DOSSIER;
    if (!map.has(key)) {
      map.set(key, { key, nom: it.company || "(sans entreprise)",
                     companyId: it.companyId || null, city: "", status: "prospect", items: [] });
    }
    const d = map.get(key);
    if (!d.companyId && it.companyId) d.companyId = it.companyId;
    it.dossier = key;
    d.items.push(it);
  });

  _crmLierCandidatures(S.items);

  // Fusion visuelle prudente : même dossier, jour et note intégrale non vide.
  // Les sources restent accessibles dans les détails et ne sont jamais supprimées.
  map.forEach(d => {
    const visible = [];
    d.items.forEach(it => {
      const note = it.raw && it.raw.notes;
      const twin = note && it.date && visible.find(x => x.src !== it.src && x.date
        && x.date.toISOString().slice(0,10) === it.date.toISOString().slice(0,10)
        && x.raw && x.raw.notes && x.raw.notes.trim() === note.trim()
        && (x.legacy || it.legacy));
      if (twin) { it._copie = true; (twin.copies || (twin.copies = [])).push(it); if (it.bucket === "todo") twin.bucket = "todo"; }
      else visible.push(it);
    });
    d.items = visible;
  });
  const now = Date.now();
  map.forEach(d => {
    d.items.sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));
    d.dernier = d.items.find(i => i.kind === "echange" && i.date) || null;
    // Prochaine action = la plus proche dans le temps parmi les items « à faire ».
    const todos = d.items.filter(i => i.bucket === "todo" && i.date).sort((a, b) => a.date - b.date);
    d.prochaine = todos[0] || null;
    d.nbTodo    = d.items.filter(i => i.bucket === "todo").length;
    const cand  = d.items.find(i => i.canal === "candidature");
    d.poste     = cand ? cand.titre : "";
    // Candidature la plus récente modifiable (v1.25) : porte le statut du dossier.
    d.candidature = d.items.find(i => i.src === "appt" && i.canal === "candidature") || null;
    d.candStatut  = d.candidature ? d.candidature.candStatut : null;
    // Vivant = quelque chose de prévu, ou un échange récent qui ne s'est pas mal terminé.
    const recent = d.dernier && d.dernier.date
                && (now - d.dernier.date.getTime()) < CRM_VIVANT_JOURS * 86400000;
    d.vivant = d.status !== "closed"
            && (d.nbTodo > 0 || (recent && d.dernier.resultat !== "negatif"));
    d.recherche = _crmNorm([d.nom, d.city, d.poste,
                            d.items.map(i => i.titre + " " + i.resume).join(" ")].join(" "));
  });

  S.dossiers     = Array.from(map.values());
  S.dossierByKey = map;
  _crmCalculerIssues(S);
}

// ================================================================
// ÉCRAN PRINCIPAL — « Mon suivi » (#suivi)
// ================================================================

window._crmPeriode = "all";   // all | 7 | 30 | 90 | 365
window._crmCanal   = "all";   // all | clé de CRM_CANAL regroupée
window._crmLimite  = 200;     // pagination d'affichage de l'onglet Fait

const CRM_TABS = [
  { key: "todo", emoji: "📌", label: "À faire",  sous: "ce que je dois faire" },
  { key: "now",  emoji: "🔄", label: "En cours", sous: "ce que je fais" },
  { key: "done", emoji: "✅", label: "Fait",     sous: "ce que j'ai fait" },
];

const CRM_FILTRE_CANAL = [
  { key: "all",            label: "Tous" },
  { key: "appel",          label: "📞 Appels" },
  { key: "email",          label: "✉️ Emails" },
  { key: "entretien",      label: "🤝 RDV" },
  { key: "visite_terrain", label: "🚪 Visites" },
  { key: "candidature",    label: "📨 Candidatures" },
];

const CRM_FILTRE_PERIODE = [
  { key: "all", label: "Tout" }, { key: "7", label: "7 j" },
  { key: "30", label: "30 j" },  { key: "90", label: "3 mois" },
  { key: "365", label: "12 mois" },
];

async function renderSuivi(userId) {
  window._crmUser = userId;
  const main = document.getElementById("main-content");
  main.innerHTML = `
    <div class="page-header">
      <div>
        <h1>Mon suivi</h1>
      </div>
      <div class="crm-head-actions">
        <button class="btn btn-primary" onclick="crmEchangeForm()">＋ Échange</button>
        <button class="btn btn-secondary" onclick="crmActionForm()">＋ Action à faire</button>
      </div>
    </div>
    <div id="crm-root"><div class="loading"><div class="spinner"></div><p>Chargement…</p></div></div>`;

  try {
    await crmLoad(userId);
  } catch (e) {
    document.getElementById("crm-root").innerHTML =
      `<div class="card"><p>❌ Impossible de charger les données.</p>
       <p style="color:var(--text-muted);font-size:.9rem">${_crmEsc(e.message || e)}</p>
       <button class="btn btn-secondary" onclick="crmRefresh()">Réessayer</button></div>`;
    return;
  }
  _crmRenderShell();
}

// Recharge depuis Supabase puis redessine.
async function crmRefresh() {
  const userId = window._crmUser;
  if (!userId) return;
  window._crmSel.clear();
  await crmLoad(userId, true);
  if (document.getElementById("crm-root")) { _crmRenderShell(); return; }
  if (document.getElementById("simple-root")) { _simpleRedessiner(); return; }
  // Les formulaires servent aussi depuis l'Agenda : on y redessine la page.
  if (location.hash.replace("#", "") === "calendar" && typeof renderCalendar === "function") {
    renderCalendar(userId);
  }
}

function _crmRenderShell() {
  const root = document.getElementById("crm-root");
  if (!root) return;
  const c = _crmCompteurs();
  root.innerHTML = `
    <div class="crm-bar">
      <input id="crm-q" class="crm-search" type="search" autocomplete="off" aria-label="Rechercher dans le suivi"
             placeholder="🔎 Rechercher : entreprise, poste, un mot dit au téléphone…"
             value="${_crmEsc(window._crmQuery)}" oninput="crmSetQuery(this.value)">
      <div class="crm-tabs">
        ${CRM_TABS.map(t => `
          <button class="crm-tab ${window._crmTab === t.key ? "active" : ""}"
                  onclick="crmSetTab('${t.key}')" title="${t.sous}">
            <span>${t.emoji} ${t.label}</span>
            <span class="crm-tab-count">${c[t.key]}</span>
          </button>`).join("")}
      </div>
    </div>
    <div id="crm-filtres"></div>
    <div id="crm-list"></div>
    <div id="crm-floatbar" class="crm-floatbar" hidden></div>`;
  _crmRenderFiltres();
  _crmRenderList();
  const q = document.getElementById("crm-q");
  if (q && window._crmQuery) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}

function _crmCompteurs() {
  const S = window._crm || { items: [], dossiers: [] };
  return {
    todo: S.items.filter(i => i.bucket === "todo").length,
    now:  S.dossiers.filter(d => _crmDossierReel(d) && d.vivant).length,
    done: S.items.filter(i => i.bucket === "done").length,
  };
}

// ── Filtres (une seule ligne de pastilles) ────────────────────
function _crmRenderFiltres() {
  const el = document.getElementById("crm-filtres");
  if (!el) return;
  if (window._crmTab === "todo") { el.innerHTML = ""; return; }
  el.innerHTML = `
    <div class="crm-filtres">
      <span class="crm-filtre-lab">Période</span>
      ${CRM_FILTRE_PERIODE.map(p => `<button class="crm-pill ${window._crmPeriode === p.key ? "on" : ""}"
        onclick="crmSetPeriode('${p.key}')">${p.label}</button>`).join("")}
      <span class="crm-filtre-sep"></span>
      <span class="crm-filtre-lab">Canal</span>
      ${CRM_FILTRE_CANAL.map(f => `<button class="crm-pill ${window._crmCanal === f.key ? "on" : ""}"
        onclick="crmSetCanal('${f.key}')">${f.label}</button>`).join("")}
    </div>`;
}

function crmSetTab(tab) {
  window._crmTab = tab;
  window._crmSel.clear();
  window._crmLimite = 200;
  _crmRenderShell();
}

function crmSetQuery(v) {
  window._crmQuery = v || "";
  window._crmLimite = 200;
  _crmRenderList();
}

function crmSetPeriode(p) { window._crmPeriode = p; window._crmLimite = 200; _crmRenderFiltres(); _crmRenderList(); }
function crmSetCanal(c)   { window._crmCanal   = c; window._crmLimite = 200; _crmRenderFiltres(); _crmRenderList(); }

// ── Filtrage en mémoire ───────────────────────────────────────
function _crmMatchQuery(txt) {
  const q = _crmNorm(window._crmQuery);
  if (!q) return true;
  const cible = _crmNorm(txt);
  return q.split(/\s+/).every(mot => cible.includes(mot));
}

function _crmMatchCanal(canal) {
  const f = window._crmCanal;
  if (f === "all") return true;
  if (f === "appel") return canal === "appel_sortant" || canal === "appel_entrant";
  if (f === "email") return canal === "email_envoye" || canal === "email_recu";
  return canal === f;
}

function _crmMatchPeriode(date) {
  if (window._crmPeriode === "all") return true;
  if (!date) return false;
  const j = parseInt(window._crmPeriode, 10);
  return (Date.now() - date.getTime()) <= j * 86400000;
}

// ── Rendu de la liste selon l'onglet ──────────────────────────
function _crmRenderList() {
  const el = document.getElementById("crm-list");
  if (!el) return;
  if (window._crmTab === "todo")      el.innerHTML = _crmHtmlTodo();
  else if (window._crmTab === "now")  el.innerHTML = _crmHtmlNow();
  else                                el.innerHTML = _crmHtmlDone();
  _crmRenderFloatBar();
  _crmSyncSelAllBox();
  _crmChargerLieux();
}

function _crmVide(emoji, titre, sous) {
  return `<div class="crm-empty"><div class="crm-empty-emo">${emoji}</div>
          <h3>${_crmEsc(titre)}</h3><p>${_crmEsc(sous)}</p></div>`;
}

// ── Onglet 1 : À FAIRE ────────────────────────────────────────
function _crmHtmlTodo() {
  const S = window._crm;
  const items = S.items
    .filter(i => i.bucket === "todo")
    .filter(i => _crmMatchQuery(i.company + " " + i.titre + " " + i.resume))
    .sort((a, b) => {
      const da = a.date ? a.date.getTime() : Infinity;
      const db = b.date ? b.date.getTime() : Infinity;
      return da - db;
    });

  window._crmVisibleIds = items.map(i => i.id);

  if (!items.length) {
    return window._crmQuery
      ? _crmVide("🔎", "Aucune action trouvée", "Essayez un autre mot.")
      : _crmVide("🎉", "Rien en attente", "Aucune action à faire pour l'instant.");
  }

  // Groupes temporels
  const groupes = [
    { titre: "⚠️ En retard",   cls: "retard",  test: j => j !== null && j < 0 },
    { titre: "📍 Aujourd'hui", cls: "today",   test: j => j === 0 },
    { titre: "Cette semaine",  cls: "",        test: j => j !== null && j >= 1 && j <= 7 },
    { titre: "Plus tard",      cls: "",        test: j => j !== null && j > 7 },
    { titre: "Sans date",      cls: "",        test: j => j === null },
  ];

  let html = _crmListHead(items.length);
  groupes.forEach(g => {
    const lot = items.filter(i => g.test(_crmJoursDepuis(i.date)));
    if (!lot.length) return;
    html += `<div class="crm-group ${g.cls}">
               <div class="crm-group-head">${g.titre} <span>${lot.length}</span></div>
               ${lot.map(_crmRowTodo).join("")}
             </div>`;
  });
  return html;
}

function _crmBtnEdit(it, mini = true) {
  if (it.legacy) return "";
  const fn  = it.src === "task" ? "crmActionForm" : "crmEchangeForm";
  const cls = mini ? "crm-mini" : "crm-fil-edit";
  return `<button class="${cls}" title="Modifier"
    onclick="event.stopPropagation();${fn}(null,'${it.id}')">✏️</button>`;
}

// Le titre répète souvent le nom de l'entreprise (« Relancer · groupe AT PATRIMOINE »)
// alors que la ligne l'affiche déjà : on le retire pour ne rien lire deux fois.
function _crmTitreCourt(titre, nom) {
  const t = String(titre || "").replace(/\s*\(à faire\)\s*$/i, "").trim();
  const cible = _crmNorm(nom);
  if (!t || !cible) return t;
  // Retirer d'abord le nom complet : il peut lui-même contenir un tiret.
  const nomComplet = String(nom || "").trim();
  if (t.toLocaleLowerCase().endsWith(nomComplet.toLocaleLowerCase())) {
    const debut = t.slice(0, -nomComplet.length).replace(/[\s·—–-]+$/, "");
    if (debut) return debut;
  }
  // 1) Segments séparés par ·, —, – ou - strictement égaux au nom de l'entreprise.
  let reste = t.split(/\s*[·—–]\s*/).filter(p => _crmNorm(p) !== cible).join(" · ").trim();
  if (!reste) return t;
  // 2) Nom collé en fin de titre (« Relancer groupe AT PATRIMOINE »).
  const motsNom = cible.split(" ").filter(Boolean);
  const mots = reste.split(/\s+/);
  if (motsNom.length && mots.length > motsNom.length) {
    const queue = mots.slice(-motsNom.length).map(_crmNorm).join(" ");
    if (queue === cible) reste = mots.slice(0, -motsNom.length).join(" ").trim();
  }
  return reste || t;
}

// ── Une seule structure de ligne pour les trois onglets ───────
// Toujours le même ordre, toujours au même endroit :
//   1. QUAND         date · heure — puis le relatif (« dans 21 j »)
//   2. QUI & QUOI    canal · entreprise · ville · objet · étiquettes
//   3. CE QUI S'EST DIT
//   4. ET APRÈS      la prochaine action, ou son absence
// Aucun bouton sur la ligne : les actions vivent dans la barre du bas,
// et n'apparaissent qu'une fois une ou plusieurs lignes cochées.
function _crmLigne(o) {
  const sel = window._crmSel.has(o.selId);
  const c   = o.canal ? (CRM_CANAL[o.canal] || CRM_CANAL.autre) : null;
  const nomVisible = o.nom && !_crmNomVide(o.nom);
  return `
  <div class="crm-row ${o.cls || ""} ${sel ? "sel" : ""}" data-sel="${o.selId}">
    <label class="crm-cb" onclick="event.stopPropagation()">
      <input type="checkbox" aria-label="Sélectionner ${_crmEsc(o.nom || o.titre || "cet élément")}" ${sel ? "checked" : ""} onclick="crmToggleSel('${o.selId}', this.checked, event)">
    </label>
    <button class="crm-row-main kd-open" onclick="crmOpenDossier('${_crmEsc(o.dossier)}')">
      ${_crmIdentite(o.companyId, nomVisible ? o.nom : "Sans entreprise", 30)}
      ${_crmChamps([c ? c.label : "", o.titre, o.ville])}
      <span class="crm-row-quand kd-field">${o.date ? _crmJour(o.date) : "Date inconnue"}${o.heure ? " à " + o.heure : ""}</span>
      ${(o.tags || []).filter(Boolean).map(t => `<span class="kd-field">${t}</span>`).join("")}
      ${o.resume ? `<span class="crm-row-note kd-field">${_crmEsc(o.resume)}</span>` : ""}
      ${o.suite ? `<span class="crm-row-next kd-field">${o.suite}</span>` : ""}
    </button>
  </div>`;
}

// Étiquette « ➡️ prochaine action » ou son absence, commune aux trois onglets.
function _crmSuiteHtml(prochaine, nom) {
  if (!prochaine) return `<span class="crm-nothing">⚠️ Rien de prévu</span>`;
  return _crmChamps([_crmTitreCourt(prochaine.titre, nom), _crmJour(prochaine.date)]);
}

// ── Onglet À faire ────────────────────────────────────────────
function _crmRowTodo(it) {
  const j       = _crmJoursDepuis(it.date);
  const tard    = j !== null && j < 0;
  const debrief = it.src === "appt" && tard;
  return _crmLigne({
    selId: it.id, dossier: it.dossier, cls: tard ? "late" : "",
    companyId: it.companyId, nom: it.company,
    date: it.date, heure: _crmHeure(it.date),
    canal: it.src === "task" ? null : it.canal,
    ville: _crmVilleDe(it.companyId),
    titre: _crmTitreCourt(it.titre, it.company),
    tags: [
      it.qui ? `<span class="crm-tag">👤 ${_crmEsc(it.qui)}</span>` : "",
      debrief ? `<span class="crm-tag warn">à débriefer</span>` : "",
    ],
    resume: it.resume,
  });
}

// ── Onglet En cours ───────────────────────────────────────────
function _crmRowDossier(d) {
  const der = d.dernier;
  const res = der && der.resultat ? CRM_RESULTAT[der.resultat] : null;
  return _crmLigne({
    selId: "dos:" + d.key, dossier: d.key, cls: "dossier",
    companyId: d.companyId, nom: d.nom,
    date: der ? der.date : null, heure: "",
    canal: der ? der.canal : null,
    ville: d.city,
    titre: d.poste ? _crmTitreCourt(d.poste, d.nom) : "",
    tags: [
      der && der.qui ? `<span class="crm-tag">👤 ${_crmEsc(der.qui)}</span>` : "",
      res ? `<span class="crm-tag" style="color:${res.color}">${res.emoji} ${res.label}</span>` : "",
    ],
    resume: der ? (der.resume || _crmTitreCourt(der.titre, d.nom)) : "Aucun échange enregistré",
    suite: _crmSuiteHtml(d.prochaine, d.nom),
  });
}

// ── Onglet Fait ───────────────────────────────────────────────
function _crmRowDone(it) {
  const res = it.resultat ? CRM_RESULTAT[it.resultat] : null;
  return _crmLigne({
    selId: it.id, dossier: it.dossier, cls: "done",
    companyId: it.companyId, nom: it.company,
    date: it.date, heure: _crmHeure(it.date),
    canal: it.canal,
    ville: _crmVilleDe(it.companyId),
    titre: _crmTitreCourt(it.titre, it.company),
    tags: [
      it.qui ? `<span class="crm-tag">👤 ${_crmEsc(it.qui)}</span>` : "",
      res ? `<span class="crm-tag" style="color:${res.color}">${res.emoji} ${res.label}</span>` : "",
      it.url ? `<span class="crm-tag" title="Lien de l'offre enregistré">🔗</span>` : "",
      it.legacy ? `<span class="crm-tag old" title="Historique importé">ancien</span>` : "",
    ],
    resume: it.resume,
  });
}

function _crmVilleDe(companyId) {
  if (!companyId || !window._crm) return "";
  const c = window._crm.companies.find(x => x.id === companyId);
  return (c && c.city) || "";
}

// ── Barre du bas : toutes les actions, et elles seules ────────
// Rien n'est cliquable sur une ligne : on coche, puis on agit.
// Les actions qui n'ont de sens que sur un seul élément (modifier, ouvrir
// l'offre, la fiche entreprise) n'apparaissent qu'à une sélection unique.
function _crmRenderFloatBar() {
  const bar = document.getElementById("crm-floatbar");
  if (!bar) return;
  const n = window._crmSel.size;
  if (!n) { bar.hidden = true; bar.innerHTML = ""; return; }

  const seul = n === 1 ? Array.from(window._crmSel)[0] : null;
  const item = seul && !seul.startsWith("dos:") ? _crmGet(seul) : null;
  let actions = "";

  if (window._crmTab === "todo") {
    if (item && !item.legacy) actions += `<button class="btn btn-secondary btn-sm" onclick="crmSelAction('modifier')">✏️ Modifier</button>`;
    actions += `
      <button class="btn btn-primary btn-sm"   onclick="crmBulk('fait')">✓ Marquer fait</button>
      <button class="btn btn-secondary btn-sm" onclick="crmBulk('reporter')">⏰ Reporter de 7 jours</button>
      <button class="btn btn-danger btn-sm"    onclick="crmBulk('supprimer')">✕ Supprimer</button>`;
  } else if (window._crmTab === "now") {
    if (seul) actions += `
      <button class="btn btn-primary btn-sm"   onclick="crmSelAction('echange')">＋ Échange</button>
      <button class="btn btn-secondary btn-sm" onclick="crmSelAction('fiche')">✏️ Fiche entreprise</button>`;
    actions += `
      <button class="btn btn-secondary btn-sm" onclick="crmBulk('classer')">📁 Classer sans suite</button>`;
  } else {
    if (item && !item.legacy) actions += `<button class="btn btn-secondary btn-sm" onclick="crmSelAction('modifier')">✏️ Modifier</button>`;
    if (item && item.url)     actions += `<button class="btn btn-secondary btn-sm" onclick="crmSelAction('offre')">🔗 Voir l'offre</button>`;
    actions += `<button class="btn btn-danger btn-sm" onclick="crmBulk('supprimer')">✕ Supprimer</button>`;
  }

  bar.hidden = false;
  bar.innerHTML = `<span class="crm-float-n">${n} sélectionné${n > 1 ? "s" : ""}</span>
                   ${actions}
                   <button class="btn btn-ghost btn-sm" onclick="crmSelAll(false)">Annuler</button>`;
}

// Actions n'ayant de sens que sur un seul élément coché.
function crmSelAction(action) {
  const ids = Array.from(window._crmSel);
  if (ids.length !== 1) return;
  const id = ids[0];
  if (id.startsWith("dos:")) {
    const key = id.slice(4);
    if (action === "echange") crmEchangeForm(key);
    else if (action === "fiche") crmCompanyForm(key);
    return;
  }
  const it = _crmGet(id);
  if (!it) return;
  if (action === "modifier") {
    if (it.src === "task") crmActionForm(null, id);
    else crmEchangeForm(null, id);
  } else if (action === "offre" && it.url) {
    window.open(it.url, "_blank", "noopener");
  }
}


// ── Onglet 2 : EN COURS (dossiers vivants) ────────────────────
function _crmHtmlNow() {
  const S = window._crm;
  const dossiers = S.dossiers
    .filter(_crmDossierReel)
    .filter(d => d.vivant)
    .filter(d => _crmMatchQuery(d.recherche))
    .filter(d => window._crmCanal === "all"
              || d.items.some(i => _crmMatchCanal(i.canal)))
    .filter(d => !d.dernier || _crmMatchPeriode(d.dernier.date) || d.nbTodo > 0)
    .sort((a, b) => {
      // Ce qui n'a rien de prévu remonte : c'est là qu'il y a un trou.
      if (!a.prochaine && b.prochaine) return -1;
      if (a.prochaine && !b.prochaine) return 1;
      if (a.prochaine && b.prochaine) return a.prochaine.date - b.prochaine.date;
      const da = a.dernier && a.dernier.date ? a.dernier.date.getTime() : 0;
      const db = b.dernier && b.dernier.date ? b.dernier.date.getTime() : 0;
      return db - da;
    });

  window._crmVisibleIds = dossiers.map(d => "dos:" + d.key);

  if (!dossiers.length) {
    return _crmVide("🌱", "Aucun dossier en cours",
      "Un dossier apparaît ici dès qu'il a une action prévue ou un échange récent.");
  }
  return _crmListHead(dossiers.length) + dossiers.map(_crmRowDossier).join("");
}


// ── Onglet 3 : FAIT (journal complet) ─────────────────────────
function _crmHtmlDone() {
  const S = window._crm;
  const items = S.items
    .filter(i => i.bucket === "done")
    .filter(i => _crmMatchCanal(i.canal))
    .filter(i => _crmMatchPeriode(i.date))
    .filter(i => _crmMatchQuery(i.company + " " + i.titre + " " + i.resume))
    .sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));

  window._crmVisibleIds = items.map(i => i.id);
  if (!items.length) return _crmVide("🗂", "Rien à afficher", "Aucun échange ne correspond à ce filtre.");

  const total = items.length;
  const vus   = items.slice(0, window._crmLimite);
  let html = _crmListHead(total);
  let annee = null;
  vus.forEach(it => {
    const a = it.date ? it.date.getFullYear() : null;
    if (a !== annee) { annee = a; html += `<div class="crm-year">${a || "Sans date"}</div>`; }
    html += _crmRowDone(it);
  });
  if (total > vus.length) {
    html += `<div class="crm-more"><button class="btn btn-secondary" onclick="crmPlus()">
             Afficher ${Math.min(200, total - vus.length)} de plus (${total - vus.length} restants)</button></div>`;
  }
  return html;
}

function crmPlus() { window._crmLimite += 200; _crmRenderList(); }



// ================================================================
// LOGO D'ENTREPRISE
// ================================================================
// L'image vient du service de favicons de Google, qui a besoin d'un DOMAINE.
// On le déduit du site web de la fiche entreprise, sinon de son adresse email.
// Sans domaine connu : pastille colorée avec les initiales (stable, hors ligne,
// et jamais de requête réseau inutile). Le domaine s'obtient en renseignant
// « Site web » dans la fiche entreprise (✏️ dans l'entête du panneau).

// Mots qui ne portent pas l'identité de l'entreprise (pour les initiales).
const CRM_MOTS_VIDES = new Set([
  "groupe", "group", "sarl", "sas", "sasu", "sa", "eurl", "sci", "ets",
  "etablissements", "etablissement", "societe", "ste", "cie", "compagnie",
  "entreprise", "le", "la", "les", "de", "du", "des", "l", "d", "et",
]);

// Nom générique = pas d'entreprise identifiée.
function _crmNomVide(nom) {
  const n = _crmNorm(nom);
  return !n || n.startsWith("entreprise non") || n.startsWith("(sans")
      || n === "sans entreprise" || n === "(sans nom)";
}

// Extrait un domaine exploitable d'un site web ou d'une adresse email.
function _crmDomaine(c) {
  if (!c) return "";
  let d = String(c.website || c.email || "").trim().toLowerCase();
  if (!d) return "";
  if (d.includes("@")) d = d.split("@").pop();
  d = d.replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : "";
}

function _crmInitiales(nom) {
  const mots = _crmNorm(nom).replace(/[^a-z0-9]+/g, " ").split(" ")
    .filter(m => m && !CRM_MOTS_VIDES.has(m));
  if (!mots.length) return "?";
  return (mots[0][0] + (mots[1] ? mots[1][0] : "")).toUpperCase();
}

// Couleur stable dérivée du nom : la même entreprise garde toujours la sienne.
function _crmCouleur(nom) {
  let h = 0;
  const n = _crmNorm(nom);
  for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) % 360;
  return h;
}

// Quand Google ne connaît pas le site, il renvoie un globe générique — toujours en
// 16×16, alors qu'un vrai logo revient plus grand. On s'en sert pour l'écarter :
// des initiales lisibles valent mieux qu'un globe qui ne dit rien.
function _crmLogoCharge(img) { if (img.naturalWidth <= 16) img.remove(); }

// Pastille d'entreprise : logo Google si on connaît le domaine, initiales sinon.
// L'image se superpose aux initiales et disparaît si elle ne charge pas.
function _crmLogo(companyId, nom, taille = 26) {
  const style = `--crm-logo-taille:${taille}px`;
  if (_crmNomVide(nom)) {
    return `<span class="crm-logo vide" style="${style}" title="Entreprise non précisée">•</span>`;
  }
  const c = companyId && window._crm
    ? window._crm.companies.find(x => x.id === companyId) : null;
  const dom = _crmDomaine(c);
  const teinte = _crmCouleur(nom);
  const lieu = _crmLieuTexte(c, nom);
  return `<span class="crm-logo" style="${style};--crm-logo-teinte:${teinte}" title="${_crmEsc(nom)}"
    ${lieu ? `data-lieu="${_crmEsc(lieu)}"` : ""}>
    <span class="crm-logo-txt">${_crmEsc(_crmInitiales(nom))}</span>
    ${dom ? `<img src="https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(dom)}"
                 alt="" loading="lazy" referrerpolicy="no-referrer"
                 onerror="this.remove()" onload="_crmLogoCharge(this)">` : ""}
  </span>`;
}

// ================================================================
// LIEU DE L'ENTREPRISE — photo Street View, sinon carte
// ================================================================
// « Ville + nom d'entreprise » = un lieu localisable. Google Street View sait
// résoudre ce texte en photo ; c'est ce qu'on affiche en priorité.
// ⚠️ L'API renvoie une image grise « pas d'imagerie » au lieu d'une erreur :
// on interroge donc d'abord ses MÉTADONNÉES (gratuites) et on n'affiche la
// photo que si elles répondent OK.
// Sans Street View disponible (facturation Google Cloud non activée), la fiche
// entreprise retombe sur une carte centrée sur l'adresse — géocodée gratuitement
// par la Base Adresse Nationale, qui sait placer une adresse ou une commune
// mais pas un nom d'entreprise (seul Google en est capable).

window._crmSvDispo = null;      // null = pas encore testé (une seule sonde par session)
window._crmSvErreur = "";

function _crmCleMaps() {
  return (typeof CONFIG !== "undefined" && CONFIG.GOOGLE_MAPS_API_KEY) || "";
}

function _crmCache(cle, valeur) {
  try {
    if (valeur === undefined) return localStorage.getItem(cle);
    localStorage.setItem(cle, valeur);
  } catch (_) {}
  return null;
}

// Texte de localisation le plus précis dont on dispose.
function _crmLieuTexte(c, nom, ville) {
  const v = (ville || (c && c.city) || "").trim();
  const adr = (c && c.address || "").trim();
  const cp = (c && c.zip || "").trim();
  if (adr && (v || cp)) return [adr, [cp, v].filter(Boolean).join(" ")].join(", ") + ", France";
  if (!v) return "";
  return `${nom}, ${v}, France`;
}

// Sonde unique : Street View répond-il pour ce compte Google ?
async function _crmSondeSv() {
  if (window._crmSvDispo !== null) return window._crmSvDispo;
  const cle = _crmCleMaps();
  if (!cle) { window._crmSvDispo = false; window._crmSvErreur = "Aucune clé Google Maps dans config.js"; return false; }
  try {
    const r = await fetch("https://maps.googleapis.com/maps/api/streetview/metadata?location=Paris,France&key=" + cle);
    const j = await r.json();
    window._crmSvDispo = j.status === "OK";
    window._crmSvErreur = j.error_message || (j.status !== "OK" ? j.status : "");
  } catch (_) {
    window._crmSvDispo = false;
    window._crmSvErreur = "Service injoignable";
  }
  return window._crmSvDispo;
}

// Y a-t-il une photo pour CE lieu ? (mis en cache : la couverture ne bouge pas)
async function _crmSvPourLieu(lieu) {
  const k = "crm.sv." + lieu;
  const memo = _crmCache(k);
  if (memo !== null) return memo === "1";
  if (!await _crmSondeSv()) return false;
  try {
    const r = await fetch("https://maps.googleapis.com/maps/api/streetview/metadata?location="
      + encodeURIComponent(lieu) + "&key=" + _crmCleMaps());
    const j = await r.json();
    const ok = j.status === "OK";
    _crmCache(k, ok ? "1" : "0");
    return ok;
  } catch (_) { return false; }
}

function _crmSvUrl(lieu, l, h) {
  return "https://maps.googleapis.com/maps/api/streetview?size=" + l + "x" + h
    + "&fov=80&location=" + encodeURIComponent(lieu) + "&key=" + _crmCleMaps();
}

function _crmMapsUrl(lieu) {
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(lieu);
}

// Coordonnées de l'entreprise : mémorisées sur la fiche, géocodées une seule fois.
// La Base Adresse Nationale est gratuite et sans clé, mais ne connaît que les
// adresses et les communes — pas les noms d'entreprise.
async function _crmCoords(c, ville) {
  if (!c) return null;
  if (c.lat && c.lng) return { lat: c.lat, lng: c.lng };
  const v = (ville || c.city || "").trim();
  const q = [(c.address || "").trim(), (c.zip || "").trim(), v].filter(Boolean).join(" ");
  if (!q) return null;
  try {
    const r = await fetch("https://api-adresse.data.gouv.fr/search/?limit=1&q=" + encodeURIComponent(q));
    const j = await r.json();
    const f = j.features && j.features[0];
    if (!f) return null;
    const coords = { lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
    try { await updateCompany(c.id, coords); Object.assign(c, coords); } catch (_) {}
    return coords;
  } catch (_) { return null; }
}

// Après chaque rendu : pose les photos de lieu sur les pastilles visibles.
// IntersectionObserver → aucune requête pour les lignes hors écran.
function _crmChargerLieux() {
  const cibles = document.querySelectorAll(".crm-logo[data-lieu]:not([data-geo-fait])");
  if (!cibles.length) return;
  const traiter = async (el) => {
    el.setAttribute("data-geo-fait", "1");
    const lieu = el.getAttribute("data-lieu");
    if (!lieu || !await _crmSvPourLieu(lieu)) return;
    const t = Math.round(el.getBoundingClientRect().width) || 32;
    const img = new Image();
    img.className = "crm-geo";
    img.alt = "";
    img.src = _crmSvUrl(lieu, t * 2, t * 2);
    img.onerror = () => img.remove();
    el.appendChild(img);
  };
  if (!("IntersectionObserver" in window)) { cibles.forEach(traiter); return; }
  const obs = new IntersectionObserver((entrees, o) => {
    entrees.forEach(e => { if (e.isIntersecting) { o.unobserve(e.target); traiter(e.target); } });
  }, { rootMargin: "200px" });
  cibles.forEach(el => obs.observe(el));
}

// Enregistre la ville saisie dans le bandeau, crée la fiche entreprise au besoin.
async function crmDefinirVille(dossierKey) {
  const d = window._crm && window._crm.dossierByKey.get(dossierKey);
  if (!d) return;
  const ville = (document.getElementById("crm-lieu-ville") || {}).value;
  if (!ville || !ville.trim()) { showToast("Indiquez la ville.", "error"); return; }
  try {
    // La ville saisie ici est explicite : on la pose nous-mêmes juste après,
    // _crmEnsureCompany ne servant qu'à garantir l'existence de la fiche.
    const id = await _crmEnsureCompany(d.nom, d.companyId);
    if (!id) { showToast("Entreprise non identifiée.", "error"); return; }
    await updateCompany(id, { city: ville.trim() });
    showToast("Entreprise située à " + ville.trim());
    await crmRefresh();
    crmOpenDossier("c:" + id);
  } catch (e) { showToast("La modification a échoué. Réessayez.", "error"); }
}

// Retrouve la ville des entreprises qui n'en ont pas, à partir des offres scannées :
// l'offre d'origine portait le lieu, la fiche entreprise ne l'a jamais reçu.
async function crmCompleterVilles() {
  const btn = document.getElementById("crm-geo-completer");
  if (btn) { btn.disabled = true; btn.textContent = "Recherche…"; }
  const etat = document.getElementById("crm-geo-etat");
  const dire = t => { if (etat) etat.textContent = t; };
  try {
    dire("Lecture des offres scannées…");
    const offres = await crmGetJobOfferLieux(window._crmUser);
    const parId = new Map(), parNom = new Map();
    offres.forEach(o => {
      const ville = (o.city || "").trim()
        || (typeof _communeNameFromLocation === "function" ? _communeNameFromLocation(o.location) : "");
      if (!ville) return;
      const lieu = { city: ville, zip: (o.zip || "").trim() || null, lat: o.lat || null, lng: o.lng || null };
      if (o.company_id && !parId.has(o.company_id)) parId.set(o.company_id, lieu);
      const k = _crmNorm(o.company_name);
      if (k && !parNom.has(k)) parNom.set(k, lieu);
    });

    const aFaire = window._crm.companies.filter(c => !c.city);
    let ok = 0;
    for (let i = 0; i < aFaire.length; i++) {
      const c = aFaire[i];
      const lieu = parId.get(c.id) || parNom.get(_crmNorm(c.name));
      if (!lieu) continue;
      const champs = { city: lieu.city };
      if (lieu.zip && !c.zip) champs.zip = lieu.zip;
      if (lieu.lat && lieu.lng && !c.lat) { champs.lat = lieu.lat; champs.lng = lieu.lng; }
      try { await updateCompany(c.id, champs); Object.assign(c, champs); ok++; } catch (_) {}
      if (ok % 10 === 0) dire(ok + " entreprise(s) située(s)…");
    }
    dire("");
    showToast(ok
      ? ok + " entreprise(s) située(s) sur " + aFaire.length + " sans ville"
      : "Aucune ville trouvée dans les offres scannées");
    if (ok) await crmRefresh();
  } catch (e) {
    dire("");
    showToast("La modification a échoué. Réessayez.", "error");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "📍 Compléter les villes manquantes"; }
  }
}

// Encart Paramètres : dit si les photos de lieu fonctionnent, et sinon quoi faire.
async function crmGeoZone() {
  const zone = document.getElementById("crm-geo-zone");
  if (!zone) return;

  const outil = `
    <hr style="border:none;border-top:1px solid var(--border);margin:1rem 0">
    <p style="font-weight:600;margin:0 0 .3rem">Villes manquantes</p>
    <p style="color:var(--text-muted);font-size:.9rem;margin:0 0 .6rem">
      Sans ville, une entreprise ne peut pas être située. Les offres que tu as scannées, elles,
      portent le lieu : ce bouton le recopie sur les fiches entreprise qui n’en ont pas.</p>
    <button class="btn btn-secondary btn-sm" id="crm-geo-completer"
            onclick="crmCompleterVilles()">📍 Compléter les villes manquantes</button>
    <span id="crm-geo-etat" style="margin-left:.6rem;font-size:.85rem;color:var(--text-muted)"></span>`;
  const ok = await _crmSondeSv();
  if (ok) {
    zone.innerHTML = `<p style="color:var(--green);font-weight:600;margin:0 0 .35rem">✅ Photos de lieu actives</p>
      <p style="color:var(--text-muted);font-size:.9rem;margin:0">
        Chaque entreprise dont la <strong>ville</strong> est renseignée affiche sa photo Street View
        dans « Mon suivi » et dans sa fiche.</p>` + outil;
    return;
  }
  const facturation = /billing/i.test(window._crmSvErreur || "");
  zone.innerHTML = `
    <p style="font-weight:600;margin:0 0 .35rem">🗺️ Cartes actives — photos Street View indisponibles</p>
    <p style="color:var(--text-muted);font-size:.9rem;margin:0 0 .6rem">
      La fiche entreprise affiche une <strong>carte</strong> centrée sur l'adresse (gratuite, sans clé).
      Les <strong>photos</strong> du lieu demandent Google Street View, qui refuse actuellement :<br>
      <em>${_crmEsc(window._crmSvErreur || "raison inconnue")}</em></p>
    ${facturation ? `<p style="font-size:.9rem;margin:0 0 .6rem">
      Pour les activer : ouvrir la <strong>facturation</strong> sur le projet Google Cloud, puis activer
      l'API <strong>« Street View Static API »</strong>. Google offre 200 $ d'usage par mois, très
      au-delà de ce que l'application consomme — mais une carte bancaire est exigée.</p>
      <a class="btn btn-secondary btn-sm" target="_blank" rel="noopener"
         href="https://console.cloud.google.com/project/_/billing/enable">Ouvrir Google Cloud</a>` : ""}
    <p style="color:var(--text-muted);font-size:.82rem;margin:.75rem 0 0">
      ⚠️ Pense-bête : la clé Google Maps de <code>config.js</code> doit être restreinte à tes domaines
      avant toute mise en ligne publique.</p>` + outil;
}

// Bandeau du lieu dans la fiche entreprise : photo si Google la fournit,
// sinon carte centrée sur l'adresse (Leaflet + OpenStreetMap, gratuit).
async function _crmRemplirLieu(d, zoneId = "crm-lieu") {
  const zone = document.getElementById(zoneId);
  if (!zone || !d) return;
  const c = d.companyId && window._crm ? window._crm.companies.find(x => x.id === d.companyId) : null;
  const lieu = _crmLieuTexte(c, d.nom, d.city);
  // Rien pour situer l'entreprise : on demande la ville sur place plutôt que
  // de renvoyer l'utilisateur vers un autre écran.
  if (!lieu && !(c && c.lat && c.lng)) {
    zone.innerHTML = `
      <div class="crm-lieu-saisie">
        <label for="crm-lieu-ville">📍 Où se trouve cette entreprise ?</label>
        <div class="crm-lieu-saisie-ligne">
          <input type="text" id="crm-lieu-ville" placeholder="Ville" autocomplete="off"
                 onkeydown="if(event.key==='Enter')crmDefinirVille('${_crmEsc(d.key)}')">
          <button class="btn btn-primary btn-sm" onclick="crmDefinirVille('${_crmEsc(d.key)}')">Situer</button>
        </div>
      </div>`;
    return;
  }
  const maps = lieu ? _crmMapsUrl(lieu) : _crmMapsUrl(c.lat + "," + c.lng);
  const etiquette = lieu ? lieu.replace(/, France$/, "") : d.nom;

  if (lieu && await _crmSvPourLieu(lieu)) {
    zone.innerHTML = `<a class="crm-lieu-photo" href="${_crmEsc(maps)}" target="_blank" rel="noopener"
        title="Ouvrir dans Google Maps">
        <img src="${_crmEsc(_crmSvUrl(lieu, 640, 240))}" alt="Vue du lieu" loading="lazy">
        <span class="crm-lieu-legende">📍 ${_crmEsc(etiquette)}</span>
      </a>`;
    return;
  }

  const coords = await _crmCoords(c, d.city);
  if (!coords || typeof L === "undefined") {
    zone.innerHTML = `<a class="crm-lieu-vide lien" href="${_crmEsc(maps)}" target="_blank" rel="noopener">
      📍 ${_crmEsc(etiquette)} — voir sur Google Maps</a>`;
    return;
  }
  zone.innerHTML = `<div class="crm-lieu-carte"><div id="crm-lieu-map"></div>
      <a class="crm-lieu-legende lien" href="${_crmEsc(maps)}" target="_blank" rel="noopener"
         title="Ouvrir dans Google Maps">📍 ${_crmEsc(etiquette)}</a></div>`;
  try {
    const map = L.map("crm-lieu-map", {
      zoomControl: false, attributionControl: false, dragging: false,
      scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, tap: false,
    }).setView([coords.lat, coords.lng], c && c.address ? 16 : 13);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);
    L.circleMarker([coords.lat, coords.lng], {
      radius: 8, color: "#fff", weight: 3, fillColor: "#2563EB", fillOpacity: 1,
    }).addTo(map);
    setTimeout(() => map.invalidateSize(), 60);
  } catch (_) {}
}

// ================================================================
// SÉLECTION EN MASSE
// ================================================================
window._crmVisibleIds = [];   // ids affichés dans l'onglet courant
window._crmLastSelIdx = -1;   // ancre pour le shift+clic

function crmToggleSel(id, checked, evt) {
  if (checked) window._crmSel.add(id); else window._crmSel.delete(id);
  const idx = window._crmVisibleIds.indexOf(id);
  // shift+clic : applique le même état à toute la plage depuis la dernière case.
  if (evt && evt.shiftKey && window._crmLastSelIdx >= 0 && idx >= 0) {
    const [a, b] = [window._crmLastSelIdx, idx].sort((x, y) => x - y);
    for (let i = a; i <= b; i++) {
      if (checked) window._crmSel.add(window._crmVisibleIds[i]);
      else window._crmSel.delete(window._crmVisibleIds[i]);
    }
    _crmRenderList();
    return;
  }
  window._crmLastSelIdx = idx;
  const row = document.querySelector(`.crm-row[data-sel="${CSS.escape(id)}"]`);
  if (row) row.classList.toggle("sel", checked);
  _crmRenderFloatBar();
  _crmSyncSelAllBox();
}

function crmSelAll(checked) {
  if (checked) window._crmVisibleIds.forEach(id => window._crmSel.add(id));
  else window._crmSel.clear();
  _crmRenderList();
}

function _crmSyncSelAllBox() {
  const box = document.getElementById("crm-selall");
  if (!box) return;
  const n = window._crmVisibleIds.filter(id => window._crmSel.has(id)).length;
  box.checked = n > 0 && n === window._crmVisibleIds.length;
  box.indeterminate = n > 0 && n < window._crmVisibleIds.length;
}

function _crmListHead(n) {
  return `<div class="crm-listhead">
    <label for="crm-selall"><input type="checkbox" id="crm-selall" onchange="crmSelAll(this.checked)"> Tout sélectionner</label>
    <span>${n} ligne${n > 1 ? "s" : ""}</span>
  </div>`;
}


// ================================================================
// ACTIONS UNITAIRES
// ================================================================
function _crmGet(id) { return window._crm && window._crm.itemById.get(id); }
function _crmRawId(id) { return id.slice(id.indexOf(":") + 1); }

// « C'est fait » : une tâche se coche, un RDV se débriefe.
async function crmFait(id) {
  const it = _crmGet(id);
  if (!it) return;
  if (it.src === "appt") {
    // Un RDV encore à venir que l'on coche « fait » est ramené à maintenant : sinon il
    // resterait « planifié » et ne quitterait pas la liste À faire.
    crmEchangeForm(null, id, { fait: true });
    return;
  }
  if (it.src !== "task") { showToast("Cet élément vient de l'historique importé.", "error"); return; }
  try {
    await updateTask(_crmRawId(id), { status: "done" });
    showToast("Action terminée ✓");
    await crmLoad(window._crmUser, true);
    _crmRenderShell();
    _simpleRedessiner();
  } catch (e) { showToast("La modification a échoué. Réessayez.", "error"); }
}

async function crmReporter(id, jours) {
  const it = _crmGet(id);
  if (!it) return;
  const base = it.date && it.date > new Date() ? new Date(it.date) : new Date();
  base.setDate(base.getDate() + jours);
  try {
    if (it.src === "task") {
      const t = await updateTask(_crmRawId(id), { due_date: base.toISOString() });
      if (typeof _syncPushTask === "function") await _syncPushTask(t);
    } else if (it.src === "appt") {
      const a = await updateAppointment(_crmRawId(id), { scheduled_at: base.toISOString(), status: "scheduled" });
      if (typeof _syncPushAppt === "function") await _syncPushAppt(a);
    } else { showToast("Élément d'historique : non modifiable.", "error"); return; }
    showToast("Reporté au " + _crmJour(base));
    await crmRefresh();
  } catch (e) { showToast("La modification a échoué. Réessayez.", "error"); }
}

async function crmSupprimer(id) {
  const it = _crmGet(id);
  if (!it) return;
  if (it.legacy) { showToast("Élément d'historique : non supprimable ici.", "error"); return; }
  if (!await crmDelaiSuppression(it.titre || "cet échange")) return;
  try {
    if (it.src === "task") await deleteTask(_crmRawId(id));
    else if (it.src === "appt") {
      if (it.raw.google_event_id && typeof _syncDeleteAppt === "function") await _syncDeleteAppt(it.raw.google_event_id);
      await deleteAppointment(_crmRawId(id));
    }
    showToast("Supprimé");
    await crmRefresh();
  } catch (e) { showToast("La modification a échoué. Réessayez.", "error"); }
}

function crmDelaiSuppression(titre) {
  window._crmSuppressionAnnulee = false;
  return new Promise(resolve => {
    showModal(`<div class="crm-form" id="crm-suppression-attente"><h2>Suppression prévue</h2><p>« ${_crmEsc(titre)} » sera supprimé dans 10 secondes.</p><button class="btn btn-secondary" id="crm-annuler-suppression">Annuler la suppression</button></div>`);
    const host = document.getElementById("crm-suppression-attente");
    const timer = setTimeout(() => { const actif = !!host && host.isConnected; if (actif) closeModal(); resolve(actif); }, 10000);
    document.getElementById("crm-annuler-suppression").onclick = () => { window._crmSuppressionAnnulee = true; clearTimeout(timer); closeModal(); resolve(false); showToast("Suppression annulée"); };
  });
}

// ── Actions en masse ──────────────────────────────────────────
async function crmBulk(action) {
  const ids = Array.from(window._crmSel);
  if (!ids.length) return;
  if (action === "supprimer" && !await crmDelaiSuppression(ids.length + " échanges ou actions")) return;
  if (action === "classer" && !await _crmConfirmerChoix("Classer " + ids.length + " entreprises sans suite ?", "Classer")) return;

  let ok = 0, ko = 0;
  for (const id of ids) {
    try {
      if (id.startsWith("dos:")) {
        const key = id.slice(4);
        const d = window._crm.dossierByKey.get(key);
        if (!d) { ko++; continue; }
        if (!_crmDossierReel(d)) { ko++; continue; }
        if (action === "classer") {
          const cid = await _crmEnsureCompany(d.nom, d.companyId);
          await updateCompany(cid, { status: "closed" });
          ok++;
        }
        continue;
      }
      const it = _crmGet(id);
      if (!it || it.legacy) { ko++; continue; }
      if (action === "reporter") {
        const base = it.date && it.date > new Date() ? new Date(it.date) : new Date();
        base.setDate(base.getDate() + 7);
        if (it.src === "task") {
          const t = await updateTask(_crmRawId(id), { due_date: base.toISOString() });
          if (typeof _syncPushTask === "function") await _syncPushTask(t);
        } else {
          const a = await updateAppointment(_crmRawId(id), { scheduled_at: base.toISOString(), status: "scheduled" });
          if (typeof _syncPushAppt === "function") await _syncPushAppt(a);
        }
        ok++;
      } else if (action === "fait") {
        if (it.src === "task") await updateTask(_crmRawId(id), { status: "done" });
        else await updateAppointment(_crmRawId(id), { status: "done" });
        ok++;
      } else if (action === "supprimer") {
        if (it.src === "task") await deleteTask(_crmRawId(id));
        else {
          if (it.raw.google_event_id && typeof _syncDeleteAppt === "function") await _syncDeleteAppt(it.raw.google_event_id);
          await deleteAppointment(_crmRawId(id));
        }
        ok++;
      }
    } catch (_) { ko++; }
  }
  showToast(ok + " traité(s)" + (ko ? " · " + ko + " ignoré(s)" : ""), ko && !ok ? "error" : "success");
  await crmRefresh();
}

// Retrouve l'entreprise par son nom, la crée si elle n'existe pas encore.
// Retrouve une entreprise par son nom.
function _crmSociete(nom) {
  const cible = _crmNorm(nom);
  if (!cible || !window._crm) return null;
  return window._crm.companies.find(c => _crmNorm(c.name) === cible) || null;
}

// Confirmation dans le formulaire, avant toute création.
function _crmConfirmerCreation(message, proches = []) {
  return new Promise(resolve => {
    const host = document.querySelector('.crm-form');
    if (!host) { resolve(false); return; }
    const box = document.createElement('div');
    box.className = 'crm-apres'; box.setAttribute('role', 'group');
    const texte = document.createElement('p'); texte.textContent = message; box.appendChild(texte);
    for (const c of proches) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary';
      b.textContent = 'Utiliser ' + c.name + (c.city ? ' · ' + c.city : '');
      b.onclick = () => { box.remove(); resolve(c.id); }; box.appendChild(b);
    }
    for (const [label, value] of [['Créer', true], ['Revenir au formulaire', false]]) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary'; b.textContent = label;
      b.onclick = () => { box.remove(); resolve(value); }; box.appendChild(b);
    }
    host.appendChild(box); box.scrollIntoView({block:'nearest'});
    box.querySelector('button').focus();
  });
}
function _crmAnnulerCreation() { const e = new Error('Création annulée'); e.crmAnnule = true; throw e; }
function _crmEntreprisesProches(nom) {
  const n = _crmNorm(nom).replace(/[^a-z0-9]/g, '');
  return (window._crm.companies || []).filter(c => {
    const k = _crmNorm(c.name).replace(/[^a-z0-9]/g, '');
    return n && k && (n.includes(k) || k.includes(n) || n.slice(0, 5) === k.slice(0, 5));
  }).slice(0, 5);
}

async function _crmEnsureCompany(nom, companyId, ville) {
  const v = (ville || "").trim();
  if (companyId) {
    const c = window._crm.companies.find(x => x.id === companyId);
    // La ville saisie complète la fiche si elle y manquait.
    if (v && c && !c.city) { try { await updateCompany(companyId, { city: v }); c.city = v; } catch (_) {} }
    return companyId;
  }
  const cible = _crmNorm(nom);
  if (!cible) return null;
  const hit = _crmSociete(nom);
  if (hit) {
    if (v && !hit.city) { try { await updateCompany(hit.id, { city: v }); hit.city = v; } catch (_) {} }
    return hit.id;
  }
  const accord = await _crmConfirmerCreation('Créer l’entreprise « ' + nom + ' » ?', _crmEntreprisesProches(nom));
  if (!accord) _crmAnnulerCreation();
  if (accord !== true) return accord;
  const c = await createCompany(window._crmUser, {
    name: nom, city: v || null, status: "prospect", source: "manuel",
  });
  window._crm.companies.push(c);
  return c.id;
}

// ================================================================
// FICHE DOSSIER (panneau latéral — ne change pas de page)
// ================================================================
// 1.44 : une candidature s'ouvre sur SA fiche : l'historique de cette offre seulement (voir _crmLierCandidatures).
// La fiche entreprise (crmOpenDossier sans candidature) garde tout l'historique de l'entreprise.
function crmOuvrirCandidature(candId, focusId) {
  const S = window._crm;
  const c = S && S.itemById.get(candId);
  if (!c || c.src !== "appt" || c.canal !== "candidature") return false;
  if (!c.dossier || !S.dossierByKey.get(c.dossier)) { crmEchangeForm(null, candId); return true; }
  crmOpenDossier(c.dossier, focusId, candId);
  return true;
}

// Rouvre la fiche affichée (entreprise ou candidature) après une écriture.
function _crmRouvrirFiche() {
  // Les anciennes clés du panneau ne doivent jamais reprendre la navigation.
  window._crmDossier = null;
  window._crmCandFiche = null;
  const ecran = window._simpleEcran;
  const sel = ecran === "aujourdhui" ? window._tdbSel : ecran === "entreprises" ? window._entSel : null;
  if (!sel || !document.getElementById("kd-tdb-fiche")) return;
  window._tdbFicheAffichee = sel;
  _tdbRedessinerFiche(false);
}

// 1.46 : contenu de la fiche (entreprise ou candidature), commun au panneau latéral et à la 3ᵉ colonne du tableau de bord.
// inline = true : sans fond, sans croix de fermeture ni bloc lieu (la fiche vit dans la page).
function crmOpenDossier(key, focusId, candId) {
  if (window._crm && window._crm.dossierByKey.get(key)) {
    window._crmDossier = key;
    window._crmCandFiche = candId || null;
    if (candId || focusId) {
      window._tdbSel = candId || focusId;
      window._tdbEvt = focusId && focusId !== candId ? focusId : null;
      if (window._simpleEcran !== "aujourdhui") {
        window._tdbPeriodeAvantOffre = { periode: window._actPeriode, plage: window._actPlage };
        navigate("aujourdhui?cat=" + (candId ? "envoyees" : "realisees") + "&periode=tout&temporaire=1&sel=" + encodeURIComponent(candId || focusId) + (window._tdbEvt ? "&evt=" + encodeURIComponent(window._tdbEvt) : ""));
      }
      else _simpleRenderAujourdhui();
    } else entOuvrir(key);
    return;
  }
}

// 1.33 : depuis « Activité récente », l'événement cliqué est mis en évidence dans l'historique.
function _crmSurligner(panel, d, focusId) {
  const cible = d.items.find(i => i.id === focusId || (i.copies || []).some(c => c.id === focusId));
  const el = cible && Array.from(panel.querySelectorAll("[data-item]")).find(x => x.getAttribute("data-item") === cible.id);
  if (!el) return;
  el.classList.add("kd-surligne");
  el.setAttribute("tabindex", "-1");
  el.scrollIntoView({ block: "center" });
  el.focus({ preventScroll: true });
}

// 1.37 : fermeture voulue par l'utilisateur (croix, fond, Échap) → retour exact à la liste d'origine.
function crmFermerFiche() {
  crmCloseDossier();
  if (typeof navFicheFermee === "function") navFicheFermee();
}

function crmCloseDossier() {
  const p = document.getElementById("crm-panel");
  if (p) p.classList.remove("open");
  if (p && typeof uiDialogClose === "function") uiDialogClose(p);
  document.body.classList.remove("crm-panel-open");
  window._crmDossier = null;
  window._crmCandFiche = null;
}

function _crmFilItem(it, multiOffres) {
  const c   = CRM_CANAL[it.canal] || CRM_CANAL.autre;
  // Fiche entreprise à plusieurs offres : chaque élément dit à quelle offre il se rapporte (ou « Entreprise »).
  const S = window._crm, cand = it.candId && S ? S.itemById.get(it.candId) : null;
  const tagOffre = !multiOffres ? "" : cand
    ? `<button class="crm-tag" title="Ouvrir l'historique de cette offre" onclick="crmOuvrirCandidature('${_crmEsc(cand.id)}')">📨 ${_crmEsc(_crmResume(String(_simplePoste(cand, cand.company) || "Offre"), 40))} · ${_crmJour(cand.date)}</button>`
    : `<span class="crm-tag old" title="Rattaché à l'entreprise, sans offre précise">🏢 Entreprise</span>`;
  const res = it.resultat ? CRM_RESULTAT[it.resultat] : null;
  const todo = it.bucket === "todo";
  return `
  <div class="crm-fil ${todo ? "todo" : ""}" data-item="${_crmEsc(it.id)}">
    <div class="crm-fil-body">
      <div class="crm-fil-titre">${_crmObjetAccueil(it)}${_crmChamps([_crmJour(it.date)])}
        ${_crmBtnEdit(it, false)}
        ${it.qui ? `<span class="crm-tag">👤 ${_crmEsc(it.qui)}</span>` : ""}
        ${todo ? `<span class="crm-tag warn">${it.date && it.date < new Date() ? "à faire · en retard" : "à faire"}</span>` : ""}
        ${res ? `<span class="crm-tag" style="color:${res.color}">${res.emoji} ${res.label}</span>` : ""}
        ${it.legacy ? `<span class="crm-tag old">${it.src === "job-email" ? "e-mail indexé · lecture seule" : "ancien"}</span>` : ""}
        ${tagOffre}
      </div>
      ${(it.raw && (it.raw.notes || it.raw.visit_notes)) || it.resume ? `<div class="crm-fil-note" style="white-space:pre-wrap;overflow-wrap:anywhere">${_crmEsc(crmTexteLisible([it.raw && (it.raw.notes || it.raw.visit_notes), it.raw && it.raw.next_step].filter(Boolean).join("\n\n")) || it.resume)}</div>` : ""}
      ${it._jumelles ? `<details><summary>Copie de l'ancien import (même candidature)</summary>${it._jumelles.map(x => `<p>${_crmEsc(x.titre)} · ${_crmJour(x.date)} · ${_crmEsc(x.statut)}</p>`).join("")}</details>` : ""}
      ${it.copies ? `<details><summary>${it.copies.length} copie(s) associée(s) — détails conservés</summary>${it.copies.map(x => `<p>${_crmEsc(x.titre)} · ${_crmEsc(x.statut)}<br>${_crmEsc(crmTexteLisible(x.raw && (x.raw.notes || x.raw.visit_notes)) || x.resume)}</p>`).join("")}</details>` : ""}
      ${it.url ? `<a class="crm-fil-lien" href="${_crmEsc(it.url)}" target="_blank" rel="noopener">🔗 Voir l'offre</a>` : ""}
    </div>
  </div>`;
}

// ================================================================
// FORMULAIRE 1 — « Échange » : sert à CRÉER et à CORRIGER
// ================================================================
// Un seul écran pour tout : appel, email, RDV, visite, candidature.
// Appelé sans itemId → création. Avec itemId → modification du même échange
// (y compris le débrief d'un RDV passé : la date étant passée, il devient « fait »).

// Liste des canaux proposés : les 5 habituels, plus celui de l'échange en cours
// s'il vient d'ailleurs (appel reçu, email reçu, salon…) pour ne pas l'écraser.
function _crmChoixCanaux(canalActuel) {
  const base = CRM_ECHANGE_CHOIX.slice();
  if (canalActuel && !base.some(c => c.key === canalActuel)) {
    const meta = CRM_CANAL[canalActuel] || CRM_CANAL.autre;
    base.push({ key: canalActuel, emoji: meta.emoji, label: meta.label, channel: "autre" });
  }
  return base;
}

function crmEchangeForm(dossierKey, itemId, opts = {}) {
  const S = window._crm;
  if (!S) return;

  const it = itemId ? _crmGet(itemId) : null;
  if (it && it.legacy) { showToast("Élément d'historique : non modifiable.", "error"); return; }
  if (it && it.src !== "appt") { crmActionForm(null, it.id); return; }
  const edition = !!it;

  const d = dossierKey ? S.dossierByKey.get(dossierKey)
          : (it ? S.dossierByKey.get(it.dossier) : null);
  const quand  = opts.date ? new Date(opts.date) : ((it && it.date) ? it.date : new Date());
  const p      = n => String(n).padStart(2, "0");
  const canal  = it ? it.canal : (opts.canal || CRM_ECHANGE_CHOIX[0].key);
  const choix  = _crmChoixCanaux(canal);
  const raw    = it ? (it.raw || {}) : {};
  const nomSoc = it ? it.company : (d ? d.nom : (opts.company || ""));
  const socInit = _crmSociete(nomSoc);
  const villeInit = (socInit && socInit.city) || (d ? d.city : "") || "";

  // Issue de la réponse : préremplie seulement en modifiant la candidature elle-même.
  const issueInit = it && it.canal === "candidature" && CRM_ISSUES_SAISIE.includes(it.raw && it.raw.cand_issue) ? it.raw.cand_issue : "";
  const icanalInit = issueInit ? ((it.raw && it.raw.cand_issue_canal) || _crmCanalReponseDe(canal)) : _crmCanalReponseDe(canal);

  const offreInit = it ? (it.candId && it.candId !== it.id ? it.candId : "") : (opts.candidature || "");
  const cleOffre = d ? d.key : (it ? it.dossier : "");

  // Interlocuteurs déjà liés à cet échange.
  const liesNoms = (raw.appointment_contacts || [])
    .map(ac => ac.contacts && ac.contacts.full_name).filter(Boolean).join(", ");

  showModal(`
    <div class="crm-form">
      <h2 id="crm-e-titre">${canal === "candidature" ? (edition ? "Modifier la candidature" : "＋ Candidature") : (edition ? "Modifier l'échange" : "＋ Échange")}</h2>

      <div class="crm-2col">
        <div><label for="crm-e-date">Date</label><input type="date" id="crm-e-date" value="${_crmDateInput(quand)}"></div>
        <div><label for="crm-e-heure">Heure</label><input type="time" id="crm-e-heure" value="${p(quand.getHours())}:${p(quand.getMinutes())}"></div>
      </div>

      <label for="crm-e-societe">Avec qui / quelle entreprise</label>
      <input type="text" id="crm-e-societe" list="crm-societes" autocomplete="off"
             ${edition && it.companyId ? 'readonly aria-description="Le nom se modifie dans la fiche entreprise"' : ''}
             placeholder="Nom de l'entreprise" value="${_crmEsc(nomSoc)}" oninput="_crmEchangeEntreprise()">
      <datalist id="crm-societes">
        ${S.companies.slice(0, 800).map(c => `<option value="${_crmEsc(c.name)}"></option>`).join("")}
      </datalist>

      <label for="crm-e-ville">Ville <span class="crm-opt">— situe l'entreprise et permet d'en voir le lieu</span></label>
      <input type="text" id="crm-e-ville" autocomplete="off" placeholder="ex : Pérols"
             value="${_crmEsc(villeInit)}">

      <label for="crm-e-contact">Personne rencontrée <span class="crm-opt">(facultatif — créée si elle n'existe pas)</span></label>
      <input type="text" id="crm-e-contact" list="crm-contacts" autocomplete="off"
             placeholder="Prénom Nom de l'interlocuteur" value="${_crmEsc(liesNoms)}">
      <datalist id="crm-contacts">
        ${S.contacts.slice(0, 800).map(c => `<option value="${_crmEsc(c.full_name || "")}"></option>`).join("")}
      </datalist>

      <div class="crm-field-label" id="crm-e-canal-label">Comment</div>
      <div class="crm-choix" role="group" aria-labelledby="crm-e-canal-label" id="crm-e-canal">
        ${choix.map(ch => `
          <button type="button" class="crm-choix-btn ${ch.key === canal ? "on" : ""}" data-k="${ch.key}"
                  onclick="_crmPickCanal('${ch.key}')">${ch.emoji} ${ch.label}</button>`).join("")}
      </div>

      <label for="crm-e-objet">Objet <span class="crm-opt">(poste, sujet — facultatif)</span></label>
      <input type="text" id="crm-e-objet" placeholder="ex : Chef d'équipe logistique"
      value="${_crmEsc(it ? it.titre : (opts.titre || ""))}">

      <div id="crm-e-url-bloc" ${canal === "candidature" ? "" : "hidden"}>
        <label for="crm-e-url">Lien de l'annonce</label>
        <input type="text" id="crm-e-url" placeholder="https://…" value="${_crmEsc(raw.job_url || "")}">
        <label for="crm-e-platform">Plateforme</label>
        <select id="crm-e-platform">
          ${['', 'france_travail', 'linkedin', 'indeed', 'apec', 'hellowork', 'welcome', 'monster', 'cadremploi', 'spontanee', 'reseau', 'autre'].map(k => `<option value="${k}" ${raw.platform === k ? 'selected' : ''}>${_crmEsc(k ? k.replace(/_/g, ' ') : 'Non précisée')}</option>`).join('')}
        </select>
      </div>

      ${_crmChoixOffre("crm-e-offre", cleOffre, offreInit, canal === "candidature")}

      <label for="crm-e-notes">Ce qui s'est dit</label>
      <textarea id="crm-e-notes" rows="4"
        placeholder="Le compte-rendu, en clair. C'est ce que vous relirez avant le prochain contact.">${_crmEsc(_crmNotesEdition(raw.notes).libre)}</textarea>
      ${_crmNotesEdition(raw.notes).protege ? `<details><summary>Informations conservées</summary><pre style="white-space:pre-wrap">${_crmEsc(crmTexteLisible(_crmNotesEdition(raw.notes).protege))}</pre></details>` : ""}

      <div class="crm-field-label" id="crm-e-res-label">Résultat</div>
      <div class="crm-choix" role="group" aria-labelledby="crm-e-res-label" id="crm-e-res">
        <button type="button" class="crm-choix-btn ${it && it.resultat ? "" : "on"}" data-k=""
                onclick="_crmPickRes('')">— Aucun</button>
        ${Object.keys(CRM_RESULTAT).map(k => `
          <button type="button" class="crm-choix-btn ${it && it.resultat === k ? "on" : ""}" data-k="${k}"
                  onclick="_crmPickRes('${k}')">${CRM_RESULTAT[k].emoji} ${CRM_RESULTAT[k].label}</button>`).join("")}
      </div>

      <div class="crm-field-label" id="crm-e-issue-label">Réponse à la candidature</div>
      <div class="crm-choix" role="group" aria-labelledby="crm-e-issue-label" id="crm-e-issue">
        <button type="button" class="crm-choix-btn ${issueInit ? "" : "on"}" data-k="" onclick="_crmPickIssue('')">— Non</button>
        ${CRM_ISSUES_SAISIE.map(k => `<button type="button" class="crm-choix-btn ${issueInit === k ? "on" : ""}" data-k="${k}"
                onclick="_crmPickIssue('${k}')">${_crmEsc(_crmIssues()[k].label)}</button>`).join("")}
      </div>
      <div id="crm-e-icanal-bloc" ${issueInit ? "" : "hidden"}>
        <div class="crm-field-label" id="crm-e-icanal-label">Par</div>
        <div class="crm-choix" role="group" aria-labelledby="crm-e-icanal-label" id="crm-e-icanal">
          ${Object.keys(CRM_CANAUX_REPONSE).map(k => `<button type="button" class="crm-choix-btn ${icanalInit === k ? "on" : ""}" data-k="${k}"
                onclick="_crmPickIcanal('${k}')">${CRM_CANAUX_REPONSE[k]}</button>`).join("")}
        </div>
      </div>

      <div class="crm-apres">
        <div class="crm-field-label" id="crm-e-suite-label">Et après ?</div>
        <div class="crm-choix" role="group" aria-labelledby="crm-e-suite-label" id="crm-e-suite">
          <button type="button" class="crm-choix-btn on" data-k="rien"    onclick="_crmPickSuite('rien')">Rien pour l'instant</button>
          <button type="button" class="crm-choix-btn"    data-k="rdv"     onclick="_crmPickSuite('rdv')">🤝 Prévoir un RDV</button>
        </div>
        <div id="crm-e-suite-champs" hidden>
          <div class="crm-2col">
            <div><label for="crm-e-suite-date">Date</label><input type="date" id="crm-e-suite-date" value="${_crmDateInput(_crmPlusJours(7))}"></div>
            <div><label for="crm-e-suite-heure">Heure</label><input type="time" id="crm-e-suite-heure" value="09:00"></div>
          </div>
        </div>
      </div>

      <div class="modal-actions">
        ${edition ? `<button class="btn btn-danger" style="margin-right:auto"
                       onclick="crmSupprimerDepuisForm('${_crmEsc(itemId)}')">Supprimer</button>` : ""}
        <button class="btn btn-secondary" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" id="crm-e-save" onclick="crmEchangeSave()">Enregistrer</button>
      </div>
    </div>`);

  window._crmForm = {
    canal, res: it ? (it.resultat || "") : "", suite: "rien", issue: issueInit, icanal: icanalInit,
    itemId: edition ? itemId : null, companyId: it ? it.companyId : (d ? d.companyId : null),
    notesProtegees: _crmNotesEdition(raw.notes).protege, edition, fait: !!opts.fait,
  };
  _crmPickCanal(canal);
  setTimeout(() => {
    const el = document.getElementById(edition ? "crm-e-notes" : "crm-e-societe");
    if (el && (edition || !d)) el.focus();
  }, 60);
}

// Les rubriques et la lettre déjà envoyée restent intactes, seule la note libre se modifie.
function _crmNotesEdition(notes) {
  const texte = String(notes || '');
  const debut = texte.search(/^(?:--- tra[çc]abilit[ée] ---|Lettre envoy[ée]e\s*:)/im);
  const avant = debut < 0 ? texte : texte.slice(0, debut);
  const suffixe = debut < 0 ? '' : texte.slice(debut);
  const libres = [], rubriques = [];
  for (const ligne of avant.split(/\r?\n/)) {
    if (/^\s*[^=:\n]{1,40}\s*(?:=| : )/.test(ligne)) rubriques.push(ligne);
    else libres.push(ligne);
  }
  return {libre: libres.join('\n').trim(), protege: [rubriques.join('\n'), suffixe].filter(Boolean).join('\n')};
}
function _crmEchangeEntreprise() {
  const c = _crmSociete(_crmVal('crm-e-societe'));
  const ville = document.getElementById('crm-e-ville');
  if (c && ville) ville.value = c.city || '';
}
function _crmPickBtn(containerId, key) {
  const box = document.getElementById(containerId);
  if (!box) return;
  box.querySelectorAll(".crm-choix-btn").forEach(b => b.classList.toggle("on", b.dataset.k === key));
}
function _crmPickCanal(k) {
  window._crmForm.canal = k;
  if (!window._crmForm.issue) { window._crmForm.icanal = _crmCanalReponseDe(k); _crmPickBtn("crm-e-icanal", window._crmForm.icanal); }
  _crmPickBtn("crm-e-canal", k);
  // Le lien de l'annonce n'a de sens que pour une candidature.
  const bloc = document.getElementById("crm-e-url-bloc");
  if (bloc) bloc.hidden = (k !== "candidature");
  const offre = document.getElementById("crm-e-offre-bloc");
  if (offre) offre.hidden = (k === "candidature");
  const titre = document.getElementById('crm-e-titre');
  if (titre) titre.textContent = (window._crmForm.edition ? 'Modifier ' : '＋ ') + (k === 'candidature' ? (window._crmForm.edition ? 'la candidature' : 'Candidature') : k === 'entretien' ? (window._crmForm.edition ? 'le rendez-vous' : 'Rendez-vous') : (window._crmForm.edition ? "l’échange" : 'Échange'));
  // Une candidature porte sa réponse ; les autres échanges portent leur résultat.
  for (const id of ['crm-e-res', 'crm-e-res-label']) { const e = document.getElementById(id); if (e) e.hidden = ['candidature', 'email_recu', 'appel_entrant'].includes(k); }
  for (const id of ['crm-e-issue', 'crm-e-issue-label']) { const e = document.getElementById(id); if (e) e.hidden = !['candidature', 'email_recu', 'appel_entrant'].includes(k); }
}
function _crmPickRes(k)   { window._crmForm.res   = k; _crmPickBtn("crm-e-res", k); }
function _crmPickIssue(k) {
  window._crmForm.issue = k;
  _crmPickBtn("crm-e-issue", k);
  const bloc = document.getElementById("crm-e-icanal-bloc");
  if (bloc) bloc.hidden = !k;
  if (k && !window._crmForm.icanal) _crmPickIcanal(_crmCanalReponseDe(window._crmForm.canal) || "email");
}
function _crmPickIcanal(k) { window._crmForm.icanal = k; _crmPickBtn("crm-e-icanal", k); }
function _crmPickSuite(k) {
  window._crmForm.suite = k;
  _crmPickBtn("crm-e-suite", k);
  const ch = document.getElementById("crm-e-suite-champs");
  if (ch) ch.hidden = (k === "rien");
}

function _crmLireDateHeure(idDate, idHeure) {
  const d = document.getElementById(idDate);
  const h = document.getElementById(idHeure);
  if (!d || !d.value) return null;
  const [Y, M, J] = d.value.split("-").map(Number);
  const [hh, mm] = (h && h.value ? h.value : "09:00").split(":").map(Number);
  return new Date(Y, M - 1, J, hh || 0, mm || 0, 0, 0);
}

function _crmVal(id) {
  const el = document.getElementById(id);
  return el ? (el.value || "").trim() : "";
}

// Retrouve les contacts saisis (séparés par des virgules), en créant ceux qui manquent.
async function _crmResoudreContacts(saisie, companyId) {
  const noms = String(saisie || "").split(",").map(s => s.trim()).filter(Boolean);
  const ids = [];
  for (const nom of noms) {
    const cible = _crmNorm(nom);
    let hit = window._crm.contacts.find(c => _crmNorm(c.full_name) === cible
      && (!companyId || !c.company_id || c.company_id === companyId));
    if (!hit) {
      if (!await _crmConfirmerCreation('Créer le contact « ' + nom + ' » ?')) _crmAnnulerCreation();
      hit = await createContact(window._crmUser, { company_id: companyId || null, full_name: nom });
      window._crm.contacts.push(hit);
    }
    ids.push(hit.id);
  }
  return ids;
}

async function crmEchangeSave() {
  const F = window._crmForm || {};
  const nom = _crmVal("crm-e-societe");
  if (!nom) { showToast("Indiquez au moins l'entreprise.", "error"); return; }
  const ville = _crmVal("crm-e-ville");
  if (!ville && !F.companyId && !_crmSociete(nom)) {
    showToast("Indiquez la ville : c'est elle qui situe l'entreprise.", "error");
    const el = document.getElementById("crm-e-ville"); if (el) el.focus();
    return;
  }
  const quand = _crmLireDateHeure("crm-e-date", "crm-e-heure") || new Date();
  const objet = _crmVal("crm-e-objet");
  const notes = [_crmVal("crm-e-notes"), F.notesProtegees].filter(Boolean).join("\n\n");
  const url   = _crmVal("crm-e-url");
  const qui   = _crmVal("crm-e-contact");
  const choix = _crmChoixCanaux(F.canal).find(c => c.key === F.canal) || CRM_ECHANGE_CHOIX[0];

  const btn = document.getElementById("crm-e-save");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }

  try {
    const companyId  = await _crmEnsureCompany(nom, F.itemId ? F.companyId : null, ville);
    const contactIds = await _crmResoudreContacts(qui, companyId);
    // Une réponse d'une personne par mail ou téléphone est un échange reçu.
    const issue = F.issue || "";
    const recu = issue && choix.key !== "candidature" ? { email_envoye: "email_recu", appel_sortant: "appel_entrant" }[choix.key] : null;
    const typeAppt = recu || choix.key;
    const champs = {
      company_id:   companyId,
      title:        objet || (CRM_CANAL[typeAppt] || CRM_CANAL.autre).label,
      appt_type:    typeAppt,
      channel:      choix.channel,
      scheduled_at: quand.toISOString(),
      // Un échange daté dans le futur reste planifié ; daté dans le passé, il est fait.
      status:       F.itemId && _crmGet(F.itemId).statut === "cancelled" ? "cancelled" : F.fait ? "done" : quand > new Date() ? "scheduled" : "done",
      result:       F.res || (issue ? { positive: "positif", refus: "negatif" }[issue] || "info" : null),
      notes:        notes || null,
      job_url:      choix.key === "candidature" ? (url || null) : null,
      ...(choix.key === "candidature" ? { platform: _crmVal('crm-e-platform') || null } : {}),
    };
    // 1.44 : offre concernée (une candidature n'est rattachée qu'à elle-même).
    const offre = choix.key === "candidature" ? null : _crmOffreChoisie("crm-e-offre", companyId);
    if (choix.key === "candidature" || document.getElementById("crm-e-offre")) champs.candidature_id = offre ? _crmRawId(offre.id) : null;
    // Nouvelle candidature : statut « envoyée » (v1.25).
    const nouvelleCand = !F.itemId && choix.key === "candidature";
    if (nouvelleCand) champs.cand_status = "envoyee";

    const appt = F.itemId
      ? await updateAppointment(_crmRawId(F.itemId), champs, contactIds)
      : await createAppointment(window._crmUser, champs, contactIds);
    if (typeof _syncPushAppt === "function") await _syncPushAppt(appt);
    if (issue) await _crmEnregistrerIssue(choix.key === "candidature" ? appt.id : (offre ? _crmRawId(offre.id) : null), companyId, quand, issue, F.icanal);

    // « Et après ? »
    // 1.32 : plus de relance automatique ni de choix « Relancer » (demande d'Alain).
    if (F.suite === "rdv") {
      const suiteDate = _crmLireDateHeure("crm-e-suite-date", "crm-e-suite-heure") || _crmPlusJours(7);
      {
        const r = await createAppointment(window._crmUser, {
          company_id: companyId, title: objet ? ("RDV — " + objet) : ("RDV " + nom),
          ...(offre || choix.key === "candidature" ? { candidature_id: offre ? _crmRawId(offre.id) : appt.id } : {}),
          appt_type: "entretien", channel: "en_personne",
          scheduled_at: suiteDate.toISOString(), status: "scheduled",
        }, contactIds);
        if (typeof _syncPushAppt === "function") await _syncPushAppt(r);
      }
    }

    closeModal();
    showToast(F.itemId ? "Échange modifié ✓" : "Échange enregistré ✓");
    await crmRefresh();
    _crmRouvrirFiche();
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Enregistrer"; }
    if (!e.crmAnnule) showToast("L’enregistrement a échoué. Réessayez.", "error");
  }
}

// Issue de la réponse (1.36) : écrite sur la candidature concernée — la candidature
// elle-même, sinon la plus récente de l'entreprise envoyée avant la réponse.
// Le statut suit : refus → Refus ; réponse d'une personne → Réponse (sauf entretien ou embauche).
// Avant la migration 1.36, les colonnes manquent : l'échange reste enregistré, un message le dit.
const CRM_ISSUES_SAISIE = ["positive", "refus", "redirection", "accuse_auto", "non_delivree"];
const CRM_CANAUX_REPONSE = { email: "Mail", telephone: "Téléphone", en_personne: "En personne", bouche_a_oreille: "Bouche-à-oreille", courrier: "Courrier", plateforme: "Site" };
function _crmCanalReponseDe(cle) {
  return { appel_sortant: "telephone", appel_entrant: "telephone", email_envoye: "email", email_recu: "email",
           entretien: "en_personne", visite_terrain: "en_personne", salon: "en_personne", candidature: "email" }[cle] || "";
}
function crmCandidaturePour(companyId, quand) {
  const S = window._crm;
  if (!S || !companyId) return null;
  const cands = S.items.filter(i => i.src === "appt" && i.canal === "candidature" && i.companyId === companyId && i.date)
    .sort((a, b) => b.date - a.date);
  return cands.find(c => !quand || c.date <= quand) || cands[0] || null;
}
function crmChampsIssue(issue, canal, quand, statutActuel) {
  const champs = { cand_issue: issue, cand_issue_canal: CRM_CANAUX_REPONSE[canal] ? canal : null,
                   cand_issue_at: (quand || new Date()).toISOString() };
  if (issue === "refus") champs.cand_status = "refus";
  else if (["positive", "redirection"].includes(issue) && !["entretien", "embauche"].includes(statutActuel)) champs.cand_status = "reponse";
  return champs;
}
async function _crmEnregistrerIssue(candId, companyId, quand, issue, canal) {
  let cible = candId ? { id: "appt:" + candId, candStatut: null } : crmCandidaturePour(companyId, quand);
  if (candId) { const it = _crmGet("appt:" + candId); if (it) cible = it; }
  if (!cible) { showToast("Aucune candidature pour cette entreprise : réponse notée dans l'échange seulement.", "error"); return; }
  try {
    await updateAppointment(_crmRawId(cible.id), crmChampsIssue(issue, canal, quand, cible.candStatut));
  } catch (e) {
    const manque = /cand_issue|column|colonne/i.test(String(e && (e.message || e.details || e)));
    showToast("La réponse n’a pas pu être enregistrée. Réessayez.", "error");
  }
}

// Supprimer depuis le formulaire ouvert (ferme la modale d'abord).
async function crmSupprimerDepuisForm(id) {
  const corps = document.getElementById("modal-body");
  const brouillon = corps ? Array.from(corps.childNodes) : [];
  closeModal();
  await crmSupprimer(id);
  if (window._crmSuppressionAnnulee && brouillon.length) {
    showModal("");
    document.getElementById("modal-body").replaceChildren(...brouillon);
  }
}

// ================================================================
// FORMULAIRE 2 — « Action à faire » : créer et corriger
// ================================================================
function crmActionForm(dossierKey, itemId, opts = {}) {
  const S = window._crm;
  if (!S) return;

  const it = itemId ? _crmGet(itemId) : null;
  if (it && (it.legacy || it.src !== "task")) {
    showToast("Cet élément se modifie depuis le formulaire Échange.", "error"); return;
  }
  const edition = !!it;
  const d = dossierKey ? S.dossierByKey.get(dossierKey)
          : (it ? S.dossierByKey.get(it.dossier) : null);
  const quand = (it && it.date) ? it.date : (opts.date ? new Date(opts.date) : _crmPlusJours(1));
  const p = n => String(n).padStart(2, "0");
  const raw = it ? (it.raw || {}) : {};
  const socA = _crmSociete(it ? it.company : (d ? d.nom : (opts.company || "")));
  const villeInitA = (socA && socA.city) || (d ? d.city : "") || "";
  const offreInitA = it ? (it.candId || "") : (opts.candidature || "");

  showModal(`
    <div class="crm-form">
      <h2>${edition ? "Modifier l'action" : "＋ Action à faire"}</h2>

      <label for="crm-a-titre">Quoi</label>
      <input type="text" id="crm-a-titre" placeholder="ex : Rappeler le responsable d'atelier"
             value="${_crmEsc(it ? it.titre : (opts.titre || ""))}">

      <div class="crm-2col">
        <div><label for="crm-a-date">Date</label><input type="date" id="crm-a-date" value="${_crmDateInput(quand)}"></div>
        <div><label for="crm-a-heure">Heure</label><input type="time" id="crm-a-heure" value="${p(quand.getHours())}:${p(quand.getMinutes())}"></div>
      </div>

      <label for="crm-a-societe">Pour quelle entreprise <span class="crm-opt">(facultatif)</span></label>
      <input type="text" id="crm-a-societe" list="crm-societes-a" autocomplete="off"
             ${edition && it.companyId ? "readonly" : ""}
             value="${_crmEsc(it ? it.company : (d ? d.nom : (opts.company || "")))}" placeholder="Nom de l'entreprise">
      <datalist id="crm-societes-a">
        ${S.companies.slice(0, 800).map(c => `<option value="${_crmEsc(c.name)}"></option>`).join("")}
      </datalist>

      <label for="crm-a-ville">Ville <span class="crm-opt">(facultatif)</span></label>
      <input type="text" id="crm-a-ville" autocomplete="off" placeholder="ex : Pérols"
             value="${_crmEsc(villeInitA)}">

      ${_crmChoixOffre("crm-a-offre", d ? d.key : (it ? it.dossier : ""), offreInitA, false)}

      <label for="crm-a-notes">Note <span class="crm-opt">(facultatif)</span></label>
      <textarea id="crm-a-notes" rows="2">${_crmEsc(raw.notes || "")}</textarea>

      <div class="modal-actions">
        ${edition ? `<button class="btn btn-danger" style="margin-right:auto"
                       onclick="crmSupprimerDepuisForm('${_crmEsc(itemId)}')">Supprimer</button>` : ""}
        <button class="btn btn-secondary" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" id="crm-a-save"
                onclick="crmActionSave(${edition ? `'${_crmEsc(itemId)}'` : "null"})">Enregistrer</button>
      </div>
    </div>`);
  setTimeout(() => { const el = document.getElementById("crm-a-titre"); if (el) el.focus(); }, 60);
}

async function crmActionSave(itemId) {
  const titre = _crmVal("crm-a-titre");
  if (!titre) { showToast("Indiquez ce qu'il y a à faire.", "error"); return; }
  const quand = _crmLireDateHeure("crm-a-date", "crm-a-heure") || _crmPlusJours(1);
  const nom   = _crmVal("crm-a-societe");
  const notes = _crmVal("crm-a-notes");
  const btn   = document.getElementById("crm-a-save");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }
  try {
    const avantAction = itemId ? _crmGet(itemId) : null;
    const companyAvant = avantAction && avantAction.companyId;
    const companyId = companyAvant || (nom ? await _crmEnsureCompany(nom, null, _crmVal("crm-a-ville")) : null);
    const champs = {
      company_id: companyId, title: titre, due_date: quand.toISOString(),
      notes: notes || null,
    };
    // 1.44 : offre concernée → tasks.appointment_id (colonne existante).
    if (document.getElementById("crm-a-offre")) {
      const o = _crmOffreChoisie("crm-a-offre", companyId);
      const avant = itemId && _crmGet(itemId) && _crmGet(itemId).raw ? _crmGet(itemId).raw.appointment_id : null;
      const avantCand = avant && window._crm.itemById.get("appt:" + avant);
      // Un lien vers un rendez-vous qui n'est pas une candidature est conservé si aucune offre n'est choisie.
      champs.appointment_id = o ? _crmRawId(o.id) : (avant && !(avantCand && avantCand.canal === "candidature") ? avant : null);
    }
    const t = itemId
      ? await updateTask(_crmRawId(itemId), champs)
      : await createTask(window._crmUser, Object.assign({ task_type: "autre", status: "todo" }, champs));
    if (typeof _syncPushTask === "function") await _syncPushTask(t);
    closeModal();
    showToast(itemId ? "Action modifiée ✓" : "Action ajoutée ✓");
    await crmRefresh();
    _crmRouvrirFiche();
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Enregistrer"; }
    showToast("La modification a échoué. Réessayez.", "error");
  }
}

// ================================================================
// FICHE ENTREPRISE — modification, contacts, fusion des doublons
// ================================================================
function crmCompanyForm(dossierKey) {
  const S = window._crm;
  const d = S && (dossierKey ? S.dossierByKey.get(dossierKey) : { nom: "", companyId: null });
  if (!d) return;
  const c = d.companyId ? (S.companies.find(x => x.id === d.companyId) || {}) : { name: d.nom };
  showModal(`
    <div class="crm-form">
      <h2>${d.companyId ? "Fiche entreprise" : "＋ Entreprise"}</h2>
      <p class="crm-muted">${d.companyId ? "" : "Cette entreprise n'existe pas encore en fiche : elle sera créée."}</p>

      <label for="crm-c-nom">Nom</label>
      <input type="text" id="crm-c-nom" value="${_crmEsc(c.name || d.nom)}">

      <div class="crm-2col eq">
        <div><label for="crm-c-ville">Ville</label><input type="text" id="crm-c-ville" value="${_crmEsc(c.city || "")}"></div>
        <div><label for="crm-c-classee"><input type="checkbox" id="crm-c-classee" ${c.status === "closed" ? "checked" : ""}> Classée</label></div>
      </div>

      <label for="crm-c-adresse">Adresse</label>
      <input type="text" id="crm-c-adresse" value="${_crmEsc(c.address || "")}">

      <div class="crm-2col eq">
        <div><label for="crm-c-tel">Téléphone</label><input type="text" id="crm-c-tel" value="${_crmEsc(c.phone || "")}"></div>
        <div><label for="crm-c-mail">Email</label><input type="text" id="crm-c-mail" value="${_crmEsc(c.email || "")}"></div>
      </div>

      <label for="crm-c-site">Site web
        <span class="crm-opt">— c'est lui qui fait apparaître le logo de l'entreprise</span>
      </label>
      <input type="text" id="crm-c-site" value="${_crmEsc(c.website || "")}"
             placeholder="exemple.fr">
      <a class="crm-lien-aide" target="_blank" rel="noopener"
         href="https://www.google.com/search?q=${encodeURIComponent((c.name || d.nom) + " site officiel")}">
        🔎 Chercher le site de ${_crmEsc(c.name || d.nom)}</a>

      <label for="crm-c-notes">Notes</label>
      <textarea id="crm-c-notes" rows="3">${_crmEsc(c.notes || "")}</textarea>

      ${d.companyId ? `
      <div class="crm-apres">
        <label>Doublon ?</label>
        <p class="crm-muted" style="margin:.2rem 0 .6rem">
          Si cette entreprise existe en double, fusionnez les deux fiches : échanges, actions et
          contacts sont regroupés, rien n'est perdu.</p>
        <button class="btn btn-secondary btn-sm" onclick="crmMergeForm('${_crmEsc(dossierKey)}')">
          🔗 Fusionner avec une autre fiche…</button>
      </div>` : ""}

      <div class="modal-actions">
        ${d.companyId ? `<button class="btn btn-danger" onclick="crmCompanyDelete('${_crmEsc(dossierKey)}')">Supprimer l’entreprise</button>` : ""}
        <button class="btn btn-secondary" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" id="crm-c-save"
                onclick="crmCompanySave('${_crmEsc(dossierKey)}')">Enregistrer</button>
      </div>
    </div>`);
}

async function crmCompanySave(dossierKey) {
  const S = window._crm;
  const d = dossierKey ? S.dossierByKey.get(dossierKey) : {companyId: null};
  if (!d) return;
  const nom = _crmVal("crm-c-nom");
  if (!nom) { showToast("Le nom est obligatoire.", "error"); return; }
  const champs = {
    name: nom,
    city:    _crmVal("crm-c-ville")   || null,
    address: _crmVal("crm-c-adresse") || null,
    phone:   _crmVal("crm-c-tel")     || null,
    email:   _crmVal("crm-c-mail")    || null,
    website: _crmVal("crm-c-site")    || null,
    notes:   _crmVal("crm-c-notes")   || null,
    status:  (document.getElementById("crm-c-classee") || {}).checked ? "closed" : ((S.companies.find(c => c.id === d.companyId) || {}).status === "closed" ? "prospect" : (S.companies.find(c => c.id === d.companyId) || {}).status || "prospect"),
  };
  const btn = document.getElementById("crm-c-save");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }
  try {
    let id = d.companyId;
    if (id) await updateCompany(id, champs);
    else {
      if (!champs.city) { if (btn) { btn.disabled = false; btn.textContent = 'Enregistrer'; } showToast('Indiquez la ville de la nouvelle entreprise.', 'error'); return; }
      const existante = _crmSociete(nom);
      if (existante) { closeModal(); await crmRefresh(); crmOpenDossier('c:' + existante.id); showToast('La fiche existe déjà.'); return; }
      const choix = await _crmConfirmerCreation('Créer l’entreprise « ' + nom + ' » ?', _crmEntreprisesProches(nom));
      if (!choix) _crmAnnulerCreation();
      if (choix !== true) { closeModal(); await crmRefresh(); crmOpenDossier('c:' + choix); return; }
      id = (await createCompany(window._crmUser, champs)).id;
    }
    closeModal();
    showToast("Fiche enregistrée ✓");
    await crmRefresh();
    crmOpenDossier("c:" + id);
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Enregistrer"; }
    if (!e.crmAnnule) showToast("La fiche n’a pas pu être enregistrée. Réessayez.", "error");
  }
}

async function crmCompanyDelete(dossierKey) {
  const S = window._crm, d = S && S.dossierByKey.get(dossierKey);
  if (!d || !d.companyId) return;
  if ((d.items || []).length || (S.contacts || []).some(c => c.company_id === d.companyId)) {
    showToast('Cette entreprise possède un historique ou des contacts. Classez sa fiche pour les conserver.', 'error'); return;
  }
  try {
    // Contrôle serveur : ne jamais détacher silencieusement les données associées.
    for (const table of ['appointments', 'tasks', 'contacts', 'job_offers']) {
      const {count, error} = await getSupabase().from(table).select('id', {count:'exact', head:true}).eq('company_id', d.companyId);
      if (error) throw error;
      if (count) { showToast('Cette entreprise possède des données associées. Classez sa fiche pour les conserver.', 'error'); return; }
    }
    if (!await _crmConfirmerSuppressionEntreprise(d.nom)) return;
    await deleteCompany(d.companyId); closeModal(); window._entSel = null;
    await crmRefresh(); showToast('Entreprise supprimée.');
  } catch (_) { showToast('La suppression n’a pas pu être effectuée. Réessayez.', 'error'); }
}
function _crmConfirmerSuppressionEntreprise(nom) {
  return _crmConfirmerChoix('Supprimer l’entreprise « ' + nom + ' » ? Cette fiche est vide.', 'Supprimer');
}
function _crmConfirmerChoix(message, label) {
  return new Promise(resolve => {
    let host = document.querySelector('.crm-form');
    const autonome = !host;
    if (!host) { showModal('<div class="crm-form" id="crm-confirmation"></div>'); host = document.getElementById('crm-confirmation'); }
    const box = document.createElement('div'); box.className = 'crm-apres';
    const p = document.createElement('p'); p.textContent = message; box.appendChild(p);
    for (const [texte, oui] of [[label, true], ['Annuler', false]]) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn btn-secondary'; b.textContent = texte;
      b.onclick = () => { box.remove(); if (autonome) closeModal(); resolve(oui); }; box.appendChild(b);
    }
    host.appendChild(box); box.querySelector('button').focus();
  });
}

// ── Contacts de l'entreprise ──────────────────────────────────
function crmContactForm(companyId, contactId) {
  const S = window._crm;
  const c = contactId ? (S.contacts.find(x => x.id === contactId) || {}) : {};
  const echanges = contactId ? S.items.filter(i => i.src === "appt" && !i._jumelle && ((i.raw || {}).appointment_contacts || []).some(ac => ac.contact_id === contactId || (ac.contacts && ac.contacts.id === contactId))) : [];
  showModal(`
    <div class="crm-form">
      <h2>${contactId ? "Modifier le contact" : "＋ Contact"}</h2>
      <label for="crm-k-nom">Nom</label>
      <input type="text" id="crm-k-nom" value="${_crmEsc(c.full_name || "")}" placeholder="Prénom Nom">
      <label for="crm-k-role">Fonction <span class="crm-opt">(facultatif)</span></label>
      <input type="text" id="crm-k-role" value="${_crmEsc(c.role || "")}" placeholder="ex : Responsable d'exploitation">
      <div class="crm-2col eq">
        <div><label for="crm-k-tel">Téléphone</label><input type="text" id="crm-k-tel" value="${_crmEsc(c.phone || "")}"></div>
        <div><label for="crm-k-mail">Email</label><input type="text" id="crm-k-mail" value="${_crmEsc(c.email || "")}"></div>
      </div>
      <label for="crm-k-linkedin">LinkedIn <span class="crm-opt">(facultatif)</span></label>
      <input type="url" id="crm-k-linkedin" value="${_crmEsc(c.linkedin || "")}" placeholder="https://www.linkedin.com/in/…">
      <label for="crm-k-notes">Notes <span class="crm-opt">(facultatif)</span></label>
      <textarea id="crm-k-notes" rows="2">${_crmEsc(c.notes || "")}</textarea>
      ${contactId ? `<details><summary>Échanges avec cette personne · ${echanges.length}</summary>${echanges.map(i => `<p>${_crmEsc(_crmJourCourt(i.date))} · ${_crmEsc(crmEvtTitre(i))} · ${_crmEsc(crmTexteLisible(i.raw.notes || ""))}</p>`).join("") || '<p>Aucun échange rattaché à ce contact.</p>'}</details>` : ""}
      <div class="modal-actions">
        ${contactId ? `<button class="btn btn-danger" style="margin-right:auto"
                         onclick="crmContactDelete('${_crmEsc(contactId)}')">Supprimer</button>` : ""}
        <button class="btn btn-secondary" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" id="crm-k-save"
                onclick="crmContactSave('${_crmEsc(companyId || "")}', ${contactId ? `'${_crmEsc(contactId)}'` : "null"})">Enregistrer</button>
      </div>
    </div>`);
  setTimeout(() => { const el = document.getElementById("crm-k-nom"); if (el) el.focus(); }, 60);
}

async function crmContactSave(companyId, contactId) {
  const nom = _crmVal("crm-k-nom");
  if (!nom) { showToast("Indiquez au moins un nom.", "error"); return; }
  const champs = {
    company_id: companyId || null, full_name: nom,
    role:  _crmVal("crm-k-role")  || null,
    phone: _crmVal("crm-k-tel")   || null,
    email: _crmVal("crm-k-mail")  || null,
    linkedin: _crmVal("crm-k-linkedin") || null,
    notes: _crmVal("crm-k-notes") || null,
  };
  const btn = document.getElementById("crm-k-save");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }
  try {
    if (contactId) await updateContact(contactId, champs);
    else await createContact(window._crmUser, champs);
    closeModal();
    showToast("Contact enregistré ✓");
    await crmRefresh();
    _crmRouvrirFiche();
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Enregistrer"; }
    showToast("La modification a échoué. Réessayez.", "error");
  }
}

async function crmContactDelete(contactId) {
  if (!await _crmConfirmerChoix("Supprimer ce contact ?", "Supprimer")) return;
  try {
    await deleteContact(contactId);
    closeModal();
    showToast("Contact supprimé");
    await crmRefresh();
    _crmRouvrirFiche();
  } catch (e) { showToast("La modification a échoué. Réessayez.", "error"); }
}

// ── Fusion de deux fiches entreprise ──────────────────────────
function crmMergeForm(dossierKey) {
  const S = window._crm;
  const d = S.dossierByKey.get(dossierKey);
  if (!d || !d.companyId) return;
  const autres = S.companies
    .filter(c => c.id !== d.companyId)
    .sort((a, b) => (a.name || "").localeCompare(b.name || "", "fr"));
  showModal(`
    <div class="crm-form">
      <h2>Fusionner deux fiches</h2>
      <p class="crm-muted">Tout ce qui est rattaché à <strong>${_crmEsc(d.nom)}</strong>
         (échanges, actions, contacts, offres) sera déplacé vers la fiche choisie,
         puis <strong>${_crmEsc(d.nom)}</strong> sera supprimée. Aucun échange n'est perdu.</p>

      <label for="crm-m-cible">Garder cette fiche</label>
      <select id="crm-m-cible">
        <option value="">— Choisir l'entreprise à conserver —</option>
        ${autres.map(c => `<option value="${c.id}">${_crmEsc(c.name)}${c.city ? " — " + _crmEsc(c.city) : ""}</option>`).join("")}
      </select>

      <div class="modal-actions">
        <button class="btn btn-secondary" onclick="crmCompanyForm('${_crmEsc(dossierKey)}')">‹ Retour</button>
        <button class="btn btn-primary" id="crm-m-save"
                onclick="crmMergeDo('${_crmEsc(d.companyId)}')">Fusionner</button>
      </div>
    </div>`);
}

async function crmMergeDo(sourceId) {
  const cible = (document.getElementById("crm-m-cible") || {}).value;
  if (!cible) { showToast("Choisissez la fiche à conserver.", "error"); return; }
  const S = window._crm;
  const src = S.companies.find(c => c.id === sourceId);
  const dst = S.companies.find(c => c.id === cible);
  if (!await _crmConfirmerChoix(`Déplacer tout le contenu de « ${src ? src.name : ""} » vers « ${dst ? dst.name : ""} » puis supprimer la première fiche ?`, "Fusionner")) return;
  const btn = document.getElementById("crm-m-save");
  if (btn) { btn.disabled = true; btn.textContent = "Fusion…"; }
  try {
    const n = await crmMergeCompanies(sourceId, cible);
    closeModal();
    showToast(`Fusion faite : ${n.appointments} échange(s), ${n.tasks} action(s), ${n.contacts} contact(s) déplacé(s)`);
    await crmRefresh();
    crmOpenDossier("c:" + cible);
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Fusionner"; }
    showToast("La modification a échoué. Réessayez.", "error");
  }
}

// Mini-question posée juste après avoir coché une action.
function crmApres(dossierKey, nom) {
  showModal(`
    <div class="crm-form">
      <h2>Et après ?</h2>
      <p class="crm-muted">${_crmEsc(nom || "")}</p>
      <div class="crm-apres-choix">
        <button class="btn btn-secondary" onclick="closeModal()">Rien pour l'instant</button>
        <button class="btn btn-primary" onclick="closeModal();crmActionForm('${_crmEsc(dossierKey)}')">📌 Nouvelle action</button>
        <button class="btn btn-primary" onclick="closeModal();crmEchangeForm('${_crmEsc(dossierKey)}')">🤝 Noter un échange</button>
      </div>
    </div>`);
}


// ================================================================
// BOUTON ＋ (FAB) ET MENU LATÉRAL
// ================================================================

// Menu du bouton ＋ : deux entrées, plus les anciens formulaires en secours.
// 1.32 : le bouton rond « ＋ » ouvre un petit menu à trois choix de même taille
// (remplace les trois boutons d'en-tête). Il se ferme au clic extérieur ou sur Échap.
const CRM_AJOUTS = [
  { k: "cand",    icone: "📨", teinte: "#DBEAFE", label: "Nouvelle candidature" },
  { k: "echange", icone: "💬", teinte: "#DCFCE7", label: "Nouvel échange" },
  { k: "action",  icone: "📌", teinte: "#FEF3C7", label: "Nouvelle action" },
];
function crmAddMenu() {
  const fab = document.getElementById("fab-add");
  const ouvert = document.getElementById("kd-add-menu");
  if (ouvert) { crmAddMenuFermer(); return; }
  const menu = document.createElement("div");
  menu.id = "kd-add-menu";
  menu.className = "kd-add-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "Ajouter");
  menu.innerHTML = CRM_AJOUTS.map(a => `<button type="button" role="menuitem" class="kd-add-item" onclick="crmAddChoix('${a.k}')">
      <span class="kd-add-icone" style="background:${a.teinte}" aria-hidden="true">${a.icone}</span><span>${a.label}</span></button>`).join("");
  (fab && fab.parentElement ? fab.parentElement : document.body).appendChild(menu);
  if (fab) fab.setAttribute("aria-expanded", "true");
  menu.addEventListener("keydown", e => {
    const items = [...menu.querySelectorAll(".kd-add-item")];
    const i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); crmAddMenuFermer(); if (fab) fab.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
  });
  menu.querySelector(".kd-add-item").focus();
  setTimeout(() => document.addEventListener("click", _crmAddMenuDehors, true), 0);
}
function _crmAddMenuDehors(e) {
  const menu = document.getElementById("kd-add-menu");
  if (!menu || menu.contains(e.target) || (e.target.closest && e.target.closest("#fab-add"))) return;
  crmAddMenuFermer();
}
function crmAddMenuFermer() {
  const menu = document.getElementById("kd-add-menu");
  if (menu) menu.remove();
  document.removeEventListener("click", _crmAddMenuDehors, true);
  const fab = document.getElementById("fab-add");
  if (fab) fab.setAttribute("aria-expanded", "false");
}
async function crmAddChoix(k) {
  crmAddMenuFermer();
  const userId = (typeof currentUser !== "undefined" && currentUser) ? currentUser.id : window._crmUser;
  if (!userId) return;
  window._crmUser = userId;
  try { await crmLoad(userId); } catch (_) {}
  if (k === "cand") crmEchangeForm(null, null, { canal: "candidature" });
  else if (k === "echange") crmEchangeForm();
  else crmActionForm();
}

// S'assure que les données CRM sont chargées avant d'ouvrir un formulaire
// depuis une page qui n'est pas « Mon suivi » (Agenda, notamment).
async function _crmPret() {
  const userId = (typeof currentUser !== "undefined" && currentUser) ? currentUser.id : window._crmUser;
  if (!userId) return false;
  window._crmUser = userId;
  await crmLoad(userId);
  return true;
}

async function crmEditerAppt(apptId) {
  if (await _crmPret()) crmEchangeForm(null, "appt:" + apptId);
}
async function crmEditerTache(taskId) {
  if (await _crmPret()) crmActionForm(null, "task:" + taskId);
}
async function crmNouvelEchange(nomEntreprise, dateISO) {
  if (await _crmPret()) crmEchangeForm(null, null, { company: nomEntreprise || "", date: dateISO || null });
}
async function crmNouvelleAction(nomEntreprise, dateISO) {
  if (await _crmPret()) crmActionForm(null, null, { company: nomEntreprise || "", date: dateISO || null });
}

// Replie/déplie le bloc « Ancienne interface » de la barre latérale.
function crmToggleLegacyNav() {
  const list = document.getElementById("nav-legacy-list");
  const chev = document.getElementById("nav-legacy-chevron");
  if (!list) return;
  list.hidden = !list.hidden;
  if (chev) chev.textContent = list.hidden ? "▸" : "▾";
}

// Ouvre le panneau dossier depuis n'importe où (utile depuis l'ancienne interface).
async function crmVoirDossier(nomEntreprise) {
  const userId = (typeof currentUser !== "undefined" && currentUser) ? currentUser.id : window._crmUser;
  if (!userId) return;
  window._crmUser = userId;
  await crmLoad(userId);
  const cible = _crmNorm(nomEntreprise);
  const d = window._crm.dossiers.find(x => _crmNorm(x.nom) === cible);
  if (d) crmOpenDossier(d.key);
  else showToast("Aucun dossier pour « " + nomEntreprise + " »", "error");
}

/* ================================================================
   VERSION SIMPLE (v1.25) — 4 écrans
   ----------------------------------------------------------------
   🏠 Aujourd'hui · 📨 Candidatures · 🏢 Entreprises (→ fiche) · ⚙️ Réglages
   Mêmes données en mémoire que « Mon suivi » (crmLoad) ; les formulaires
   « Échange » et « Action » et la fiche entreprise sont réutilisés tels quels.
   Statut d'une candidature : appointments.cand_status (voir campagne.js).
   ================================================================ */

window._simpleEcran     = null;      // aujourdhui | candidatures | entreprises | reglages
window._candFiltre      = "all";
window._candQuery       = "";
window._candLimite      = 200;
window._entQuery        = "";
window._entFiltre       = "vivant";  // vivant | all

const CRM_PLATEFORME = {
  "gmail-campagne": "✉️ Campagne", france_travail: "🌐 France Travail", indeed: "🌐 Indeed",
  linkedin: "🌐 LinkedIn", hellowork: "🌐 HelloWork", apec: "🌐 APEC", welcome: "🌐 WTTJ",
  monster: "🌐 Monster", cadremploi: "🌐 Cadremploi", spontanee: "✉️ Spontanée",
  reseau: "🤝 Réseau", autre: "• Autre",
};

function _simpleStatuts() {
  return (typeof Campagne !== "undefined" && Campagne.STATUTS) || {};
}

function _simplePill(st) {
  const m = _simpleStatuts()[st];
  if (!m) return "";
  return `<span class="kd-statut kd-${m.css}">${m.emoji} ${m.label}</span>`;
}

function _simpleRedessiner() {
  if (!document.getElementById("simple-root")) return;
  switch (window._simpleEcran) {
    case "entreprises":  _simpleRenderEntreprises();  break;
    case "bilan":        _simpleRenderBilan();        break;
    case "reglages":     break;   // rien de dépendant des données
    default:             _simpleRenderAujourdhui();   break;
  }
}

async function _simpleOuvrir(userId, ecran, titre, sousTitre, boutons) {
  window._crmUser = userId;
  window._simpleEcran = ecran;
  const main = document.getElementById("main-content");
  main.innerHTML = `
    <div class="page-header">
      <div><h1>${titre}</h1>${sousTitre ? `<p>${sousTitre}</p>` : ""}</div>
      <div class="crm-head-actions">${boutons || ""}</div>
    </div>
    <div id="simple-root"><div class="loading"><div class="spinner"></div><p>Chargement…</p></div></div>`;
  try {
    await crmLoad(userId);
    return true;
  } catch (e) {
    document.getElementById("simple-root").innerHTML =
      `<div class="card"><p>❌ Impossible de charger les données.</p>
       <p class="crm-muted">${_crmEsc(e.message || e)}</p>
       <button class="btn btn-secondary" onclick="crmRefresh()">Réessayer</button></div>`;
    return false;
  }
}


// Candidatures modifiables (appointments) — l'historique « applications »
// importé d'Excel a été recopié dans appointments, on ne le compte pas deux fois.
function _simpleCandidatures() {
  const S = window._crm;
  return S ? S.items.filter(i => i.src === "appt" && i.canal === "candidature") : [];
}



// ── 🏠 Aujourd'hui ────────────────────────────────────────────
async function renderAujourdhui(userId) {
  _simpleActSurveiller();
  if (await _simpleOuvrir(userId, "aujourdhui", crmTitreJour(new Date()), "", "")) {
    _simpleRenderAujourdhui();
    _simpleActRafraichir();   // données en cache depuis plus d'une minute → rechargées
  }
}

// Libellés courts réservés à l'accueil ; les objets et notes restent intacts.
function _simpleTitreAccueil(it) {
  return _crmTitreCourt(String(it.titre || "").replace(/\s*\(à faire\)\s*$/i, ""), it.company);
}

// Même identité et mêmes champs empilés sur l'accueil, les listes et les fiches.
function _crmIdentite(companyId, nom, taille = 26, icone = null) {
  return `<span class="kd-identity">${icone === null ? _crmLogo(companyId, nom, taille) : `<span class="kd-type-icon" aria-hidden="true">${icone}</span>`}<strong>${_crmEsc(nom || "Sans entreprise")}</strong></span>`;
}
function _crmChamps(valeurs) {
  return valeurs.filter(v => v !== null && v !== undefined && v !== "").map(v => `<span class="kd-field">${_crmEsc(v)}</span>`).join("");
}
function _crmObjetAccueil(it) {
  const titre = _simpleTitreAccueil(it);
  const type = it.src === "task" ? "" : (CRM_CANAL[it.canal] || CRM_CANAL.autre).label;
  const objet = titre.replace(/^candidature(?: spontan[ée]e)?\s*[—·-]?\s*/i, "");
  return _crmChamps([type, objet && _crmNorm(objet) !== _crmNorm(type) ? objet : ""]);
}

function _simplePoste(cand, nom) {
  if (!cand) return "—";
  const titre = _crmTitreCourt(String(cand.titre || "").replace(/\s*\(à faire\)\s*$/i, ""), nom);
  const poste = titre.replace(/^candidature(?: spontan[ée]e)?\s*[—·:-]?\s*/i, "").replace(/^envoy[ée]e\s*[—·:-]\s*/i, "").trim();
  return poste && _crmNorm(poste) !== "candidature" ? poste : (/spontan/i.test(titre) ? "Spontanée" : "—");
}

function _simpleDossierDe(it) {
  const S = window._crm;
  return (S && S.dossierByKey.get(it.dossier)) || { key: null, nom: it.company || "", companyId: it.companyId, city: "" };
}

// ── Tableau de bord (1.34, refonte 1.35) ──────────────────────
// Titre = date du jour ; mini-compteurs à droite du titre ; filtres de période ;
// quatre cartes repliables qui tiennent dans la fenêtre (défilement interne).
// Toutes les cartes suivent la période, sauf Actions à faire (tout ce qui reste à faire).
const TDB_MOBILE = "(max-width: 900px)";

function crmTitreJour(d) {
  const t = d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function _tdbMobile() {
  try { return !!(window.matchMedia && window.matchMedia(TDB_MOBILE).matches); } catch (_) { return false; }
}
// Ligne des cartes : [repère] nom en gras / détail discret … [date, statut]
function _tdbLi(o) {
  return `<div class="kd-li${o.cls ? " " + o.cls : ""}" onclick="${o.ouvrir}">
      ${o.lead !== undefined ? `<div class="kd-li-lead">${o.lead}</div>` : ""}
      <div class="kd-li-main"><button class="kd-open kd-li-nom" onclick="event.stopPropagation();${o.ouvrir}">${o.titre}</button>${o.sub ? `<div class="kd-li-sub">${o.sub}</div>` : ""}</div>
      <div class="kd-li-side">${o.side || ""}</div>
    </div>`;
}
function _tdbSub(parts) {
  return parts.filter(Boolean).join(`<span class="kd-li-sep" aria-hidden="true"> · </span>`);
}

// ── 1.46 : tableau de bord en 3 colonnes ──
// Colonne 1 : catégories (Candidatures : Envoyées · Ghostées · Refusées · Entretiens ; Actions : À faire · Réalisées).
// Colonne 2 : contenu de la catégorie choisie. Colonne 3 : fiche de l'élément choisi avec son historique.
// Toutes les catégories suivent la période choisie.
const TDB_CATS = {
  afaire:    { groupe: "act",  label: "À faire",       sous: "Actions prévues",                       titre: "Actions à faire" },
  prochains: { groupe: "rdv", label: "Prochains entretiens", sous: "Entretiens prévus", titre: "Prochains entretiens" },
  realisees: { groupe: "act",  label: "Réalisées",     sous: "Actions terminées",                     titre: "Actions réalisées" },
  envoyees:  { groupe: "cand", label: "Envoyées",      sous: "Toutes les candidatures de la période", titre: "Candidatures envoyées" },
  attente:   { groupe: "cand", label: "Sans réponse",  sous: "Personne n'a encore répondu",           titre: "Candidatures sans réponse", retrait: true },
  reponse:   { groupe: "cand", label: "Réponse reçue", sous: "Une personne a répondu",                titre: "Candidatures avec réponse", retrait: true },
  entretien: { groupe: "cand", label: "Entretien",     sous: "Entretien prévu ou passé",              titre: "Candidatures avec entretien", retrait: true },
  closes:    { groupe: "cand", label: "Clôturées",     sous: "Refus · sans suite · embauché",         titre: "Candidatures clôturées", retrait: true },
};
// 1.49 : anciennes catégories (liens et préférences 1.46-1.48).
const TDB_CATS_ANCIENNES = { ghostees: "attente", refusees: "closes", entretiens: "entretien" };
window._tdbCat = "afaire";
window._tdbSel = null;

// Classement d'une candidature : refus · entretien · reponse (réponse sans refus ni entretien) · ghostee (aucune réponse humaine).
function crmTdbClasse(c) {
  if (c.candStatut === "refus" || c.issue === "refus") return "refus";
  if (["entretien", "embauche"].includes(c.candStatut) || /entretien/.test(c.issueRegle || "")) return "entretien";
  if (["positive", "redirection"].includes(c.issue) || c.candStatut === "reponse") return "reponse";
  return "ghostee";
}

// 1.49 : étape d'une candidature (une seule) : closes · entretien · reponse · attente.
function crmTdbEtape(c) {
  if (["sans_suite", "embauche"].includes(c.candStatut)) return "closes";
  const k = crmTdbClasse(c);
  return k === "refus" ? "closes" : k === "ghostee" ? "attente" : k;
}

// Source commune du tableau de bord et du bilan : aucune écriture ni classement automatique.
function crmChiffresPeriode(items, periode = "semaine", now = new Date(), plage = null) {
  const { debut, fin } = _crmActBornes(_crmActPeriode(periode, plage), now, plage);
  const dans = d => d && d >= debut && d < fin;
  const candidatures = items.filter(i => i.src === "appt" && i.canal === "candidature" && !i._copie
    && !["cancelled", "rescheduled"].includes(i.statut) && dans(i.date));
  const reponses = candidatures.filter(i => CRM_ISSUES_HUMAINES.includes(i.issue));
  const rdv = items.filter(i => !i._copie && _crmEstEntretienEmployeur(i) && i.bucket === "done"
    && !["cancelled", "rescheduled"].includes(i.statut) && dans(_crmActDate(i)));
  const parEntreprise = new Map();
  rdv.slice().sort((a,b) => (b.date || 0) - (a.date || 0)).forEach(i => {
    const k = i.dossier && i.dossier !== CRM_SANS_DOSSIER ? i.dossier : i.id;
    if (!parEntreprise.has(k)) parEntreprise.set(k, i);
  });
  return { candidatures, reponses, rdv, entretiens: [...parEntreprise.values()] };
}
function crmPourcentage(n, total) { return total ? Math.round(n / total * 100) : 0; }

// Les catégories sur la période (logique pure, testée).
function crmTdbCategories(items, periode = "semaine", now = new Date(), plage = null) {
  const A = crmActiviteRecente(items, periode, now, plage);
  const chiffres = crmChiffresPeriode(items, periode, now, plage);
  const cands = chiffres.candidatures;
  const de = k => cands.filter(c => crmTdbEtape(c) === k);
  // À faire : si la période contient aujourd'hui, tout ce qui reste à faire (en retard, à venir, sans date) ;
  // sur une période passée, les actions qui y étaient prévues et ne sont toujours pas faites.
  const avecAujourdhui = A.debut <= now && now < A.fin;
  const todo = items.filter(i => i.bucket === "todo" && (avecAujourdhui || (i.date && i.date >= A.debut && i.date < A.fin)))
    .sort((a, b) => (a.date ? a.date.getTime() : 9e15) - (b.date ? b.date.getTime() : 9e15));
  // Réalisées : actions de la période hors candidatures (elles ont leur propre bloc).
  const lots = A.lots.filter(l => l.type !== "candidature");
  return {
    A, lots, chiffres,
    listes: { afaire: todo, prochains: todo.filter(i => !i._copie && _crmEstEntretienEmployeur(i) && !["cancelled", "rescheduled"].includes(i.statut)).sort((a,b) => (a.date || 9e15) - (b.date || 9e15)), realisees: [].concat(...lots.map(l => l.items)),
              envoyees: cands, attente: de("attente"), reponse: de("reponse"), entretien: de("entretien"), closes: de("closes") },
  };
}

function tdbCategorie(k) {
  k = TDB_CATS_ANCIENNES[k] || k;
  if (!TDB_CATS[k]) return;
  window._tdbQuery = "";
  window._tdbCat = k; window._tdbSel = null; window._tdbEvt = null; window._tdbTout = false; window._tdbCarte = false;
  _simpleRenderAujourdhui();
  _crmNavSync();
}
// Clic sur une ligne : fiche dans la 3ᵉ colonne (1.48 : sur mobile, la même fiche en plein écran).
function tdbChoisir(id) {
  if (window._tdbSel !== id) { window._tdbEvt = null; window._tdbTout = false; window._tdbCarte = false; }
  window._tdbSel = id; window._tdbMenu = false;
  _simpleRenderAujourdhui();
  _crmNavSync();
}

// ── 1.48 : fiche complète dans la 3ᵉ colonne (remplace la carte 1.47 et le panneau latéral) ──
// En-tête (entreprise · poste · statut · lieu · ✏️ menu), contacts, À faire, historique en titres courts.
// Clic sur un événement → sa vignette complète (← Retour). Le statut se déduit de l'historique.

// Titres courts : la nature et le sens d'un événement d'un coup d'œil.
const CRM_EVT = {
  cand:    { t: "Candidature envoyée",    i: "📨", c: "out", sens: "Sortant" },
  relance: { t: "Relance envoyée",        i: "↻",  c: "out", sens: "Sortant" },
  mailE:   { t: "Email envoyé",           i: "✉",  c: "out", sens: "Sortant" },
  appelS:  { t: "Appel sortant",          i: "☎",  c: "out", sens: "Sortant" },
  msgS:    { t: "Message laissé",         i: "💬", c: "out", sens: "Sortant" },
  rep:     { t: "Réponse reçue",          i: "↩",  c: "in",  sens: "Entrant" },
  accuse:  { t: "Accusé de réception",    i: "✓",  c: "in",  sens: "Entrant" },
  mailR:   { t: "Email reçu",             i: "✉",  c: "in",  sens: "Entrant" },
  appelE:  { t: "Appel entrant",          i: "☎",  c: "in",  sens: "Entrant" },
  vocal:   { t: "Message vocal reçu",     i: "🎙", c: "in",  sens: "Entrant" },
  refus:   { t: "Refus reçu",             i: "✕",  c: "neg", sens: "Entrant" },
  entP:    { t: "Entretien présentiel",   i: "🤝", c: "rdv", sens: "Rendez-vous" },
  entV:    { t: "Entretien visio",        i: "🎥", c: "rdv", sens: "Rendez-vous" },
  entT:    { t: "Entretien téléphonique", i: "☎",  c: "rdv", sens: "Rendez-vous" },
  rdvFT:   { t: "Rendez-vous conseiller", i: "🏛", c: "rdv", sens: "Rendez-vous" },
  visite:  { t: "Visite sur place",       i: "🚪", c: "out", sens: "Sortant" },
  salon:   { t: "Salon / forum",          i: "🎪", c: "rdv", sens: "Rendez-vous" },
  action:  { t: "Action réalisée",        i: "✔",  c: "nte", sens: "" },
  appel:   { t: "Appel",                  i: "☎",  c: "nte", sens: "" },
  ft:      { t: "Démarche France Travail",i: "🏛", c: "nte", sens: "" },
  rech:    { t: "Recherche",              i: "🔎", c: "nte", sens: "" },
  afaire:  { t: "Action à faire",         i: "📌", c: "todo", sens: "" },
  note:    { t: "Note",                   i: "✎",  c: "nte", sens: "" },
  ech:     { t: "Échange",                i: "•",  c: "nte", sens: "" },
};

function _crmEvtTexte(i) {
  const r = i.raw || {};
  return _crmNorm([i.titre, r.notes, r.visit_notes, r.next_step].filter(Boolean).join(" \n ")).replace(/[’`]/g, "'");
}

// Clé de CRM_EVT pour un élément (logique pure, testée). Dans le doute : « Échange ».
function crmEvtCle(i) {
  const t = _crmEvtTexte(i);
  const refus = /\brefus|pas ete retenu|pas retenu|ne pas donner suite|ne pouvons (pas )?donner suite|suite (de)?favorable|ne correspond pas|regrett/.test(t)
    && !/pas de refus/.test(t);
  const accuse = /accuse (de )?reception|bien recu votre candidature|avons bien recu|confirmation de (votre )?candidature/.test(t);
  if (i.src === "task") return i.bucket === "todo" ? "afaire" : (/relan/.test(t) ? "relance" : "action");
  if (i.bucket === "todo" && i.src === "appt" && i.canal !== "entretien") return "afaire";
  switch (i.canal) {
    case "candidature": return "cand";
    case "email_recu": return refus ? "refus" : accuse ? "accuse" : (i.issue === "positive" || /entretien|convocation|rencontrer/.test(t)) ? "rep" : "mailR";
    case "email_envoye": return /relan/.test(t) ? "relance" : "mailE";
    case "appel_sortant": return /messagerie|repondeur|laisse (un )?message|message laisse|pas de reponse|injoignable/.test(t) ? "msgS" : "appelS";
    case "appel_entrant": return /(m'a |ma )?laisse (un )?message|vocal|messagerie|repondeur/.test(t) ? "vocal" : "appelE";
    case "entretien":
      if (/conseill|france travail|pole emploi|atelier|prestation|\bcre\b|accompagnement/.test(t)) return "rdvFT";
      if (/visio|teams|zoom|google meet|\bmeet\b|skype/.test(t)) return "entV";
      if ((i.raw && i.raw.channel === "telephone") || /entretien (telephonique|par telephone)/.test(t)) return "entT";
      return "entP";
    case "visite_terrain": return "visite";
    case "salon": return "salon";
  }
  // Échanges sans type précis (import Excel) : on devine d'après le texte.
  if (refus) return "refus";
  if (accuse) return "accuse";
  if (/entretien/.test(t) && /presentiel|s'est (tres )?bien passe|entretien (passe|effectue)|mode : presentiel/.test(t)) return /visio|teams|zoom/.test(t) ? "entV" : "entP";
  if (/reception d'un appel|appel recu de/.test(t)) return "appelE";
  if (/reception d'un (e-?)?mail|mail recu de/.test(t)) return refus ? "refus" : "mailR";
  if (/(m'a |ma )laisse (un )?message|message vocal|messagerie vocale/.test(t)) return "vocal";
  if (/laisse (un )?message|tombe sur (la |sa )?messagerie|repondeur/.test(t)) return "msgS";
  if (/(m'a|ma) (re)?(appele|telephone|rappele|contacte par telephone)|retour employeur \(phone\)|appel (recu|entrant)|au cours de l'appel/.test(t)) return "appelE";
  if (/je l'ai (re)?(appele|rappele|contacte)|j'ai (re)?(appele|telephone|rappele)|appel sortant/.test(t)) return "appelS";
  if (/relan/.test(t)) return "relance";
  const titre = _crmNorm(i.titre || "").replace(/^[^a-z0-9]+/, "");
  if (/^(appel|call)\b/.test(titre)) return "appel";
  if (/france travail|pole emploi/.test(_crmNorm(i.company)) || /releve de situation|fin de droits?|\bare\b|admission|pmsmp|\bcff\b|declaration fiscale|services prescrits|entretien d'accompagnement|synthese echange/.test(titre)) return "ft";
  if (/gestion e?-?mails?|rech?e?r?che|checks? offres|envoie? de cv|projets? pro/.test(titre)) return "rech";
  if (/(mail|courriel)/.test(t) && /(recu|m'a ecrit|m'a repondu|reponse)/.test(t)) return "mailR";
  if (/(mail|courriel)/.test(t) && /(envoye|ecrit|transmis)/.test(t)) return "mailE";
  if (/abandon|sans suite|en dernier recours/.test(t)) return "note";
  return "ech";
}
function crmEvtTitre(i) { return CRM_EVT[crmEvtCle(i)].t; }

// Notes d'un envoi (1.48) : nouveau format « Libellé : valeur » (docs/FORMAT_FICHE_ENVOI.md) et ancien « Clé=valeur ».
// Rend { champs: [[libellé, valeur]], lettre, reste } ; le technique (SHA256, chemins, id_envoi) est écarté.
function crmLireNotesEnvoi(notes) {
  const txt = String(notes || "").split(/\n--- tra[çc]abilit[ée] ---/i)[0];
  const lignes = txt.split(/\r?\n/);
  const champs = new Map(), reste = [];
  let lettre = null;
  const nomFichier = v => String(v || "").split(/[\\/]/).pop().trim();
  const poser = (k, v) => { v = String(v || "").trim(); if (v && !champs.has(k)) champs.set(k, v); };
  const ANCIEN = {
    poste: "Offre", offre: "_lien", source: "Source", destinataire: "Destinataire",
    lettre: "Lettre de motivation", "lettre pdf": "Lettre de motivation", cv: "CV envoyé",
    "référence de dépôt": "_depot", "reference de depot": "_depot", preuve: "_preuve",
    canal: "Envoyée par", "envoi confirmé (paris)": "Date d'envoi",
  };
  for (let n = 0; n < lignes.length; n++) {
    const l = lignes[n];
    if (lettre !== null) { lettre.push(l); continue; }
    if (/^\s*lettre envoy[ée]e\s*:\s*$/i.test(l)) { lettre = []; continue; }
    let m = l.match(/^\s*([^=:\n]{2,40}?)\s+:\s+(.+)$/);
    if (m && !/^https?$/i.test(m[1])) { poser(m[1].trim(), m[1].trim().toLowerCase() === "lettre de motivation" || /^cv/i.test(m[1]) ? nomFichier(m[2]) : m[2]); continue; }
    m = l.match(/^\s*([^=\n]{1,40})=(.*)$/);
    if (m) {
      const k = m[1].trim().toLowerCase();
      if (/^sha256|^id_envoi$|^gmail id$|^fil gmail$|^type$/.test(k)) continue;
      const cible = ANCIEN[k];
      if (!cible) continue;
      if (cible === "Lettre de motivation" || cible === "CV envoyé") poser(cible, nomFichier(m[2]));
      else if (cible === "_preuve") poser("_preuve", "1");
      else poser(cible, m[2]);
      continue;
    }
    const env = l.match(/^\s*envoy[ée]e le (\S+) via (.+?)(?: \(canal [^)]*\))?\s*$/i);
    if (env) { poser("Envoyée par", env[2].replace(/^le /, "")); continue; }
    if (/^\s*lettre coll[ée]e/i.test(l)) { poser("_collee", "1"); continue; }
    const a = l.match(/envoy[ée]e à ([^\s·]+@[^\s·]+)/i);
    if (a) poser("Destinataire", a[1]);
    if (l.trim()) reste.push(l.trim());
  }
  if (champs.has("_preuve") || champs.has("_depot")) {
    const depot = champs.get("_depot");
    poser("Preuve d'envoi", "✓ Enregistrée" + (depot ? " · dépôt « " + depot + " »" : ""));
  }
  if (champs.has("_collee") && !champs.has("Lettre de motivation")) poser("Lettre de motivation", "Collée en texte dans le formulaire");
  const ordre = ["Offre", "Source", "Destinataire", "Envoyée par", "CV envoyé", "Lettre de motivation", "Preuve d'envoi"];
  const liste = Array.from(champs.entries()).filter(([k]) => !k.startsWith("_"))
    .sort((x, y) => (ordre.indexOf(x[0]) + 1 || 99) - (ordre.indexOf(y[0]) + 1 || 99));
  return { champs: liste, lettre: lettre ? lettre.join("\n").trim() : "", reste: reste.join("\n").trim() };
}

function _crmDateLongue(d, avecHeure) {
  if (!d) return "Sans date";
  const j = d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const h = d.getHours() || d.getMinutes() ? d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }).replace(":", " h ") : "";
  return j + (avecHeure && h ? " à " + h : "");
}

// Statut affiché d'une candidature, déduit de l'historique (1.48 : plus de bouton de statut).
function crmStatutFiche(cand) {
  if (!cand) return null;
  if (cand.candStatut === "embauche") return { k: "embauche", l: "Embauché", i: "🎉" };
  if (cand.candStatut === "sans_suite") return { k: "sans_suite", l: "Sans suite", i: "📁" };
  const k = crmTdbClasse(cand);
  return k === "refus" ? { k, l: "Refusée", i: "✕" } : k === "entretien" ? { k, l: "Entretien", i: "🤝" }
    : k === "reponse" ? { k, l: "Réponse reçue", i: "↩" } : { k: "ghostee", l: "En cours · sans réponse", i: "⏳" };
}

window._tdbEvt = null;     // événement ouvert en vignette (id), null = liste
window._tdbMenu = false;   // menu ✏️ ouvert
window._tdbTout = false;   // historique complet déplié
window._tdbCarte = false;  // carte dépliée

function _tdbItemChoisi() {
  const S = window._crm, id = window._tdbFicheAffichee;
  if (S && id && id.startsWith("d:")) return S.dossierByKey.get(id.slice(2)) ? { src: "dossier", id, dossier: id.slice(2) } : null;
  return S && id ? (S.itemById.get(id) || S.items.find(i => i.id === id) || null) : null;
}
function _tdbRedessinerFiche(enHaut) {
  const el = document.getElementById("kd-tdb-fiche");
  if (!el) { _simpleRedessiner(); return; }
  el.innerHTML = _tdbFiche(_tdbItemChoisi());
  if (enHaut) el.scrollTop = 0;
  if (window._tdbCarte) _tdbRemplirCarte();
}
function tdbEvt(id) { window._tdbEvt = id; window._tdbMenu = false; _tdbRedessinerFiche(true);  _crmNavSync(); }
function tdbEvtRetour() { window._tdbEvt = null; _tdbRedessinerFiche(true);  _crmNavSync(); }
function tdbMenu(ev, ouvrir) {
  if (ev) ev.stopPropagation();
  window._tdbMenu = ouvrir === undefined ? !window._tdbMenu : ouvrir;
  const m = document.getElementById("kd-f-menu");
  if (m) { m.hidden = !window._tdbMenu; const b = document.getElementById("kd-f-menu-btn"); if (b) b.setAttribute("aria-expanded", String(window._tdbMenu)); if (window._tdbMenu) { const p = m.querySelector("button"); if (p) p.focus(); } }
}
function tdbToutVoir() { window._tdbTout = true; _tdbRedessinerFiche(false); }
function tdbCarte() { window._tdbCarte = !window._tdbCarte; _tdbRedessinerFiche(false); }
function _tdbRemplirCarte() {
  const it = _tdbItemChoisi(), S = window._crm;
  const d = it && S && S.dossierByKey.get(it.dossier);
  if (!d || !document.getElementById("kd-f-lieu")) return;
  if (typeof _crmChargerLieux === "function") _crmChargerLieux();
  _crmRemplirLieu(d, "kd-f-lieu");
}
function tdbFermerFiche() {
  window._tdbEvt = null;
  if (window._simpleEcran === "entreprises") { window._entSel = null; _simpleRenderEntreprises(); }
  else { window._tdbSel = null; _simpleRenderAujourdhui(); }
  _crmNavSync();
}
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", e => { if (window._tdbMenu && !(e.target.closest && e.target.closest(".kd-f-menu-zone"))) tdbMenu(null, false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && window._tdbMenu) tdbMenu(null, false); });
}

// Vignette complète d'un événement.
function _tdbVignette(i, ctx) {
  const k = crmEvtCle(i), E = CRM_EVT[k], r = i.raw || {};
  const esc = _crmEsc;
  const lignes = [];
  let texte = null;
  const lien = i.url && /^https?:/i.test(i.url) ? i.url : "";
  if (k === "cand") {
    const N = crmLireNotesEnvoi(r.notes);
    const get = l => (N.champs.find(([x]) => x === l) || [])[1];
    lignes.push(["Date d'envoi", esc(_crmDateLongue(i.date, true))]);
    const poste = get("Offre") || (ctx.poste && ctx.poste !== "—" ? ctx.poste : "");
    if (poste) lignes.push(["Offre", esc(poste)]);
    const source = get("Source") || ({ france_travail: "France Travail", "gmail-campagne": "Campagne par email" }[r.platform] || "");
    const voir = lien ? ` · <a href="${esc(lien)}" target="_blank" rel="noopener">${/mail\.google/.test(lien) ? "Voir le mail" : "Voir l'offre"} ↗</a>` : "";
    if (source || voir) lignes.push(["Source", esc(source) + (source ? voir : voir.replace(/^ · /, ""))]);
    if (get("Destinataire")) lignes.push(["Destinataire", esc(get("Destinataire"))]);
    const par = get("Envoyée par") || ({ site_web: "Formulaire en ligne", email: "Email", courrier: "Courrier", en_personne: "En main propre" }[r.channel] || "");
    if (par) lignes.push(["Envoyée par", esc(par)]);
    const st = ctx.statut;
    if (st) lignes.push(["Statut", `<span class="kd-f-chip kd-f-st-${st.k}">${st.i} ${esc(st.l)}</span>`]);
    ["CV envoyé", "Lettre de motivation"].forEach(l => { const v = get(l); if (v) lignes.push([l, /\.(pdf|docx?|odt)$/i.test(v) ? `<span class="kd-f-fichier">📄 ${esc(v)}</span>` : esc(v)]); });
    N.champs.filter(([l]) => !["Date d'envoi", "Offre", "Source", "Destinataire", "Envoyée par", "CV envoyé", "Lettre de motivation"].includes(l))
      .forEach(([l, v]) => lignes.push([l, l === "Preuve d'envoi" ? `<span class="kd-f-ok">${esc(v)}</span>` : esc(v)]));
    if (N.lettre) texte = ["Lettre envoyée", N.lettre];
    else if (crmTexteLisible(N.reste)) texte = ["Notes", crmTexteLisible(N.reste)];
  } else {
    lignes.push([i.bucket === "todo" ? "Prévu le" : "Date", esc(_crmDateLongue(i.date, true))]);
    if (E.sens) lignes.push(["Sens", esc(E.sens === "Rendez-vous" ? "Rendez-vous" : E.sens === "Entrant" ? "Entrant — ils m'ont contacté" : "Sortant — j'ai contacté")]);
    if (i.qui) lignes.push(["Avec", esc(i.qui)]);
    if (i.src === "task") lignes.push(["État", i.bucket === "todo" ? (i.date && i.date < new Date() ? "À faire · en retard" : "À faire") : "Fait"]);
    if (i.src === "appt" && i.statut === "cancelled") lignes.push(["État", "Annulé"]);
    const res = i.resultat && CRM_RESULTAT[i.resultat];
    if (res) lignes.push(["Résultat", `${res.emoji} ${esc(res.label)}`]);
    if (r.next_step) lignes.push(["Et après ?", esc(r.next_step)]);
    if (lien) lignes.push(["Lien", `<a href="${esc(lien)}" target="_blank" rel="noopener">Ouvrir ↗</a>`]);
    if (i.legacy) lignes.push(["Origine", i.src === "job-email" ? "E-mail indexé · lecture seule" : "Ancien historique · lecture seule"]);
    const C = _crmCampagne();
    const brut = r.notes || r.visit_notes || "";
    const humain = crmTexteLisible(C && C.texteHumain ? C.texteHumain(brut) : brut);
    const titre = _simpleTitreAccueil(i);
    const titreN = _crmNorm(titre).replace(/^[^a-z0-9]+/, "");
    if (titreN && titreN !== _crmNorm(E.t) && !/^(echange|appel|call|email|e-mail|rendez-vous|candidature)\b/.test(titreN)) lignes.splice(1, 0, ["Objet", esc(titre)]);
    if (humain) texte = [k === "entP" || k === "entV" || k === "entT" ? "Compte rendu" : k === "note" ? "Ce qui a été noté" : "Ce qui s'est dit", humain];
    else if (i.resume && i.src !== "appt") texte = ["Détail", i.resume];
  }
  const modifier = i.legacy ? "" : `${i.src === "task" ? "crmActionForm" : "crmEchangeForm"}(null,'${esc(i.id)}')`;
  return `<div class="kd-f-back">
      <button class="btn btn-ghost btn-sm" onclick="tdbEvtRetour()">← Retour</button>
      <span class="kd-f-ctx">${esc(ctx.nom)}${ctx.poste && ctx.poste !== "—" ? " · " + esc(ctx.poste) : ""}</span>
      ${modifier ? `<button class="kd-f-ibtn" onclick="${modifier}" title="Modifier cet événement" aria-label="Modifier cet événement">✏️</button>` : ""}
      ${!i.legacy && i.src === "task" && i.bucket === "done" ? `<button class="btn btn-ghost btn-sm" onclick="crmRouvrirAction('${esc(i.id)}')">Rouvrir</button>` : ""}
      ${!i.legacy && i.src === "appt" && i.canal !== "candidature" && i.statut === "scheduled" ? `<button class="btn btn-ghost btn-sm" onclick="crmAnnulerRdv('${esc(i.id)}')">Annuler le rendez-vous</button>` : ""}
    </div>
    <div class="kd-f-vtete kd-f-${E.c}"><span class="kd-f-ei" aria-hidden="true">${E.i}</span>
      <div><h3>${esc(E.t)}</h3><div class="kd-f-vsous">${esc(i.date ? _crmJour(i.date) + (i.date.getHours() || i.date.getMinutes() ? " · " + i.date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "") : "Sans date")}${E.sens ? " · " + esc(E.sens.toLowerCase()) : ""}</div></div></div>
    <dl class="kd-f-grille">${lignes.map(([l, v]) => `<dt>${esc(l)}</dt><dd>${v}</dd>`).join("")}</dl>
    ${texte ? `<div class="kd-f-texte"><h4>${esc(texte[0])}</h4><div class="kd-f-boite">${esc(texte[1])}</div></div>` : ""}`;
}

const TDB_FIL_MAX = 30;
function _tdbFiche(it) {
  const S = window._crm;
  if (!it) return `<p class="kd-act-aucune">Choisir un élément dans la liste.</p>`;
  const esc = _crmEsc;
  const reel = k => k && k !== CRM_SANS_DOSSIER && S.dossierByKey && S.dossierByKey.get(k);
  const ent = it.src === "dossier";   // 1.49 : fiche entreprise (page Entreprises)
  const candId = ent ? null : it.src === "appt" && it.canal === "candidature" ? it.id : it.candId;
  const cand = candId && S.itemById ? S.itemById.get(candId) || null : null;
  const d = reel((cand || it).dossier) || null;
  if (ent && !d) return `<p class="kd-act-aucune">Choisir une entreprise dans la liste.</p>`;

  // Fil : historique de l'offre, sinon de l'entreprise, sinon l'élément seul.
  let fil = cand && d ? crmHistoriqueCandidature(S.items, cand.id) : d ? d.items.slice() : [it];
  fil = fil.filter(i => !i._jumelle).sort((x, y) => (y.date ? y.date.getTime() : 0) - (x.date ? x.date.getTime() : 0));
  const aFaire = fil.filter(i => i.bucket === "todo").sort((x, y) => (x.date ? x.date.getTime() : 9e15) - (y.date ? y.date.getTime() : 9e15));
  const fait = fil.filter(i => i.bucket !== "todo");

  const nom = (d && d.nom) || it.company || "";
  const poste = cand ? _simplePoste(cand, nom) : "";
  const quoi = ent ? "" : cand ? (poste && poste !== "—" ? poste : "Candidature") : _simpleTitreAccueil(it);
  const statut = ent ? CRM_ENT_CATS[crmEntCategorie(d)] && { k: "ent-" + crmEntCategorie(d), l: CRM_ENT_CATS[crmEntCategorie(d)].chip, i: "" } : crmStatutFiche(cand);
  const ctx = { nom: nom || "Sans entreprise", poste: cand ? poste : quoi, statut };

  // Vignette ouverte ?
  const ouvert = window._tdbEvt && (fil.find(i => i.id === window._tdbEvt) || (window._tdbEvt === it.id ? it : null));
  if (ouvert) return `<div class="kd-f">${_tdbVignette(ouvert, ctx)}</div>`;
  window._tdbEvt = null;

  const ka = d ? esc(d.key) : "", kc = cand ? esc(cand.id) : "";
  const company = d ? null : esc(it.company || "");
  const comp = d && d.companyId && S.companies ? S.companies.find(c => c.id === d.companyId) : null;
  const ville = (d && d.city) || (comp && comp.city) || "";
  const contacts = (S.contacts || []).filter(c => d && d.companyId && c.company_id === d.companyId);
  const mobile = _tdbMobile();

  // Menu ✏️ : ajouter, modifier, statut final.
  const M = [];
  M.push([d ? `crmEchangeForm('${ka}', null, {candidature:'${kc}'})` : `crmEchangeForm(null, null, {company:'${company}'})`, "＋", "Ajouter un échange"]);
  M.push([d ? `crmActionForm('${ka}', null, {candidature:'${kc}'})` : `crmActionForm(null, null, {company:'${company}'})`, "📌", "Ajouter une action à faire"]);
  M.push(null);
  if (cand && !cand.legacy) M.push([`crmEchangeForm(null,'${kc}')`, "✏️", "Modifier la candidature"]);
  else if (!cand && !it.legacy) M.push([`${it.src === "task" ? "crmActionForm" : "crmEchangeForm"}(null,'${esc(it.id)}')`, "✏️", "Modifier cet élément"]);
  if (d && _crmDossierReel(d)) M.push([`crmCompanyForm('${ka}')`, "🏢", "Modifier la fiche entreprise"]);
  if (d && d.companyId) M.push([`crmContactForm('${esc(d.companyId)}')`, "👤", "Ajouter un contact"]);
  if (ent && d.companyId) M.push([`crmMergeForm('${ka}')`, "🔗", "Fusionner un doublon"]);
  if (cand && !cand.legacy && d) {
    M.push(null);
    M.push([`crmCandStatut('${ka}','reponse','${kc}')`, "💬", "Réponse reçue"]);
    M.push([`crmCandStatut('${ka}','entretien','${kc}')`, "📅", "Entretien"]);
    M.push([`crmCandStatut('${ka}','refus','${kc}')`, "✉️", "Refus"]);
    if (crmTdbEtape(cand) === "attente") M.push([`crmRelancer('${kc}')`, "↗", "Relancer"]);
    if (["sans_suite", "embauche"].includes(cand.candStatut)) M.push([`crmCandStatut('${ka}','envoyee','${kc}')`, "↺", "Remettre en cours"]);
    if (cand.candStatut !== "sans_suite") M.push([`crmCandStatut('${ka}','sans_suite','${kc}')`, "📁", "Marquer sans suite"]);
    if (cand.candStatut !== "embauche") M.push([`crmCandStatut('${ka}','embauche','${kc}')`, "🎉", "Marquer embauché"]);
  }
  const menu = `<div class="kd-f-menu-zone">
      <button class="kd-f-ibtn" id="kd-f-menu-btn" onclick="tdbMenu(event)" title="Modifier · ajouter" aria-label="Modifier ou ajouter" aria-haspopup="menu" aria-expanded="${!!window._tdbMenu}">✏️</button>
      <div class="kd-f-menu" id="kd-f-menu" role="menu"${window._tdbMenu ? "" : " hidden"}>
        ${M.map(m => m ? `<button role="menuitem" onclick="tdbMenu(null,false);${m[0]}"><span aria-hidden="true">${m[1]}</span>${esc(m[2])}</button>` : `<div class="kd-f-menu-sep" role="separator"></div>`).join("")}
      </div>
    </div>`;

  const evt = i => {
    const k = crmEvtCle(i), E = CRM_EVT[k];
    const todo = i.bucket === "todo", retard = todo && i.date && i.date < new Date();
    const titre = i.statut === "cancelled" ? "Rendez-vous annulé" : todo && i.src === "task" ? _simpleTitreAccueil(i) || E.t : E.t;
    return `<li class="kd-f-ev kd-f-${E.c}" onclick="tdbEvt('${esc(i.id)}')" onkeydown="if(event.key==='Enter')tdbEvt('${esc(i.id)}')" tabindex="0" title="Voir le détail">
        <span class="kd-f-ei" aria-hidden="true">${E.i}</span>
        <span class="kd-f-et">${esc(titre)}</span>
        <span class="kd-f-ed${retard ? " kd-rouge" : ""}">${i.date ? _crmJourCourt(i.date) : "Sans date"}</span>
        ${todo && i.src === "task" ? `<button class="kd-check" title="C'est fait" aria-label="Marquer fait" onclick="event.stopPropagation();crmFait('${esc(i.id)}')">✓</button>` : `<span class="kd-f-chev" aria-hidden="true">›</span>`}
      </li>`;
  };
  const max = window._tdbTout ? Infinity : TDB_FIL_MAX;
  // 1.49 : fiche entreprise → ses offres, chacune ouvre sa fiche au tableau de bord.
  const offres = ent ? d.items.filter(i => i.src === "appt" && i.canal === "candidature" && !i._jumelle)
    .sort((x, y) => (y.date ? y.date.getTime() : 0) - (x.date ? x.date.getTime() : 0)) : [];
  const offresHtml = !ent || !offres.length ? "" : `<h4 class="kd-f-sec">Offres · ${offres.length}</h4>` + (offres.length
    ? `<ul class="kd-f-offres">${offres.map(c => { const st = crmStatutFiche(c), p = _simplePoste(c, d.nom);
        return `<li class="kd-f-offre" tabindex="0" onclick="tdbOuvrirCandidature('${esc(c.id)}')" onkeydown="if(event.key==='Enter')tdbOuvrirCandidature('${esc(c.id)}')" title="Ouvrir la fiche de cette candidature">
          <span class="kd-f-om"><b>${esc(p && p !== "—" ? p : "Candidature")}</b><small>Envoyée le ${c.date ? _crmJour(c.date) : "—"}</small></span>
          <span class="kd-f-chip kd-f-st-${st.k}">${st.i} ${esc(st.l)}</span><span class="kd-f-chev" aria-hidden="true">›</span></li>`; }).join("")}</ul>`
    : `<p class="kd-f-vide">Aucune candidature</p>`);

  return `<div class="kd-f">
      ${mobile ? `<div class="kd-f-back"><button class="btn btn-ghost btn-sm" onclick="tdbFermerFiche()">← Liste</button></div>` : ""}
      <div class="kd-f-tete">
        <span class="kd-f-logo">${_crmLogo(d ? d.companyId : it.companyId, nom || "?", 44)}</span>
        <div class="kd-f-id">
          <h3>${esc(nom || "Sans entreprise")}</h3>
          <div class="kd-f-poste">${esc(quoi || "")}${statut ? ` <span class="kd-f-chip kd-f-st-${statut.k}">${statut.i ? statut.i + " " : ""}${esc(statut.l)}</span>` : ""}</div>
          <div class="kd-f-lieu">
            ${ville ? `<span>📍 ${esc(ville)}</span>` : ""}
            ${d && _crmDossierReel(d) ? `<button class="kd-f-lien" onclick="tdbCarte()" aria-expanded="${!!window._tdbCarte}">${window._tdbCarte ? "Masquer la carte" : "Voir la carte"}</button>` : ""}
            ${!ent && d && _crmDossierReel(d) ? `<button class="kd-f-lien" onclick="entOuvrir('${ka}')">🏢 Fiche entreprise</button>` : ""}
          </div>
        </div>
        ${menu}
      </div>
      ${window._tdbCarte && d ? `<div id="kd-f-lieu" class="crm-lieu kd-f-carte"></div>` : ""}
      ${d ? `<div class="kd-f-contacts"><span aria-hidden="true">👤</span>
          <span class="kd-f-cv">${contacts.length ? contacts.map(c => `<span><button class="kd-f-lien kd-f-contact" onclick="crmContactForm('${esc(d.companyId || "")}','${esc(c.id)}')" title="${esc(c.role || "")}">${esc(c.full_name || "Contact")}${c.role ? ` <small>· ${esc(c.role)}</small>` : ""}</button>${c.phone ? ` · <a href="tel:${esc(c.phone.replace(/[^+\d]/g, ""))}">${esc(c.phone)}</a>` : ""}${c.email ? ` · <a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : ""}${c.linkedin && /^https?:\/\//i.test(c.linkedin) ? ` · <a href="${esc(c.linkedin)}" target="_blank" rel="noopener">LinkedIn</a>` : ""}</span>`).join("")
            : `<small>Aucun contact</small>`}</span>
          ${d.companyId ? `<button class="kd-f-lien kd-f-ajout" onclick="crmContactForm('${esc(d.companyId)}')">＋ Ajouter</button>` : ""}
        </div>` : ""}
      ${offresHtml}
      ${aFaire.length ? `<h4 class="kd-f-sec">À faire</h4><ul class="kd-f-fil kd-f-todo">${aFaire.map(evt).join("")}</ul>` : ""}
      <h4 class="kd-f-sec">Historique · ${fait.length}</h4>
      ${fait.length ? `<ul class="kd-f-fil">${fait.slice(0, max).map(evt).join("")}</ul>` : `<p class="kd-act-aucune">Rien encore.</p>`}
      ${fait.length > max ? `<button class="kd-f-lien kd-f-plus" onclick="tdbToutVoir()">Voir les ${fait.length - max} plus anciens</button>` : ""}
    </div>`;
}

function crmTdbAfficherPlus() {
  window._tdbLimite = (window._tdbLimite || 300) + 300;
  _simpleRenderAujourdhui();
}

function _simpleRenderAujourdhui() {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  const now = new Date();
  const T = crmTdbCategories(S.items, window._actPeriode, now, window._actPlage);
  const A = T.A, L = T.listes;
  const MAX = window._tdbLimite || 300;
  window._tdbCat = TDB_CATS_ANCIENNES[window._tdbCat] || window._tdbCat;
  if (!TDB_CATS[window._tdbCat]) window._tdbCat = "afaire";
  const cat = window._tdbCat, K = TDB_CATS[cat];

  const choisir = it => `tdbChoisir('${_crmEsc(it.id)}')`;
  const sub = _tdbSub;
  const ligne = _tdbLi;
  const nomHtml = it => it.company ? _crmIdentite(it.companyId, it.company) : "";
  const quand = (d, cls = "") => `<span class="kd-li-date${cls}">${d}</span>`;
  const aucune = `<p class="kd-act-aucune">Rien dans cette catégorie sur la période.</p>`;
  // 1.49 : recherche dans la catégorie (entreprise, poste, contact, notes).
  const q = _crmNorm(window._tdbQuery || "");
  const trouve = it => !q || _crmNorm([it.company, it.titre, it.qui, it.resume].join(" ")).includes(q);
  let sel = window._tdbSel;
  const on = it => it.id === sel ? "kd-li-on" : "";

  // ── Colonne 2 : lignes selon la catégorie ──
  const construire = () => {
  let lignes = "", tri = "", visibles = [];
  if (K.groupe === "cand") {
    const TRI = [
      { k: "entreprise", label: "Entreprise", val: it => it.company || "" },
      { k: "poste", label: "Poste", val: it => _kdPosteTri(_simplePoste(it, it.company)) },
      { k: "date", label: "Envoyée le", type: "date", cote: "side", val: it => _crmActDate(it) },
    ];
    // 1.49 : sans réponse → « J+N » (jours d'attente) ; sinon l'étape.
    const pill = it => { const k = crmTdbEtape(it);
      if (k === "attente") { const j = it.date ? Math.max(0, -_crmJoursDepuis(it.date)) : 0;
        return `<span class="kd-tdb-etat kd-jp${j >= 15 ? " kd-jp-r" : j >= 7 ? " kd-jp-o" : ""}" title="${j} jour${j > 1 ? "s" : ""} sans réponse">${j} j sans réponse</span>`; }
      const st = crmStatutFiche(it);
      return `<span class="kd-tdb-etat kd-f-st-${st.k}">${st.i} ${_crmEsc(st.l)}</span>`; };
    const Lc = L[cat].filter(trouve);
    visibles = Lc.length ? _kdTrier("tdb-" + cat, Lc, TRI).slice(0, MAX) : [];
    lignes = visibles.map(it => { const poste = _simplePoste(it, it.company);
      return ligne({ ouvrir: choisir(it), cls: on(it),
        titre: _crmIdentite(it.companyId, it.company || "Sans entreprise"),
        sub: poste && poste !== "—" ? _crmEsc(poste) : "",
        side: quand(_crmJourCourt(_crmActDate(it))) + pill(it) }); }).join("");
    tri = visibles.length ? _kdTriBarre("tdb-" + cat, TRI, true) : "";
  } else if (cat === "prochains") {
    visibles = L.prochains.filter(trouve).slice(0, MAX);
    lignes = visibles.map(it => ligne({ouvrir: choisir(it), cls:on(it),
      titre: _crmIdentite(it.companyId, it.company || "Sans entreprise"),
      sub: _crmEsc(_simpleTitreAccueil(it)), side: quand(_crmJourCourt(it.date))})).join("");
  } else if (cat === "afaire") {
    const TRI = [
      { k: "entreprise", label: "Entreprise", val: it => it.company || "" },
      { k: "action", label: "Action", val: it => _simpleTitreAccueil(it) },
      { k: "echeance", label: "Échéance", type: "date", premier: "asc", cote: "side", val: it => it.date },
    ];
    const La = L.afaire.filter(trouve);
    const groupeOrdre = it => !it.date || _crmCleJour(it.date) > _crmCleJour(now) ? 2 : _crmCleJour(it.date) < _crmCleJour(now) ? 0 : 1;
    visibles = La.length ? _kdTrier("tdb-afaire", La, TRI).sort((a,b) => groupeOrdre(a) - groupeOrdre(b)).slice(0, MAX) : [];
    let groupeAvant = "";
    lignes = visibles.map(it => {
      const jour = it.date ? _crmCleJour(it.date) : "";
      const aujourd = _crmCleJour(now);
      const groupe = !jour || jour > aujourd ? "Plus tard" : jour < aujourd ? "En retard" : "Aujourd’hui";
      const titreGroupe = groupe !== groupeAvant ? `<h3 class="kd-f-sec">${groupe}</h3>` : "";
      groupeAvant = groupe;
      const retard = it.date && _crmJoursDepuis(it.date) < 0, titre = _simpleTitreAccueil(it);
      return titreGroupe + ligne({ ouvrir: choisir(it), cls: on(it),
        lead: it.src === "task"
          ? `<button class="kd-check" title="C'est fait" aria-label="Marquer fait : ${_crmEsc(it.company || "")} · ${_crmEsc(titre)}" onclick="event.stopPropagation();crmFait('${_crmEsc(it.id)}')">✓</button>`
          : `<span class="kd-check vide" aria-hidden="true">${(CRM_CANAL[it.canal] || CRM_CANAL.autre).emoji}</span>`,
        titre: it.company ? _crmIdentite(it.companyId, it.company) : `<strong>${_crmEsc(titre || "Action")}</strong>`,
        sub: it.company ? _crmEsc(titre) : "",
        side: quand(it.date ? _crmJour(it.date) : "Sans date", ` kd-echeance${retard ? " kd-rouge" : ""}`) });
    }).join("");
    tri = visibles.length ? _kdTriBarre("tdb-afaire", TRI, true) : "";
  } else {
    // Réalisées : lots par jour et par type, dépliables ; chaque action se choisit.
    const typeDe = lot => CRM_ACT_TYPES[lot.type] || CRM_ACT_TYPES.echange;
    const detailDe = it => { const d = _crmActDetail(it); return d && d !== "—" ? d : ""; };
    const TRI = [
      { k: "type", label: "Type", val: lot => crmActLibelleLot(lot) },
      { k: "entreprise", label: "Entreprise", val: lot => (lot.items.find(it => it.company) || {}).company || "" },
      { k: "date", label: "Date", type: "date", cote: "side", val: lot => lot.jour },
    ];
    const lotsQ = q ? T.lots.map(l => Object.assign({}, l, { items: l.items.filter(trouve) })).filter(l => l.items.length) : T.lots;
    const lots = lotsQ.length ? _kdTrier("tdb-realisees", lotsQ, TRI) : [];
    visibles = [].concat(...lots.map(l => l.items));
    lignes = lots.map(lot => {
      const t = typeDe(lot), lead = `<span class="kd-li-type" aria-hidden="true">${t.emoji}</span>`;
      if (lot.items.length === 1) {
        const it = lot.items[0], detail = detailDe(it);
        return ligne({ ouvrir: choisir(it), cls: on(it), lead,
          titre: it.company ? nomHtml(it) : `<strong>${_crmEsc(detail || t.un)}</strong>`,
          sub: sub([_crmEsc(t.un), it.company && _crmNorm(detail) !== _crmNorm(t.un) ? _crmEsc(detail) : ""]),
          side: quand(_crmActJour(lot.jour)) });
      }
      const noms = Array.from(new Set(lot.items.map(it => it.company || "Sans entreprise")));
      const apercu = noms.slice(0, 3).join(", ") + (noms.length > 3 ? " +" + (noms.length - 3) : "");
      const ouvert = window._actOuverts.has(lot.cle) || lot.items.some(it => it.id === sel);
      return `<details class="kd-lot" data-lot="${_crmEsc(lot.cle)}" ontoggle="crmActToggle(this)"${ouvert ? " open" : ""}>
          <summary class="kd-li">
            <div class="kd-li-lead">${lead}</div>
            <div class="kd-li-main"><strong class="kd-li-nom">${_crmEsc(crmActLibelleLot(lot))}</strong><div class="kd-li-sub">${_crmEsc(apercu)}</div></div>
            <div class="kd-li-side">${quand(_crmActJour(lot.jour))}<span class="kd-lot-chevron" aria-hidden="true"></span></div>
          </summary>
          <div class="kd-lot-corps">${lot.items.map(it => ligne({ ouvrir: choisir(it), cls: "kd-li-enfant " + on(it),
            titre: it.company ? nomHtml(it) : `<strong>${_crmEsc(detailDe(it) || t.un)}</strong>`,
            sub: it.company ? _crmEsc(detailDe(it)) : "" })).join("")}</div>
        </details>`;
    }).join("");
    tri = lots.length ? _kdTriBarre("tdb-realisees", TRI, true) : "";
  }
  return { lignes, tri, visibles };
  };
  let { lignes, tri, visibles } = construire();
  // Élément choisi : celui cliqué s'il est encore dans la liste, sinon le premier.
  let choisi = visibles.find(it => it.id === sel) || null;
  if (!choisi && visibles.length && !_tdbMobile()) {
    sel = window._tdbSel = visibles[0].id;
    ({ lignes, tri, visibles } = construire());
    choisi = visibles[0];
  }

  // ── Colonne 1 : catégories ──
  const n = k => L[k].length;
  const catHtml = k => { const C = TDB_CATS[k];
    return `<button type="button" class="kd-cat kd-cat-${k}${C.retrait ? " kd-cat-retrait" : ""}${k === cat ? " on" : ""}" aria-pressed="${k === cat}" title="${_crmEsc(C.sous)}" onclick="tdbCategorie('${k}')">
        <span class="kd-carte-point" aria-hidden="true"></span>
        <span class="kd-cat-txt"><span class="kd-cat-nom">${C.label}</span></span>
        <span class="kd-carte-n">${n(k)}</span>
      </button>`; };

  const minis = "";

  // Conserver les défilements internes au rafraîchissement.
  const garde = {};
  if (root.querySelectorAll) root.querySelectorAll(".kd-tdb-liste, .kd-tdb-fiche, .kd-tri").forEach(el => { garde[el.id || el.className] = [el.scrollTop, el.scrollLeft]; });
  const ficheAvant = window._tdbFicheAffichee;
  window._tdbFicheAffichee = choisi ? choisi.id : null;

  root.innerHTML = `
    <div class="kd-tdb-tete">
      ${crmPeriodeHtml("tdb", now)}
    </div>
    <div class="kd-tdb kd-tdb3${choisi && _tdbMobile() ? " kd-fiche-ouverte" : ""}">
      <nav class="kd-tdb-cats" aria-label="Catégories">
        <div class="kd-cat-groupe">✅ Actions</div>
        ${["afaire", "prochains", "realisees"].map(catHtml).join("")}
        <div class="kd-cat-sep" role="separator"></div>
        <div class="kd-cat-groupe">📨 Candidatures</div>
        ${["envoyees", "attente", "reponse", "entretien", "closes"].map(catHtml).join("")}
      </nav>
      <section class="kd-tdb-col2 kd-cat-${cat}" aria-label="${_crmEsc(K.titre)}">
        <h2 class="kd-tdb-col2-tete"><span class="kd-carte-point" aria-hidden="true"></span>${K.titre}<span class="kd-carte-n">${n(cat)}</span></h2>
        <input id="kd-tdb-q" class="crm-search kd-col2-q" type="search" autocomplete="off" aria-label="Rechercher dans ${_crmEsc(K.titre)}"
               placeholder="🔎 Rechercher…" value="${_crmEsc(window._tdbQuery || "")}" oninput="tdbRecherche(this.value)">
        ${tri}
        <div class="kd-tdb-liste" id="kd-tdb-liste">${lignes || aucune}${L[cat].filter(trouve).length > MAX && cat !== "realisees" ? `<button class="btn btn-secondary" onclick="crmTdbAfficherPlus()">Afficher plus (${L[cat].filter(trouve).length - MAX})</button>` : ""}</div>
      </section>
      <section class="kd-tdb-fiche" id="kd-tdb-fiche" aria-label="Détail">${_tdbFiche(choisi)}</section>
    </div>`;

  if (window._tdbCarte && choisi && !window._tdbEvt) _tdbRemplirCarte();
  const tete = document.querySelector ? document.querySelector("#main-content .crm-head-actions") : null;
  if (tete) tete.innerHTML = minis; else root.insertAdjacentHTML && root.insertAdjacentHTML("afterbegin", minis);
  if (root.querySelectorAll) {
    root.querySelectorAll(".kd-tdb-liste, .kd-tdb-fiche, .kd-tri").forEach(el => {
      if (el.id === "kd-tdb-fiche" && ficheAvant !== window._tdbFicheAffichee) return;   // nouvelle fiche : en haut
      if (el.id === "kd-tdb-fiche" && window._tdbEvt) return;
      const g = garde[el.id || el.className]; if (g) { el.scrollTop = g[0]; el.scrollLeft = g[1]; } });
  }
}

// 1.49 : recherche de la colonne 2 (le champ garde le focus après le rendu).
function tdbRecherche(v) {
  window._tdbQuery = v || ""; window._tdbSel = null; window._tdbEvt = null;
  (window._simpleEcran === "entreprises" ? _simpleRenderEntreprises : _simpleRenderAujourdhui)();
  const c = document.getElementById(window._simpleEcran === "entreprises" ? "kd-ent-q" : "kd-tdb-q");
  if (c && c.focus) { c.focus(); try { c.setSelectionRange(c.value.length, c.value.length); } catch (_) {} }
  _crmNavSync();
}

// Ancien sélecteur d'onglet (1.31-1.33) : conservé pour les liens existants.
function homeSetOnglet() { _simpleRenderAujourdhui(); }

// ── Activité datée du tableau de bord (1.33, périodes 1.34) ──
// Réponses d'employeurs et actions réalisées regroupées par jour et par type.
// Logique pure (crmActiviteRecente) séparée du rendu pour être testée.
// 1.50 : liste du sélecteur de période (un bouton, une liste) ; « avanthier » reste lisible (anciens liens).
const CRM_PERIODES = [["aujourdhui", "Aujourd'hui"], ["hier", "Hier"],
  ["jour2", ""], ["jour3", ""], ["jour4", ""], ["jour5", ""], ["jour6", ""],
  ["7j", "7 derniers jours"], ["30j", "30 derniers jours"],
  ["semaine", "Cette semaine"], ["semainederniere", "Semaine dernière"], ["mois", "Ce mois-ci"],
  ["moisdernier", "Mois dernier"], ["annee", "Cette année"], ["tout", "Tout"], ["plage", "Personnalisée"]];
const CRM_PERIODES_GROUPE2 = "semaine";   // séparateur avant « Cette semaine »
const CRM_PERIODES_ANCIENNES = { avanthier: "Avant-hier" };
function crmPeriodeJourDecalage(periode) {
  if (periode === "aujourdhui") return 0;
  if (periode === "hier") return 1;
  if (periode === "avanthier") return 2;
  return /^jour[2-6]$/.test(periode) ? Number(periode.slice(4)) : null;
}
function crmPeriodeJourNom(periode, now = new Date()) {
  const recul = crmPeriodeJourDecalage(periode);
  if (recul === null) return null;
  const date = new Date(now); date.setDate(date.getDate() - recul);
  const nom = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."][date.getDay()];
  return recul === 0 ? "Aujourd'hui · " + nom : recul === 1 ? "Hier · " + nom : nom.charAt(0).toUpperCase() + nom.slice(1);
}
window._actPeriode = "semaine";      // défaut : lundi de la semaine en cours → aujourd'hui inclus
window._actPlage = null;             // période choisie : { debut: "AAAA-MM-JJ", fin: "AAAA-MM-JJ" } (bornes incluses)
window._actOuverts = new Set();      // lots dépliés, conservés au rafraîchissement
window._actChargement = false;
const CRM_ACT_AGE_MIN = 60000;       // pas de rechargement si les données ont moins d'une minute
const CRM_ACT_PERIODE_MS = 5 * 60000; // rafraîchissement périodique : 5 minutes

const CRM_ACT_TYPES = {
  candidature: { emoji: "📨", un: "Candidature envoyée", plusieurs: "candidatures envoyées" },
  relance:     { emoji: "🔁", un: "Relance faite",       plusieurs: "relances faites" },
  action:      { emoji: "✓",  un: "Action terminée",     plusieurs: "actions terminées" },
  email:       { emoji: "✉️", un: "E-mail envoyé",       plusieurs: "e-mails envoyés" },
  appel:       { emoji: "📞", un: "Appel passé",         plusieurs: "appels passés" },
  rdv:         { emoji: "🤝", un: "Rendez-vous",         plusieurs: "rendez-vous" },
  visite:      { emoji: "🚪", un: "Visite",              plusieurs: "visites" },
  salon:       { emoji: "🎪", un: "Salon",               plusieurs: "salons" },
  echange:     { emoji: "•",  un: "Échange",             plusieurs: "échanges" },
};
const CRM_ACT_REPONSE_MAIL = ["convocation", "reponse_positive", "refus"];

// « AAAA-MM-JJ » → date locale à minuit (null si invalide).
function _crmJourIso(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 ? d : null;
}
function _crmIsoJour(d) { return _crmCleJour(d); }

// Plage choisie, remise dans l'ordre ; null si une des deux dates manque.
function _crmActPlage(plage) {
  const a = plage && _crmJourIso(plage.debut), b = plage && _crmJourIso(plage.fin);
  if (!a || !b) return null;
  return a <= b ? { debut: a, fin: b } : { debut: b, fin: a };
}

// Bornes de la période : [debut, fin[ en jours calendaires locaux.
function _crmActBornes(periode, now, plage = null) {
  const auj = new Date(now); auj.setHours(0, 0, 0, 0);
  const jour = n => { const d = new Date(auj); d.setDate(d.getDate() + n); return d; };
  const recul = crmPeriodeJourDecalage(periode);
  if (recul !== null) return { debut: jour(-recul), fin: jour(1 - recul) };
  const lundi = jour(-((auj.getDay() + 6) % 7));
  const y = auj.getFullYear(), m = auj.getMonth();
  switch (periode) {
    case "aujourdhui":      return { debut: auj, fin: jour(1) };
    case "hier":            return { debut: jour(-1), fin: auj };
    case "avanthier":       return { debut: jour(-2), fin: jour(-1) };
    case "7j":              return { debut: jour(-6), fin: jour(1) };
    case "30j":             return { debut: jour(-29), fin: jour(1) };
    case "semainederniere": { const d = new Date(lundi); d.setDate(d.getDate() - 7); return { debut: d, fin: lundi }; }
    case "mois":            return { debut: new Date(y, m, 1), fin: jour(1) };
    case "moisdernier":     return { debut: new Date(y, m - 1, 1), fin: new Date(y, m, 1) };
    case "annee":           return { debut: new Date(y, 0, 1), fin: jour(1) };
    case "tout":            return { debut: new Date(2000, 0, 1), fin: jour(1) };   // 1.49 : depuis le début
    case "plage": {
      const p = _crmActPlage(plage);
      if (p) { const f = new Date(p.fin); f.setDate(f.getDate() + 1); return { debut: p.debut, fin: f }; }
    }
  }
  return { debut: lundi, fin: jour(1) };   // Cette semaine : lundi → aujourd'hui inclus
}

function _crmActPeriode(p, plage = null) {
  if (p === "plage") return _crmActPlage(plage) ? "plage" : "semaine";
  return CRM_PERIODES.some(([k]) => k === p) || CRM_PERIODES_ANCIENNES[p] ? p : "semaine";
}

// ── 1.50 : sélecteur de période ───────────────────────────────
function _crmJourPlus(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
// Plage « bornes incluses » à partir de bornes [debut, fin[.
function _crmPlageDe(debut, fin) { return { debut: _crmIsoJour(debut), fin: _crmIsoJour(_crmJourPlus(fin, -1)) }; }
// Si une plage correspond exactement à une période nommée, on reprend son nom (« Semaine dernière »…).
function _crmPeriodeNommee(plage, now) {
  const p = _crmActPlage(plage);
  if (!p) return { periode: "semaine", plage: null };
  const f = _crmJourPlus(p.fin, 1);
  const k = CRM_PERIODES.map(([x]) => x).filter(x => x !== "plage" && x !== "tout")
    .find(x => { const B = _crmActBornes(x, now); return B.debut.getTime() === p.debut.getTime() && B.fin.getTime() === f.getTime(); });
  return k ? { periode: k, plage: null } : { periode: "plage", plage: { debut: _crmIsoJour(p.debut), fin: _crmIsoJour(p.fin) } };
}
function _crmEstMoisEntier(debut, fin) { return debut.getDate() === 1 && fin.getDate() === 1 && (fin.getFullYear() * 12 + fin.getMonth()) - (debut.getFullYear() * 12 + debut.getMonth()) === 1; }
function _crmEstAnEntier(debut, fin) { return debut.getMonth() === 0 && debut.getDate() === 1 && fin.getMonth() === 0 && fin.getDate() === 1 && fin.getFullYear() - debut.getFullYear() === 1; }

// Flèches ‹ › : période précédente / suivante de même nature ; null si impossible (Tout, ou dans le futur).
function crmPeriodeDecaler(periode, plage, now, sens) {
  periode = _crmActPeriode(periode, plage);
  if (periode === "tout") return null;
  const { debut, fin } = _crmActBornes(periode, now, plage);
  const demain = _crmJourPlus(new Date(new Date(now).setHours(0, 0, 0, 0)), 1);
  let d, f;
  if (periode === "mois" || periode === "moisdernier" || _crmEstMoisEntier(debut, fin)) {
    d = new Date(debut.getFullYear(), debut.getMonth() + sens, 1); f = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  } else if (periode === "annee" || _crmEstAnEntier(debut, fin)) {
    d = new Date(debut.getFullYear() + sens, 0, 1); f = new Date(d.getFullYear() + 1, 0, 1);
  } else if (periode === "semaine" || periode === "semainederniere") {
    d = _crmJourPlus(debut, 7 * sens); f = _crmJourPlus(d, 7);
  } else {
    const n = Math.round((fin - debut) / 86400000);
    d = _crmJourPlus(debut, n * sens); f = _crmJourPlus(fin, n * sens);
  }
  if (d >= demain) return null;
  if (f > demain) f = demain;
  return _crmPeriodeNommee(_crmPlageDe(d, f), now);
}

// Période de comparaison du Bilan : même durée, juste avant (Cette année → même dates l'an dernier).
function crmPeriodePrecedente(periode, plage, now) {
  periode = _crmActPeriode(periode, plage);
  if (periode === "tout") return null;
  const { debut, fin } = _crmActBornes(periode, now, plage);
  const moisNom = d => d.toLocaleDateString("fr-FR", { month: "long" });
  let d, f, libelle = "la période précédente";
  if (periode === "annee") {
    d = new Date(debut.getFullYear() - 1, 0, 1); f = new Date(fin); f.setFullYear(f.getFullYear() - 1);
    libelle = (debut.getFullYear() - 1) + " à date";
  } else if (periode === "mois") {
    d = new Date(debut.getFullYear(), debut.getMonth() - 1, 1);
    f = new Date(d.getFullYear(), d.getMonth(), Math.min(fin.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() + 1));
    if (fin.getDate() === 1) f = new Date(debut);
    libelle = moisNom(d) + " à date";
  } else if (periode === "semaine") {
    d = _crmJourPlus(debut, -7); f = _crmJourPlus(fin, -7); libelle = "la semaine dernière à date";
  } else if (periode === "moisdernier" || _crmEstMoisEntier(debut, fin)) {
    d = new Date(debut.getFullYear(), debut.getMonth() - 1, 1); f = new Date(debut); libelle = moisNom(d);
  } else if (_crmEstAnEntier(debut, fin)) {
    d = new Date(debut.getFullYear() - 1, 0, 1); f = new Date(debut); libelle = String(d.getFullYear());
  } else {
    const n = Math.round((fin - debut) / 86400000);
    d = _crmJourPlus(debut, -n); f = new Date(debut);
    if (periode === "aujourdhui") libelle = "hier";
    else if (periode === "hier") libelle = "avant-hier";
    else if (periode === "semainederniere") libelle = "la semaine d'avant";
  }
  if (!(f > d)) return null;
  return { plage: _crmPlageDe(d, f), libelle };
}

function crmPeriodeNom(periode, plage, now = new Date()) {
  const jour = crmPeriodeJourNom(periode, now);
  if (jour) return jour;
  const e = CRM_PERIODES.find(([k]) => k === periode);
  if (periode === "plage") {
    const p = _crmActPlage(plage);
    if (!p) return "Période choisie";
    const f = _crmJourPlus(p.fin, 1);
    if (_crmEstAnEntier(p.debut, f)) return "Année " + p.debut.getFullYear();
    if (_crmEstMoisEntier(p.debut, f)) { const t = p.debut.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }); return t.charAt(0).toUpperCase() + t.slice(1); }
    if (p.debut.getTime() === p.fin.getTime()) { const t = p.debut.toLocaleDateString("fr-FR", { weekday: "long" }); return t.charAt(0).toUpperCase() + t.slice(1); }
    return "Période choisie";
  }
  return e ? e[1] : (CRM_PERIODES_ANCIENNES[periode] || "Cette semaine");
}
function crmPeriodeDates(periode, plage, now) {
  if (periode === "tout") return "tout l'historique";
  const { debut, fin } = _crmActBornes(periode, now, plage);
  return crmPlageLibelle(_crmPlageDe(debut, fin), now);
}

// Chaque page garde sa période indépendamment.
window._bilanPeriode = "semaine";
window._bilanPlage = null;
window._entPeriode = "tout";
window._entPlage = null;
window._perMenu = "";
function _perEtat(cible) {
  if (cible === "ent") return { periode: window._entPeriode, plage: window._entPlage };
  if (cible === "bilan") return { periode: window._bilanPeriode, plage: window._bilanPlage };
  return { periode: window._actPeriode, plage: window._actPlage };
}
function _perPoser(cible, periode, plage) {
  if (cible === "ent") { window._entPeriode = periode; window._entPlage = plage; }
  else if (cible === "bilan") { window._bilanPeriode = periode; window._bilanPlage = plage; }
  else { window._actPeriode = periode; window._actPlage = plage; }
  window._perMenu = "";
  _simpleRedessiner();
  if (typeof _crmNavSync === "function") _crmNavSync();
}
function perOuvrir(cible) {
  window._perMenu = window._perMenu === cible ? "" : cible;
  _simpleRedessiner();
  const actif = typeof document !== "undefined" && document.querySelector && document.querySelector(".kd-per-menu .on");
  if (actif && actif.scrollIntoView) actif.scrollIntoView({ block: "nearest" });
}
function perFermer() { if (!window._perMenu) return; window._perMenu = ""; _simpleRedessiner(); }
function perChoisir(cible, k) { if (k === "plage") return; _perPoser(cible, _crmActPeriode(k), null); }
function perPas(cible, sens) {
  const E = _perEtat(cible), r = crmPeriodeDecaler(E.periode, E.plage, new Date(), sens);
  if (r) _perPoser(cible, r.periode, r.plage);
}
function perPlage(cible) {
  const deb = document.getElementById("kd-plage-debut"), fin = document.getElementById("kd-plage-fin");
  const p = _crmActPlage({ debut: deb && deb.value, fin: fin && fin.value });
  if (!p) { const vide = deb && !deb.value ? deb : fin; if (vide) { vide.setAttribute("aria-invalid", "true"); vide.focus(); } return; }
  const r = _crmPeriodeNommee({ debut: _crmIsoJour(p.debut), fin: _crmIsoJour(p.fin) }, new Date());
  _perPoser(cible, r.periode, r.plage);
}

// Bouton « 📅 Cette année · 1 janv. – 10 déc. ▾ » + flèches ‹ › + liste (cible : "tdb" ou "ent").
function crmPeriodeHtml(cible, now = new Date()) {
  const E = _perEtat(cible), periode = _crmActPeriode(E.periode, E.plage), plage = E.plage;
  const avant = crmPeriodeDecaler(periode, plage, now, -1), apres = crmPeriodeDecaler(periode, plage, now, 1);
  const ouvert = window._perMenu === cible;
  const esc = _crmEsc;
  let menu = "";
  if (ouvert) {
    const { debut, fin } = _crmActBornes(periode, now, plage);
    const items = CRM_PERIODES.filter(([k]) => k !== "plage").map(([k, lab]) => `${k === CRM_PERIODES_GROUPE2 || k === "7j" ? `<hr class="kd-per-sep">` : ""}
      <button type="button" class="kd-per-it${k === periode ? " on" : ""}" role="menuitemradio" aria-checked="${k === periode}" data-periode="${k}" onclick="perChoisir('${cible}','${k}')">
        <span class="kd-per-ck" aria-hidden="true">${k === periode ? "✓" : ""}</span><span>${esc(crmPeriodeJourNom(k, now) || lab)}</span><span class="kd-per-dt">${esc(crmPeriodeDates(k, null, now))}</span></button>`).join("");
    menu = `<div class="kd-per-fond" onclick="perFermer()"></div>
      <div class="kd-per-menu" role="menu" aria-label="Période" onkeydown="if(event.key==='Escape')perFermer()">
        ${items}
        <hr class="kd-per-sep">
        <div class="kd-per-perso" onkeydown="if(event.key==='Enter')perPlage('${cible}')">
          <span class="kd-per-perso-t${periode === "plage" ? " on" : ""}">${periode === "plage" ? "✓ " : ""}Personnalisée</span>
          <div class="kd-per-perso-l">
            <input type="date" id="kd-plage-debut" aria-label="Du" value="${_crmIsoJour(debut.getFullYear() < 2001 ? _crmJourPlus(fin, -30) : debut)}" max="${_crmIsoJour(now)}">
            <span aria-hidden="true">→</span>
            <input type="date" id="kd-plage-fin" aria-label="Au" value="${_crmIsoJour(_crmJourPlus(fin, -1))}" max="${_crmIsoJour(now)}">
            <button type="button" class="kd-per-ok" onclick="perPlage('${cible}')">OK</button>
          </div>
        </div>
      </div>`;
  }
  return `<div class="kd-per" id="kd-per">
      <button type="button" class="kd-per-fl" onclick="perPas('${cible}',-1)"${avant ? "" : " disabled"} title="Période précédente" aria-label="Période précédente">‹</button>
      <button type="button" class="kd-per-btn" aria-haspopup="menu" aria-expanded="${ouvert}" onclick="perOuvrir('${cible}')">
        <span aria-hidden="true">📅</span><b>${esc(crmPeriodeNom(periode, plage, now))}</b><span class="kd-per-dates">${esc(crmPeriodeDates(periode, plage, now))}</span><i aria-hidden="true">▾</i></button>
      <button type="button" class="kd-per-fl" onclick="perPas('${cible}',1)"${apres ? "" : " disabled"} title="Période suivante" aria-label="Période suivante">›</button>
      ${menu}
    </div>`;
}

// Libellé court d'une plage : « 1 – 5 déc. », « 28 nov. – 3 déc. », année si besoin.
function crmPlageLibelle(plage, now = new Date()) {
  const p = _crmActPlage(plage);
  if (!p) return "Choisir date";
  const memeAn = p.debut.getFullYear() === p.fin.getFullYear() && p.fin.getFullYear() === now.getFullYear();
  const f = (d, o) => d.toLocaleDateString("fr-FR", o);
  const mo = { day: "numeric", month: "short" }, an = { day: "numeric", month: "short", year: "numeric" };
  if (p.debut.getTime() === p.fin.getTime()) return f(p.fin, memeAn ? mo : an);
  if (memeAn && p.debut.getMonth() === p.fin.getMonth()) return p.debut.getDate() + " – " + f(p.fin, mo);
  return f(p.debut, memeAn ? mo : an) + " – " + f(p.fin, memeAn ? mo : an);
}

// Date de réalisation : une tâche terminée compte le jour où elle a été cochée.
function _crmActDate(it) {
  if (it.src === "task" && it.raw && it.raw.updated_at) return _crmDate(it.raw.updated_at) || it.date;
  return it.date;
}

function _crmActEstReponse(it) {
  if (!it || it.statut === "cancelled" || it.bucket !== "done") return false;
  if (it.src === "job-email") return CRM_ACT_REPONSE_MAIL.includes(it.raw && it.raw.category);
  return (it.canal === "email_recu" || it.canal === "appel_entrant") && it.src !== "legacy-journal";
}

function _crmActType(it) {
  if (it.canal === "candidature") return "candidature";
  if (it.src === "task") {
    return (it.raw && it.raw.task_type === "relance") || /^\s*relanc/i.test(it.titre || "") ? "relance" : "action";
  }
  return { email_envoye: "email", appel_sortant: "appel", entretien: "rdv",
           visite_terrain: "visite", salon: "salon" }[it.canal] || "echange";
}

function _crmActEstAction(it) {
  if (!it || it.bucket !== "done" || it.src === "job-email" || _crmActEstReponse(it)) return false;
  return !["cancelled", "rescheduled"].includes(it.statut);
}

// Candidature du même dossier la plus proche avant la réponse (sinon la plus récente).
function _crmActCandidature(items, it) {
  if (!it.dossier || it.dossier === CRM_SANS_DOSSIER) return null;
  const cands = items.filter(c => c.src === "appt" && c.canal === "candidature" && c.dossier === it.dossier && c.date)
    .sort((a, b) => b.date - a.date);
  return cands.find(c => c.date <= it.date) || cands[0] || null;
}

function _crmActIssue(it, cand) {
  const cat = it.src === "job-email" && it.raw ? it.raw.category : "";
  if (cat === "refus" || it.resultat === "negatif") return "refus";
  if (cat === "convocation") return "entretien";
  if (cat === "reponse_positive" || it.resultat === "positif") return "reponse";
  if (cand && ["refus", "entretien", "embauche"].includes(cand.candStatut)) return cand.candStatut;
  return "reponse";
}

function _crmActResume(it) {
  const brut = (it.src !== "job-email" && it.raw && it.raw.notes) || "";
  const texte = brut || _crmTitreCourt(String(it.titre || ""), it.company);
  // La date est déjà dans la colonne « Reçue le » : un préfixe « 08/12/2026 17 h 04 — » est retiré.
  return _crmResume(texte.replace(/^\s*\d{1,2}\/\d{1,2}(?:\/\d{2,4})?(?:\s*(?:à\s*)?\d{1,2}\s*h\s*\d{0,2})?\s*[—–:-]\s*/i, ""), 120);
}

function _crmCleJour(d) {
  const p = n => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

const CRM_ISSUES_HUMAINES = ["positive", "refus", "redirection"];
// Classement automatique d'une ancienne règle ou de l'import Excel : jamais une réponse (1.43).
const CRM_CLASSE_AUTO = /class[ée]e?s? sans r[ée]ponse/i;
// Résumé de la réponse tiré des notes d'une candidature (sans les étiquettes d'import).
function _crmResumeReponse(cand) {
  const lignes = String((cand.raw && cand.raw.notes) || "").split(/\n+/)
    .map(l => l.replace(/\[(src|gmail|ft)[^\]]*\]/gi, "").replace(/\s+/g, " ").trim()).filter(l => l && !/^via\s*:/i.test(l));
  const rep = lignes.filter(l => /r[ée]ponse|refus|non retenue|cl[ôo]tur|formulaire|demand|redirig|postuler/i.test(l)).pop();
  const t = (rep || lignes.pop() || "").replace(/^.*?(r[ée]ponse\s*:)/i, "$1");
  return _crmResume(t || (_crmIssues()[cand.issue] || {}).label || "", 120);
}

// items : tous les items normalisés ; renvoie réponses, lots d'actions et compteurs.
function crmActiviteRecente(items, periode = "semaine", now = new Date(), plage = null) {
  periode = _crmActPeriode(periode, plage);
  const { debut, fin } = _crmActBornes(periode, now, plage);
  const dans = d => d && d >= debut && d < fin;

  // 1.43 : « Réponses reçues » = une ligne par candidature à laquelle une personne a répondu (Positive, Refus explicite,
  // Redirection), sur la même période que le Bilan (date d'envoi) : même total que les vraies réponses du Bilan.
  // Le message de réponse (e-mail, appel reçu) du dossier, s'il existe, donne la date, le résumé et la suite.
  // Un classement automatique (« Classé sans réponse après 31 jours ») n'est ni une réponse ni un refus : c'est Ghosté.
  const reel = it => it.dossier && it.dossier !== CRM_SANS_DOSSIER;
  const evts = items.filter(it => _crmActEstReponse(it) && it.date && !CRM_CLASSE_AUTO.test((it.raw && it.raw.notes) || ""));
  const reponses = items
    .filter(c => c.src === "appt" && c.canal === "candidature" && !c._copie && CRM_ISSUES_HUMAINES.includes(c.issue) && dans(c.date))
    .map(cand => {
      const j0 = new Date(cand.date); j0.setHours(0, 0, 0, 0);
      const msgs = reel(cand) ? _crmVoisinsCandidature(cand, evts.filter(e => e.dossier === cand.dossier).concat(items.filter(c => c.dossier === cand.dossier && c.src === "appt" && c.canal === "candidature")))
        .filter(e => e.canal !== "candidature" && e.date >= j0).sort((x, y) => y.date - x.date) : [];
      const ev = msgs.find(e => e.src !== "job-email") || msgs[0] || null;
      const it = ev || cand;
      const issueAt = cand.raw && cand.raw.cand_issue_at ? _crmDate(cand.raw.cand_issue_at) : null;
      const entretien = ["entretien", "embauche"].includes(cand.candStatut) || /entretien/.test(cand.issueRegle || "")
        || msgs.some(e => e.raw && e.raw.category === "convocation");
      const issue = cand.issue === "refus" ? "refus" : cand.issue === "positive" && entretien ? "entretien" : "reponse";
      const suite = ev && ev.raw && ev.raw.next_step ? _crmResume(ev.raw.next_step, 90) : "";
      return { it, date: ev ? ev.date : (issueAt || cand.date), cand, issue, resume: ev ? _crmActResume(ev) : _crmResumeReponse(cand), suite };
    })
    .sort((x, y) => y.date - x.date);

  const parCle = new Map();
  items.forEach(it => {
    if (!_crmActEstAction(it)) return;
    const d = _crmActDate(it);
    if (!dans(d)) return;
    const type = _crmActType(it), cle = _crmCleJour(d) + "|" + type;
    if (!parCle.has(cle)) {
      const jour = new Date(d); jour.setHours(0, 0, 0, 0);
      parCle.set(cle, { cle, jour, type, items: [] });
    }
    parCle.get(cle).items.push(it);
  });
  const lots = Array.from(parCle.values());
  lots.forEach(l => l.items.sort((a, b) => _crmActDate(b) - _crmActDate(a)));
  lots.sort((a, b) => (b.jour - a.jour) || (b.items.length - a.items.length) || a.type.localeCompare(b.type));

  const nbActions = lots.reduce((n, l) => n + l.items.length, 0);
  // 1.45 : « Candidatures envoyées » = candidatures envoyées pendant la période (une ligne chacune, sans les copies d'import).
  const candidatures = lots.filter(l => l.type === "candidature")
    .reduce((t, l) => t.concat(l.items.filter(it => !it._copie)), [])
    .sort((a, b) => _crmActDate(b) - _crmActDate(a));
  // Entretiens dont la date tombe dans la période (passés ou prévus), hors annulés et reportés.
  const entretiens = items.filter(it => it.src === "appt" && it.canal === "entretien" && it.date
    && !["cancelled", "rescheduled"].includes(it.statut) && dans(it.date));
  return {
    periode, debut, fin, reponses, lots, candidatures, entretiens,
    compteurs: { reponses: reponses.length, actions: nbActions, candidatures: candidatures.length, entretiens: entretiens.length },
  };
}

function crmActLibelleLot(lot) {
  const t = CRM_ACT_TYPES[lot.type] || CRM_ACT_TYPES.echange;
  return lot.items.length > 1 ? lot.items.length + " " + t.plusieurs : t.un;
}

// Détail d'une action : son objet, sauf pour une relance (« Relancer » redirait « Relance faite »).
function _crmActDetail(it) {
  return _crmActType(it) === "relance" ? "" : _simpleTitreAccueil(it);
}

function _crmActJour(d) {
  return d ? d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }) : "—";
}

// Clic sur une ligne : fiche entreprise avec l'événement mis en évidence, sinon l'événement lui-même.
function crmVoirActivite(itemId) {
  const S = window._crm;
  const it = S && (S.itemById.get(itemId) || S.items.find(i => i.id === itemId));
  if (!it) return;
  // 1.44 : un élément rattaché à une offre s'ouvre dans l'historique de cette offre.
  if (it.candId && crmOuvrirCandidature(it.candId, it.id)) return;
  if (it.dossier && it.dossier !== CRM_SANS_DOSSIER && S.dossierByKey.get(it.dossier)) { crmOpenDossier(it.dossier, it.id); return; }
  if (it.src === "appt") { crmEchangeForm(null, it.id); return; }
  if (it.src === "task") { crmActionForm(null, it.id); return; }
  navigate("aujourdhui?cat=realisees&periode=tout");
}

// Compatibilité (anciens appels) : choisir une période du tableau de bord.
function homeSetPeriode(p) { perChoisir(window._simpleEcran === "bilan" ? "bilan" : "tdb", p); }

function crmActToggle(el) {
  const cle = el && el.getAttribute("data-lot");
  if (!cle) return;
  if (el.open) window._actOuverts.add(cle); else window._actOuverts.delete(cle);
}

// Recharge les données si elles datent (ouverture, retour sur l'onglet, minuteur).
// Jamais pendant une saisie : formulaire ou fiche ouverts, on attend le prochain passage.
async function _simpleActRafraichir(ageMin = CRM_ACT_AGE_MIN) {
  const S = window._crm;
  if (!S || !window._crmUser || !["aujourdhui", "bilan"].includes(window._simpleEcran) || window._actChargement) return;
  if (!document.getElementById("simple-root") || document.hidden) return;
  if (document.querySelector("#modal-overlay.show, #crm-panel.open, .kd-per-menu")) return;
  if (S.loadedAt && Date.now() - S.loadedAt.getTime() < ageMin) return;
  window._actChargement = true;
  try {
    await crmLoad(window._crmUser, true);
    if (["aujourdhui", "bilan"].includes(window._simpleEcran)) _simpleRedessiner();
  } catch (_) { /* silencieux : la page garde les données déjà affichées */ }
  finally { window._actChargement = false; }
}

function _simpleActSurveiller() {
  if (window._actSurveille) return;
  window._actSurveille = true;
  document.addEventListener("visibilitychange", () => { if (!document.hidden) _simpleActRafraichir(); });
  setInterval(() => _simpleActRafraichir(CRM_ACT_PERIODE_MS - 5000), CRM_ACT_PERIODE_MS);
  // Passage bureau ↔ mobile : la fiche passe en plein écran ou revient en colonne.
  try {
    const mq = window.matchMedia(TDB_MOBILE);
    const relancer = () => { if (window._simpleEcran === "aujourdhui") _simpleRedessiner(); };
    if (mq.addEventListener) mq.addEventListener("change", relancer); else if (mq.addListener) mq.addListener(relancer);
  } catch (_) {}
}

// L'adresse suit les filtres (retour navigateur, rechargement) ; sans effet hors navigateur.
function _crmNavSync() { if (typeof navSynchroniser === "function") navSynchroniser(); }

// ── Tri des listes (1.38) ─────────────────────────────────────
// Une barre d'en-têtes au-dessus de chaque liste : un clic trie par cette colonne
// (▲ croissant, ▼ décroissant), un second clic inverse le sens.
// Colonnes : { k, label, type: "texte" | "date" | "nombre", val: ligne => valeur, cote: "side" }.
// Choix mémorisé par appareil (localStorage kd-tris, try/catch) ; aucun choix = ordre habituel.
window._kdTris = null;
function _kdTrisLire() {
  if (window._kdTris) return window._kdTris;
  let t = {};
  try { t = JSON.parse(localStorage.getItem("kd-tris") || "{}") || {}; } catch (_) { t = {}; }
  window._kdTris = t && typeof t === "object" ? t : {};
  return window._kdTris;
}
function _kdTriEtat(liste) { const e = _kdTrisLire()[liste]; return e && e.col ? e : null; }

function kdTrier(liste, col, premier) {
  const tris = _kdTrisLire(), e = tris[liste];
  // Premier clic : sens propre à la colonne (A→Z, plus récent, échéance la plus proche) ; ensuite on inverse.
  const dir = e && e.col === col ? (e.dir === "asc" ? "desc" : "asc") : (premier === "desc" ? "desc" : "asc");
  tris[liste] = { col, dir };
  try { localStorage.setItem("kd-tris", JSON.stringify(tris)); } catch (_) { /* sans stockage : tri gardé pour la session */ }
  _simpleRedessiner();
}

// Comparaison : vides toujours en bas, texte à la française (accents, chiffres dans l'ordre).
function _kdComparer(a, b, type, dir) {
  const vide = v => v === null || v === undefined || v === "" || (v instanceof Date && isNaN(v.getTime()));
  if (vide(a) || vide(b)) return vide(a) === vide(b) ? 0 : (vide(a) ? 1 : -1);
  let r;
  if (type === "date") r = new Date(a).getTime() - new Date(b).getTime();
  else if (type === "nombre") r = Number(a) - Number(b);
  else r = String(a).localeCompare(String(b), "fr", { sensitivity: "base", numeric: true });
  return dir === "desc" ? -r : r;
}

// Trie une copie de la liste selon le choix enregistré (tri stable : l'ordre habituel départage).
function _kdTrier(liste, lignes, colonnes) {
  const e = _kdTriEtat(liste);
  const c = e && colonnes.find(x => x.k === e.col);
  if (!c) return lignes;
  return lignes.map((l, i) => [l, c.val(l), i])
    .sort((x, y) => _kdComparer(x[1], y[1], c.type, e.dir) || x[2] - y[2])
    .map(x => x[0]);
}

// Barre d'en-têtes alignée sur les lignes : colonnes du nom à gauche, date et statut à droite.
function _kdTriBarre(liste, colonnes, avecLead) {
  const e = _kdTriEtat(liste);
  const bouton = c => {
    const on = e && e.col === c.k;
    const sens = on ? (e.dir === "asc" ? "croissant" : "décroissant") : "";
    return `<button type="button" class="kd-tri-btn${on ? " on" : ""}" data-tri="${_crmEsc(c.k)}"
        aria-label="Trier par ${_crmEsc(c.label)}${on ? " (tri " + sens + ", cliquer pour inverser)" : ""}"
        ${on ? `aria-sort="${e.dir === "asc" ? "ascending" : "descending"}"` : ""}
        onclick="event.stopPropagation();kdTrier('${_crmEsc(liste)}','${_crmEsc(c.k)}','${c.premier || (c.type === "date" || c.type === "nombre" ? "desc" : "asc")}')">${_crmEsc(c.label)}<span class="kd-tri-fl" aria-hidden="true"><i class="${on && e.dir === "asc" ? "on" : ""}">▲</i><i class="${on && e.dir === "desc" ? "on" : ""}">▼</i></span></button>`;
  };
  const gauche = colonnes.filter(c => c.cote !== "side"), droite = colonnes.filter(c => c.cote === "side");
  return `<div class="kd-tri${avecLead ? " kd-tri-lead" : ""}" id="kd-tri-${_crmEsc(liste)}" role="toolbar" aria-label="Trier la liste">
      ${avecLead ? `<span class="kd-tri-vide" aria-hidden="true"></span>` : ""}
      <div class="kd-tri-g">${gauche.map(bouton).join("")}</div>
      <div class="kd-tri-d">${droite.map(bouton).join("")}</div>
    </div>`;
}

// Valeurs de tri partagées.
function _kdLibelleStatut(st) { const m = _simpleStatuts()[st]; return m ? m.label : ""; }
function _kdLibelleIssue(it) { const m = it && it.issue && _crmIssues()[it.issue]; return m ? m.label : ""; }
function _kdPosteTri(p) { return p && p !== "—" ? p : ""; }

// Même présentation que le tableau de bord : recherche et filtres en pastilles,
// une carte aérée avec une barre de tri, défilement dans la carte.

// État vide d'une liste : rien d'enregistré, ou rien qui corresponde aux filtres (avec de quoi les retirer).

// Conserver les défilements internes quand la page se redessine.
function _tdbGarderDefilement(root) {
  const garde = {};
  if (root.querySelectorAll) root.querySelectorAll(".kd-carte-corps, .kd-bl, .kd-tri").forEach(el => { garde[el.id || el.className] = [el.scrollTop, el.scrollLeft]; });
  return garde;
}
function _tdbRendreDefilement(root, garde) {
  if (!root.querySelectorAll) return;
  root.querySelectorAll(".kd-carte-corps, .kd-bl, .kd-tri").forEach(el => { const g = garde[el.id || el.className]; if (g) { el.scrollTop = g[0]; el.scrollLeft = g[1]; } });
}

// ── 🏢 Entreprises ────────────────────────────────────────────
async function renderEntreprises(userId) {
  if (await _simpleOuvrir(userId, "entreprises", "🏢 Entreprises", "", "")) {
    _simpleRenderEntreprises();
  }
}

// ── 1.49 : page Entreprises en 3 colonnes (catégories calculées · liste · fiche entreprise) ──
const CRM_ENT_CATS = {
  cours:     { label: "En cours",    sous: "Action prévue ou démarche depuis moins de 30 jours", chip: "En cours" },
  demarcher: { label: "À démarcher", sous: "Jamais contactées",                                  chip: "À démarcher" },
  archive:   { label: "Archivées",   sous: "Plus rien en cours",                                 chip: "Archivée" },
};
const CRM_ENT_JOURS = 30;
// Catégorie d'une entreprise, déduite de son historique (logique pure, testée) — rien à tenir à jour.
function crmEntCategorie(d, now = new Date()) {
  const items = (d.items || []).filter(i => !i._jumelle);
  if (d.status !== "closed" && items.some(i => i.bucket === "todo")) return "cours";
  const faits = items.filter(i => i.bucket !== "todo" && i.date);
  if (!faits.length) return d.status === "closed" ? "archive" : "demarcher";
  const dernier = Math.max(...faits.map(i => i.date.getTime()));
  return d.status !== "closed" && now.getTime() - dernier < CRM_ENT_JOURS * 86400000 ? "cours" : "archive";
}
window._entCat = "cours";
window._entSel = null;   // "d:<clé>"
function entCategorie(k) { if (!CRM_ENT_CATS[k]) return; window._entCat = k; window._entSel = null; window._tdbEvt = null; window._tdbQuery = ""; _simpleRenderEntreprises(); _crmNavSync(); }
function entChoisir(key) {
  const id = "d:" + key;
  if (window._entSel !== id) { window._tdbEvt = null; window._tdbTout = false; window._tdbCarte = false; }
  window._entSel = id; window._tdbMenu = false; _simpleRenderEntreprises();
  _crmNavSync();
}
// Depuis une candidature : sa fiche entreprise, dans la page Entreprises.
function entOuvrir(key) {
  const d = window._crm && window._crm.dossierByKey.get(key);
  if (!d) return;
  window._tdbEvt = null; window._tdbQuery = "";
  navigate("entreprises?cat=" + crmEntCategorie(d) + "&sel=" + encodeURIComponent(key));
}
// Depuis une fiche entreprise : la fiche de l'offre, au tableau de bord (période « Tout »).
function tdbOuvrirCandidature(id) {
  window._tdbEvt = null; window._tdbQuery = "";
  window._tdbPeriodeAvantOffre = { periode: window._actPeriode, plage: window._actPlage };
  navigate("aujourdhui?cat=envoyees&periode=tout&temporaire=1&sel=" + encodeURIComponent(id));
}

function _simpleRenderEntreprises() {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  const now = new Date();
  if (!CRM_ENT_CATS[window._entCat]) window._entCat = "cours";
  const cat = window._entCat;
  const reels = S.dossiers.filter(_crmDossierReel);
  const parCat = { cours: [], demarcher: [], archive: [] };
  // 1.50 : période (défaut Tout) = entreprises où il s'est passé quelque chose ; « À démarcher » n'est pas filtré.
  const P = _crmActPeriode(window._entPeriode, window._entPlage), BP = _crmActBornes(P, now, window._entPlage);
  const actif = d => P === "tout" || d.items.some(i => !i._jumelle && i.date && i.date >= BP.debut && i.date < BP.fin);
  reels.forEach(d => { const c = crmEntCategorie(d, now); if (c === "demarcher" || actif(d)) parCat[c].push(d); });
  const q = _crmNorm(window._tdbQuery || "");
  // La recherche couvre toutes les entreprises, quelle que soit la catégorie.
  const base = q ? reels.filter(d => d.recherche.includes(q)) : parCat[cat];
  const dateDe = d => { const f = d.items.filter(i => i.date && !i._jumelle); return f.length ? new Date(Math.max(...f.map(i => i.date.getTime()))) : null; };
  const nbCand = d => d.items.filter(i => i.src === "appt" && i.canal === "candidature" && !i._jumelle).length;
  const COLS = [
    { k: "entreprise", label: "Entreprise", val: d => d.nom },
    { k: "commune", label: "Commune", val: d => d.city || "" },
    { k: "dernier", label: "Dernière démarche", type: "date", cote: "side", val: d => dateDe(d) },
  ];
  const ordre = base.slice().sort((a, b) => (dateDe(b) || 0) - (dateDe(a) || 0));
  const liste = base.length ? _kdTrier("entreprises", ordre, COLS).slice(0, 400) : [];
  let sel = window._entSel && liste.some(d => "d:" + d.key === window._entSel) ? window._entSel : null;
  if (!sel && liste.length && !_tdbMobile()) sel = window._entSel = "d:" + liste[0].key;
  const lignes = liste.map(d => { const n = nbCand(d), der = dateDe(d);
    return _tdbLi({ ouvrir: `entChoisir('${_crmEsc(d.key)}')`, cls: "d:" + d.key === sel ? "kd-li-on" : "",
      titre: _crmIdentite(d.companyId, d.nom),
      sub: _tdbSub([_crmEsc(d.city), n ? _crmPl(n, "candidature", "candidatures") : "", q ? CRM_ENT_CATS[crmEntCategorie(d, now)].label : ""]),
      side: der ? `<span class="kd-li-date">${_crmJourCourt(der)}</span>` : "" }); }).join("");
  const catHtml = k => { const C = CRM_ENT_CATS[k];
    return `<button type="button" class="kd-cat kd-cat-ent-${k}${k === cat && !q ? " on" : ""}" aria-pressed="${k === cat}" title="${_crmEsc(C.sous)}" onclick="entCategorie('${k}')">
        <span class="kd-carte-point" aria-hidden="true"></span>
        <span class="kd-cat-txt"><span class="kd-cat-nom">${C.label}</span></span>
        <span class="kd-carte-n">${parCat[k].length}</span></button>`; };
  const titre = q ? "Recherche dans toutes les entreprises" : CRM_ENT_CATS[cat].label;
  const garde = _tdbGarderDefilement(root);
  const ficheAvant = window._tdbFicheAffichee;
  window._tdbFicheAffichee = sel;
  const choisi = sel ? { src: "dossier", id: sel, dossier: sel.slice(2) } : null;
  root.innerHTML = `
    <div class="kd-tdb-tete">${crmPeriodeHtml("ent", now)}<button type="button" class="btn btn-primary" onclick="crmCompanyForm(null)">＋ Entreprise</button></div>
    <div class="kd-tdb kd-tdb3${choisi && _tdbMobile() ? " kd-fiche-ouverte" : ""}">
      <nav class="kd-tdb-cats" aria-label="Catégories d'entreprises">
        <div class="kd-cat-groupe">🏢 Entreprises</div>
        ${Object.keys(CRM_ENT_CATS).map(catHtml).join("")}
      </nav>
      <section class="kd-tdb-col2 kd-cat-ent-${cat}" aria-label="${_crmEsc(titre)}">
        <h2 class="kd-tdb-col2-tete"><span class="kd-carte-point" aria-hidden="true"></span>${_crmEsc(titre)}<span class="kd-carte-n">${base.length}</span></h2>
        <input id="kd-ent-q" class="crm-search kd-col2-q" type="search" autocomplete="off" aria-label="Rechercher une entreprise"
               placeholder="🔎 Nom, commune, historique…" value="${_crmEsc(window._tdbQuery || "")}" oninput="tdbRecherche(this.value)">
        ${liste.length ? _kdTriBarre("entreprises", COLS, true) : ""}
        <div class="kd-tdb-liste" id="kd-ent-liste">${lignes || `<p class="kd-act-aucune">${q ? "Aucune entreprise trouvée." : "Aucune entreprise dans cette catégorie."}</p>`}</div>
      </section>
      <section class="kd-tdb-fiche" id="kd-tdb-fiche" aria-label="Fiche entreprise">${_tdbFiche(choisi)}</section>
    </div>`;
  _tdbRendreDefilement(root, garde);
  const f = document.getElementById("kd-tdb-fiche");
  if (f && ficheAvant !== sel) f.scrollTop = 0;
  if (window._tdbCarte && choisi && !window._tdbEvt) _tdbRemplirCarte();
}

// ── Fiche entreprise : bloc statut de la candidature ─────────
// Change le statut de la candidature d'un dossier.
function crmRelancer(candId) {
  const c = _crmGet(candId);
  if (!c || c.legacy || crmTdbEtape(c) !== "attente") return;
  const existante = window._crm.items.find(i => i.src === "task" && !i.legacy && !i._copie
    && i.bucket === "todo" && (i.candId === c.id || (i.raw && i.raw.appointment_id === _crmRawId(c.id)))
    && (/^relanc/.test(_crmNorm(i.titre)) || (i.raw && i.raw.task_type === "relance")));
  if (existante) {
    showToast("Une relance est déjà prévue : vous pouvez la modifier.");
    crmActionForm(existante.dossier || c.dossier, existante.id);
    return;
  }
  crmActionForm(c.dossier, null, { candidature: c.id, titre: "Relancer la candidature", company: c.company });
}

async function crmRouvrirAction(id) {
  const it = _crmGet(id);
  if (!it || it.src !== "task" || it.legacy) return;
  try { await updateTask(_crmRawId(id), { status: "todo" }); await crmRefresh(); }
  catch (e) { showToast("Impossible de rouvrir cette action. Réessayez.", "error"); }
}

async function crmAnnulerRdv(id) {
  const it = _crmGet(id);
  if (!it || it.legacy || it.src !== "appt" || it.canal === "candidature") return;
  try { await updateAppointment(_crmRawId(id), { status: "cancelled" }); await crmRefresh(); }
  catch (e) { showToast("Impossible d’annuler ce rendez-vous. Réessayez.", "error"); }
}

async function crmCandStatut(dossierKey, statut, candId) {
  const S = window._crm;
  const d = S && S.dossierByKey.get(dossierKey);
  const cible = candId ? S && S.itemById.get(candId) : d && d.candidature;
  if (!d || !cible) return;
  const res = { refus: "negatif", reponse: "positif", entretien: "positif", embauche: "positif" }[statut];
  try {
    const champs = { cand_status: statut };
    if (["reponse", "refus"].includes(statut)) {
      champs.cand_issue = statut === "refus" ? "refus" : "positive";
      champs.cand_issue_at = new Date().toISOString();
    }
    if (res) champs.result = res;
    await updateAppointment(_crmRawId(cible.id), champs);
    const m = _simpleStatuts()[statut];
    showToast("Statut : " + (m ? m.label : statut));
    await crmRefresh();
    if (statut === "entretien") {
      // Proposer tout de suite de noter la date de l'entretien.
      crmEchangeForm(dossierKey, null, { canal: "entretien", date: _crmPlusJours(1).toISOString(), candidature: cible.id });
    } else _crmRouvrirFiche();
  } catch (e) { showToast("La modification a échoué. Réessayez.", "error"); }
}

// ── ⚙️ Réglages ───────────────────────────────────────────────
async function renderReglages(userId) {
  window._crmUser = userId;
  window._simpleEcran = "reglages";
  const email = (typeof currentUser !== "undefined" && currentUser && currentUser.email) || "";
  const main = document.getElementById("main-content");
  main.innerHTML = `
    <div class="page-header"><div><h1>⚙️ Réglages</h1></div></div>
    <div id="simple-root">
      <div class="card">
        <h3>Mon compte</h3>
        <p><strong>${_crmEsc(email)}</strong></p>
        <button class="btn btn-secondary" onclick="getSupabase().auth.signOut().then(() => location.reload())">Se déconnecter</button>
      </div>

      <div class="card">
        <h3>📥 Importer la campagne de candidatures</h3>
        <p class="crm-muted">Fichier <code>entreprises.csv</code> de la campagne (séparateur « ; »). Seules les lignes dont
          <code>date_envoi</code> est remplie sont inscrites : candidature « envoyée » (aucune tâche « Relancer »).
          Réimporter le même fichier ne crée aucun doublon.</p>
        <label for="kd-csv">Fichier CSV</label><input type="file" id="kd-csv" accept=".csv,text/csv">
        <label class="kd-essai"><input type="checkbox" id="kd-csv-essai" checked> Essai d'abord (n'écrit rien, montre ce qui serait fait)</label>
        <div><button class="btn btn-primary" id="kd-csv-go" onclick="reglagesImporterCSV()">Importer</button></div>
        <div id="kd-csv-bilan"></div>
      </div>

      <div class="card">
        <h3>💾 Sauvegarde</h3>
        <p class="crm-muted">Télécharge entreprises, contacts, échanges et actions dans un fichier JSON.</p>
        <button class="btn btn-secondary" id="kd-save-go" onclick="reglagesSauvegarde()">Télécharger une sauvegarde</button>
      </div>

      <div class="card">
        <h3>Anciens écrans</h3>
        <p class="crm-muted">La synchronisation Google Agenda est désactivée.</p>
        <div class="kd-fiche-btns">
          <a class="btn btn-ghost btn-sm" href="#scan" onclick="event.preventDefault();navigate('scan')">🔎 Offres</a>
          <a class="btn btn-ghost btn-sm" href="#calendar" onclick="event.preventDefault();navigate('calendar')">📅 Agenda</a>
          <a class="btn btn-ghost btn-sm" href="#settings" onclick="event.preventDefault();navigate('settings')">🛠 Paramètres complets</a>
        </div>
      </div>
    </div>`;
}

async function reglagesImporterCSV() {
  const f = document.getElementById("kd-csv").files[0];
  const out = document.getElementById("kd-csv-bilan");
  if (!f) { showToast("Choisissez d'abord le fichier CSV.", "error"); return; }
  const essai = document.getElementById("kd-csv-essai").checked;
  const btn = document.getElementById("kd-csv-go");
  btn.disabled = true; btn.textContent = "Import en cours…";
  try {
    const texte = await f.text();
    const db = Campagne.adaptateurSupabase(getSupabase(), window._crmUser);
    const b = await Campagne.importerCSV(db, texte, { essai });
    const ico = { cree: "✅", deja: "↺", essai: "·", erreur: "❌" };
    const txt = { cree: "inscrite", deja: "déjà inscrite", essai: "serait inscrite", erreur: "" };
    out.innerHTML = `<p><strong>${b.lues} envoi(s) lu(s)</strong> : ${essai ? b.essai + " à inscrire" : b.cree + " inscrit(s)"},
        ${b.deja} déjà présent(s), ${b.erreur} erreur(s).${essai && b.essai ? " Décochez « Essai » puis relancez pour les inscrire." : ""}</p>
      <ul class="kd-bilan">${b.details.map(r => `<li>${ico[r.etat] || ""} ${_crmEsc(r.nom || "")} ${txt[r.etat] || ""}
        ${r.nouvelleEntreprise || r.entrepriseCreee ? "(nouvelle fiche)" : ""} ${r.message ? _crmEsc(r.message) : ""}</li>`).join("")}</ul>`;
    if (!essai && b.cree) await crmLoad(window._crmUser, true);
  } catch (e) {
    out.innerHTML = `<p class="kd-rouge">❌ ${_crmEsc(e.message || e)}</p>`;
  } finally { btn.disabled = false; btn.textContent = "Importer"; }
}

async function reglagesSauvegarde() {
  const btn = document.getElementById("kd-save-go");
  btn.disabled = true; btn.textContent = "Préparation…";
  try {
    const u = window._crmUser;
    const lire = t => crmFetchAll((from, to) => getSupabase().from(t).select("*").eq("user_id", u).range(from, to));
    const [companies, contacts, appointments, tasks] = await Promise.all(
      ["companies", "contacts", "appointments", "tasks"].map(lire));
    const blob = new Blob([JSON.stringify({ date: new Date().toISOString(), companies, contacts, appointments, tasks }, null, 1)],
      { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "knockin-sauvegarde-" + _crmDateInput(new Date()) + ".json";
    document.body.appendChild(a); a.click(); a.remove();
    showToast("Sauvegarde téléchargée");
  } catch (e) { showToast("La modification a échoué. Réessayez.", "error"); }
  finally { btn.disabled = false; btn.textContent = "Télécharger une sauvegarde"; }
}

// ================================================================
// DÉCOMPTE DES RÉPONSES ET BILAN (1.36)
// ----------------------------------------------------------------
// Une seule issue par candidature (grille validée par Alain, logique dans campagne.js) :
//   une personne a répondu → Positive · Refus explicite · Redirection
//   pas de vraie réponse   → Accusé de réception (robot ou réponse type) · En attente · Ghosté (31ᵉ jour, accusé compris) · Non délivrée
// Avant la migration 1.36, l'issue est déduite des données existantes (statut, notes, entretiens).
// ================================================================

const CRM_ISSUES_SECOURS = {
  positive: { label: "Positive", humaine: true, couleur: "#16a34a", desc: "" },
  refus: { label: "Refus explicite", humaine: true, couleur: "#dc2626", desc: "" },
  redirection: { label: "Redirection", humaine: true, couleur: "#2563eb", desc: "" },
  accuse_auto: { label: "Accusé de réception", humaine: false, couleur: "#94a3b8", desc: "" },
  en_attente: { label: "En attente", humaine: false, couleur: "#f59e0b", desc: "" },
  ignoree: { label: "Sans réponse depuis plus de 30 jours", humaine: false, couleur: "#db2777", desc: "" },
  non_delivree: { label: "Non délivrée", humaine: false, couleur: "#64748b", desc: "" },
};
function _crmCampagne() { return typeof Campagne !== "undefined" ? Campagne : null; }
function _crmIssues() { const C = _crmCampagne(); return (C && C.ISSUES) || CRM_ISSUES_SECOURS; }

// Rendez-vous, ateliers et formations France Travail (démarches administratives exclues).
// Renvoie "conseiller" | "atelier" | "formation" | null.
const CRM_FT_COURRIER = /^rdv (entre|services)|^synthese|^invitation/;
function crmClasseFT(it) {
  if (!it || it.src !== "appt" || it.canal === "candidature") return null;
  const qui = _crmNorm(it.company || "");
  const texte = _crmNorm((it.titre || "") + " " + ((it.raw && it.raw.address) || ""));
  const estFT = /france travail|pole emploi|carriere formation conseil|greta/.test(qui) || /france travail|pole emploi|activ.?(projet|crea|emploi)/.test(texte);
  if (!estFT) return null;
  const t = _crmNorm(it.titre || "");
  if (/releve de situation|\bare\b|droits?|\bcff\b|\brff\b|\bass\b|fiscal|justificatif|notification|notif |admission|controle|courrier|annulation|^ar\b|validation|valiation|pmsmp|checks? offres|refus/.test(t)) return null;
  // 1.39 : les courriers (convocation, synthèse, invitation) annoncent ou résument un rendez-vous déjà compté à sa date.
  if (CRM_FT_COURRIER.test(t)) return null;
  if (/activ|atelier|prestation|prepa|emploi stable|profil de compet|immersion|spectacle|webinaire/.test(t)) return "atelier";
  if (/formation|forum|salon|greta|reunion information|journee decouverte|stage|opticien|motivation/.test(t + " " + qui)) return "formation";
  if (/conseill|accompagnement|services prescrits|synthese|bilan|\bcre\b|diagnostic|retour de la|appel recu|entretien/.test(t) || it.canal === "entretien" || it.canal === "appel_entrant") return "conseiller";
  return null;
}

// Entretien avec un employeur (les rendez-vous France Travail n'en sont pas).
function _crmEstEntretienEmployeur(it) {
  if (!it || it.statut === "cancelled") return false;
  if (it.src === "legacy-app") return it.statut === "interview";
  if (it.src === "legacy-action") return !!(it.raw && it.raw.action_type === "interview");
  return it.src === "appt" && it.canal === "entretien" && !crmClasseFT(it)
      && !/france travail|pole emploi/.test(_crmNorm(it.company || ""));
}

// Calcule l'issue de chaque candidature modifiable (it.issue, it.issueCanal, it.issueRegle).
// Éléments d'un dossier qui concernent la candidature cand : ceux qui lui sont rattachés ; les éléments sans offre
// précise seulement si l'entreprise n'a qu'une candidature (sinon on ne devine pas à quelle offre ils répondent).
function _crmVoisinsCandidature(cand, voisins) {
  const seule = voisins.filter(x => x.src === "appt" && x.canal === "candidature").length <= 1;
  return voisins.filter(x => x.candId === cand.id || (!x.candId && seule));
}

function _crmCalculerIssues(S, now = new Date()) {
  const C = _crmCampagne();
  if (!S || !C) return;
  const parDossier = new Map();
  S.items.forEach(it => { if (!parDossier.has(it.dossier)) parDossier.set(it.dossier, []); parDossier.get(it.dossier).push(it); });
  S.items.forEach(it => {
    if (it.src !== "appt" || it.canal !== "candidature") return;
    // 1.44 : seuls comptent les éléments de CETTE offre, ou ceux de l'entreprise si elle n'a qu'une candidature.
    const voisins = _crmVoisinsCandidature(it, it.dossier && it.dossier !== CRM_SANS_DOSSIER ? (parDossier.get(it.dossier) || []) : []);
    const jour = it.date ? _crmCleJour(it.date) : "";
    const entretienApres = voisins.some(x => _crmEstEntretienEmployeur(x) && x.date && it.date
      && (x.src === "legacy-app" ? _crmCleJour(x.date) === jour : x.date >= it.date));
    const r = C.issueCandidature(it.raw || {}, now, { entretienApres });
    it.issue = r.issue; it.issueCanal = r.canal; it.issueRegle = r.regle;
  });
}

// Bilan d'une période : candidatures envoyées (et leur issue), efforts, temps et résultats.
// Logique pure, testée ; les durées inconnues sont estimées (voir CRM_BILAN_MINUTES).
// 1.40 : chaque chiffre a sa liste (B.listes[clé]) et le chiffre affiché = la longueur de cette liste (ou la somme de ses durées).
const CRM_BILAN_MINUTES = { candidature: 30, echange: 15, visite: 30, rdv: 60, ft: 60 };

// Une démarche une seule fois : une visite = une entreprise, un jour (même si plusieurs personnes ont été vues
// ou si la visite existe dans l'ancien et le nouveau modèle) ; un autre échange = même entreprise, jour, canal et objet.
// On garde la ligne la plus complète.
function _crmUneParDemarche(liste) {
  const reel = it => it.dossier && it.dossier !== CRM_SANS_DOSSIER;
  const vus = new Map();
  liste.forEach(it => {
    const jour = it.date ? _crmCleJour(_crmActDate(it) || it.date) : "";
    const k = (reel(it) ? it.dossier : it.id) + "|" + jour + "|" + it.canal
      + (it.canal === "visite_terrain" ? "" : "|" + _crmNorm(it.titre) + "|" + _crmNorm(it.resume));
    const deja = vus.get(k);
    if (!deja || (it.resume || "").length > (deja.resume || "").length) vus.set(k, it);
  });
  const garde = new Set(vus.values());
  return liste.filter(it => garde.has(it));
}

function _crmDureeDemarche(it) {
  const saisie = it.raw && it.raw.duration_min;
  if (saisie) return saisie;
  if (it.canal === "candidature") return CRM_BILAN_MINUTES.candidature;
  if (crmClasseFT(it)) return CRM_BILAN_MINUTES.ft;
  if (_crmEstEntretienEmployeur(it)) return CRM_BILAN_MINUTES.rdv;
  return it.canal === "visite_terrain" ? CRM_BILAN_MINUTES.visite : CRM_BILAN_MINUTES.echange;
}

// Ligne de temps (table temps_estime) → élément de liste.
function _crmItemTemps(t) {
  const est = t.categorie === "web" && t.estime;
  return _crmItem({
    id: "temps:" + t.categorie + ":" + t.jour + ":" + t.cle, src: "temps", kind: "temps", date: new Date(t.jour + "T12:00:00"),
    company: est ? "Recherche sur le web (estimée)" : t.cle,
    titre: est ? "Historique de navigation absent : moyenne d'un jour mesuré"
      : (t.categorie === "web" ? (t.groupe ? t.groupe + " · " : "") : "") + _crmPl(t.sessions || 1, "session", "sessions"),
    minutes: t.minutes, estime: !!t.estime, categorie: t.categorie, raw: t,
  });
}

function crmBilan(items, periode = "semaine", now = new Date(), plage = null, temps = []) {
  const C = _crmCampagne();
  periode = _crmActPeriode(periode, plage);
  const { debut, fin } = _crmActBornes(periode, now, plage);
  const dans = d => d && d >= debut && d < fin;
  const fait = it => it.bucket === "done" && !["cancelled", "rescheduled"].includes(it.statut);
  const reel = it => it.dossier && it.dossier !== CRM_SANS_DOSSIER;
  const notes = it => (it.raw && it.raw.notes) || "";
  const humaine = c => ["positive", "refus", "redirection"].includes(c.issue);
  const embauche = c => c.raw && c.raw.cand_status === "embauche";
  // Une ligne par dossier (la plus récente) : entreprises contactées, entretiens.
  const parDossier = l => { const m = new Map(); l.slice().sort((a, b) => (b.date || 0) - (a.date || 0)).forEach(it => { const k = reel(it) ? it.dossier : it.id; if (!m.has(k)) m.set(k, it); }); return [...m.values()]; };

  const chiffres = crmChiffresPeriode(items, periode, now, plage);
  const cands = chiffres.candidatures;
  const D = C ? C.decompte(cands.map(c => c.issue || "en_attente")) : { n: {}, total: cands.length, humaines: 0, arrivees: cands.length, taux: 0 };

  const echangesBruts = [], rdvBruts = [], ft = { conseiller: [], atelier: [], formation: [] };
  items.forEach(it => {
    if (it._copie || !dans(_crmActDate(it)) || it.src === "job-email" || it.src === "legacy-app" || it.src === "legacy-journal") return;
    const classe = crmClasseFT(it);
    if (classe) { if (fait(it)) ft[classe].push(it); return; }
    if (_crmEstEntretienEmployeur(it)) { if (fait(it)) rdvBruts.push(it); return; }
    if (!fait(it) || it.canal === "candidature" || _crmActEstReponse(it)) return;
    if (/france travail|pole emploi/.test(_crmNorm(it.company || ""))) return;   // démarches administratives
    if (it.src === "task" || ["email_envoye", "appel_sortant", "visite_terrain", "salon"].includes(it.canal)) echangesBruts.push(it);
  });
  const echanges = _crmUneParDemarche(echangesBruts);
  const rdv = rdvBruts;
  const ftTout = ft.conseiller.concat(ft.atelier, ft.formation);
  const entreprises = parDossier(cands.concat(echanges, rdv).filter(reel));
  const entretiens = chiffres.entretiens;
  const demarches = cands.concat(echanges, rdv, ftTout);

  // Temps estimés : démarches (durée saisie ou forfait), recherche sur le web et projets (table temps_estime).
  const j0 = _crmIsoJour(debut), j1 = _crmIsoJour(fin);
  const tps = (temps || []).filter(t => t && t.jour >= j0 && t.jour < j1 && t.minutes > 0).map(_crmItemTemps);
  const web = tps.filter(t => t.categorie === "web"), projets = tps.filter(t => t.categorie === "projet");
  const somme = l => l.reduce((n, it) => n + (it.minutes || 0), 0);
  const minutesDemarches = demarches.reduce((n, it) => n + _crmDureeDemarche(it), 0);
  const tempsDemarches = demarches.map(it => Object.assign(Object.create(it), { minutes: _crmDureeDemarche(it), _ref: it }));

  // 1.39 : efficacité de France Travail. Effort demandé (rendez-vous, ateliers, prestations) face à ce qu'il a apporté :
  // offres proposées par le conseiller (« [ft:offres=N] » sur l'échange), candidatures qui en sont issues (« [ft:proposee] »),
  // réponses, entretiens et emplois sur ces candidatures. Comparé aux démarches personnelles d'Alain.
  const ftCands = cands.filter(c => /\[ft:proposee\]/.test(notes(c)));
  const ftDossiers = new Set(ftCands.filter(reel).map(c => c.dossier));
  const ftOffresItems = ftTout.filter(it => /\[ft:offres=\d+\]/.test(notes(it)));
  const ftOffres = Math.max(ftCands.length, ftOffresItems.reduce((n, it) => n + Number(notes(it).match(/\[ft:offres=(\d+)\]/)[1]), 0));
  const ftRdv = parDossier(rdv.filter(it => reel(it) && ftDossiers.has(it.dossier)));
  const ftImpose = ft.conseiller.concat(ft.atelier);
  const site = cands.filter(c => c.raw && c.raw.platform === "france_travail" && !ftCands.includes(c));
  const siteDossiers = new Set(site.filter(reel).map(c => c.dossier));
  const siteRdv = parDossier(rdv.filter(it => reel(it) && siteDossiers.has(it.dossier)));
  const persoCands = cands.filter(c => !ftCands.includes(c));
  const persoRdv = parDossier(rdv.filter(it => !(reel(it) && ftDossiers.has(it.dossier))));
  const listes = {
    candidatures: cands, reponses: cands.filter(humaine), entreprises, echanges, "rdv-employeur": rdv,
    "ft-actions": ftTout, entretiens, demarches,
    "temps-demarches": tempsDemarches, "temps-web": web, "temps-projets": projets, "temps-total": tempsDemarches.concat(web, projets),
    "ft-conseiller": ft.conseiller, "ft-atelier": ft.atelier, "ft-formation": ft.formation, "ft-impose": ftImpose,
    "ft-offres": ftOffresItems, "ft-candidatures": ftCands, "ft-reponses": ftCands.filter(humaine),
    "ft-entretiens": ftRdv, "ft-emplois": ftCands.filter(embauche),
    "ft-site": site, "ft-site-reponses": site.filter(humaine), "ft-site-entretiens": siteRdv,
    "perso-demarches": persoCands.concat(echanges), "perso-entretiens": persoRdv, "perso-emplois": persoCands.filter(embauche),
  };
  ["positive", "refus", "redirection", "accuse_auto", "en_attente", "ignoree", "non_delivree"].forEach(k => { listes[k] = cands.filter(c => (c.issue || "en_attente") === k); });
  // 1.42 : « Ghosté » = toutes les démarches sans réponse humaine après 30 jours (candidatures, relances, messages, appels),
  // la même liste que la carte du tableau de bord ; le décompte des candidatures (taux) reste sur les seules candidatures.
  const ghostes = crmSansReponse(items, periode, now, plage);
  listes.ignoree = ghostes.liste.map(r => r.it);
  listes["ignoree-candidatures"] = cands.filter(c => c.issue === "ignoree");
  // 1.50 : embauches (entonnoir) et candidatures par source (graphique « Où je postule, où ça répond »).
  listes.embauches = cands.filter(embauche);
  cands.forEach(c => { const k = "src-" + crmSourceCle(c); (listes[k] = listes[k] || []).push(c); });
  const ghoste = { total: ghostes.liste.length, candidatures: ghostes.candidatures, historiques: ghostes.historiques, autres: ghostes.autres };

  const franceTravail = {
    conseiller: ft.conseiller.length, atelier: ft.atelier.length, formation: ft.formation.length, impose: ftImpose.length,
    heures: Math.round(ftImpose.reduce((n, it) => n + _crmDureeDemarche(it), 0) / 60),
    offres: ftOffres, candidatures: ftCands.length, reponses: listes["ft-reponses"].length,
    entretiens: ftRdv.length, emplois: listes["ft-emplois"].length,
    site: { candidatures: site.length, reponses: listes["ft-site-reponses"].length, entretiens: siteRdv.length },
    perso: { demarches: listes["perso-demarches"].length, entretiens: persoRdv.length, emplois: listes["perso-emplois"].length },
    listes,   // compatibilité 1.39 (B.franceTravail.listes)
  };
  const minutesWeb = somme(web), minutesProjets = somme(projets);
  return {
    periode, debut, fin, cands, decompte: D, franceTravail, listes, ghoste,
    efforts: { candidatures: cands.length, entreprises: entreprises.length, echanges: echanges.length,
               rdv: rdv.length, ft: { conseiller: ft.conseiller.length, atelier: ft.atelier.length, formation: ft.formation.length, total: ftTout.length },
               heures: Math.round(minutesDemarches / 60), demarches: demarches.length },
    temps: { demarches: minutesDemarches, web: minutesWeb, projets: minutesProjets, total: minutesDemarches + minutesWeb + minutesProjets,
             webEstime: web.some(t => t.estime), webTout: web.length > 0 && web.every(t => t.estime) },
    resultats: { humaines: D.humaines, entretiens: entretiens.length,
                 parEntretien: entretiens.length ? Math.round(demarches.length / entretiens.length) : null },
  };
}

// Candidature importée de l'ancien tableau Excel (note « [src:excel_…] ») : la réponse n'y était pas suivie.
function crmCandidatureHistorique(it) {
  return !!(it && it.src === "appt" && /\[src:excel_/.test((it.raw && it.raw.notes) || ""));
}

// ================================================================
// GHOSTÉ (1.41 « Sans réponse », renommée en 1.42) — « on me ghoste »
// ----------------------------------------------------------------
// Démarches d'Alain qui attendaient une réponse et n'en ont reçu aucune, plus de 30 jours après :
//   • candidatures dont l'issue est « Ghosté » (même règle et même total que le Bilan ; depuis la 1.42 un accusé
//     automatique resté sans suite 30 jours devient lui aussi Ghosté) ;
//   • relances, e-mails, SMS, lettres envoyés et appels restés sans retour (message laissé, répondeur…), rattachés à une
//     entreprise, sans réponse humaine ensuite dans le dossier (e-mail ou appel reçu, entretien, candidature avec réponse).
//     Sans entreprise, impossible de vérifier qu'aucune réponse n'a suivi : la démarche n'est pas comptée.
// Exclus : ce qui n'attend pas de réponse (France Travail et démarches administratives, recherches web,
// offres trouvées, CV déposés, tâches internes) et les échanges en face à face (visite, salon, rendez-vous : on m'a répondu).
// La démarche compte à la date où Alain l'a faite ; à 30 jours ou moins elle reste dans En cours.
// ================================================================
const CRM_SR_TYPES = {
  candidature: { emoji: "📨", label: "Candidature" },
  relance:     { emoji: "🔁", label: "Relance" },
  email:       { emoji: "✉️", label: "E-mail" },
  sms:         { emoji: "💬", label: "SMS" },
  lettre:      { emoji: "📮", label: "Lettre" },
  appel:       { emoji: "📞", label: "Appel sans retour" },
};
const CRM_SR_ENTRANT = /reception d|\brecu\b|\breçu\b|m'a (re)?(rappel|appel|repondu|laisse|ecrit|recu|demande)|m’a (re)?(rappel|appel|repondu|laisse|ecrit|recu|demande)|a pris la peine|retour (de|par|employeur)|entretien (effectue|passe)/;
const CRM_SR_SANS_RETOUR = /messagerie|repondeur|message laisse|laisse un message|pas de reponse|sans reponse|injoignable|ne repond pas|transmet|doit me rappeler|me rappellera/;

function _crmSrJours() { const C = _crmCampagne(); return (C && C.IGNOREE_JOURS) || 30; }
function _crmSrAge(d, now) {
  const C = _crmCampagne();
  if (C) return C.joursDepuis(d, now);
  const a = new Date(d), b = new Date(now); a.setHours(0, 0, 0, 0); b.setHours(0, 0, 0, 0);
  return Math.round((b - a) / 86400000);
}

// Type d'une démarche qui attend une réponse (hors candidature), sinon null.
function crmSrType(it) {
  if (!it || it._copie || it.bucket !== "done" || ["cancelled", "rescheduled"].includes(it.statut)) return null;
  if (!["appt", "task", "legacy-action"].includes(it.src) || it.canal === "candidature") return null;
  if (crmClasseFT(it) || /france travail|pole emploi|carriere formation conseil|greta/.test(_crmNorm(it.company))) return null;
  const titre = _crmNorm(it.titre), texte = _crmNorm((it.titre || "") + " " + ((it.raw && it.raw.notes) || "") + " " + (it.resume || ""));
  if (/\[demarche:recherche\]|offre trouvee|cv depose|^recherche/.test(texte)) return null;
  if (CRM_SR_ENTRANT.test(texte) || it.canal === "email_recu" || it.canal === "appel_entrant") return null;
  if (["visite_terrain", "salon", "entretien"].includes(it.canal)) return null;
  if ((it.src === "task" && it.raw && it.raw.task_type === "relance") || (it.src === "legacy-action" && it.raw && it.raw.action_type === "followup")
      || /^\W*relanc/.test(titre)) return "relance";
  if (/\bsms\b/.test(texte)) return "sms";
  if (it.canal === "email_envoye") return "email";
  if (/lettre (adressee|envoyee|deposee)|courrier (envoye|depose)/.test(texte)) return "lettre";
  if ((it.canal === "appel_sortant" || /\bappel\b/.test(titre)) && CRM_SR_SANS_RETOUR.test(texte)) return "appel";
  return null;
}

// Une personne de l'entreprise a répondu dans ce dossier à partir de ce jour (ou une candidature du dossier a eu une vraie réponse).
function _crmSrRepondu(it, voisins) {
  if (it.resultat === "positif" || it.resultat === "negatif") return true;
  const jour = new Date(_crmActDate(it) || it.date); jour.setHours(0, 0, 0, 0);
  return voisins.some(x => x !== it && !x._copie && x.statut !== "cancelled" && (
    (x.src === "appt" && x.canal === "candidature" && ["positive", "refus", "redirection"].includes(x.issue))
    || (x.date && x.date >= jour && (_crmActEstReponse(x) || x.canal === "email_recu" || x.canal === "appel_entrant" || _crmEstEntretienEmployeur(x)
        || CRM_SR_ENTRANT.test(_crmNorm((x.titre || "") + " " + ((x.raw && x.raw.notes) || "")))))));
}

// Toutes les démarches sans réponse, toutes périodes (chaque élément : { it, type, date, jours }).
function crmSansReponseTout(items, now = new Date()) {
  const seuil = _crmSrJours();
  const reel = it => it.dossier && it.dossier !== CRM_SANS_DOSSIER;
  const parDossier = new Map();
  items.forEach(it => { if (reel(it)) { if (!parDossier.has(it.dossier)) parDossier.set(it.dossier, []); parDossier.get(it.dossier).push(it); } });
  const out = [];
  items.forEach(it => {
    if (it._copie || !it.date) return;
    if (it.src === "appt" && it.canal === "candidature") {
      if (it.issue === "ignoree") out.push({ it, type: "candidature", date: it.date, jours: _crmSrAge(it.date, now) });
      return;
    }
    const type = reel(it) ? crmSrType(it) : null;
    if (!type) return;
    const d = _crmActDate(it) || it.date, jours = _crmSrAge(d, now);
    if (jours <= seuil) return;
    out.push({ it, type, date: d, jours, repondu: _crmSrRepondu(it, parDossier.get(it.dossier) || []) });
  });
  // Même note, même jour (démarche saisie deux fois, parfois sous deux noms d'entreprise) : une réponse vaut pour toutes.
  const cles = r => r.type === "candidature" ? [] : [r.it.titre, r.it.raw && r.it.raw.notes]
    .map(t => _crmNorm(t).replace(/s+/g, " ").slice(0, 50)).filter(t => t.length > 20).map(t => _crmCleJour(r.date) + "|" + t);
  const reponduNote = new Set([].concat(...out.filter(r => r.repondu).map(cles)));
  for (let i = out.length - 1; i >= 0; i--) {
    const r = out[i];
    if (r.type !== "candidature" && (r.repondu || cles(r).some(k => reponduNote.has(k)))) out.splice(i, 1);
  }
  // Une démarche une seule fois (même dossier, jour, canal et objet).
  const garde = new Set(_crmUneParDemarche(out.filter(r => r.type !== "candidature").map(r => r.it)));
  return out.filter(r => r.type === "candidature" || garde.has(r.it)).sort((a, b) => b.date - a.date);
}

// Ghosté sur une période (même bornes que le tableau de bord et le Bilan).
function crmSansReponse(items, periode = "semaine", now = new Date(), plage = null) {
  periode = _crmActPeriode(periode, plage);
  const { debut, fin } = _crmActBornes(periode, now, plage);
  const liste = crmSansReponseTout(items, now).filter(r => r.date >= debut && r.date < fin);
  const cands = liste.filter(r => r.type === "candidature");
  return { periode, debut, fin, liste, candidatures: cands.length,
           historiques: cands.filter(r => crmCandidatureHistorique(r.it)).length, autres: liste.length - cands.length };
}

// Dossiers « fantômes » : leur dernière démarche attend toujours (plus de 30 jours) et rien n'a suivi —
// ni réponse, ni rencontre, ni nouvelle démarche, ni action prévue. Ils quittent En cours (comptés dans Ghosté).
function crmDossiersSansReponse(S, now = new Date()) {
  const fantomes = new Set();
  if (!S) return fantomes;
  const parDossier = new Map();
  crmSansReponseTout(S.items, now).forEach(r => {
    const k = r.it.dossier;
    if (k && k !== CRM_SANS_DOSSIER && (!parDossier.has(k) || parDossier.get(k) < r.date)) parDossier.set(k, r.date);
  });
  const seuil = _crmSrJours();
  parDossier.forEach((dernier, k) => {
    const d = S.dossierByKey.get(k);
    if (!d || d.nbTodo > 0) return;
    const jour = new Date(dernier); jour.setHours(0, 0, 0, 0); jour.setDate(jour.getDate() + 1);
    const suite = (d.items || []).some(x => !x._copie && x.date && x.statut !== "cancelled" && (_crmActDate(x) || x.date) >= jour && (
      _crmActEstReponse(x) || x.canal === "email_recu" || x.canal === "appel_entrant" || _crmEstEntretienEmployeur(x)
      || CRM_SR_ENTRANT.test(_crmNorm((x.titre || "") + " " + ((x.raw && x.raw.notes) || "")))
      || ["visite_terrain", "salon", "entretien"].includes(x.canal)
      || (x.src === "appt" && x.canal === "candidature" && x.issue !== "ignoree")
      || (crmSrType(x) && _crmSrAge(_crmActDate(x) || x.date, now) <= seuil)));
    if (!suite) fantomes.add(k);
  });
  return fantomes;
}

// Ce qui compte comme une démarche dans le ratio (infobulle du Bilan).
const CRM_DEF_DEMARCHE = "Démarche = candidature envoyée, échange, visite ou relance auprès d'une entreprise, rendez-vous employeur, ou action France Travail (rendez-vous conseiller, atelier, prestation, formation, forum, salon). Les démarches administratives (déclarations, justificatifs) ne comptent pas.";

// Phrase du ratio : « 38 démarches pour 1 entretien » / « 12 démarches, aucun entretien ».
function crmBilanRatio(B) {
  const n = B.efforts.demarches, e = B.resultats.entretiens;
  const dem = n + (n > 1 ? " démarches" : " démarche");
  if (!n) return "Aucune démarche";
  if (!e) return dem + ", aucun entretien";
  return B.resultats.parEntretien + (B.resultats.parEntretien > 1 ? " démarches" : " démarche") + " pour 1 entretien";
}

// 1.39 : ratios « effort → résultat » de la section France Travail.
function _crmPl(n, un, plusieurs) { return n + " " + (n > 1 ? plusieurs : un); }
function crmBilanRatioFT(B) {
  const F = B.franceTravail;
  return _crmPl(F.impose, "rendez-vous ou atelier", "rendez-vous et ateliers") + " → " + _crmPl(F.entretiens, "entretien", "entretiens")
    + (F.emplois ? ", " + _crmPl(F.emplois, "emploi", "emplois") : "");
}
function crmBilanRatioPerso(B) {
  const P = B.franceTravail.perso;
  return _crmPl(P.demarches, "démarche personnelle", "démarches personnelles") + " → " + _crmPl(P.entretiens, "entretien", "entretiens")
    + (P.emplois ? ", " + _crmPl(P.emplois, "emploi", "emplois") : "");
}

// Durée lisible : « 45 min », « ≈ 12 h ».
function crmDuree(min) {
  min = Math.round(min || 0);
  return min < 60 ? min + " min" : "≈ " + Math.round(min / 60) + " h";
}

// Listes ouvertes au clic sur un chiffre du Bilan (#bilan/<clé>), libellés du fil d'Ariane.
const CRM_BILAN_LISTES = {
  candidatures: "Candidatures envoyées", reponses: "Vraies réponses", entreprises: "Entreprises contactées",
  echanges: "Échanges, visites et relances", "rdv-employeur": "Rendez-vous employeur", "ft-actions": "Actions France Travail",
  entretiens: "Entretiens obtenus", demarches: "Démarches", embauches: "Embauches", "ignoree-candidatures": "Candidatures sans réponse",
  "temps-demarches": "Temps · démarches", "temps-web": "Temps · recherche sur le web", "temps-projets": "Temps · projets personnels",
  "temps-total": "Temps de travail estimé",
  "ft-conseiller": "France Travail · rendez-vous conseiller", "ft-atelier": "France Travail · ateliers et prestations",
  "ft-formation": "France Travail · formations, forums, salons", "ft-impose": "France Travail · rendez-vous et ateliers",
  "ft-offres": "France Travail · offres proposées", "ft-candidatures": "France Travail · candidatures sur ses offres",
  "ft-reponses": "France Travail · réponses", "ft-entretiens": "France Travail · entretiens", "ft-emplois": "France Travail · emplois",
  "ft-site": "Site France Travail · candidatures", "ft-site-reponses": "Site France Travail · réponses", "ft-site-entretiens": "Site France Travail · entretiens",
  "perso-demarches": "Démarches personnelles", "perso-entretiens": "Entretiens (démarches personnelles)", "perso-emplois": "Emplois (démarches personnelles)",
};
const CRM_FT_LISTES = CRM_BILAN_LISTES;   // nom 1.39, gardé pour les liens existants
// 1.50 : source d'une candidature (plateforme enregistrée, regroupée ; inconnue → « Autres sites »).
const CRM_SOURCES = { france_travail: "France Travail", "gmail-campagne": "Campagne par email", indeed: "Indeed", hellowork: "HelloWork",
  linkedin: "LinkedIn", apec: "Apec", meteojob: "MétéoJob", reseau: "Réseau", autre: "Autres sites" };
function crmSourceCle(it) {
  const p = String((it && it.raw && it.raw.platform) || "").toLowerCase().trim();
  return CRM_SOURCES[p] ? p : "autre";
}

function crmBilanLibelle(cle) {
  if (CRM_BILAN_LISTES[cle]) return CRM_BILAN_LISTES[cle];
  if (/^src-/.test(cle) && CRM_SOURCES[cle.slice(4)]) return "Candidatures · " + CRM_SOURCES[cle.slice(4)];
  const I = _crmIssues();
  return I[cle] ? I[cle].label : "";
}
window._bilanListe = "";
function bilanVoirListe(cle) { navigate("bilan/" + cle); }
// Clic sur une case de la grille des issues : même liste, même période.
function bilanVoir(issue) { if (issue) bilanVoirListe(issue); else navigate("aujourdhui?cat=envoyees&periode=tout"); }

async function renderBilan(userId) {
  _simpleActSurveiller();
  if (await _simpleOuvrir(userId, "bilan", "Bilan", "", "")) _simpleRenderBilan();
}

// Issue en texte simple dans les listes du Bilan (rouge réservé aux refus).
function _crmIssueSobre(it) {
  const m = it && it.issue && _crmIssues()[it.issue];
  return m ? `<span class="kd-issue-sobre${it.issue === "refus" ? " kd-rouge" : ""}">${_crmEsc(m.label)}</span>` : "";
}

// Liste derrière un chiffre du Bilan, sur la même période, triable (Nom, Objet, Date, Durée).
function _simpleRenderBilanListe(cle) {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  const now = new Date();
  const B = crmBilan(S.items, window._bilanPeriode, now, window._bilanPlage, S.temps);
  const brute = (B.listes[cle] || []).slice().sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));
  const avecDuree = /^temps-/.test(cle);
  const COLS = [
    { k: "nom", label: "Nom", val: it => it.company || "" },
    { k: "objet", label: "Objet", val: it => it.titre || "" },
    { k: "date", label: "Date", type: "date", cote: "side", val: it => it.date },
  ].concat(avecDuree ? [{ k: "duree", label: "Durée", type: "nombre", cote: "side", val: it => it.minutes || 0 }] : []);
  const liste = _kdTrier("bilan-liste", brute, COLS);
  const ligne = it => {
    const src = it._ref || it;
    let ouvrir = "void 0";
    if (src.src !== "temps") {
      // Un rendez-vous France Travail s'ouvre seul (la fiche France Travail est très longue) ; le reste ouvre sa fiche entreprise.
      const d = src.src === "appt" && crmClasseFT(src) ? null : _simpleDossierDe(src);
      ouvrir = d && d.key ? (src.candId ? `crmVoirActivite('${_crmEsc(src.id)}')` : `crmOpenDossier('${_crmEsc(d.key)}')`) : `crmEchangeForm(null,'${_crmEsc(src.id)}')`;
    }
    return _tdbLi({
      ouvrir, cls: src.src === "temps" ? "kd-li-temps" : "",
      titre: src.src === "temps" ? _crmEsc(src.company) : _crmIdentite(src.companyId, src.company || "Sans entreprise"),
      sub: _tdbSub([_crmEsc(src.titre || ""), src.src === "temps" ? "" : _crmIssueSobre(src)]),
      side: `<span class="kd-li-date">${it.date ? _crmJour(it.date) : "—"}</span>` + (avecDuree ? `<span class="kd-li-duree">${crmDuree(it.minutes)}</span>` : ""),
    });
  };
  const total = avecDuree ? `<p class="kd-bl-total-liste">${_crmEsc(crmBilanLibelle(cle))} : <b>${crmDuree(brute.reduce((n, it) => n + (it.minutes || 0), 0))}</b></p>` : "";
  const garde = _tdbGarderDefilement(root);
  root.innerHTML = `
    <div class="kd-tdb-tete">${crmPeriodeHtml("bilan", now)}</div>
    <div class="kd-tdb kd-tdb-une">
      <section class="kd-carte kd-carte-liste ouverte" aria-label="${_crmEsc(crmBilanLibelle(cle))}">
        ${total}
        ${brute.length ? _kdTriBarre("bilan-liste", COLS) : ""}
        <div class="kd-carte-corps" id="kd-corps-bilan-liste">
          ${brute.length ? liste.map(ligne).join("") : `<p class="kd-act-aucune">Rien sur cette période.</p>`}
        </div>
      </section>
    </div>`;
  _tdbRendreDefilement(root, garde);
}

// 1.50 : Bilan en indicateurs et graphiques (maquette validée : captures-proposition/maquette-1.50.html).
// Tout chiffre et toute barre ouvre sa liste (même période) ; une barre du graphique ouvre sa période.
const CRM_BILAN_GROUPES = ["Réponse d'une personne", "Pas de vraie réponse", "En attente (moins de 30 j)"];
function _bilanGroupe(issue) {
  const k = issue || "en_attente";
  return ["positive", "refus", "redirection"].includes(k) ? 0 : k === "en_attente" ? 2 : 1;
}

// Tranches du graphique : par jour jusqu'à 31 jours, sinon par mois (depuis la première candidature pour « Tout »).
function crmBilanTranches(cands, debut, fin) {
  const t = [];
  const avecDate = cands.filter(c => c.date);
  if (Math.round((fin - debut) / 86400000) <= 31) {
    const court = Math.round((fin - debut) / 86400000) <= 7;
    for (let d = new Date(debut); d < fin; d = _crmJourPlus(d, 1)) {
      t.push({ debut: new Date(d), fin: _crmJourPlus(d, 1), n: [0, 0, 0],
        lab: court ? d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" }) : String(d.getDate()),
        titre: d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" }) });
    }
  } else {
    let start = debut;
    if (debut.getFullYear() < 2001) {
      if (!avecDate.length) return t;
      start = new Date(Math.min(...avecDate.map(c => c.date.getTime())));
    }
    const plusieursAns = start.getFullYear() !== _crmJourPlus(fin, -1).getFullYear();
    for (let d = new Date(start.getFullYear(), start.getMonth(), 1); d < fin; ) {
      const f = new Date(d.getFullYear(), d.getMonth() + 1, 1);
      let lab = d.toLocaleDateString("fr-FR", { month: "short" });
      if (plusieursAns && (d.getMonth() === 0 || !t.length)) lab += " " + String(d.getFullYear()).slice(2);
      t.push({ debut: d < debut ? new Date(debut) : d, fin: f > fin ? new Date(fin) : f, n: [0, 0, 0], lab,
        titre: d.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }) });
      d = f;
    }
  }
  avecDate.forEach(c => { const x = t.find(x => c.date >= x.debut && c.date < x.fin); if (x) x.n[_bilanGroupe(c.issue)]++; });
  return t;
}

function _bilanEchelle(m) {
  if (m <= 4) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(m / 4)));
  const pas = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x * 4 >= m);
  return pas * 4;
}

// Barres empilées en HTML (texte à taille fixe quelle que soit la largeur) ; la zone cliquable couvre toute la colonne.
function _bilanSvgTranches(t) {
  const max = _bilanEchelle(Math.max(1, ...t.map(x => x.n[0] + x.n[1] + x.n[2])));
  const pasLab = Math.ceil(t.length / (t.length > 16 ? 9 : 14));
  const grille = [0, 1, 2, 3, 4].map(i => `<span class="kd-ch-g${i ? "" : " kd-ch-g0"}" style="bottom:${i * 25}%"><em>${Math.round(max / 4 * i)}</em></span>`).join("");
  const cols = t.map((x, i) => {
    const tot = x.n[0] + x.n[1] + x.n[2];
    const segs = x.n.map((v, j) => v ? `<i class="kd-ch-f${j + 1}" style="height:${(v / max * 100).toFixed(2)}%"></i>` : "").join("");
    return `<button type="button" class="kd-ch-col" aria-label="${_crmEsc(x.titre)} : ${tot} candidature${tot > 1 ? "s" : ""}" onclick="bilanTranche(${i})"
        onpointermove="bilanTip(event,${i})" onfocus="bilanTip(event,${i})" onpointerleave="bilanTipCacher()" onblur="bilanTipCacher()">
        <span class="kd-ch-pile">${tot && t.length <= 24 ? `<b style="bottom:${(tot / max * 100).toFixed(2)}%">${tot}</b>` : ""}${segs}</span>
        <span class="kd-ch-x">${i % pasLab === 0 ? _crmEsc(x.lab) : ""}</span></button>`;
  }).join("");
  return `<div class="kd-ch" role="group" aria-label="Candidatures envoyées par ${t.length && t[0].fin - t[0].debut <= 86400000 ? "jour" : "mois"}">
      <div class="kd-ch-plot">${grille}<div class="kd-ch-cols">${cols}</div></div></div>`;
}

window._bilanTranches = [];
function bilanTip(e, i) {
  const x = window._bilanTranches[i];
  if (!x || typeof document === "undefined") return;
  let tip = document.getElementById("kd-tip");
  if (!tip) { tip = document.createElement("div"); tip.id = "kd-tip"; tip.className = "kd-tip"; document.body.appendChild(tip); }
  const tot = x.n[0] + x.n[1] + x.n[2];
  tip.innerHTML = `<b>${tot}</b> candidature${tot > 1 ? "s" : ""} · ${_crmEsc(x.titre)}`
    + x.n.map((v, j) => `<br><span class="kd-tip-cle kd-ch-f${j + 1}"></span>${v} ${_crmEsc(CRM_BILAN_GROUPES[j].toLowerCase())}`).join("");
  let px = e.clientX, py = e.clientY;
  if (px === undefined && e.target && e.target.getBoundingClientRect) { const r = e.target.getBoundingClientRect(); px = r.left + r.width / 2; py = r.top + 20; }
  tip.style.display = "block";
  tip.style.left = Math.max(8, Math.min(px + 12, window.innerWidth - tip.offsetWidth - 8)) + "px";
  tip.style.top = (py + 14) + "px";
}
function bilanTipCacher() { const t = typeof document !== "undefined" && document.getElementById("kd-tip"); if (t) t.style.display = "none"; }
// Clic sur une barre : la période devient ce jour ou ce mois.
function bilanTranche(i) {
  const x = window._bilanTranches[i];
  if (!x) return;
  bilanTipCacher();
  const r = _crmPeriodeNommee(_crmPlageDe(x.debut, x.fin), new Date());
  _perPoser("bilan", r.periode, r.plage);
}

// Export local uniquement : aucun changement dans la base.
function crmCandidaturesCSV(cands) {
  const cellule = v => {
    let t = String(v == null ? "" : v);
    if (/^[\s]*[=+@-]/.test(t)) t = "'" + t;
    return '"' + t.replace(/"/g, '""') + '"';
  };
  const rows = [["Date", "Entreprise", "Poste", "Source", "Réponse", "Lien"]];
  cands.forEach(i => rows.push([i.date ? _crmIsoJour(i.date) : "", i.company, _simplePoste(i, i.company),
    CRM_SOURCES[crmSourceCle(i)] || "Autre", (_crmIssues()[i.issue] || {}).label || "Sans réponse", (i.raw || {}).job_url || ""]));
  return "\uFEFF" + rows.map(r => r.map(cellule).join(";")).join("\r\n");
}
function crmExporterCandidatures() {
  const S = window._crm;
  if (!S) return;
  const B = crmBilan(S.items, window._bilanPeriode, new Date(), window._bilanPlage, S.temps);
  const url = URL.createObjectURL(new Blob([crmCandidaturesCSV(B.cands)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url;
  a.download = "candidatures-" + _crmIsoJour(new Date()) + ".csv";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function crmRecapMensuel(B) {
  const mois = new Map();
  B.listes.demarches.forEach(i => {
    const d = _crmActDate(i); if (!d) return;
    const key = _crmIsoJour(d).slice(0, 7);
    if (!mois.has(key)) mois.set(key, { key, date: d, candidatures: 0, echanges: 0, entretiens: 0, ft: 0 });
    const m = mois.get(key);
    if (i.canal === "candidature") m.candidatures++;
    else if (crmClasseFT(i)) m.ft++;
    else if (_crmEstEntretienEmployeur(i)) m.entretiens++;
    else m.echanges++;
  });
  return [...mois.values()].sort((a,b) => b.key.localeCompare(a.key));
}

function _simpleRenderBilan() {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  if (window._bilanListe && crmBilanLibelle(window._bilanListe)) return _simpleRenderBilanListe(window._bilanListe);
  const now = new Date();
  const B = crmBilan(S.items, window._bilanPeriode, now, window._bilanPlage, S.temps);
  const D = B.decompte, R = B.resultats, F = B.franceTravail, T = B.temps, L = B.listes;
  const esc = _crmEsc;
  const n = k => (L[k] || []).length;
  const pct = x => Math.round(x * 100);
  const taux = D.arrivees ? pct(D.taux) : 0;
  const prec = crmPeriodePrecedente(B.periode, window._bilanPlage, now);
  const P = prec ? crmBilan(S.items, "plage", now, prec.plage, S.temps) : null;

  // ── Chiffres clés ──
  const ecart = (v, ref, unite, texteRef) => {
    if (!P) return "";
    if (unite === "pts") {
      const d = v - ref;
      return `<b class="${d > 0 ? "kd-up" : d < 0 ? "kd-down" : ""}">${d > 0 ? "▲ " : d < 0 ? "▼ " : "= "}${Math.abs(d)} pt${Math.abs(d) > 1 ? "s" : ""}</b> vs ${esc(prec.libelle)} (${texteRef})`;
    }
    if (!ref) return v ? `aucune sur ${esc(prec.libelle)}` : "";
    const d = Math.round((v - ref) / ref * 100);
    return `<b class="${d > 0 ? "kd-up" : d < 0 ? "kd-down" : ""}">${d > 0 ? "▲ " : d < 0 ? "▼ " : "= "}${Math.abs(d)} %</b> vs ${esc(prec.libelle)} (${texteRef})`;
  };
  const jours = Math.max(1, Math.round((B.fin - (B.periode === "tout" && B.cands.length ? Math.min(...B.cands.filter(c => c.date).map(c => c.date.getTime())) : B.debut)) / 86400000));
  const heures = Math.round(T.demarches / 60);
  const kpi = (lab, val, unite, sous, cle, titre) => `<button type="button" class="kd-kpi" onclick="bilanVoirListe('${cle}')"${n(cle) ? "" : " disabled"}${titre ? ` title="${esc(titre)}"` : ""}>
      <span class="kd-kpi-lab">${lab}</span><span class="kd-kpi-val">${val}${unite ? `<small>${unite}</small>` : ""}</span><span class="kd-kpi-sous">${sous || "&nbsp;"}</span></button>`;
  const tauxP = P && P.decompte.arrivees ? pct(P.decompte.taux) : 0;
  const kpis = `<div class="kd-kpis">
      ${kpi("Candidatures envoyées", D.total, "", ecart(D.total, P ? P.decompte.total : 0, "", P ? P.decompte.total : 0), "candidatures")}
      ${kpi("Taux de vraie réponse", taux, "%", P && P.decompte.arrivees ? ecart(taux, tauxP, "pts", tauxP + " %") : "", "reponses")}
      ${kpi("Entretiens obtenus", R.entretiens, "", esc(crmBilanRatio(B)), "entretiens", CRM_DEF_DEMARCHE)}
      ${kpi("Temps de démarches", heures, "h", jours >= 14 ? "≈ " + Math.round(heures / (jours / 7)) + " h par semaine" : "", "temps-demarches")}
    </div>`;

  // ── Graphiques ──
  const t = crmBilanTranches(B.cands, B.debut, B.fin);
  window._bilanTranches = t;
  const parJour = t.length && t[0].fin - t[0].debut <= 86400000;
  const leg = CRM_BILAN_GROUPES.map((x, j) => `<span><i class="kd-ch-f${j + 1}"></i>${esc(x)}</span>`).join("");
  const barre = (label, v, max, cle, droite) => `<button type="button" class="kd-hb" onclick="bilanVoirListe('${cle}')"${v ? "" : " disabled"}>
      <span class="kd-hb-n">${esc(label)}</span><span class="kd-hb-bar"><i style="width:${max ? Math.max(v / max * 100, v ? 1.5 : 0).toFixed(1) : 0}%"></i></span><span class="kd-hb-v">${droite === undefined ? v : droite}</span></button>`;
  const total = D.total;
  const pc = (v, base = total) => base ? crmPourcentage(v, base) + " %" : "";
  const entonnoir = [["Envoyées", total, "candidatures"], ["Réponse", n("reponses"), "reponses"], ["Entretien", R.entretiens, "entretiens"], ["Embauche", n("embauches"), "embauches"]]
    .map(([l, v, k]) => barre(l, v, total, k, `${v}<small>${pc(v, k === "reponses" ? D.arrivees : total)}</small>`)).join("");
  const I = _crmIssues();
  const issues = [["en_attente", "En attente"], ["ignoree-candidatures", "Sans réponse depuis plus de 30 jours"], ["refus", I.refus.label], ["accuse_auto", I.accuse_auto.label],
    ["positive", I.positive.label], ["redirection", I.redirection.label], ["non_delivree", I.non_delivree.label]]
    .map(([k, l]) => [k, l, n(k)]).sort((a, b) => b[2] - a[2]);
  const maxIss = Math.max(1, ...issues.map(x => x[2]));
  const sources = Object.keys(CRM_SOURCES).map(k => [k, n("src-" + k)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  const maxSrc = Math.max(1, ...sources.map(x => x[1]));
  const humaines = k => (L["src-" + k] || []).filter(c => ["positive", "refus", "redirection"].includes(c.issue)).length;
  const temps = [["Démarches", T.demarches, "temps-demarches"], ["Recherche sur le web" + (T.webTout ? " (estimée)" : T.webEstime ? " (en partie estimée)" : ""), T.web, "temps-web"], ["Projets personnels", T.projets, "temps-projets"]];
  const maxT = Math.max(1, ...temps.map(x => x[1]));
  const lien = (texte, cle) => n(cle) ? `<button type="button" class="kd-bl-lien-txt" onclick="bilanVoirListe('${cle}')">${esc(texte)}</button>` : esc(texte);
  const vide = `<p class="kd-act-aucune">Aucune candidature sur la période.</p>`;

  const garde = _tdbGarderDefilement(root);
  root.innerHTML = `
    <div class="kd-tdb-tete">${crmPeriodeHtml("bilan", now)}</div>
    <div class="kd-tdb kd-tdb-une">
      <div class="kd-bl kd-bl150" id="kd-bl">
        ${kpis}
        <div><button class="btn btn-secondary" onclick="crmExporterCandidatures()">Exporter les candidatures (CSV)</button></div>
        <details class="kd-bc"><summary>Récapitulatif mensuel pour France Travail</summary>
          ${crmRecapMensuel(B).map(m => `<p><strong>${esc(m.date.toLocaleDateString("fr-FR", {month:"long", year:"numeric"}))}</strong> · ${_crmPl(m.candidatures, "candidature", "candidatures")} · ${_crmPl(m.echanges, "échange", "échanges")} · ${_crmPl(m.entretiens, "entretien", "entretiens")} · ${m.ft} rendez-vous et ateliers France Travail</p>`).join("") || `<p>Aucune démarche sur la période.</p>`}
        </details>
        <div class="kd-bc-grille kd-bc-large">
          <section class="kd-bc">
            <h2>Candidatures envoyées par ${parJour ? "jour" : "mois"}</h2>
            <p class="kd-bc-st">Et ce qu'elles sont devenues</p>
            ${total ? `<div class="kd-leg">${leg}</div>${_bilanSvgTranches(t)}` : vide}
          </section>
          <section class="kd-bc">
            <h2>Du CV à l'embauche</h2>
            <p class="kd-bc-st">Combien passent chaque étape</p>
            ${total ? `<div class="kd-hbs kd-hbs-pc">${entonnoir}</div>` : vide}
          </section>
        </div>
        <div class="kd-bc-grille">
          <section class="kd-bc">
            <h2>Ce que sont devenues mes candidatures</h2>
            <p class="kd-bc-st">${_crmPl(total, "candidature", "candidatures")} de la période</p>
            ${total ? `<div class="kd-hbs">${issues.map(([k, l, v]) => barre(l, v, maxIss, k)).join("")}</div>` : vide}
          </section>
          <section class="kd-bc">
            <h2>Où je postule, où ça répond</h2>
            <p class="kd-bc-st">Par source · taux de vraie réponse à droite</p>
            ${sources.length ? `<div class="kd-hbs kd-hbs-pc">${sources.map(([k, v]) => barre(CRM_SOURCES[k], v, maxSrc, "src-" + k, `${v}<small>${Math.round(humaines(k) / v * 100)} % de réponse</small>`)).join("")}</div>` : vide}
          </section>
        </div>
        <div class="kd-bc-grille">
          <section class="kd-bc">
            <h2>Où va mon temps</h2>
            <p class="kd-bc-st">Heures estimées sur la période</p>
            <div class="kd-hbs">${temps.map(([l, m, k]) => barre(l, m, maxT, k, crmDuree(m))).join("")}</div>
          </section>
          <section class="kd-bc">
            <h2>France Travail ou démarches personnelles ?</h2>
            <p class="kd-bc-st">Ce qui a mené à un entretien</p>
            <div class="kd-cmp">
              <div><span>Rendez-vous et ateliers France Travail</span><b>${lien(String(F.impose), "ft-impose")} → ${lien(String(F.entretiens), "ft-entretiens")}</b><span>${F.entretiens > 1 ? "entretiens" : "entretien"}</span></div>
              <div><span>Mes démarches personnelles</span><b>${lien(String(F.perso.demarches), "perso-demarches")} → ${lien(String(F.perso.entretiens), "perso-entretiens")}</b><span>${F.perso.entretiens > 1 ? "entretiens" : "entretien"}</span></div>
            </div>
            <p class="kd-bc-st kd-cmp-pied">Offres proposées par le conseiller : ${lien(String(F.offres), "ft-offres")} → ${lien(_crmPl(F.candidatures, "candidature", "candidatures"), "ft-candidatures")} → ${lien(_crmPl(F.reponses, "réponse", "réponses"), "ft-reponses")}.</p>
          </section>
        </div>
      </div>
    </div>`;
  _tdbRendreDefilement(root, garde);
  const tete = document.querySelector ? document.querySelector("#main-content .crm-head-actions") : null;
  if (tete) tete.innerHTML = "";
}
