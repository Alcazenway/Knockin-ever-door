// ============================================================
// CONFIG.JS — À REMPLIR PAR L'UTILISATEUR
// ============================================================
// Instructions :
// 1. Allez sur https://supabase.com → votre projet → Settings → API
// 2. Copiez "Project URL" dans SUPABASE_URL
// 3. Copiez "anon public" dans SUPABASE_ANON_KEY
// ============================================================

const CONFIG = {
  // ── Supabase ──────────────────────────────────────────────
  SUPABASE_URL:      "https://oenabdmzomwtqsrealjb.supabase.co",        // ex: https://xyzxyz.supabase.co
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9lbmFiZG16b213dHFzcmVhbGpiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU1NTEyNTgsImV4cCI6MjA5MTEyNzI1OH0.g92ejcYhp1J-QgMvevJwWnTFeDpn0aP3Vel38OOryZQ",  // commence par "eyJ..."

  // ── Nom de l'application ──────────────────────────────────
  APP_NAME: "Knockin ever Door",

  // ── Synchro Google Agenda (v1.25 : désactivée, version simple) ──
  // Le jeton Google expire tous les 7 jours tant que l'app OAuth est en mode Test.
  // Remettre à true pour la réactiver (Réglages → Paramètres complets → Google).
  GOOGLE_SYNC_ACTIF: false,

  // ── Statuts des offres ────────────────────────────────────
  JOB_STATUS: {
    new:        { label: "Nouvelle",    color: "#3B82F6" },
    interested: { label: "Intéressante", color: "#8B5CF6" },
    applied:    { label: "Candidaté",   color: "#F59E0B" },
    rejected:   { label: "Refusée",     color: "#EF4444" },
    ignored:    { label: "Ignorée",     color: "#9CA3AF" },
  },

  // ── Statuts des candidatures ──────────────────────────────
  APP_STATUS: {
    draft:        { label: "Brouillon",          color: "#9CA3AF" },
    sent:         { label: "Envoyée",            color: "#3B82F6" },
    acknowledged: { label: "Réponse reçue",      color: "#8B5CF6" },
    interview:    { label: "Entretien programmé", color: "#F59E0B" },
    offer:        { label: "Réponse positive",   color: "#10B981" },
    rejected:     { label: "Réponse négative",   color: "#EF4444" },
    blocked:      { label: "Impossible",          color: "#F59E0B" },
    skipped:      { label: "Non retenue",         color: "#9CA3AF" },
  },

  // ── Statuts des actions ───────────────────────────────────
  ACTION_STATUS: {
    todo:        { label: "À faire",   color: "#F59E0B" },
    in_progress: { label: "En cours",  color: "#3B82F6" },
    done:        { label: "Terminé",   color: "#10B981" },
  },

  // ── Statuts des tournées de prospection ──────────────────
  TOUR_STATUS: {
    planned: { label: "Planifiée",  color: "#3B82F6" },
    done:    { label: "Effectuée",  color: "#10B981" },
  },

  // ── Résultats de visite prospection ───────────────────────
  VISIT_RESULT: {
    planned:     { label: "À visiter",          color: "#9CA3AF" },
    cv_left:     { label: "CV déposé",          color: "#3B82F6" },
    met_contact: { label: "Contact rencontré",  color: "#8B5CF6" },
    unavailable: { label: "Absent / fermé",     color: "#F59E0B" },
    refused:     { label: "Pas intéressé",      color: "#EF4444" },
  },

  // ── Google Maps / Street View Static API ─────────────────
  // Vide depuis v1.26 (app publiée) : les photos de lieu ne servent plus ;
  // la fiche entreprise retombe sur la carte gratuite (Base Adresse Nationale).
  GOOGLE_MAPS_API_KEY: "",

  // ── Types de contrat France Travail ───────────────────────
  CONTRACT_TYPES: [
    { value: "",    label: "Tous types" },
    { value: "CDI", label: "CDI" },
    { value: "CDD", label: "CDD" },
    { value: "MIS", label: "Intérim" },
    { value: "SAI", label: "Saisonnier" },
    { value: "CCE", label: "Profession libérale" },
  ],
};
