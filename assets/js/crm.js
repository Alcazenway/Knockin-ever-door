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
function _crmResume(txt, max = 140) {
  const t = String(txt || "").replace(/\s+/g, " ").trim();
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
      && (t.task_type === "relance" || /^\s*relancer\b/i.test(t.title || ""));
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
  } catch (e) { showToast("Échec : " + (e.message || e), "error"); }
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
    showToast("Échec : " + (e.message || e), "error");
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
async function _crmRemplirLieu(d) {
  const zone = document.getElementById("crm-lieu");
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
    const futur = it.date && it.date > new Date();
    crmEchangeForm(null, id, futur ? { date: new Date().toISOString() } : {});
    return;
  }
  if (it.src !== "task") { showToast("Cet élément vient de l'historique importé.", "error"); return; }
  try {
    await updateTask(_crmRawId(id), { status: "done" });
    showToast("Action terminée ✓");
    await crmLoad(window._crmUser, true);
    _crmRenderShell();
    _simpleRedessiner();
    crmApres(it.dossier, it.company);
  } catch (e) { showToast("Échec : " + (e.message || e), "error"); }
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
  } catch (e) { showToast("Échec : " + (e.message || e), "error"); }
}

async function crmSupprimer(id) {
  const it = _crmGet(id);
  if (!it) return;
  if (it.legacy) { showToast("Élément d'historique : non supprimable ici.", "error"); return; }
  if (!confirm("Supprimer « " + (it.titre || "cet élément") + " » ?")) return;
  try {
    if (it.src === "task") await deleteTask(_crmRawId(id));
    else if (it.src === "appt") {
      if (it.raw.google_event_id && typeof _syncDeleteAppt === "function") await _syncDeleteAppt(it.raw.google_event_id);
      await deleteAppointment(_crmRawId(id));
    }
    showToast("Supprimé");
    await crmRefresh();
  } catch (e) { showToast("Échec : " + (e.message || e), "error"); }
}

// ── Actions en masse ──────────────────────────────────────────
async function crmBulk(action) {
  const ids = Array.from(window._crmSel);
  if (!ids.length) return;
  if (action === "supprimer" && !confirm("Supprimer " + ids.length + " élément(s) ?")) return;
  if (action === "classer" && !confirm("Classer " + ids.length + " dossier(s) sans suite ?")) return;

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
  if (!window._crmDossier) return;
  const c = window._crmCandFiche;
  if (c && window._crm && window._crm.itemById.get(c)) crmOpenDossier(window._crmDossier, null, c);
  else crmOpenDossier(window._crmDossier);
}

function crmOpenDossier(key, focusId, candId) {
  const S = window._crm;
  const d = S && S.dossierByKey.get(key);
  if (!d) return;
  const cand = candId ? S.itemById.get(candId) : null;
  window._crmDossier = key;
  window._crmCandFiche = cand ? cand.id : null;

  const contacts = S.contacts.filter(c => d.companyId && c.company_id === d.companyId);
  const fil = cand ? crmHistoriqueCandidature(S.items, cand.id)
    : d.items.slice().sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));
  // Copie de l'ancien import (même candidature) : rangée sous la candidature, pas comptée deux fois.
  const jumelles = new Map();
  d.items.forEach(i => { if (i._jumelle && i.candId) { if (!jumelles.has(i.candId)) jumelles.set(i.candId, []); jumelles.get(i.candId).push(i); } });
  const filVisible = fil.filter(i => !i._jumelle);
  filVisible.forEach(i => { i._jumelles = jumelles.get(i.id) || null; });
  const todosC = cand ? filVisible.filter(i => i.bucket === "todo" && i.date).sort((a, b) => a.date - b.date) : null;
  const prochaine = cand ? (todosC[0] || null) : d.prochaine;
  const nbOffres = d.items.filter(i => i.src === "appt" && i.canal === "candidature").length;
  const posteC = cand ? String(_simplePoste(cand, d.nom) || "") : "";
  const ka = _crmEsc(key), kc = cand ? _crmEsc(cand.id) : "";

  let panel = document.getElementById("crm-panel");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "crm-panel";
    document.body.appendChild(panel);
  }
  panel.innerHTML = `
    <div class="crm-panel-back" onclick="crmFermerFiche()"></div>
    <div class="crm-panel-box">
      <div class="crm-panel-head">
        <div class="crm-panel-identity">
          <h2>${_crmIdentite(d.companyId, d.nom, 32)}</h2>
          <p>${cand ? _crmChamps(["📨 " + (posteC && posteC !== "—" ? posteC : "Candidature"), _crmJour(cand.date), d.city])
                    : _crmChamps([String(d.poste || "").replace(/^candidature(?: spontan[ée]e)?\s*[—·-]?\s*/i, ""), d.city])}</p>
          ${cand ? `<p class="crm-muted">Historique de cette offre seulement${nbOffres > 1 ? ` · ${nbOffres} offres chez cet employeur` : ""} ·
              <button class="btn btn-ghost btn-sm" onclick="crmOpenDossier('${ka}')">🏢 Fiche entreprise</button></p>` : ""}
        </div>
        <div class="crm-panel-head-act">
          <button class="crm-panel-close" onclick="crmCompanyForm('${_crmEsc(key)}')"
                  title="Modifier la fiche entreprise">✏️</button>
          <button class="crm-panel-close" onclick="crmFermerFiche()" title="Fermer (Échap)" aria-label="Fermer la fiche">✕</button>
        </div>
      </div>

      ${prochaine ? `<div class="crm-panel-next">
          ${_crmChamps([_crmTitreCourt(prochaine.titre, d.nom), _crmJour(prochaine.date)])}
        </div>` : `<div class="crm-panel-next vide">⚠️ Rien de prévu sur ${cand ? "cette candidature" : "ce dossier"}</div>`}

      <div class="crm-panel-contacts">
        ${contacts.map(c => `<div class="crm-contact">
            <strong>${_crmEsc(c.full_name || "Contact")}</strong>
            ${c.role ? `<span>${_crmEsc(c.role)}</span>` : ""}
            ${c.phone ? `<a href="tel:${_crmEsc(c.phone)}">📞 ${_crmEsc(c.phone)}</a>` : ""}
            ${c.email ? `<a href="mailto:${_crmEsc(c.email)}">✉️ ${_crmEsc(c.email)}</a>` : ""}
            <button class="crm-fil-edit" title="Modifier ce contact"
                    onclick="crmContactForm('${_crmEsc(d.companyId || "")}','${_crmEsc(c.id)}')">✏️</button>
          </div>`).join("")}
        <button class="btn btn-ghost btn-sm" onclick="crmContactForm('${_crmEsc(d.companyId || "")}')">
          ＋ Ajouter un contact</button>
      </div>

      <div id="crm-lieu" class="crm-lieu"></div>

      <div class="crm-panel-actions">
        <button class="btn btn-primary btn-sm" onclick="crmEchangeForm('${ka}', null, {candidature:'${kc}'})">＋ Échange</button>
        <button class="btn btn-secondary btn-sm" onclick="crmActionForm('${ka}', null, {candidature:'${kc}'})">＋ Action à faire</button>
      </div>

      ${_simpleBlocStatut(d, cand)}



      <div class="crm-panel-fil">
        ${S.emailError ? `<p role="status">Les e-mails n’ont pas pu être chargés. Réessayez en actualisant.</p>` : ""}
        <div class="crm-panel-fil-titre">${cand ? "Historique de cette offre" : "Historique chronologique"} (${filVisible.length}) · récent → ancien</div>
        ${filVisible.length ? filVisible.map(i => _crmFilItem(i, !cand && nbOffres > 1)).join("") : `<p class="crm-muted">Aucun échange enregistré.</p>`}
      </div>
    </div>`;
  panel.classList.add("open");
  document.body.classList.add("crm-panel-open");
  if (typeof uiDialogOpen === "function") uiDialogOpen(panel, crmFermerFiche);
  if (typeof navFicheOuverte === "function") navFicheOuverte(cand ? "cand:" + _crmRawId(cand.id) : key);
  _crmChargerLieux();
  _crmRemplirLieu(d);
  if (focusId) _crmSurligner(panel, { items: filVisible }, focusId);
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
      ${(it.raw && (it.raw.notes || it.raw.visit_notes)) || it.resume ? `<div class="crm-fil-note" style="white-space:pre-wrap;overflow-wrap:anywhere">${_crmEsc([it.raw && (it.raw.notes || it.raw.visit_notes), it.raw && it.raw.next_step].filter(Boolean).join("\n\n") || it.resume)}</div>` : ""}
      ${it._jumelles ? `<details><summary>Copie de l'ancien import (même candidature)</summary>${it._jumelles.map(x => `<p>${_crmEsc(x.titre)} · ${_crmJour(x.date)} · ${_crmEsc(x.statut)}</p>`).join("")}</details>` : ""}
      ${it.copies ? `<details><summary>${it.copies.length} copie(s) associée(s) — détails conservés</summary>${it.copies.map(x => `<p>${_crmEsc(x.titre)} · ${_crmEsc(x.statut)}<br>${_crmEsc(x.raw && (x.raw.notes || x.raw.visit_notes) || x.resume)}</p>`).join("")}</details>` : ""}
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
      <h2>${edition ? "Modifier l'échange" : "＋ Échange"}</h2>

      <div class="crm-2col">
        <div><label for="crm-e-date">Date</label><input type="date" id="crm-e-date" value="${_crmDateInput(quand)}"></div>
        <div><label for="crm-e-heure">Heure</label><input type="time" id="crm-e-heure" value="${p(quand.getHours())}:${p(quand.getMinutes())}"></div>
      </div>

      <label for="crm-e-societe">Avec qui / quelle entreprise</label>
      <input type="text" id="crm-e-societe" list="crm-societes" autocomplete="off"
             placeholder="Nom de l'entreprise" value="${_crmEsc(nomSoc)}">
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
             value="${_crmEsc(it ? it.titre : "")}">

      <div id="crm-e-url-bloc" ${canal === "candidature" ? "" : "hidden"}>
        <label for="crm-e-url">Lien de l'annonce</label>
        <input type="text" id="crm-e-url" placeholder="https://…" value="${_crmEsc(raw.job_url || "")}">
      </div>

      ${_crmChoixOffre("crm-e-offre", cleOffre, offreInit, canal === "candidature")}

      <label for="crm-e-notes">Ce qui s'est dit</label>
      <textarea id="crm-e-notes" rows="4"
        placeholder="Le compte-rendu, en clair. C'est ce que vous relirez avant le prochain contact.">${_crmEsc(raw.notes || "")}</textarea>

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
    itemId: edition ? itemId : null,
  };
  setTimeout(() => {
    const el = document.getElementById(edition ? "crm-e-notes" : "crm-e-societe");
    if (el && (edition || !d)) el.focus();
  }, 60);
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
  if (!ville) {
    showToast("Indiquez la ville : c'est elle qui situe l'entreprise.", "error");
    const el = document.getElementById("crm-e-ville"); if (el) el.focus();
    return;
  }
  const quand = _crmLireDateHeure("crm-e-date", "crm-e-heure") || new Date();
  const objet = _crmVal("crm-e-objet");
  const notes = _crmVal("crm-e-notes");
  const url   = _crmVal("crm-e-url");
  const qui   = _crmVal("crm-e-contact");
  const choix = _crmChoixCanaux(F.canal).find(c => c.key === F.canal) || CRM_ECHANGE_CHOIX[0];

  const btn = document.getElementById("crm-e-save");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }

  try {
    const companyId  = await _crmEnsureCompany(nom, null, ville);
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
      status:       quand > new Date() ? "scheduled" : "done",
      result:       F.res || (issue ? { positive: "positif", refus: "negatif" }[issue] || "info" : null),
      notes:        notes || null,
      job_url:      choix.key === "candidature" ? (url || null) : null,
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
    showToast("Échec : " + (e.message || e), "error");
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
    showToast(manque ? "Échange enregistré. L'issue sera enregistrée après la mise à jour de la base (1.36)." : "Issue non enregistrée : " + (e.message || e), "error");
  }
}

// Supprimer depuis le formulaire ouvert (ferme la modale d'abord).
async function crmSupprimerDepuisForm(id) {
  closeModal();
  await crmSupprimer(id);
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
             value="${_crmEsc(it ? it.titre : "")}">

      <div class="crm-2col">
        <div><label for="crm-a-date">Date</label><input type="date" id="crm-a-date" value="${_crmDateInput(quand)}"></div>
        <div><label for="crm-a-heure">Heure</label><input type="time" id="crm-a-heure" value="${p(quand.getHours())}:${p(quand.getMinutes())}"></div>
      </div>

      <label for="crm-a-societe">Pour quelle entreprise <span class="crm-opt">(facultatif)</span></label>
      <input type="text" id="crm-a-societe" list="crm-societes-a" autocomplete="off"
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
    const companyId = nom ? await _crmEnsureCompany(nom, null, _crmVal("crm-a-ville")) : null;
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
    showToast("Échec : " + (e.message || e), "error");
  }
}

// ================================================================
// FICHE ENTREPRISE — modification, contacts, fusion des doublons
// ================================================================
function crmCompanyForm(dossierKey) {
  const S = window._crm;
  const d = S && S.dossierByKey.get(dossierKey);
  if (!d) return;
  const c = d.companyId ? (S.companies.find(x => x.id === d.companyId) || {}) : { name: d.nom };
  const STATUTS = [
    { v: "prospect", l: "Piste" }, { v: "active", l: "En cours" },
    { v: "dormant", l: "En veille" }, { v: "closed", l: "Classée" },
  ];
  showModal(`
    <div class="crm-form">
      <h2>Fiche entreprise</h2>
      <p class="crm-muted">${d.companyId ? "" : "Cette entreprise n'existe pas encore en fiche : elle sera créée."}</p>

      <label for="crm-c-nom">Nom</label>
      <input type="text" id="crm-c-nom" value="${_crmEsc(c.name || d.nom)}">

      <div class="crm-2col eq">
        <div><label for="crm-c-ville">Ville</label><input type="text" id="crm-c-ville" value="${_crmEsc(c.city || "")}"></div>
        <div><label for="crm-c-statut">Statut</label>
          <select id="crm-c-statut">
            ${STATUTS.map(s => `<option value="${s.v}" ${(c.status || "prospect") === s.v ? "selected" : ""}>${s.l}</option>`).join("")}
          </select>
        </div>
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
        <button class="btn btn-secondary" onclick="closeModal()">Annuler</button>
        <button class="btn btn-primary" id="crm-c-save"
                onclick="crmCompanySave('${_crmEsc(dossierKey)}')">Enregistrer</button>
      </div>
    </div>`);
}

async function crmCompanySave(dossierKey) {
  const S = window._crm;
  const d = S.dossierByKey.get(dossierKey);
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
    status:  (document.getElementById("crm-c-statut") || {}).value || "prospect",
  };
  const btn = document.getElementById("crm-c-save");
  if (btn) { btn.disabled = true; btn.textContent = "Enregistrement…"; }
  try {
    let id = d.companyId;
    if (id) await updateCompany(id, champs);
    else id = (await createCompany(window._crmUser, champs)).id;
    closeModal();
    showToast("Fiche enregistrée ✓");
    await crmRefresh();
    crmOpenDossier("c:" + id);
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = "Enregistrer"; }
    showToast("Échec : " + (e.message || e), "error");
  }
}

// ── Contacts de l'entreprise ──────────────────────────────────
function crmContactForm(companyId, contactId) {
  const S = window._crm;
  const c = contactId ? (S.contacts.find(x => x.id === contactId) || {}) : {};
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
      <label for="crm-k-notes">Notes <span class="crm-opt">(facultatif)</span></label>
      <textarea id="crm-k-notes" rows="2">${_crmEsc(c.notes || "")}</textarea>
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
    showToast("Échec : " + (e.message || e), "error");
  }
}

async function crmContactDelete(contactId) {
  if (!confirm("Supprimer ce contact ?")) return;
  try {
    await deleteContact(contactId);
    closeModal();
    showToast("Contact supprimé");
    await crmRefresh();
    _crmRouvrirFiche();
  } catch (e) { showToast("Échec : " + (e.message || e), "error"); }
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
  if (!confirm(`Déplacer tout le contenu de « ${src ? src.name : ""} » vers « ${dst ? dst.name : ""} » puis supprimer la première fiche ?`)) return;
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
    showToast("Échec : " + (e.message || e), "error");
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
    case "candidatures": _simpleRenderCandidatures(); break;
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


function _simpleVille(it) {
  const S = window._crm;
  const d = S && S.dossierByKey.get(it.dossier);
  if (d && d.city) return d.city;
  const c = it.companyId && S ? S.companies.find(x => x.id === it.companyId) : null;
  return (c && c.city) || "";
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

// ── Ligne commune (1.32) : Aujourd'hui, Candidatures et Entreprises ──
// Mêmes colonnes partout ; seule la ligne choisie change (dossier, action ou candidature).
const SIMPLE_COLONNES = ["Entreprise", "Commune", "Poste", "Candidature", "Dernier échange", "Prochaine action", "Échéance"];

function _simplePoste(cand, nom) {
  if (!cand) return "—";
  const titre = _crmTitreCourt(String(cand.titre || "").replace(/\s*\(à faire\)\s*$/i, ""), nom);
  const poste = titre.replace(/^candidature(?: spontan[ée]e)?\s*[—·:-]?\s*/i, "").trim();
  return poste && _crmNorm(poste) !== "candidature" ? poste : (/spontan/i.test(titre) ? "Spontanée" : "—");
}

// o = { d, it?, cand?, prochaine?, dernier?, ouvrir?, coche? }
function _simpleLigne(o) {
  const d = o.d || {};
  const it = o.it || null;
  const nom = d.key && d.key !== CRM_SANS_DOSSIER ? d.nom : (it && it.company) || d.nom || "";
  const companyId = d.companyId || (it && it.companyId) || null;
  const ville = d.city || (it ? _simpleVille(it) : "");
  const cand = o.cand !== undefined ? o.cand : d.candidature || null;
  const statut = o.cand !== undefined ? (cand && cand.candStatut) : d.candStatut;
  const dernier = o.dernier !== undefined ? o.dernier : d.dernier || null;
  const proch = o.prochaine !== undefined ? o.prochaine : d.prochaine || null;
  const retard = proch && proch.date && _crmJoursDepuis(proch.date) < 0;
  const canal = dernier ? (CRM_CANAL[dernier.canal] || CRM_CANAL.autre) : null;
  const ouvrir = o.ouvrir || (d.key ? `crmOpenDossier('${_crmEsc(d.key)}')` : "");
  const coche = o.coche === undefined ? "" : `<td class="kd-cell-check">${o.coche}</td>`;
  // Cellule vide marquée : masquée sur mobile pour ne pas empiler des « — ».
  const td = (champ, html, cls = "") => `<td data-field="${champ}" class="${cls}${html === "—" ? " kd-vide" : ""}">${html}</td>`;
  return `<tr onclick="${ouvrir}">${coche}
      <td><button class="kd-open kd-table-open" onclick="event.stopPropagation();${ouvrir}">${_crmIdentite(companyId, nom)}</button></td>
      ${td("Commune", _crmEsc(ville) || "—")}
      ${td("Poste", _crmEsc(_simplePoste(cand, nom)))}
      ${td("Candidature", (cand && _simplePill(statut)) || "—")}
      ${td("Dernier échange", dernier && dernier.date ? `<span title="${_crmEsc(canal.label)}" aria-label="${_crmEsc(canal.label)}">${canal.emoji}</span> ${_crmJourCourt(dernier.date)}` : "—", "kd-nowrap kd-date-cell")}
      ${td("Prochaine action", proch ? _crmEsc(_simpleTitreAccueil(proch) || "—") : "—")}
      ${td("Échéance", proch ? (proch.date ? _crmJour(proch.date) : "Sans date") : "—", `kd-nowrap kd-date-cell${retard ? " kd-rouge" : ""}`)}
    </tr>`;
}

function _simpleTable(lignes, avecCoche) {
  return `<table class="kd-table kd-table-commune">
      <thead><tr>${avecCoche ? `<th scope="col" class="kd-cell-check"><span class="sr-only">Fait</span></th>` : ""}${SIMPLE_COLONNES.map(h => `<th scope="col">${h}</th>`).join("")}</tr></thead>
      <tbody>${lignes}</tbody></table>`;
}

function _simpleDossierDe(it) {
  const S = window._crm;
  return (S && S.dossierByKey.get(it.dossier)) || { key: null, nom: it.company || "", companyId: it.companyId, city: "" };
}

// ── Tableau de bord (1.34, refonte 1.35) ──────────────────────
// Titre = date du jour ; mini-compteurs à droite du titre ; filtres de période ;
// quatre cartes repliables qui tiennent dans la fenêtre (défilement interne).
// Les cartes datées suivent la période ; À faire et En cours montrent l'état courant.
const TDB_MOBILE = "(max-width: 900px)";
const TDB_CARTES = ["reponses", "afaire", "encours", "sansreponse", "realisees"];
const TDB_REPLIE_DEFAUT = { bureau: [], mobile: ["encours", "sansreponse", "realisees"] };
window._tdbReplie = null;            // { bureau: [...], mobile: [...] } — catégories repliées
window._tdbPlageOuverte = false;

function crmTitreJour(d) {
  const t = d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function _tdbMobile() {
  try { return !!(window.matchMedia && window.matchMedia(TDB_MOBILE).matches); } catch (_) { return false; }
}
function _tdbLireReplie() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem("kd-tdb-replie") || "null"); } catch (_) {}
  const ok = a => Array.isArray(a) ? a.filter(x => TDB_CARTES.includes(x)) : null;
  window._tdbReplie = {
    bureau: (v && ok(v.bureau)) || TDB_REPLIE_DEFAUT.bureau.slice(),
    mobile: (v && ok(v.mobile)) || TDB_REPLIE_DEFAUT.mobile.slice(),
  };
}
function _tdbEstOuverte(id) {
  if (!window._tdbReplie) _tdbLireReplie();
  return !window._tdbReplie[_tdbMobile() ? "mobile" : "bureau"].includes(id);
}
function tdbBasculer(id, ouvrir) {
  if (!window._tdbReplie) _tdbLireReplie();
  const mode = _tdbMobile() ? "mobile" : "bureau";
  const liste = window._tdbReplie[mode].filter(x => x !== id);
  const ouverte = ouvrir === undefined ? !_tdbEstOuverte(id) : ouvrir;
  if (!ouverte) liste.push(id);
  window._tdbReplie[mode] = liste;
  try { localStorage.setItem("kd-tdb-replie", JSON.stringify(window._tdbReplie)); } catch (_) {}
  _simpleRenderAujourdhui();
}

// Choix d'une plage de dates : deux calendriers natifs (Du / Au), utilisables au doigt.
function tdbPlageOuvrir() { window._tdbPlageOuverte = true; _simpleRedessiner(); }
function tdbPlageFermer() { window._tdbPlageOuverte = false; _simpleRedessiner(); }
function tdbPlageAppliquer() {
  const deb = document.getElementById("kd-plage-debut"), fin = document.getElementById("kd-plage-fin");
  const plage = _crmActPlage({ debut: deb && deb.value, fin: fin && fin.value });
  if (!plage) { const vide = deb && !deb.value ? deb : fin; if (vide) { vide.setAttribute("aria-invalid", "true"); vide.focus(); } return; }
  window._actPlage = { debut: _crmIsoJour(plage.debut), fin: _crmIsoJour(plage.fin) };
  window._actPeriode = "plage";
  window._tdbPlageOuverte = false;
  _simpleRedessiner();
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

function _simpleRenderAujourdhui() {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  const now = new Date();
  const A = crmActiviteRecente(S.items, window._actPeriode, now, window._actPlage);
  const MAX = 200;

  const todo = S.items.filter(i => i.bucket === "todo")
    .sort((a, b) => (a.date ? a.date.getTime() : 9e15) - (b.date ? b.date.getTime() : 9e15));
  // 1.41 : un dossier dont la dernière démarche est restée sans réponse (plus de 30 jours, rien depuis) passe dans « Ghosté ».
  const fantomes = crmDossiersSansReponse(S, now);
  const SR = crmSansReponse(S.items, window._actPeriode, now, window._actPlage);
  const enCours = S.dossiers.filter(d => _crmDossierReel(d) && d.vivant && !fantomes.has(d.key))
    .sort((a, b) => {
      const da = a.prochaine ? a.prochaine.date.getTime() : (a.dernier && a.dernier.date ? -a.dernier.date.getTime() : 9e15);
      const db = b.prochaine ? b.prochaine.date.getTime() : (b.dernier && b.dernier.date ? -b.dernier.date.getTime() : 9e15);
      return da - db;
    });
  const entretiens = S.items.filter(i => i.src === "appt" && i.canal === "entretien"
    && i.statut === "scheduled" && i.date && _crmJoursDepuis(i.date) >= 0);

  const voir = it => `crmVoirActivite('${_crmEsc(it.id)}')`;
  const sub = parts => parts.filter(Boolean).join(`<span class="kd-li-sep" aria-hidden="true"> · </span>`);
  const ligne = _tdbLi;
  const nomHtml = (it, taille) => it.company ? _crmIdentite(it.companyId, it.company, taille) : "";
  const quand = (d, cls = "") => `<span class="kd-li-date${cls}">${d}</span>`;
  const aucune = `<p class="kd-act-aucune">Aucune</p>`;
  const plus = (n, cible) => n > MAX ? `<button class="kd-plus kd-plus-table" onclick="${cible}">+ ${n - MAX}</button>` : "";

  // Réponses reçues
  const ligneReponse = r => ligne({
    ouvrir: voir(r.it),
    titre: _crmIdentite(r.it.companyId, r.it.company || "Sans entreprise"),
    sub: sub([_crmEsc(_simplePoste(r.cand, r.it.company)).replace(/^—$/, ""), `<span class="kd-li-resume">${_crmEsc(r.resume)}</span>`,
      r.suite ? `<span class="kd-li-suite">→ ${_crmEsc(r.suite)}</span>` : ""]),
    side: quand(_crmActJour(r.date) + (_crmHeure(r.date) ? " · " + _crmHeure(r.date) : "")) + (_simplePill(r.issue) || ""),
  });
  const TRI_REP = [
    { k: "entreprise", label: "Entreprise", val: r => r.it.company || "" },
    { k: "poste", label: "Poste", val: r => _kdPosteTri(_simplePoste(r.cand, r.it.company)) },
    { k: "date", label: "Date", type: "date", cote: "side", val: r => r.date },
    { k: "statut", label: "Statut", cote: "side", val: r => _kdLibelleStatut(r.issue) },
  ];
  const reponses = A.reponses.length ? _kdTrier("tdb-reponses", A.reponses, TRI_REP).map(ligneReponse).join("") : aucune;

  // Actions à faire : en retard d'abord (date rouge), puis à venir, puis sans date.
  const ouvrirItem = it => it.legacy ? `crmOpenDossier('${_crmEsc(it.dossier)}')` : it.src === "task" ? `crmActionForm(null,'${_crmEsc(it.id)}')` : `crmEchangeForm(null,'${_crmEsc(it.id)}')`;
  const ligneTodo = it => {
    const retard = it.date && _crmJoursDepuis(it.date) < 0;
    const titre = _simpleTitreAccueil(it);
    return ligne({
      ouvrir: ouvrirItem(it),
      lead: it.src === "task"
        ? `<button class="kd-check" title="C'est fait" aria-label="Marquer fait : ${_crmEsc(it.company || "")} · ${_crmEsc(titre)}" onclick="event.stopPropagation();crmFait('${_crmEsc(it.id)}')">✓</button>`
        : `<span class="kd-check vide" aria-hidden="true">${(CRM_CANAL[it.canal] || CRM_CANAL.autre).emoji}</span>`,
      titre: it.company ? _crmIdentite(it.companyId, it.company) : `<strong>${_crmEsc(titre || "Action")}</strong>`,
      sub: it.company ? _crmEsc(titre) : "",
      side: quand(it.date ? _crmJour(it.date) : "Sans date", ` kd-echeance${retard ? " kd-rouge" : ""}`),
    });
  };
  const TRI_TODO = [
    { k: "entreprise", label: "Entreprise", val: it => it.company || "" },
    { k: "action", label: "Action", val: it => _simpleTitreAccueil(it) },
    { k: "echeance", label: "Échéance", type: "date", premier: "asc", cote: "side", val: it => it.date },
  ];
  const aFaire = todo.length ? _kdTrier("tdb-afaire", todo, TRI_TODO).slice(0, MAX).map(ligneTodo).join("") + plus(todo.length, "window._crmTab='todo';navigate('suivi')") : aucune;

  // En cours : dossiers ouverts, statut de la candidature et dernier échange.
  const ligneCours = d => {
    const dern = d.dernier && d.dernier.date ? d.dernier : null;
    const canal = dern ? (CRM_CANAL[dern.canal] || CRM_CANAL.autre) : null;
    const poste = d.candidature ? _simplePoste(d.candidature, d.nom) : "";
    return ligne({
      ouvrir: `crmOpenDossier('${_crmEsc(d.key)}')`,
      titre: _crmIdentite(d.companyId, d.nom),
      sub: poste && poste !== "—" ? _crmEsc(poste) : "",
      side: (dern ? quand(`<span title="${_crmEsc(canal.label)}" aria-label="${_crmEsc(canal.label)}">${canal.emoji}</span> ${_crmJourCourt(dern.date)}`) : "")
        + ((d.candidature && _simplePill(d.candStatut)) || ""),
    });
  };
  const TRI_COURS = [
    { k: "entreprise", label: "Entreprise", val: d => d.nom },
    { k: "poste", label: "Poste", val: d => d.candidature ? _kdPosteTri(_simplePoste(d.candidature, d.nom)) : "" },
    { k: "dernier", label: "Dernier échange", type: "date", cote: "side", val: d => d.dernier && d.dernier.date },
    { k: "statut", label: "Statut", cote: "side", val: d => d.candidature ? _kdLibelleStatut(d.candStatut) : "" },
  ];
  const cours = enCours.length ? _kdTrier("tdb-encours", enCours, TRI_COURS).slice(0, MAX).map(ligneCours).join("") + plus(enCours.length, "navigate('entreprises')") : aucune;

  // Ghosté (1.41, renommée 1.42) : démarches restées sans aucune réponse humaine plus de 30 jours après (règle : crmSansReponseTout).
  const ligneSR = r => {
    const t = CRM_SR_TYPES[r.type] || CRM_SR_TYPES.relance;
    const objet = r.type === "candidature" ? _simplePoste(r.it, r.it.company) : r.type === "relance" ? "" : _simpleTitreAccueil(r.it);
    return ligne({
      ouvrir: voir(r.it),
      lead: `<span class="kd-li-type" title="${_crmEsc(t.label)}" aria-hidden="true">${t.emoji}</span>`,
      titre: _crmIdentite(r.it.companyId, r.it.company || "Sans entreprise"),
      sub: sub([_crmEsc(t.label), objet && objet !== "—" && _crmNorm(objet) !== _crmNorm(t.label) ? _crmEsc(objet) : "",
        r.type === "candidature" && crmCandidatureHistorique(r.it) ? `<span class="kd-li-histo" title="Importée de l'ancien tableau Excel : la réponse n'y était pas suivie">historique</span>` : ""]),
      side: quand(_crmJour(r.date)) + `<span class="kd-li-attente" title="Jours depuis la démarche">${r.jours} j</span>`,
    });
  };
  const TRI_SR = [
    { k: "entreprise", label: "Entreprise", val: r => r.it.company || "" },
    { k: "demarche", label: "Démarche", val: r => (CRM_SR_TYPES[r.type] || {}).label || "" },
    { k: "date", label: "Date", type: "date", cote: "side", val: r => r.date },
    { k: "attente", label: "Attente", type: "nombre", cote: "side", val: r => r.jours },
  ];
  const srResume = SR.liste.length ? `<p class="kd-sr-resume">${[
    SR.candidatures ? _crmPl(SR.candidatures, "candidature", "candidatures") + (SR.historiques ? ` (dont ${SR.historiques} ${SR.historiques > 1 ? "historiques" : "historique"})` : "") : "",
    SR.autres ? _crmPl(SR.autres, "relance, message ou appel", "relances, messages ou appels") : ""].filter(Boolean).join(" · ")}</p>` : "";
  const sansReponse = SR.liste.length ? srResume + _kdTrier("tdb-sansreponse", SR.liste, TRI_SR).map(ligneSR).join("") : aucune;

  // Actions réalisées : lots par jour et par type, dépliables.
  const typeDe = lot => CRM_ACT_TYPES[lot.type] || CRM_ACT_TYPES.echange;
  const detailDe = it => { const d = it.canal === "candidature" ? _simplePoste(it, it.company) : _crmActDetail(it); return d && d !== "—" ? d : ""; };
  const lotHtml = lot => {
    const t = typeDe(lot);
    const lead = `<span class="kd-li-type" aria-hidden="true">${t.emoji}</span>`;
    if (lot.items.length === 1) {
      const it = lot.items[0], detail = detailDe(it);
      return ligne({
        ouvrir: voir(it), lead,
        titre: it.company ? nomHtml(it) : `<strong>${_crmEsc(detail || t.un)}</strong>`,
        sub: sub([_crmEsc(t.un), it.company && _crmNorm(detail) !== _crmNorm(t.un) ? _crmEsc(detail) : ""]),
        side: quand(_crmActJour(lot.jour)),
      });
    }
    const noms = Array.from(new Set(lot.items.map(it => it.company || "Sans entreprise")));
    const apercu = noms.slice(0, 3).join(", ") + (noms.length > 3 ? " +" + (noms.length - 3) : "");
    const enfants = lot.items.map(it => ligne({
      ouvrir: voir(it), cls: "kd-li-enfant",
      titre: it.company ? nomHtml(it) : `<strong>${_crmEsc(detailDe(it) || t.un)}</strong>`,
      sub: it.company ? _crmEsc(detailDe(it)) : "",
    })).join("");
    return `<details class="kd-lot" data-lot="${_crmEsc(lot.cle)}" ontoggle="crmActToggle(this)"${window._actOuverts.has(lot.cle) ? " open" : ""}>
        <summary class="kd-li">
          <div class="kd-li-lead">${lead}</div>
          <div class="kd-li-main"><strong class="kd-li-nom">${_crmEsc(crmActLibelleLot(lot))}</strong><div class="kd-li-sub">${_crmEsc(apercu)}</div></div>
          <div class="kd-li-side">${quand(_crmActJour(lot.jour))}<span class="kd-lot-chevron" aria-hidden="true"></span></div>
        </summary>
        <div class="kd-lot-corps">${enfants}</div>
      </details>`;
  };
  const TRI_FAIT = [
    { k: "type", label: "Type", val: lot => crmActLibelleLot(lot) },
    { k: "entreprise", label: "Entreprise", val: lot => (lot.items.find(it => it.company) || {}).company || "" },
    { k: "date", label: "Date", type: "date", cote: "side", val: lot => lot.jour },
  ];
  const realisees = A.lots.length ? _kdTrier("tdb-realisees", A.lots, TRI_FAIT).map(lotHtml).join("") : aucune;
  const TRIS = {
    reponses: A.reponses.length ? _kdTriBarre("tdb-reponses", TRI_REP) : "",
    afaire: todo.length ? _kdTriBarre("tdb-afaire", TRI_TODO, true) : "",
    encours: enCours.length ? _kdTriBarre("tdb-encours", TRI_COURS) : "",
    sansreponse: SR.liste.length ? _kdTriBarre("tdb-sansreponse", TRI_SR, true) : "",
    realisees: A.lots.length ? _kdTriBarre("tdb-realisees", TRI_FAIT, true) : "",
  };

  // Mini-compteurs (dans l'en-tête de page, à droite du titre)
  const mini = (n, un, plusieurs, cible) => `<button class="kd-mini" onclick="${cible}"><b>${n}</b> ${n > 1 ? plusieurs : un}</button>`;
  const minis = `<div class="kd-minis">
      ${mini(A.compteurs.candidatures, "candidature", "candidatures", "navigate('candidatures')")}
      ${mini(A.compteurs.reponses, "réponse", "réponses", "tdbBasculer('reponses',true)")}
      ${mini(entretiens.length, "entretien", "entretiens", "navigate('candidatures')")}
      ${mini(todo.length, "à faire", "à faire", "tdbBasculer('afaire',true)")}
      <button class="kd-mini kd-mini-bilan" onclick="navigate('bilan')" title="Bilan des réponses et des efforts">Bilan →</button>
    </div>`;

  const carte = (id, titre, n, corps) => {
    const ouverte = _tdbEstOuverte(id);
    return `
      <section class="kd-carte kd-carte-${id} ${ouverte ? "ouverte" : "repliee"}" id="kd-carte-${id}">
        <h2 class="kd-carte-tete"><button type="button" aria-expanded="${ouverte}" aria-controls="kd-corps-${id}" onclick="tdbBasculer('${id}')">
          <span class="kd-carte-point" aria-hidden="true"></span><span class="kd-carte-titre">${titre}</span><span class="kd-carte-n">${n}</span><span class="kd-chevron" aria-hidden="true"></span>
        </button></h2>
        ${ouverte ? TRIS[id] || "" : ""}
        <div class="kd-carte-corps" id="kd-corps-${id}"${ouverte ? "" : " hidden"}>${corps}</div>
      </section>`;
  };
  const enPlage = A.periode === "plage";
  const bouton = (k, lab) => {
    const on = A.periode === k || (k === "plage" && window._tdbPlageOuverte);
    const texte = k === "plage" && enPlage ? "📅 " + crmPlageLibelle(window._actPlage, now) : k === "plage" ? "📅 " + lab : lab;
    return `<button class="crm-pill ${on ? "on" : ""}" aria-pressed="${A.periode === k}"${k === "plage" ? ` aria-haspopup="dialog" aria-expanded="${!!window._tdbPlageOuverte}"` : ""} data-periode="${k}" onclick="homeSetPeriode('${k}')">${_crmEsc(texte)}</button>`;
  };
  let plage = "";
  if (window._tdbPlageOuverte) {
    const fin = new Date(A.fin); fin.setDate(fin.getDate() - 1);
    plage = `<div class="kd-plage-fond" onclick="tdbPlageFermer()"></div>
      <div class="kd-plage" role="dialog" aria-modal="true" aria-label="Choisir une période" onkeydown="if(event.key==='Escape')tdbPlageFermer();if(event.key==='Enter')tdbPlageAppliquer()">
        <div class="kd-plage-champs">
          <label>Du<input type="date" id="kd-plage-debut" value="${_crmIsoJour(A.debut)}" max="${_crmIsoJour(now)}"></label>
          <span class="kd-plage-fleche" aria-hidden="true">→</span>
          <label>Au<input type="date" id="kd-plage-fin" value="${_crmIsoJour(fin)}" max="${_crmIsoJour(now)}"></label>
        </div>
        <div class="kd-plage-btns"><button type="button" class="btn btn-secondary" onclick="tdbPlageFermer()">Annuler</button><button type="button" class="btn btn-primary" onclick="tdbPlageAppliquer()">Appliquer</button></div>
      </div>`;
  }

  // Conserver les défilements internes au rafraîchissement.
  const garde = {};
  if (root.querySelectorAll) root.querySelectorAll(".kd-carte-corps, .kd-periodes, .kd-tri").forEach(el => { garde[el.id || el.className] = [el.scrollTop, el.scrollLeft]; });

  root.innerHTML = `
    <div class="kd-tdb-tete">
      <div class="kd-periodes" id="kd-periodes" role="group" aria-label="Période">${CRM_PERIODES.map(([k, lab]) => bouton(k, lab)).join("")}</div>
      ${plage}
    </div>
    <div class="kd-tdb">
      <div class="kd-tdb-col">
        ${carte("reponses", "Réponses reçues", A.reponses.length, reponses)}
        ${carte("encours", "En cours", enCours.length, cours)}
        ${carte("sansreponse", "Ghosté", SR.liste.length, sansReponse)}
      </div>
      <div class="kd-tdb-col">
        ${carte("afaire", "Actions à faire", todo.length, aFaire)}
        ${carte("realisees", "Actions réalisées", A.compteurs.actions, realisees)}
      </div>
    </div>`;

  const tete = document.querySelector ? document.querySelector("#main-content .crm-head-actions") : null;
  if (tete) tete.innerHTML = minis; else root.insertAdjacentHTML && root.insertAdjacentHTML("afterbegin", minis);
  if (root.querySelectorAll) {
    root.querySelectorAll(".kd-carte-corps, .kd-periodes, .kd-tri").forEach(el => { const g = garde[el.id || el.className]; if (g) { el.scrollTop = g[0]; el.scrollLeft = g[1]; } });
    const per = root.querySelector(".kd-periodes"), act = per && per.querySelector(".crm-pill.on");
    if (per && act && !garde["kd-periodes"]) per.scrollLeft = Math.max(0, act.offsetLeft - per.clientWidth / 2 + act.clientWidth / 2);
    const champ = window._tdbPlageOuverte && document.getElementById("kd-plage-debut");
    if (champ) champ.focus();
  }
}

// Ancien sélecteur d'onglet (1.31-1.33) : conservé pour les liens existants.
function homeSetOnglet() { _simpleRenderAujourdhui(); }

// ── Activité datée du tableau de bord (1.33, périodes 1.34) ──
// Réponses d'employeurs et actions réalisées regroupées par jour et par type.
// Logique pure (crmActiviteRecente) séparée du rendu pour être testée.
const CRM_PERIODES = [["aujourdhui", "Aujourd'hui"], ["hier", "Hier"], ["avanthier", "Avant-hier"],
  ["semaine", "Cette semaine"], ["semainederniere", "Semaine dernière"], ["mois", "Ce mois-ci"],
  ["moisdernier", "Mois dernier"], ["annee", "Cette année"], ["plage", "Choisir date"]];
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
  const lundi = jour(-((auj.getDay() + 6) % 7));
  const y = auj.getFullYear(), m = auj.getMonth();
  switch (periode) {
    case "aujourdhui":      return { debut: auj, fin: jour(1) };
    case "hier":            return { debut: jour(-1), fin: auj };
    case "avanthier":       return { debut: jour(-2), fin: jour(-1) };
    case "semainederniere": { const d = new Date(lundi); d.setDate(d.getDate() - 7); return { debut: d, fin: lundi }; }
    case "mois":            return { debut: new Date(y, m, 1), fin: jour(1) };
    case "moisdernier":     return { debut: new Date(y, m - 1, 1), fin: new Date(y, m, 1) };
    case "annee":           return { debut: new Date(y, 0, 1), fin: jour(1) };
    case "plage": {
      const p = _crmActPlage(plage);
      if (p) { const f = new Date(p.fin); f.setDate(f.getDate() + 1); return { debut: p.debut, fin: f }; }
    }
  }
  return { debut: lundi, fin: jour(1) };   // Cette semaine : lundi → aujourd'hui inclus
}

function _crmActPeriode(p, plage = null) {
  if (p === "plage") return _crmActPlage(plage) ? "plage" : "semaine";
  return CRM_PERIODES.some(([k]) => k === p) ? p : "semaine";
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
  return {
    periode, debut, fin, reponses, lots,
    compteurs: { reponses: reponses.length, actions: nbActions,
                 candidatures: lots.filter(l => l.type === "candidature").reduce((n, l) => n + l.items.length, 0) },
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
  window._crmTab = "done"; navigate("suivi");
}

function homeSetPeriode(p) {
  if (p === "plage") { tdbPlageOuvrir(); return; }
  window._actPeriode = _crmActPeriode(p);
  window._tdbPlageOuverte = false;
  _simpleRedessiner();
}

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
  if (document.querySelector("#modal-overlay.show, #crm-panel.open, .kd-plage")) return;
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
  _tdbLireReplie();
  // Passage bureau ↔ mobile : chaque format garde ses catégories repliées.
  try {
    const mq = window.matchMedia(TDB_MOBILE);
    const relancer = () => { if (window._simpleEcran === "aujourdhui") _simpleRedessiner(); };
    if (mq.addEventListener) mq.addEventListener("change", relancer); else if (mq.addListener) mq.addListener(relancer);
  } catch (_) {}
}

// ── 📨 Candidatures ───────────────────────────────────────────
async function renderCandidatures(userId) {
  if (await _simpleOuvrir(userId, "candidatures", "📨 Candidatures", "", "")) {
    _simpleRenderCandidatures();
  }
}

function candSetFiltre(f) { window._candFiltre = f; window._candLimite = 200; _simpleRenderCandidatures(); _crmNavSync(); }
function candSetQuery(v) {
  window._candQuery = v || ""; window._candLimite = 200;
  _simpleRenderCandidatures(); _crmNavSync();
  const q = document.getElementById("kd-cand-q");
  if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}
function candPlus() { window._candLimite += 200; _simpleRenderCandidatures(); }

window._candIssue = "";   // filtre posé depuis le Bilan (issue de la réponse), vide = aucun

function candSetIssue(k) { window._candIssue = k || ""; window._candLimite = 200; _simpleRenderCandidatures(); _crmNavSync(); }

// L'adresse suit les filtres (retour navigateur, rechargement) ; sans effet hors navigateur.
function _crmNavSync() { if (typeof navSynchroniser === "function") navSynchroniser(); }

// Issue de la réponse en clair, avec sa couleur (grille 1.36).
function _crmIssueHtml(it) {
  const I = _crmIssues();
  const m = it && it.issue && I[it.issue];
  return m ? `<span class="kd-issue" style="--kd-issue:${m.couleur}">${_crmEsc(m.label)}</span>` : "";
}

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
function _simpleRenderCandidatures() {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  const toutes = _simpleCandidatures().sort((a, b) => (b.date ? b.date.getTime() : 0) - (a.date ? a.date.getTime() : 0));
  const ST = _simpleStatuts(), I = _crmIssues();
  const compte = {};
  toutes.forEach(c => { compte[c.candStatut] = (compte[c.candStatut] || 0) + 1; });
  const q = _crmNorm(window._candQuery);
  const liste = toutes.filter(c => (window._candFiltre === "all" || c.candStatut === window._candFiltre)
    && (!window._candIssue || c.issue === window._candIssue)
    && (!q || _crmNorm([c.company, c.titre, _simpleVille(c), c.raw && c.raw.platform].join(" ")).includes(q)));
  const COLS = [
    { k: "entreprise", label: "Entreprise", val: c => c.company || "" },
    { k: "poste", label: "Poste", val: c => _kdPosteTri(_simplePoste(c, c.company)) },
    { k: "commune", label: "Commune", val: c => _simpleVille(c) },
    { k: "reponse", label: "Réponse", val: _kdLibelleIssue },
    { k: "date", label: "Date", type: "date", cote: "side", val: c => c.date },
    { k: "statut", label: "Statut", cote: "side", val: c => _kdLibelleStatut(c.candStatut) },
  ];
  const triee = _kdTrier("candidatures", liste, COLS);

  const ligne = c => {
    const d = _simpleDossierDe(c);
    const ouvrir = d.key ? `crmOuvrirCandidature('${_crmEsc(c.id)}')` : `crmEchangeForm(null,'${_crmEsc(c.id)}')`;
    const poste = _simplePoste(c, c.company);
    return _tdbLi({
      ouvrir,
      titre: _crmIdentite(c.companyId, c.company || "Sans entreprise"),
      sub: _tdbSub([poste !== "—" ? _crmEsc(poste) : "", _crmEsc(_simpleVille(c)), _crmIssueHtml(c)]),
      side: `<span class="kd-li-date">${c.date ? _crmJour(c.date) : "—"}</span>` + (_simplePill(c.candStatut) || ""),
    });
  };
  const pill = (on, clic, texte) => `<button class="crm-pill ${on ? "on" : ""}" aria-pressed="${on}" onclick="${clic}">${texte}</button>`;
  const issue = window._candIssue && I[window._candIssue];
  const garde = _tdbGarderDefilement(root);
  root.innerHTML = `
    <div class="kd-tdb-tete kd-liste-tete">
      <input id="kd-cand-q" class="crm-search kd-liste-q" type="search" autocomplete="off"
             aria-label="Rechercher une candidature" placeholder="🔎 Entreprise, commune, poste…" value="${_crmEsc(window._candQuery)}"
             oninput="candSetQuery(this.value)">
      <div class="kd-periodes" role="group" aria-label="Statut">
        ${pill(window._candFiltre === "all", "candSetFiltre('all')", `Toutes (${toutes.length})`)}
        ${Object.keys(ST).map(k => pill(window._candFiltre === k, `candSetFiltre('${k}')`, `${ST[k].emoji} ${ST[k].label} (${compte[k] || 0})`)).join("")}
        ${issue ? `<button class="crm-pill on kd-pill-issue" style="--kd-issue:${issue.couleur}" aria-label="Retirer le filtre ${_crmEsc(issue.label)}" onclick="candSetIssue('')">${_crmEsc(issue.label)} ✕</button>` : ""}
      </div>
    </div>
    <div class="kd-tdb kd-tdb-une">
      <section class="kd-carte kd-carte-liste ouverte" aria-label="Candidatures">
        ${liste.length ? _kdTriBarre("candidatures", COLS) : ""}
        <div class="kd-carte-corps" id="kd-corps-cand">
          ${liste.length ? triee.slice(0, window._candLimite).map(ligne).join("")
            + (liste.length > window._candLimite ? `<button class="kd-plus kd-plus-table" onclick="candPlus()">+ ${liste.length - window._candLimite}</button>` : "")
          : _crmListeVide(toutes.length, window._candQuery || window._candIssue || window._candFiltre !== "all",
              "candidature", "candidatures", "window._candQuery='';window._candIssue='';candSetFiltre('all')")}
        </div>
      </section>
    </div>`;
  _tdbRendreDefilement(root, garde);
}

// État vide d'une liste : rien d'enregistré, ou rien qui corresponde aux filtres (avec de quoi les retirer).
function _crmListeVide(total, filtre, un, plusieurs, effacer) {
  if (!total) return `<p class="kd-act-aucune">Aucune ${un} enregistrée pour l'instant.</p>`;
  if (!filtre) return `<p class="kd-act-aucune">Aucune ${un}</p>`;
  return `<div class="kd-act-aucune kd-vide-filtre"><p>Aucune ${un} ne correspond à ces filtres.</p>
    <button type="button" class="btn btn-ghost btn-sm" onclick="${effacer}">Afficher toutes les ${plusieurs}</button></div>`;
}

// Conserver les défilements internes quand la page se redessine.
function _tdbGarderDefilement(root) {
  const garde = {};
  if (root.querySelectorAll) root.querySelectorAll(".kd-carte-corps, .kd-periodes, .kd-bl, .kd-tri").forEach(el => { garde[el.id || el.className] = [el.scrollTop, el.scrollLeft]; });
  return garde;
}
function _tdbRendreDefilement(root, garde) {
  if (!root.querySelectorAll) return;
  root.querySelectorAll(".kd-carte-corps, .kd-periodes, .kd-bl, .kd-tri").forEach(el => { const g = garde[el.id || el.className]; if (g) { el.scrollTop = g[0]; el.scrollLeft = g[1]; } });
}

// ── 🏢 Entreprises ────────────────────────────────────────────
async function renderEntreprises(userId) {
  if (await _simpleOuvrir(userId, "entreprises", "🏢 Entreprises", "", "")) {
    _simpleRenderEntreprises();
  }
}

function entSetQuery(v) {
  window._entQuery = v || "";
  _simpleRenderEntreprises(); _crmNavSync();
  const q = document.getElementById("kd-ent-q");
  if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
}
function entSetFiltre(f) { window._entFiltre = f; _simpleRenderEntreprises(); _crmNavSync(); }

function _simpleRenderEntreprises() {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  const reels = S.dossiers.filter(_crmDossierReel);
  const nbVivants = reels.filter(d => d.vivant).length;
  // Rien en cours : on montre toutes les entreprises plutôt qu'une page vide.
  if (!nbVivants && window._entFiltre === "vivant") window._entFiltre = "all";
  const q = _crmNorm(window._entQuery);
  const liste = reels.filter(d => (q || window._entFiltre === "all" || d.vivant) && (!q || d.recherche.includes(q)))
    .sort((a, b) => (b.vivant - a.vivant)
      || ((b.dernier && b.dernier.date ? b.dernier.date.getTime() : 0) - (a.dernier && a.dernier.date ? a.dernier.date.getTime() : 0)));
  const COLS = [
    { k: "entreprise", label: "Entreprise", val: d => d.nom },
    { k: "commune", label: "Commune", val: d => d.city || "" },
    { k: "poste", label: "Poste", val: d => d.candidature ? _kdPosteTri(_simplePoste(d.candidature, d.nom)) : "" },
    { k: "prochaine", label: "Prochaine action", type: "date", premier: "asc", val: d => d.prochaine && d.prochaine.date },
    { k: "dernier", label: "Dernier échange", type: "date", cote: "side", val: d => d.dernier && d.dernier.date },
    { k: "statut", label: "Statut", cote: "side", val: d => d.candidature ? _kdLibelleStatut(d.candStatut) : "" },
  ];
  const triee = _kdTrier("entreprises", liste, COLS);
  const ligne = d => {
    const dern = d.dernier && d.dernier.date ? d.dernier : null;
    const canal = dern ? (CRM_CANAL[dern.canal] || CRM_CANAL.autre) : null;
    const proch = d.prochaine;
    const retard = proch && proch.date && _crmJoursDepuis(proch.date) < 0;
    const poste = d.candidature ? _simplePoste(d.candidature, d.nom) : "";
    return _tdbLi({
      ouvrir: `crmOpenDossier('${_crmEsc(d.key)}')`,
      titre: _crmIdentite(d.companyId, d.nom),
      sub: _tdbSub([_crmEsc(d.city), poste && poste !== "—" ? _crmEsc(poste) : "",
        proch ? `<span class="kd-li-suite">→ ${_crmEsc(_simpleTitreAccueil(proch))}${proch.date ? ` <span class="${retard ? "kd-rouge" : ""}">${_crmJourCourt(proch.date)}</span>` : ""}</span>` : ""]),
      side: (dern ? `<span class="kd-li-date"><span title="${_crmEsc(canal.label)}" aria-label="${_crmEsc(canal.label)}">${canal.emoji}</span> ${_crmJourCourt(dern.date)}</span>` : "")
        + ((d.candidature && _simplePill(d.candStatut)) || ""),
    });
  };
  const pill = (on, clic, texte) => `<button class="crm-pill ${on ? "on" : ""}" aria-pressed="${on}" onclick="${clic}">${texte}</button>`;
  const garde = _tdbGarderDefilement(root);
  root.innerHTML = `
    <div class="kd-tdb-tete kd-liste-tete">
      <input id="kd-ent-q" class="crm-search kd-liste-q" type="search" autocomplete="off"
             aria-label="Rechercher dans toutes les entreprises" placeholder="🔎 Toutes les entreprises : nom, commune, historique…" value="${_crmEsc(window._entQuery)}"
             oninput="entSetQuery(this.value)">
      <div class="kd-periodes" role="group" aria-label="Filtre">
        ${pill(window._entFiltre === "vivant", "entSetFiltre('vivant')", `🔄 En cours (${nbVivants})`)}
        ${pill(window._entFiltre === "all", "entSetFiltre('all')", `Toutes (${reels.length})`)}
      </div>
    </div>
    <div class="kd-tdb kd-tdb-une">
      <section class="kd-carte kd-carte-liste ouverte" aria-label="Entreprises">
        ${liste.length ? _kdTriBarre("entreprises", COLS) : ""}
        <div class="kd-carte-corps" id="kd-corps-ent">
          ${liste.length ? triee.slice(0, 400).map(ligne).join("") : _crmListeVide(reels.length, !!q,
              "entreprise", "entreprises", "window._entQuery='';entSetFiltre('all')")}
        </div>
      </section>
    </div>`;
  _tdbRendreDefilement(root, garde);
}

// ── Fiche entreprise : bloc statut de la candidature ─────────
function _simpleBlocStatut(d, cand) {
  const k = _crmEsc(d.key);
  if (!_crmDossierReel(d)) return "";
  // 1.44 : sur la fiche d'une candidature, le statut est celui de CETTE candidature.
  const c = cand || d.candidature, st = c ? c.candStatut : null, kc = cand ? `,'${_crmEsc(cand.id)}'` : "";
  if (!c) {
    return `<div class="kd-fiche-statut">
      <span class="crm-muted">Pas encore de candidature enregistrée.</span>
      <button class="btn btn-ghost btn-sm" onclick="crmEchangeForm('${k}', null, {canal:'candidature'})">＋ Candidature</button>
    </div>`;
  }
  const ST = _simpleStatuts();
  const boutons = [
    ["reponse", "📩 Réponse reçue"], ["entretien", "🤝 Entretien prévu"], ["refus", "❌ Refus"],
    ["sans_suite", "📁 Sans suite"], ["embauche", "🎉 Embauché"],
  ].filter(([s]) => s !== st);
  return `<div class="kd-fiche-statut">
    <div><span class="kd-field">Candidature</span><span class="kd-field">${_crmJour(c.date)}</span><span class="kd-field">${_simplePill(st)}</span></div>
    <div class="kd-fiche-btns">
      ${boutons.map(([s, lab]) => `<button class="btn btn-ghost btn-sm" title="${ST[s] ? ST[s].label : s}"
          onclick="crmCandStatut('${k}','${s}'${kc})">${lab}</button>`).join("")}
    </div>
  </div>`;
}

// Change le statut de la candidature d'un dossier.
async function crmCandStatut(dossierKey, statut, candId) {
  const S = window._crm;
  const d = S && S.dossierByKey.get(dossierKey);
  const cible = candId ? S && S.itemById.get(candId) : d && d.candidature;
  if (!d || !cible) return;
  const res = { refus: "negatif", reponse: "positif", entretien: "positif", embauche: "positif" }[statut];
  try {
    const champs = { cand_status: statut };
    if (res) champs.result = res;
    await updateAppointment(_crmRawId(cible.id), champs);
    const m = _simpleStatuts()[statut];
    showToast("Statut : " + (m ? m.label : statut));
    await crmRefresh();
    if (statut === "entretien") {
      // Proposer tout de suite de noter la date de l'entretien.
      crmEchangeForm(dossierKey, null, { canal: "entretien", date: _crmPlusJours(1).toISOString(), candidature: cible.id });
    } else _crmRouvrirFiche();
  } catch (e) { showToast("Échec : " + (e.message || e), "error"); }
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
        <details class="kd-details"><summary>Inscrire un envoi en ligne de commande</summary>
          <pre>node scripts/inscrire_envoi.mjs --nom "Agence Exemple" --commune "Sète" --email contact@exemple.fr --poste "Assistant administratif" --date 2026-12-08T10:15 --id-message &lt;id Gmail&gt; --lot 1</pre>
        </details>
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
          <a class="btn btn-ghost btn-sm" href="#suivi" onclick="event.preventDefault();navigate('suivi')">📌 Liste détaillée « Mon suivi »</a>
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
  } catch (e) { showToast("Échec : " + (e.message || e), "error"); }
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
  ignoree: { label: "Ghosté", humaine: false, couleur: "#db2777", desc: "" },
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

  const cands = items.filter(it => it.src === "appt" && it.canal === "candidature" && dans(it.date));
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
  const entretiens = parDossier(rdv);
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
  entretiens: "Entretiens obtenus", demarches: "Démarches",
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
function crmBilanLibelle(cle) {
  if (CRM_BILAN_LISTES[cle]) return CRM_BILAN_LISTES[cle];
  const I = _crmIssues();
  return I[cle] ? I[cle].label : "";
}
window._bilanListe = "";
function bilanVoirListe(cle) { navigate("bilan/" + cle); }
// Clic sur une case de la grille des issues : même liste, même période.
function bilanVoir(issue) { if (issue) bilanVoirListe(issue); else navigate("candidatures"); }

async function renderBilan(userId) {
  _simpleActSurveiller();
  if (await _simpleOuvrir(userId, "bilan", "Bilan", "", "")) _simpleRenderBilan();
}

// Filtres de période du Bilan : les mêmes que le tableau de bord (même choix partagé).
function _tdbPeriodesHtml(periode, debut, fin, now) {
  const enPlage = periode === "plage";
  const bouton = (k, lab) => {
    const on = periode === k || (k === "plage" && window._tdbPlageOuverte);
    const texte = k === "plage" && enPlage ? "📅 " + crmPlageLibelle(window._actPlage, now) : k === "plage" ? "📅 " + lab : lab;
    return `<button class="crm-pill ${on ? "on" : ""}" aria-pressed="${periode === k}"${k === "plage" ? ` aria-haspopup="dialog" aria-expanded="${!!window._tdbPlageOuverte}"` : ""} data-periode="${k}" onclick="homeSetPeriode('${k}')">${_crmEsc(texte)}</button>`;
  };
  let plage = "";
  if (window._tdbPlageOuverte) {
    const f = new Date(fin); f.setDate(f.getDate() - 1);
    plage = `<div class="kd-plage-fond" onclick="tdbPlageFermer()"></div>
      <div class="kd-plage" role="dialog" aria-modal="true" aria-label="Choisir une période" onkeydown="if(event.key==='Escape')tdbPlageFermer();if(event.key==='Enter')tdbPlageAppliquer()">
        <div class="kd-plage-champs">
          <label>Du<input type="date" id="kd-plage-debut" value="${_crmIsoJour(debut)}" max="${_crmIsoJour(now)}"></label>
          <span class="kd-plage-fleche" aria-hidden="true">→</span>
          <label>Au<input type="date" id="kd-plage-fin" value="${_crmIsoJour(f)}" max="${_crmIsoJour(now)}"></label>
        </div>
        <div class="kd-plage-btns"><button type="button" class="btn btn-secondary" onclick="tdbPlageFermer()">Annuler</button><button type="button" class="btn btn-primary" onclick="tdbPlageAppliquer()">Appliquer</button></div>
      </div>`;
  }
  return `<div class="kd-periodes" id="kd-periodes" role="group" aria-label="Période">${CRM_PERIODES.map(([k, lab]) => bouton(k, lab)).join("")}</div>${plage}`;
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
  const B = crmBilan(S.items, window._actPeriode, now, window._actPlage, S.temps);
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
    <div class="kd-tdb-tete">${_tdbPeriodesHtml(B.periode, B.debut, B.fin, now)}</div>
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

// 1.40 : Bilan sobre — une couleur neutre, une couleur d'accent (rouge réservé aux refus), aucun texte sous les chiffres,
// chaque chiffre ouvre la liste de ce qu'il compte (même période).
function _simpleRenderBilan() {
  const root = document.getElementById("simple-root");
  const S = window._crm;
  if (!root || !S) return;
  if (window._bilanListe && crmBilanLibelle(window._bilanListe)) return _simpleRenderBilanListe(window._bilanListe);
  const now = new Date();
  const B = crmBilan(S.items, window._actPeriode, now, window._actPlage, S.temps);
  const I = _crmIssues(), D = B.decompte, E = B.efforts, R = B.resultats, F = B.franceTravail, T = B.temps, L = B.listes;
  const n = k => (L[k] || []).length;
  const pct = D.arrivees ? Math.round(D.taux * 100) : 0;
  const pl = (x, un, plusieurs) => x > 1 ? plusieurs : un;

  // Un chiffre = un bouton vers sa liste ; inactif quand la liste est vide.
  const tuile = (valeur, texte, cle) => `<button type="button" class="kd-bl-tuile" onclick="bilanVoirListe('${cle}')"${n(cle) ? "" : " disabled"}><b>${valeur}</b><span>${texte}</span></button>`;
  // 1.42 : la case Ghosté compte toutes les démarches ghostées (comme le tableau de bord) ; détail et historiques en info-bulle.
  const G = B.ghoste || { total: 0, candidatures: 0, historiques: 0, autres: 0 };
  const titreCase = k => k !== "ignoree" ? I[k].desc : [I[k].desc, _crmPl(G.candidatures, "candidature", "candidatures") + (G.historiques ? " (dont " + G.historiques + (G.historiques > 1 ? " historiques)" : " historique)") : ""), G.autres ? _crmPl(G.autres, "relance, message ou appel", "relances, messages ou appels") : ""].filter(Boolean).join(" · ");
  const carte = k => `<button type="button" class="kd-bl-case${k === "refus" ? " kd-bl-refus" : ""}" onclick="bilanVoir('${k}')"${n(k) ? "" : " disabled"}${titreCase(k) ? ` title="${_crmEsc(titreCase(k))}"` : ""}>
      <span class="kd-bl-case-n">${n(k)}</span><span class="kd-bl-case-t">${_crmEsc(I[k].label)}</span></button>`;
  const ligne = (valeur, texte, cle, cls) => `<li${cls ? ` class="${cls}"` : ""}><button type="button" class="kd-bl-lien" onclick="bilanVoirListe('${cle}')"${n(cle) ? "" : " disabled"}><b>${valeur}</b><span>${texte}</span></button></li>`;
  const lien = (texte, cle) => n(cle) ? `<button type="button" class="kd-bl-lien-txt" onclick="bilanVoirListe('${cle}')">${_crmEsc(texte)}</button>` : _crmEsc(texte);
  const webLib = "recherche sur le web" + (T.webTout ? " (estimée)" : T.webEstime ? " (en partie estimée)" : "");

  const garde = _tdbGarderDefilement(root);
  root.innerHTML = `
    <div class="kd-tdb-tete">${_tdbPeriodesHtml(B.periode, B.debut, B.fin, now)}</div>
    <div class="kd-tdb kd-tdb-une">
      <div class="kd-bl" id="kd-bl">
        <div class="kd-bl-tuiles">
          ${tuile(D.total, pl(D.total, "candidature envoyée", "candidatures envoyées"), "candidatures")}
          ${tuile(D.humaines, pl(D.humaines, "vraie réponse", "vraies réponses"), "reponses")}
          ${tuile(pct + " %", "taux de vraie réponse", "reponses")}
        </div>
        ${D.total ? `
        <div class="kd-bl-groupe"><h2>Une personne a répondu</h2><div class="kd-bl-cases">${["positive", "refus", "redirection"].map(carte).join("")}</div></div>
        <div class="kd-bl-groupe"><h2>Pas de vraie réponse</h2><div class="kd-bl-cases">${["accuse_auto", "en_attente", "ignoree", "non_delivree"].map(carte).join("")}</div></div>`
        : `<p class="kd-act-aucune">Aucune candidature sur la période</p>`}
        <div class="kd-bl-face">
          <section class="kd-carte kd-bl-efforts">
            <h2>Efforts</h2>
            <ul class="kd-bl-liste">
              ${ligne(E.candidatures, pl(E.candidatures, "candidature envoyée", "candidatures envoyées"), "candidatures")}
              ${ligne(E.entreprises, pl(E.entreprises, "entreprise contactée", "entreprises contactées"), "entreprises")}
              ${ligne(E.echanges, "échanges, visites et relances", "echanges")}
              ${ligne(E.rdv, "rendez-vous employeur", "rdv-employeur")}
              ${ligne(E.ft.total, pl(E.ft.total, "action France Travail", "actions France Travail"), "ft-actions")}
            </ul>
            <h3>Temps de travail estimé</h3>
            <ul class="kd-bl-liste">
              ${ligne(crmDuree(T.demarches), "démarches", "temps-demarches")}
              ${ligne(crmDuree(T.web), webLib, "temps-web")}
              ${ligne(crmDuree(T.projets), "projets personnels", "temps-projets")}
              ${ligne(crmDuree(T.total), "au total", "temps-total", "kd-bl-total")}
            </ul>
          </section>
          <section class="kd-carte kd-bl-resultats">
            <h2>Résultats</h2>
            <ul class="kd-bl-liste">
              ${ligne(R.entretiens, pl(R.entretiens, "entretien obtenu", "entretiens obtenus"), "entretiens")}
            </ul>
            <p class="kd-bl-ratio">${lien(crmBilanRatio(B), "demarches")}
              <button type="button" class="kd-bl-info" aria-expanded="false" aria-controls="kd-bl-def" title="${_crmEsc(CRM_DEF_DEMARCHE)}"
                      onclick="const d=document.getElementById('kd-bl-def');d.hidden=!d.hidden;this.setAttribute('aria-expanded',String(!d.hidden))">?<span class="sr-only"> Ce qui compte comme une démarche</span></button></p>
            <p class="kd-bl-def" id="kd-bl-def" hidden>${_crmEsc(CRM_DEF_DEMARCHE)}</p>
          </section>
        </div>
        <section class="kd-carte kd-bl-ft" aria-labelledby="kd-bl-ft-t">
          <h2 id="kd-bl-ft-t">France Travail : effort demandé, résultat obtenu</h2>
          <div class="kd-bl-face">
            <div class="kd-bl-efforts">
              <h3>Demandé par France Travail</h3>
              <ul class="kd-bl-liste">
                ${ligne(F.conseiller, "rendez-vous et échanges conseiller", "ft-conseiller")}
                ${ligne(F.atelier, "ateliers et prestations", "ft-atelier")}
                ${ligne("≈ " + F.heures + " h", "de rendez-vous et d'ateliers", "ft-impose")}
                ${ligne(F.formation, "formations, forums et salons", "ft-formation")}
              </ul>
            </div>
            <div class="kd-bl-resultats">
              <h3>Apporté par France Travail</h3>
              <ul class="kd-bl-liste">
                ${ligne(F.offres, pl(F.offres, "offre proposée par le conseiller", "offres proposées par le conseiller"), "ft-offres")}
                ${ligne(F.candidatures, pl(F.candidatures, "candidature sur ces offres", "candidatures sur ces offres"), "ft-candidatures")}
                ${ligne(F.reponses, pl(F.reponses, "réponse obtenue", "réponses obtenues"), "ft-reponses")}
                ${ligne(F.entretiens, pl(F.entretiens, "entretien obtenu", "entretiens obtenus"), "ft-entretiens")}
                ${ligne(F.emplois, pl(F.emplois, "emploi retrouvé", "emplois retrouvés"), "ft-emplois")}
              </ul>
            </div>
          </div>
          <div class="kd-bl-ratios">
            <p class="kd-bl-ratio"><small>France Travail</small>${lien(_crmPl(F.impose, "rendez-vous ou atelier", "rendez-vous et ateliers"), "ft-impose")}
              → ${lien(_crmPl(F.entretiens, "entretien", "entretiens"), "ft-entretiens")}${F.emplois ? ", " + lien(_crmPl(F.emplois, "emploi", "emplois"), "ft-emplois") : ""}</p>
            <p class="kd-bl-ratio"><small>Vos démarches</small>${lien(_crmPl(F.perso.demarches, "démarche personnelle", "démarches personnelles"), "perso-demarches")}
              → ${lien(_crmPl(F.perso.entretiens, "entretien", "entretiens"), "perso-entretiens")}${F.perso.emplois ? ", " + lien(_crmPl(F.perso.emplois, "emploi", "emplois"), "perso-emplois") : ""}</p>
          </div>
          <p class="kd-bl-site">Site France Travail : ${lien(_crmPl(F.site.candidatures, "candidature", "candidatures"), "ft-site")}
            → ${lien(_crmPl(F.site.reponses, "réponse", "réponses"), "ft-site-reponses")}, ${lien(_crmPl(F.site.entretiens, "entretien", "entretiens"), "ft-site-entretiens")}</p>
        </section>
      </div>
    </div>`;
  _tdbRendreDefilement(root, garde);
  const tete = document.querySelector ? document.querySelector("#main-content .crm-head-actions") : null;
  if (tete) tete.innerHTML = "";
}
