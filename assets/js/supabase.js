// ============================================================
// SUPABASE.JS — Initialisation du client Supabase
// ============================================================

let _supabase = null;

function getSupabase() {
  if (!_supabase) {
    if (!CONFIG.SUPABASE_URL || CONFIG.SUPABASE_URL === "VOTRE_URL_SUPABASE_ICI") {
      throw new Error("❌ Veuillez renseigner votre URL Supabase dans frontend/assets/js/config.js");
    }
    _supabase = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
  }
  return _supabase;
}

// ── Auth helpers ──────────────────────────────────────────────

async function getCurrentUser() {
  const { data: { user } } = await getSupabase().auth.getUser();
  return user;
}

async function getProfile(userId) {
  const { data, error } = await getSupabase()
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();
  if (error && error.code !== "PGRST116") throw error;
  return data;
}

async function upsertProfile(profile) {
  const { data, error } = await getSupabase()
    .from("profiles")
    .upsert(profile, { onConflict: "id" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ── Search Criteria ───────────────────────────────────────────

async function getCriteria(userId) {
  const { data, error } = await getSupabase()
    .from("search_criteria")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

async function saveCriteria(criteria) {
  const { data, error } = await getSupabase()
    .from("search_criteria")
    .upsert(criteria, { onConflict: "id" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteCriteria(id) {
  const { error } = await getSupabase()
    .from("search_criteria")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

// ── Jobs ──────────────────────────────────────────────────────

async function getJobs(userId, filters = {}) {
  let query = getSupabase()
    .from("jobs")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (filters.status) query = query.eq("status", filters.status);
  if (filters.source) query = query.eq("source", filters.source);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function saveJob(job) {
  const { data, error } = await getSupabase()
    .from("jobs")
    .upsert(job, { onConflict: "source,external_id,user_id" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function pruneOutdatedJobsForCriteria(userId, criteriaId, externalIds = []) {
  const keep = new Set((externalIds || []).filter(Boolean).map(String));
  const { data, error } = await getSupabase()
    .from("jobs")
    .select("id, external_id")
    .eq("user_id", userId)
    .eq("criteria_id", criteriaId)
    .eq("source", "france_travail")
    .in("status", ["new", "ignored"]);

  if (error) throw error;

  const obsoleteIds = (data || [])
    .filter((job) => !keep.has(String(job.external_id || "")))
    .map((job) => job.id);

  if (obsoleteIds.length === 0) return 0;

  const { error: deleteError } = await getSupabase()
    .from("jobs")
    .delete()
    .in("id", obsoleteIds);

  if (deleteError) throw deleteError;
  return obsoleteIds.length;
}

async function updateJobStatus(jobId, status) {
  const { data, error } = await getSupabase()
    .from("jobs")
    .update({ status })
    .eq("id", jobId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ── Applications ──────────────────────────────────────────────

async function getApplications(userId) {
  const { data, error } = await getSupabase()
    .from("applications")
    .select("*, jobs(id, title, company, location, url, source, published_at)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getGlobalSearchData(userId) {
  const [jobs, applications, actions, tours, visits] = await Promise.all([
    getJobs(userId),
    getApplications(userId),
    getActions(userId),
    getTours(userId).catch(() => []),
    getAllVisits(userId).catch(() => []),
  ]);
  return { jobs, applications, actions, tours, visits };
}

async function saveApplication(application) {
  const { data, error } = await getSupabase()
    .from("applications")
    .upsert(application, { onConflict: "id" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateApplicationStatus(appId, status, appliedAt = null) {
  const update = { status };
  if (appliedAt) update.applied_at = appliedAt;
  const { data, error } = await getSupabase()
    .from("applications")
    .update(update)
    .eq("id", appId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ── Actions ───────────────────────────────────────────────────

async function getActions(userId, filters = {}) {
  let query = getSupabase()
    .from("actions")
    .select("*, jobs(title, company)")
    .eq("user_id", userId)
    .order("action_date", { ascending: false });

  if (filters.status) query = query.eq("action_status", filters.status);

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function saveAction(action) {
  const { data, error } = await getSupabase()
    .from("actions")
    .insert(action)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateActionStatus(actionId, status) {
  const { data, error } = await getSupabase()
    .from("actions")
    .update({ action_status: status })
    .eq("id", actionId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateAction(actionId, updates) {
  const { data, error } = await getSupabase()
    .from("actions")
    .update(updates)
    .eq("id", actionId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteAction(actionId) {
  const { error } = await getSupabase()
    .from("actions")
    .delete()
    .eq("id", actionId);
  if (error) throw error;
}

// ── Lettres de motivation (fichiers Word stockés dans Supabase Storage) ───────

async function getCoverLetters(userId) {
  const { data, error } = await getSupabase()
    .from("cover_letters")
    .select("*")
    .eq("user_id", userId)
    .order("name", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function saveCoverLetterRecord(letter) {
  const { data, error } = await getSupabase()
    .from("cover_letters")
    .insert(letter)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteCoverLetter(id, storagePath) {
  if (storagePath) {
    await getSupabase().storage.from("cover-letters").remove([storagePath]);
  }
  const { error } = await getSupabase().from("cover_letters").delete().eq("id", id);
  if (error) throw error;
}

async function uploadCoverLetterFile(userId, file) {
  const path = `${userId}/${Date.now()}_${file.name}`;
  const { error } = await getSupabase().storage
    .from("cover-letters")
    .upload(path, file, { contentType: file.type });
  if (error) throw error;
  return path;
}

async function getCoverLetterDownloadUrl(storagePath) {
  const { data, error } = await getSupabase().storage
    .from("cover-letters")
    .createSignedUrl(storagePath, 300); // valide 5 minutes
  if (error) throw error;
  return data.signedUrl;
}

// ── CV (bibliothèque de fichiers, bucket "cvs") ──────────────────────────────

async function getCvs(userId) {
  const { data, error } = await getSupabase()
    .from("cvs")
    .select("*")
    .eq("user_id", userId)
    .order("name", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function saveCvRecord(cv) {
  const { data, error } = await getSupabase()
    .from("cvs")
    .insert(cv)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteCv(id, storagePath) {
  if (storagePath) {
    await getSupabase().storage.from("cvs").remove([storagePath]);
  }
  const { error } = await getSupabase().from("cvs").delete().eq("id", id);
  if (error) throw error;
}

async function uploadCvStorageFile(userId, file) {
  const path = `${userId}/${Date.now()}_${file.name}`;
  const { error } = await getSupabase().storage
    .from("cvs")
    .upload(path, file, { contentType: file.type });
  if (error) throw error;
  return path;
}

async function getCvDownloadUrl(storagePath) {
  const { data, error } = await getSupabase().storage
    .from("cvs")
    .createSignedUrl(storagePath, 300); // valide 5 minutes
  if (error) throw error;
  return data.signedUrl;
}

// ── Prospection — Tournées ────────────────────────────────────

async function getTours(userId, tourType) {
  let q = getSupabase()
    .from("prospecting_tours")
    .select("*")
    .eq("user_id", userId);
  if (tourType) q = q.eq("tour_type", tourType);
  const { data, error } = await q.order("planned_date", { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getTour(tourId) {
  const { data, error } = await getSupabase()
    .from("prospecting_tours")
    .select("*")
    .eq("id", tourId)
    .single();
  if (error) throw error;
  return data;
}

async function saveTour(tour) {
  if (tour.id) {
    const { id, user_id, created_at, ...fields } = tour;
    const { data, error } = await getSupabase()
      .from("prospecting_tours")
      .update(fields)
      .eq("id", tour.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  } else {
    const { data, error } = await getSupabase()
      .from("prospecting_tours")
      .insert(tour)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
}

async function deleteTour(tourId) {
  const { error } = await getSupabase()
    .from("prospecting_tours")
    .delete()
    .eq("id", tourId);
  if (error) throw error;
}

// ── Prospection — Visites ─────────────────────────────────────

async function getVisits(tourId) {
  const { data, error } = await getSupabase()
    .from("prospecting_visits")
    .select("*")
    .eq("tour_id", tourId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function getAllVisits(userId) {
  const { data, error } = await getSupabase()
    .from("prospecting_visits")
    .select("*, prospecting_tours(id, name, planned_date, zone, tour_type)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

async function saveVisit(visit) {
  if (visit.id) {
    // Retirer les données jointes qui ne sont pas des colonnes
    const { id, user_id, created_at, prospecting_tours, parent_event_id_data, ...fields } = visit;
    const { data, error } = await getSupabase()
      .from("prospecting_visits")
      .update(fields)
      .eq("id", visit.id)
      .select()
      .single();
    if (error) throw error;
    return data;
  } else {
    const { data, error } = await getSupabase()
      .from("prospecting_visits")
      .insert(visit)
      .select()
      .single();
    if (error) throw error;
    return data;
  }
}

async function deleteVisit(visitId) {
  const { error } = await getSupabase()
    .from("prospecting_visits")
    .delete()
    .eq("id", visitId);
  if (error) throw error;
}

async function updateProspectingVisit(visitId, updates) {
  const { data, error } = await getSupabase()
    .from("prospecting_visits")
    .update(updates)
    .eq("id", visitId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function createApplicationFromVisit(userId, visitData, jobData) {
  // Crée un job minimal + une candidature liée à une visite de prospection
  const { data: job, error: jobErr } = await getSupabase()
    .from("jobs")
    .insert({
      user_id:  userId,
      title:    jobData.title    || visitData.positions || 'Candidature spontanée',
      company:  jobData.company  || visitData.company_name || '',
      location: jobData.location || visitData.address  || '',
      status:   'interested',
    })
    .select()
    .single();
  if (jobErr) throw jobErr;

  const { data: app, error: appErr } = await getSupabase()
    .from("applications")
    .insert({
      user_id:         userId,
      job_id:          job.id,
      status:          jobData.status || 'sent',
      source_channel:  'prospection',
      origin_visit_id: visitData.id   || null,
      origin_tour_id:  visitData.tour_id || null,
      notes:           jobData.notes  || null,
      applied_at:      new Date().toISOString(),
    })
    .select()
    .single();
  if (appErr) throw appErr;

  // Mettre à jour la visite avec l'application_id créée
  if (visitData.id) {
    await updateProspectingVisit(visitData.id, {
      application_id:      app.id,
      prospecting_status:  'converted',
    });
  }

  return { job, app };
}

async function getUpcomingFollowups(userId) {
  // Renvoie les visites avec une relance planifiée dans les 14 prochains jours (+ les dépassées)
  const cutoff = new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const { data, error } = await getSupabase()
    .from("prospecting_visits")
    .select("id, tour_id, application_id, company_name, follow_up_date, visit_notes, contact_name, prospecting_tours(id, name, tour_type)")
    .eq("user_id", userId)
    .not("follow_up_date", "is", null)
    .lte("follow_up_date", cutoff)
    .order("follow_up_date", { ascending: true });
  if (error) throw error;
  return data || [];
}

// ══════════════════════════════════════════════════════════════
// NOUVEAU MODÈLE v1.0.0 — Companies / Contacts / Appointments / Tasks
// ══════════════════════════════════════════════════════════════

// ── Companies ────────────────────────────────────────────────

async function getCompanies(userId) {
  const { data, error } = await getSupabase()
    .from("companies")
    .select("*")
    .eq("user_id", userId)
    .order("name", { ascending: true });
  if (error) throw error;
  return data || [];
}

async function getCompany(companyId) {
  const { data, error } = await getSupabase()
    .from("companies")
    .select("*")
    .eq("id", companyId)
    .single();
  if (error) throw error;
  return data;
}

async function createCompany(userId, fields) {
  const { data, error } = await getSupabase()
    .from("companies")
    .insert({ user_id: userId, ...fields })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateCompany(companyId, fields) {
  const { data, error } = await getSupabase()
    .from("companies")
    .update(fields)
    .eq("id", companyId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteCompany(companyId) {
  const { error } = await getSupabase()
    .from("companies")
    .delete()
    .eq("id", companyId);
  if (error) throw error;
}

// ── Contacts ────────────────────────────────────────────────

async function getContacts(userId, companyId = null) {
  let query = getSupabase()
    .from("contacts")
    .select("*")
    .eq("user_id", userId)
    .order("full_name", { ascending: true });
  if (companyId) query = query.eq("company_id", companyId);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function createContact(userId, fields) {
  const { data, error } = await getSupabase()
    .from("contacts")
    .insert({ user_id: userId, ...fields })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateContact(contactId, fields) {
  const { data, error } = await getSupabase()
    .from("contacts")
    .update(fields)
    .eq("id", contactId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteContact(contactId) {
  const { error } = await getSupabase()
    .from("contacts")
    .delete()
    .eq("id", contactId);
  if (error) throw error;
}

// ── Appointments ──────────────────────────────────────────────

async function getAppointments(userId, opts = {}) {
  let query = getSupabase()
    .from("appointments")
    .select("*, companies(id, name, city), appointment_contacts(contact_id, contacts(id, full_name, role, phone, email))")
    .eq("user_id", userId);
  if (opts.company_id) query = query.eq("company_id", opts.company_id);
  if (opts.status)     query = query.eq("status", opts.status);
  query = query.order("scheduled_at", { ascending: false });
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function getCandidatures(userId) {
  const { data, error } = await getSupabase()
    .from("appointments")
    .select("*, companies(id, name, city)")
    .eq("user_id", userId)
    .eq("appt_type", "candidature")
    .order("scheduled_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

async function getAppointment(apptId) {
  const { data, error } = await getSupabase()
    .from("appointments")
    .select("*, companies(id, name, city), appointment_contacts(contact_id, contacts(id, full_name, role, phone, email))")
    .eq("id", apptId)
    .single();
  if (error) throw error;
  return data;
}

async function createAppointment(userId, fields, contactIds = []) {
  const { data, error } = await getSupabase()
    .from("appointments")
    .insert({ user_id: userId, ...fields })
    .select()
    .single();
  if (error) throw error;
  if (contactIds.length > 0) {
    await _setAppointmentContacts(data.id, contactIds);
  }
  return data;
}

async function updateAppointment(apptId, fields, contactIds = null) {
  const { data, error } = await getSupabase()
    .from("appointments")
    .update(fields)
    .eq("id", apptId)
    .select()
    .single();
  if (error) throw error;
  if (contactIds !== null) {
    await _setAppointmentContacts(apptId, contactIds);
  }
  return data;
}

async function _setAppointmentContacts(apptId, contactIds) {
  await getSupabase().from("appointment_contacts").delete().eq("appointment_id", apptId);
  if (contactIds.length === 0) return;
  const rows = contactIds.map(cid => ({ appointment_id: apptId, contact_id: cid }));
  const { error } = await getSupabase().from("appointment_contacts").insert(rows);
  if (error) throw error;
}

async function deleteAppointment(apptId) {
  const { error } = await getSupabase()
    .from("appointments")
    .delete()
    .eq("id", apptId);
  if (error) throw error;
}

// ── Tasks ─────────────────────────────────────────────────────

async function getTasks(userId, opts = {}) {
  let query = getSupabase()
    .from("tasks")
    .select("*, companies(id, name, city), appointments(id, title, appt_type, scheduled_at)")
    .eq("user_id", userId);
  if (opts.company_id)     query = query.eq("company_id", opts.company_id);
  if (opts.appointment_id) query = query.eq("appointment_id", opts.appointment_id);
  if (opts.status)         query = query.eq("status", opts.status);
  query = query.order("due_date", { ascending: true, nullsFirst: false });
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function createTask(userId, fields) {
  const { data, error } = await getSupabase()
    .from("tasks")
    .insert({ user_id: userId, ...fields })
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function updateTask(taskId, fields) {
  const { data, error } = await getSupabase()
    .from("tasks")
    .update(fields)
    .eq("id", taskId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteTask(taskId) {
  const { error } = await getSupabase()
    .from("tasks")
    .delete()
    .eq("id", taskId);
  if (error) throw error;
}

// ── Job Offers (staging ingestion multi-sources) ──────────────

// Liste les offres scannées. opts : { status, source, limit }
async function getJobOffers(userId, opts = {}) {
  let query = getSupabase()
    .from("job_offers")
    .select("*")
    .eq("user_id", userId);
  if (opts.status) query = query.eq("status", opts.status);
  if (opts.source) query = query.eq("source", opts.source);
  query = query.order("published_at", { ascending: false, nullsFirst: false });
  if (opts.limit) query = query.limit(opts.limit);
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

// Renvoie l'ensemble des source_offer_id déjà présents (dédoublonnage avant insert)
async function getJobOfferSourceIds(userId, source) {
  const { data, error } = await getSupabase()
    .from("job_offers")
    .select("source_offer_id")
    .eq("user_id", userId)
    .eq("source", source);
  if (error) throw error;
  return new Set((data || []).map(r => String(r.source_offer_id || "")).filter(Boolean));
}

// Insertion en masse (les doublons sont filtrés en amont par l'appelant)
async function insertJobOffers(rows) {
  if (!rows || rows.length === 0) return [];
  const { data, error } = await getSupabase()
    .from("job_offers")
    .insert(rows)
    .select();
  if (error) throw error;
  return data || [];
}

async function updateJobOffer(offerId, fields) {
  const { data, error } = await getSupabase()
    .from("job_offers")
    .update(fields)
    .eq("id", offerId)
    .select()
    .single();
  if (error) throw error;
  return data;
}

async function deleteJobOffer(offerId) {
  const { error } = await getSupabase()
    .from("job_offers")
    .delete()
    .eq("id", offerId);
  if (error) throw error;
}

// Supprime TOUTES les offres scannées de l'utilisateur (reset complet).
async function deleteAllJobOffers(userId) {
  const { error } = await getSupabase()
    .from("job_offers")
    .delete()
    .eq("user_id", userId);
  if (error) throw error;
}

// Supprime uniquement les offres "Nouvelles" (non triées). Préserve
// les offres Gardées / Candidatées / Ignorées (le travail de l'utilisateur).
async function deleteNewJobOffers(userId) {
  const { error } = await getSupabase()
    .from("job_offers")
    .delete()
    .eq("user_id", userId)
    .eq("status", "new");
  if (error) throw error;
}

// Supprime les offres "new" sans code INSEE (non géo-filtrables) — elles seront
// ré-importées avec leur code au prochain scan. Ne touche pas saved/applied/ignored.
async function deleteCodelessNewOffers(userId) {
  const { error } = await getSupabase()
    .from("job_offers")
    .delete()
    .eq("user_id", userId)
    .eq("status", "new")
    .is("commune_code", null);
  if (error) throw error;
}

// ── Job Emails (snapshot indexé des emails emploi — Bilan "Activité Gmail") ──

// Upsert idempotent d'un lot d'emails indexés (dédoublonnage user_id + gmail_id).
// `rows` viennent de l'Edge `index_job_emails` (sans user_id) → on l'injecte ici.
async function upsertJobEmails(userId, rows) {
  if (!rows || rows.length === 0) return 0;
  const payload = rows
    .filter((r) => r && r.gmail_id)
    .map((r) => ({ ...r, user_id: userId }));
  if (payload.length === 0) return 0;
  const { error } = await getSupabase()
    .from("job_emails")
    .upsert(payload, { onConflict: "user_id,gmail_id" });
  if (error) throw error;
  return payload.length;
}

// Renvoie les emails indexés de l'utilisateur (filtre période optionnel).
// opts : { from (ISO), to (ISO), limit }
// Renvoie TOUS les emails indexés (pagination par .range() pour dépasser le
// plafond de 1000 lignes/requête de PostgREST). Filtre période optionnel.
async function getJobEmails(userId, opts = {}) {
  const PAGE = 1000;
  const hardCap = opts.limit || 50000; // garde-fou
  const out = [];
  for (let from = 0; from < hardCap; from += PAGE) {
    let q = getSupabase()
      .from("job_emails")
      .select("gmail_id,received_at,sender_email,sender_domain,sender_name,subject,category,platform")
      .eq("user_id", userId)
      .order("received_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (opts.from) q = q.gte("received_at", opts.from);
    if (opts.to)   q = q.lte("received_at", opts.to);
    const { data, error } = await q;
    if (error) throw error;
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < PAGE) break;
  }
  return out;
}

// Date du dernier email indexé (pour le scan incrémental `after:`).
async function getJobEmailsLastDate(userId) {
  const { data, error } = await getSupabase()
    .from("job_emails")
    .select("received_at")
    .eq("user_id", userId)
    .order("received_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.received_at || null;
}

// Nombre total d'emails déjà indexés (savoir si un 1er scan est nécessaire).
async function countJobEmails(userId) {
  const { count, error } = await getSupabase()
    .from("job_emails")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) throw error;
  return count || 0;
}

// ── Offer Sightings (occurrences d'offres — détection « offres fantômes ») ──

// Upsert idempotent des occurrences (dédoublonnage user_id + gmail_id + offer_key).
async function upsertOfferSightings(userId, rows) {
  if (!rows || rows.length === 0) return 0;
  const payload = rows
    .filter((r) => r && r.gmail_id && r.offer_key)
    .map((r) => ({ ...r, user_id: userId }));
  if (payload.length === 0) return 0;
  const { error } = await getSupabase()
    .from("offer_sightings")
    .upsert(payload, { onConflict: "user_id,gmail_id,offer_key" });
  if (error) throw error;
  return payload.length;
}

// Renvoie TOUTES les occurrences (pagination .range()). Filtre période optionnel.
async function getOfferSightings(userId, opts = {}) {
  const PAGE = 1000;
  const hardCap = opts.limit || 80000;
  const out = [];
  for (let from = 0; from < hardCap; from += PAGE) {
    let q = getSupabase()
      .from("offer_sightings")
      .select("gmail_id,seen_at,offer_key,title,company,city,platform")
      .eq("user_id", userId)
      .order("seen_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (opts.from) q = q.gte("seen_at", opts.from);
    if (opts.to)   q = q.lte("seen_at", opts.to);
    const { data, error } = await q;
    if (error) throw error;
    if (!data || data.length === 0) break;
    out.push(...data);
    if (data.length < PAGE) break;
  }
  return out;
}

// Date de la dernière occurrence indexée (scan incrémental).
async function getOfferSightingsLastDate(userId) {
  const { data, error } = await getSupabase()
    .from("offer_sightings")
    .select("seen_at")
    .eq("user_id", userId)
    .order("seen_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data?.seen_at || null;
}

async function countOfferSightings(userId) {
  const { count, error } = await getSupabase()
    .from("offer_sightings")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) throw error;
  return count || 0;
}

// ── Search Filters (profil de recherche global) ──────────────

// Renvoie le profil de filtres de l'utilisateur, ou null si non défini
async function getSearchFilter(userId) {
  const { data, error } = await getSupabase()
    .from("search_filters")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}

// Crée ou met à jour le profil de filtres (upsert sur user_id)
async function saveSearchFilter(userId, fields) {
  const { data, error } = await getSupabase()
    .from("search_filters")
    .upsert({ user_id: userId, ...fields, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ── Platform Profiles (Mes plateformes : dépôt du CV) ─────────

async function getPlatformProfiles(userId) {
  const { data, error } = await getSupabase()
    .from("platform_profiles")
    .select("*")
    .eq("user_id", userId)
    .order("platform_label", { ascending: true });
  if (error) throw error;
  return data || [];
}

// Crée ou met à jour une plateforme (upsert sur user_id + platform)
async function savePlatformProfile(userId, fields) {
  const { data, error } = await getSupabase()
    .from("platform_profiles")
    .upsert({ user_id: userId, ...fields }, { onConflict: "user_id,platform" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

// ── Dashboard Stats ───────────────────────────────────────────

async function getDashboardStats(userId) {
  const [jobs, apps, actions] = await Promise.all([
    getJobs(userId),
    getApplications(userId),
    getActions(userId),
  ]);

  return {
    new_jobs:         jobs.filter(j => j.status === "new").length,
    interested_jobs:  jobs.filter(j => j.status === "interested").length,
    total_jobs:       jobs.length,
    total_apps:       apps.length,
    sent_apps:        apps.filter(a => a.status === "sent").length,
    waiting_response: apps.filter(a => ["sent", "acknowledged"].includes(a.status)).length,
    interviews:       apps.filter(a => a.status === "interview").length,
    todo_actions:     actions.filter(a => a.action_status === "todo").length,
    recent_jobs:      jobs.slice(0, 5),
    recent_new_jobs:  jobs.filter(j => j.status === "new").slice(0, 5),
    recent_interested_jobs: jobs.filter(j => j.status === "interested").slice(0, 5),
    recent_apps:      apps.slice(0, 5),
  };
}

// ══════════════════════════════════════════════════════════════
// CRM SIMPLE (v1.18) — chargeurs paginés
// ══════════════════════════════════════════════════════════════
// PostgREST plafonne TOUTE requête à 1000 lignes : sans .range(), l'historique
// (247 candidatures + 434 lignes de journal + visites) serait tronqué en silence.
// Même mécanique que getJobEmails / getOfferSightings plus haut.

const CRM_PAGE_SIZE = 1000;

// Exécute `build(from, to)` en boucle jusqu'à épuisement des lignes.
async function crmFetchAll(build) {
  const rows = [];
  for (let from = 0; ; from += CRM_PAGE_SIZE) {
    const { data, error } = await build(from, from + CRM_PAGE_SIZE - 1);
    if (error) throw error;
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < CRM_PAGE_SIZE) break;
  }
  return rows;
}

async function crmGetAppointments(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("appointments")
    .select("*, companies(id, name, city), appointment_contacts(contact_id, contacts(id, full_name, role, phone, email))")
    .eq("user_id", userId)
    .order("scheduled_at", { ascending: false, nullsFirst: false })
    .range(from, to));
}

async function crmGetTasks(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("tasks")
    .select("*, companies(id, name, city), appointments(id, title, appt_type, scheduled_at)")
    .eq("user_id", userId)
    .order("due_date", { ascending: true, nullsFirst: false })
    .range(from, to));
}

// ── Legacy (lecture seule) ─────────────────────────────────────
async function crmGetLegacyActions(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("actions")
    .select("*, jobs(id, title, company, url)")
    .eq("user_id", userId)
    .order("action_date", { ascending: false, nullsFirst: false })
    .range(from, to));
}

async function crmGetLegacyApplications(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("applications")
    .select("*, jobs(id, title, company, location, url, source)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(from, to));
}

async function crmGetLegacyVisits(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("prospecting_visits")
    .select("*, prospecting_tours(id, name, planned_date, zone)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(from, to));
}

async function crmGetLegacyJournal(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("journal")
    .select("*")
    .eq("user_id", userId)
    .order("event_date", { ascending: false })
    .range(from, to));
}

// 1.40 : temps estimés (projets, recherche sur le web), totaux par jour écrits par scripts/temps_travail.mjs.
async function crmGetTempsEstime(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("temps_estime")
    .select("jour, categorie, cle, groupe, minutes, sessions, estime")
    .eq("user_id", userId)
    .order("jour", { ascending: false })
    .range(from, to));
}

// Fusionne deux fiches entreprise : tout ce qui pointe vers `sourceId` est
// réaffecté à `targetId`, puis la fiche source est supprimée.
// Les 4 tables qui référencent companies : contacts, appointments, tasks, job_offers.
async function crmMergeCompanies(sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) throw new Error("Fusion impossible : fiches identiques.");
  const sb = getSupabase();
  const counts = {};
  for (const table of ["contacts", "appointments", "tasks", "job_offers"]) {
    const { data, error } = await sb.from(table)
      .update({ company_id: targetId })
      .eq("company_id", sourceId)
      .select("id");
    if (error) throw error;
    counts[table] = (data || []).length;
  }
  const { error } = await sb.from("companies").delete().eq("id", sourceId);
  if (error) throw error;
  return counts;
}

// Lieux connus par les offres scannées : sert à retrouver la ville des entreprises
// dont la fiche n'en porte pas (l'offre d'origine, elle, la connaissait).
async function crmGetJobOfferLieux(userId) {
  return crmFetchAll((from, to) => getSupabase()
    .from("job_offers")
    .select("company_id, company_name, city, zip, location, lat, lng")
    .eq("user_id", userId)
    .range(from, to));
}
