// ============================================================
// APP.JS — Point d'entrée principal, routing, authentification
// ============================================================

let currentUser = null;
let currentPage = "aujourdhui";
window._initSearch = new URLSearchParams(location.search);

function fabAdd() {
  // 1.32 : menu Nouvelle candidature / Nouvel échange / Nouvelle action.
  if (currentUser) crmAddMenu();
}

// ── Navigation ────────────────────────────────────────────────

// 1.37 : une vue = une adresse (#page/sous-vue?filtres&fiche=…), voir navigation.js.
// « page » peut porter sous-vue et filtres, ex. navigate("bilan/ignoree").
function navigate(page) {
  return navAller("#" + String(page || "aujourdhui").replace(/^#/, ""));
}

// Mapping sous-pages → entrée sidebar.
// Les anciennes routes (dashboard, pistes, candidatures, prospection…) ont été
// retirées en v1.20 : elles retombent sur « Mon suivi » via le défaut de renderPage.
// v1.25 : menu à 4 entrées. Les anciens écrans restent joignables (Réglages → Anciens écrans).
// v1.49 : Candidatures est dans le tableau de bord (#candidatures → #aujourdhui, voir navigation.js).
const NAV_PAGE_MAP = {
  aujourdhui: "aujourdhui", entreprises: "entreprises", bilan: "bilan", reglages: "reglages",
  suivi: "aujourdhui", scan: "reglages", calendar: "reglages", settings: "reglages",
  recherche: "aujourdhui",
};

function updateNavActive(page) {
  const navPage = NAV_PAGE_MAP[page] || page;
  document.querySelectorAll(".nav-link").forEach(el => {
    el.classList.toggle("active", el.dataset.page === navPage);
  });
}

function renderPage(page) {
  if (!currentUser) return;
  const pa = document.getElementById("page-actions");
  if (pa) pa.innerHTML = "";
  switch (page) {
    case "entreprises":  return renderEntreprises(currentUser.id);
    case "bilan":        return renderBilan(currentUser.id);
    case "reglages":     return renderReglages(currentUser.id);
    // Anciens écrans, retirés du menu mais toujours joignables.
    case "suivi":        return renderAujourdhui(currentUser.id);
    case "recherche":    return renderRecherche(currentUser.id);
    case "scan":         return renderOffres(currentUser.id);
    case "calendar":     return renderCalendar(currentUser.id);
    case "settings":     return renderSettings(currentUser.id);
    // « aujourdhui » et tout lien inconnu retombent sur l'accueil.
    default:             return renderAujourdhui(currentUser.id);
  }
}

// Recherche sur toutes les entreprises et démarches, sans filtre de période.
function rechercheResultats(S, texte) {
  const norm = v => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const mots = norm(texte).trim().split(/\s+/).filter(Boolean);
  if (!mots.length) return [];
  const trouve = v => mots.every(m => norm(v).includes(m));
  const resultats = [];
  (S.dossiers || []).forEach(d => {
    if (trouve([d.nom, d.city].join(" "))) resultats.push({ type: "Entreprise", titre: d.nom, detail: d.city, entreprise: d.key });
  });
  (S.contacts || []).forEach(c => {
    const nom = c.full_name || [c.first_name, c.last_name].filter(Boolean).join(" ");
    const d = (S.dossiers || []).find(d => d.companyId === c.company_id);
    if (trouve([nom, c.email, c.phone, c.linkedin, d && d.nom].join(" ")))
      resultats.push({ type: "Contact", titre: nom, detail: [d && d.nom, c.email, c.phone].filter(Boolean).join(" · "), entreprise: d && d.key });
  });
  (S.items || []).filter(i => !i._copie).forEach(i => {
    const note = typeof crmTexteLisible === "function" ? crmTexteLisible(i.raw && i.raw.notes || i.resume || "") : i.resume;
    if (trouve([i.company, i.titre, i.resume, note].join(" ")))
      resultats.push({ type: i.canal === "candidature" ? "Candidature" : "Échange", titre: i.titre || i.company || "Échange", detail: i.company, entreprise: i.dossier, item: i.id, candidature: i.candId });
  });
  return resultats;
}

async function renderRecherche(userId) {
  if (!await _simpleOuvrir(userId, "recherche", "Recherche", "", "")) return;
  const q = (window._navRoute && window._navRoute.params.q) || "";
  const results = rechercheResultats(window._crm, q);
  window._rechercheResultats = results;
  document.getElementById("simple-root").innerHTML = `<form class="kd-recherche-form" onsubmit="event.preventDefault();navigate('recherche?q='+encodeURIComponent(this.elements.q.value))">
    <label for="recherche-q">Entreprise, candidature, personne ou échange</label>
    <div><input id="recherche-q" name="q" class="form-control" value="${_crmEsc(q)}" type="search"><button class="btn btn-primary">Rechercher</button></div></form>
    <p>${results.length} résultat${results.length > 1 ? "s" : ""}</p>
    <div class="kd-recherche-resultats">${results.map((r, n) => `<button type="button" class="card kd-recherche-resultat" onclick="rechercheOuvrir(${n})"><small>${_crmEsc(r.type)}</small><strong>${_crmEsc(r.titre)}</strong><span>${_crmEsc(r.detail || "")}</span></button>`).join("") || "<p>Aucun résultat.</p>"}</div>`;
}

function rechercheOuvrir(n) {
  const r = (window._rechercheResultats || [])[n];
  if (!r) return;
  if (r.item) {
    const id = r.candidature || r.item;
    const it = window._crm.itemById.get(id);
    const cat = it && it.canal === "candidature" ? "envoyees" : it && it.bucket === "todo" ? "afaire" : "realisees";
    navigate("aujourdhui?cat=" + cat + "&periode=tout&sel=" + encodeURIComponent(id) + (r.item !== id ? "&evt=" + encodeURIComponent(r.item) : ""));
  } else if (r.entreprise) {
    const d = window._crm.dossierByKey.get(r.entreprise);
    const cat = typeof crmEntCategorie === "function" ? crmEntCategorie(d) : "cours";
    navigate("entreprises?cat=" + cat + "&periode=tout&sel=" + encodeURIComponent(r.entreprise));
  }
}

// ── Auth screen ───────────────────────────────────────────────

function showAuthScreen() {
  document.getElementById("auth-screen").style.display = "flex";
  document.getElementById("app").style.display = "none";
}

function showApp(user) {
  const alreadyShown = document.getElementById("app").style.display !== "none";
  currentUser = user;
  document.getElementById("auth-screen").style.display = "none";
  document.getElementById("app").style.display = "flex";
  document.getElementById("user-email").textContent = user.email;
  updateVersionInfo();

  // Ne naviguer que si l'app n'était pas déjà affichée (évite le re-rendu lors
  // d'un rafraîchissement de token Supabase qui réémet SIGNED_IN)
  if (!alreadyShown) {
    const r = navRouteCourante();
    const etat = history.state && typeof history.state === "object" ? history.state : {};
    history.replaceState({ n: etat.n || 0, de: etat.de || "" }, "", navAdresse(r));
    navAfficher(r, etat.defil || null);
  }

  // Synchro Google périodique en arrière-plan : toutes les 5 min tant que l'app est
  // ouverte, quelle que soit la page (avant : uniquement à l'ouverture de l'agenda).
  // _autoSyncGoogle porte déjà son propre throttle + verrou anti-concurrence.
  if (!window._gcalLoopTimer && typeof _autoSyncGoogle === "function") {
    window._gcalLoopTimer = setInterval(() => { if (currentUser) _autoSyncGoogle(currentUser.id); }, 300_000);
    setTimeout(() => { if (currentUser) _autoSyncGoogle(currentUser.id); }, 4_000);   // 1re synchro peu après l'ouverture
  }
}

function updateVersionInfo() {
  if (typeof APP_VERSION === "undefined") return;

  const versionNumber = document.getElementById("version-number");
  const versionBox = document.getElementById("app-version");

  if (!versionNumber || !versionBox) return;

  versionNumber.textContent = APP_VERSION.version;
  versionBox.title = [
    APP_VERSION.name,
    `Version: ${APP_VERSION.version}`,
    `Release: ${APP_VERSION.release}`,
    `Channel: ${APP_VERSION.channel}`,
    `Environment: ${APP_VERSION.environment}`,
    `Build date: ${APP_VERSION.buildDate}`,
    `Build ID: ${APP_VERSION.buildId}`,
    `Git tag: ${APP_VERSION.gitTag}`,
    `Revision: ${APP_VERSION.revision}`,
    `Standard: ${APP_VERSION.standard}`,
  ].join("\n");
}

function showVersionDetails() {
  if (typeof APP_VERSION === "undefined") return;

  const rows = [
    ["Application", APP_VERSION.name],
    ["Version", APP_VERSION.version],
    ["Release", APP_VERSION.release],
    ["Canal", APP_VERSION.channel],
    ["Environnement", APP_VERSION.environment],
    ["Build ID", APP_VERSION.buildId],
    ["Date de build", APP_VERSION.buildDate],
    ["Repère de version", APP_VERSION.gitTag],
    ["Révision", APP_VERSION.revision],
    ["Standard", APP_VERSION.standard],
  ];

  const html = `
    <div>
      <h2 style="margin-bottom:1rem">Version de l'application</h2>
      <div style="border:1px solid #E5E7EB;border-radius:8px;overflow:hidden">
        ${rows.map(([label, value]) => `
          <div style="display:grid;grid-template-columns:150px 1fr;border-bottom:1px solid #E5E7EB">
            <div style="background:#F8FAFC;color:#475569;font-weight:700;padding:0.7rem 0.85rem">${label}</div>
            <div style="padding:0.7rem 0.85rem;color:#111827;word-break:break-word">${value}</div>
          </div>
        `).join("")}
      </div>
      <div style="margin-top:1rem">
        <button class="btn btn-primary" type="button" onclick="showVersionHistory()">
          Revenir à une version précédente
        </button>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:1.25rem">
        <button class="btn btn-secondary" onclick="closeModal()">Fermer</button>
      </div>
    </div>
  `;

  if (typeof showModal === "function") {
    showModal(html);
  } else {
    alert(rows.map(([label, value]) => `${label}: ${value}`).join("\n"));
  }
}

function showVersionHistory() {
  if (typeof APP_VERSION === "undefined") return;

  const history = APP_VERSION.history || [];
  const html = `
    <div>
      <h2 style="margin-bottom:0.4rem">Historique des versions</h2>
      <p style="color:#6B7280;font-size:0.9rem;margin-bottom:1rem">
        Copiez la version souhaitée, puis collez-la à Codex ou Claude.
      </p>
      <div style="display:flex;flex-direction:column;gap:0.75rem">
        ${history.map(item => `
          <div style="border:1px solid #E5E7EB;border-radius:8px;padding:0.85rem;background:#FFFFFF">
            <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:1rem">
              <div style="min-width:0">
                <div style="font-weight:800;color:#111827">Version ${item.version}</div>
                <div style="color:#6B7280;font-size:0.82rem;margin-top:0.1rem">${item.date}</div>
              </div>
              <div style="display:flex;gap:0.5rem;flex-wrap:wrap;justify-content:flex-end">
                <button class="btn btn-secondary" type="button" onclick="showVersionItemDetail('${item.version}')">
                  Détail
                </button>
                <button class="btn btn-secondary" type="button" onclick="copyVersionRestorePrompt('${item.version}', this)">
                  Copier
                </button>
              </div>
            </div>
            <div style="margin-top:0.65rem;background:#F8FAFC;border-radius:6px;padding:0.55rem 0.65rem;color:#374151;font-size:0.86rem;word-break:break-word">
              <strong>Repère de version :</strong> ${item.tag}
            </div>
            <p style="margin:0.55rem 0 0;color:#4B5563;font-size:0.86rem">${item.description}</p>
          </div>
        `).join("")}
      </div>
      <div id="version-copy-feedback" style="min-height:1.2rem;margin-top:0.85rem;color:#10B981;font-size:0.88rem"></div>
      <div style="display:flex;justify-content:space-between;gap:0.75rem;margin-top:1.25rem">
        <button class="btn btn-secondary" onclick="showVersionDetails()">Retour</button>
        <button class="btn btn-secondary" onclick="closeModal()">Fermer</button>
      </div>
    </div>
  `;

  if (typeof showModal === "function") {
    showModal(html);
  } else {
    alert(history.map(item => `Version ${item.version} : ${item.tag}`).join("\n"));
  }
}

function showVersionItemDetail(version) {
  if (typeof APP_VERSION === "undefined") return;

  const item = (APP_VERSION.history || []).find(entry => entry.version === version);
  if (!item) return;

  const detail = item.details || item.description || "Aucun détail disponible pour cette version.";
  const html = `
    <div>
      <h2 style="margin-bottom:0.4rem">Version ${item.version}</h2>
      <p style="color:#6B7280;font-size:0.9rem;margin-bottom:1rem">
        ${item.date} · ${item.tag}
      </p>
      <div style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:8px;padding:0.9rem;color:#111827;line-height:1.55">
        ${detail}
      </div>
      <div style="display:flex;justify-content:space-between;gap:0.75rem;margin-top:1.25rem">
        <button class="btn btn-secondary" onclick="showVersionHistory()">Retour</button>
        <button class="btn btn-secondary" onclick="closeModal()">Fermer</button>
      </div>
    </div>
  `;

  if (typeof showModal === "function") {
    showModal(html);
  } else {
    alert(detail);
  }
}

function getVersionRestorePromptText(version) {
  const item = (APP_VERSION.history || []).find(entry => entry.version === version);
  if (!item) {
    return `Reviens à la version ${version} de Knockin ever Door. Utilise frontend/assets/js/version.js et les fichiers de coordination pour restaurer l'état correspondant.`;
  }

  return `Reviens à la version ${item.version} de Knockin ever Door, repère ${item.tag}. Utilise frontend/assets/js/version.js, son historique et les fichiers de coordination pour restaurer l'état correspondant. Ne fais pas de reset destructif sans confirmation.`;
}

async function copyVersionRestorePrompt(version, button) {
  const text = getVersionRestorePromptText(version);
  const feedback = document.getElementById("version-copy-feedback");
  const originalText = button ? button.textContent : "";

  try {
    await navigator.clipboard.writeText(text);
    if (button) {
      button.textContent = "Copié";
      button.classList.add("btn-copy-done");
    }
    if (feedback) {
      feedback.textContent = "Phrase copiée dans le presse-papiers.";
      feedback.classList.remove("copy-feedback-pop");
      void feedback.offsetWidth;
      feedback.classList.add("copy-feedback-pop");
    }
    setTimeout(() => {
      if (button) {
        button.textContent = originalText || "Copier";
        button.classList.remove("btn-copy-done");
      }
    }, 1400);
  } catch (err) {
    if (feedback) {
      feedback.style.color = "#B45309";
      feedback.textContent = `Copie manuelle : ${text}`;
      feedback.classList.remove("copy-feedback-pop");
      void feedback.offsetWidth;
      feedback.classList.add("copy-feedback-pop");
    }
  }
}

function getHandoffPromptText() {
  return "Reprends le projet Knockin ever Door. Avant toute action, lis dans l'ordre : docs/WORKFLOW_AGENTS.md, TASKS.md, docs/ARCHITECTURE.md. Respecte leurs règles, le versioning automatique et ne modifie que le périmètre demandé.";
}

function showHandoffPrompt() {
  const promptText = getHandoffPromptText();
  const html = `
    <div>
      <h2 style="margin-bottom:0.4rem">Relais Claude/Codex</h2>
      <p style="color:#6B7280;font-size:0.9rem;margin-bottom:1rem">
        À coller au début de la nouvelle conversation.
      </p>
      <div style="background:#F8FAFC;border:1px solid #E5E7EB;border-radius:8px;padding:0.85rem;color:#111827;line-height:1.55;white-space:pre-wrap">${promptText}</div>
      <div id="handoff-copy-feedback" style="min-height:1.2rem;margin-top:0.85rem;color:#10B981;font-size:0.88rem"></div>
      <div style="display:flex;justify-content:space-between;gap:0.75rem;margin-top:1.25rem">
        <button class="btn btn-primary" type="button" onclick="copyHandoffPrompt(this)">Copier</button>
        <button class="btn btn-secondary" onclick="closeModal()">Fermer</button>
      </div>
    </div>
  `;

  if (typeof showModal === "function") {
    showModal(html);
  } else {
    alert(promptText);
  }
}

async function copyHandoffPrompt(button) {
  const text = getHandoffPromptText();
  const feedback = document.getElementById("handoff-copy-feedback");
  const originalText = button ? button.textContent : "";

  try {
    await navigator.clipboard.writeText(text);
    if (button) {
      button.textContent = "Copié";
      button.classList.add("btn-copy-done");
    }
    if (feedback) {
      feedback.textContent = "Mini-prompt copié dans le presse-papiers.";
      feedback.classList.remove("copy-feedback-pop");
      void feedback.offsetWidth;
      feedback.classList.add("copy-feedback-pop");
    }
    setTimeout(() => {
      if (button) {
        button.textContent = originalText || "Copier";
        button.classList.remove("btn-copy-done");
      }
    }, 1400);
  } catch (err) {
    if (feedback) {
      feedback.style.color = "#B45309";
      feedback.textContent = `Copie manuelle : ${text}`;
      feedback.classList.remove("copy-feedback-pop");
      void feedback.offsetWidth;
      feedback.classList.add("copy-feedback-pop");
    }
  }
}

// ── Formulaire de connexion ───────────────────────────────────

document.getElementById("auth-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const email    = document.getElementById("auth-email").value.trim();
  const password = document.getElementById("auth-password").value;
  const isSignup = document.getElementById("auth-mode").dataset.mode === "signup";
  const errorEl  = document.getElementById("auth-error");
  const btn      = document.querySelector("#auth-form button[type=submit]");

  errorEl.textContent = "";
  btn.disabled = true;
  btn.textContent = "Connexion…";

  try {
    let result;
    if (isSignup) {
      result = await getSupabase().auth.signUp({ email, password });
      if (result.error) throw result.error;
      errorEl.style.color = "#10B981";
      errorEl.textContent = "Compte créé ! Vérifiez votre email pour confirmer.";
      btn.disabled = false;
      btn.textContent = "Créer le compte";
      return;
    } else {
      result = await getSupabase().auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      showApp(result.data.user);
    }
  } catch (err) {
    errorEl.style.color = "#EF4444";
    errorEl.textContent = err.message;
    btn.disabled = false;
    btn.textContent = isSignup ? "Créer le compte" : "Se connecter";
  }
});

// Bascule inscription / connexion
document.getElementById("auth-toggle").addEventListener("click", () => {
  const modeEl  = document.getElementById("auth-mode");
  const titleEl = document.getElementById("auth-title");
  const btnEl   = document.querySelector("#auth-form button[type=submit]");
  const toggle  = document.getElementById("auth-toggle");

  if (modeEl.dataset.mode === "login") {
    modeEl.dataset.mode = "signup";
    titleEl.textContent = "Créer un compte";
    btnEl.textContent   = "Créer le compte";
    toggle.textContent  = "Déjà un compte ? Se connecter";
  } else {
    modeEl.dataset.mode = "login";
    titleEl.textContent = "Connexion";
    btnEl.textContent   = "Se connecter";
    toggle.textContent  = "Pas encore de compte ? S'inscrire";
  }
});

// ── Navigation sidebar ────────────────────────────────────────

document.querySelectorAll(".nav-link").forEach(link => {
  link.addEventListener("click", (e) => {
    e.preventDefault();
    navigate(link.dataset.page);
  });
});

document.getElementById("global-search-form")?.addEventListener("submit", (e) => {
  e.preventDefault();
  const input = document.getElementById("global-search-input");
  const query = (input?.value || "").trim();
  if (!query) return;
  navigate("recherche?q=" + encodeURIComponent(query));
});

// Hamburger mobile
document.getElementById("hamburger")?.addEventListener("click", () => {
  document.getElementById("sidebar").classList.toggle("open");
});

// Fermer sidebar au clic en dehors (mobile)
document.getElementById("main-content")?.addEventListener("click", () => {
  document.getElementById("sidebar").classList.remove("open");
});

// ── Modal overlay ─────────────────────────────────────────────

// La modal ne se ferme PAS en cliquant hors du formulaire ni avec Escape.
// Utiliser les boutons "Annuler" / "Enregistrer" / "Fermer" prévus dans chaque modal.

// ── Historique (bouton Retour navigateur) ─────────────────────

// Le bouton Retour (navigateur, geste Android) est géré dans navigation.js.

// ── Démarrage de l'application ────────────────────────────────

async function init() {
  // Vérifier la configuration
  if (CONFIG.SUPABASE_URL === "VOTRE_URL_SUPABASE_ICI") {
    document.body.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;height:100vh;background:#F8FAFC">
        <div style="max-width:500px;text-align:center;padding:2rem;background:white;border-radius:1rem;box-shadow:0 4px 20px rgba(0,0,0,0.1)">
          <h1 style="color:#1E293B">🚪 Knockin ever Door</h1>
          <p style="color:#EF4444;font-weight:bold;margin:1rem 0">⚠️ Configuration manquante</p>
          <p style="color:#475569">Ouvrez le fichier <code>frontend/assets/js/config.js</code> et renseignez votre URL Supabase et votre clé anon.</p>
          <p style="color:#475569;margin-top:0.5rem">Consultez le fichier <code>docs/GUIDE.md</code> pour les instructions détaillées.</p>
        </div>
      </div>`;
    return;
  }

  try {
    // Vérifier si l'utilisateur est déjà connecté
    const { data: { session } } = await getSupabase().auth.getSession();

    if (session?.user) {
      showApp(session.user);
    } else {
      showAuthScreen();
    }

    // Écouter les changements de session (connexion / déconnexion)
    getSupabase().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_IN" && session?.user) {
        showApp(session.user);
      } else if (event === "SIGNED_OUT") {
        currentUser = null;
        showAuthScreen();
      }
    });
  } catch (e) {
    console.error("Erreur init:", e);
    showAuthScreen();
  }
}

// Lancer l'app au chargement de la page
document.addEventListener("DOMContentLoaded", init);
