// ============================================================
// NAVIGATION.JS — adresses par vue, retour, fil d'Ariane (1.37.0)
// ============================================================
// Une vue = une adresse : #page[/sous-vue][?filtres][&fiche=<dossier>]
//   #bilan                      Bilan
//   #bilan/ignoree              Liste derrière un chiffre du Bilan, même période (« Bilan › Ghosté »)
//   #candidatures?statut=refus&q=sete
//   #entreprises?filtre=all&fiche=c%3A<id>   fiche ouverte par-dessus la liste
// Le bouton Retour du navigateur et le geste Retour d'Android remontent ces vues ;
// filtres et défilement sont rétablis. Code commun navigateur + Node (tests).

const NAV_RACINES = ["aujourdhui", "candidatures", "entreprises", "bilan", "reglages"];
const NAV_LIBELLES = {
  aujourdhui: "Tableau de bord", candidatures: "Candidatures", entreprises: "Entreprises",
  bilan: "Bilan", reglages: "Réglages",
  suivi: "Mon suivi", scan: "Offres", calendar: "Agenda", settings: "Paramètres", import: "Import", inbox: "Boîte de réception",
};
// Anciens écrans : rangés sous Réglages.
const NAV_PARENT = { suivi: "reglages", scan: "reglages", calendar: "reglages", settings: "reglages", import: "reglages", inbox: "reglages" };

// « #bilan/ignoree?q=x&fiche=c:1 » → { page, sous, params, fiche }
function navAnalyser(adresse) {
  let s = String(adresse || "").replace(/^#/, "");
  let req = "";
  const i = s.indexOf("?");
  if (i >= 0) { req = s.slice(i + 1); s = s.slice(0, i); }
  const [page, ...reste] = s.split("/");
  const params = {};
  req.split("&").forEach(kv => {
    if (!kv) return;
    const j = kv.indexOf("=");
    const k = decodeURIComponent(j < 0 ? kv : kv.slice(0, j));
    const v = j < 0 ? "" : decodeURIComponent(kv.slice(j + 1).replace(/\+/g, " "));
    if (k) params[k] = v;
  });
  const fiche = params.fiche || "";
  delete params.fiche;
  if (!NAV_LIBELLES[page]) return { page: "aujourdhui", sous: "", params: {}, fiche: "" };   // lien inconnu ou ancien : accueil
  return { page, sous: reste.map(x => { try { return decodeURIComponent(x); } catch (e) { return x; } }).join("/"), params, fiche };
}

function navAdresse(r) {
  let s = "#" + (r.page || "aujourdhui") + (r.sous ? "/" + encodeURIComponent(r.sous) : "");
  const kv = Object.keys(r.params || {}).filter(k => r.params[k] !== "" && r.params[k] != null)
    .map(k => encodeURIComponent(k) + "=" + encodeURIComponent(r.params[k]));
  if (r.fiche) kv.push("fiche=" + encodeURIComponent(r.fiche));
  return kv.length ? s + "?" + kv.join("&") : s;
}

// Même vue (seule la fiche diffère) : le retour ferme ou rouvre la fiche sans redessiner la liste.
function navMemeVue(a, b) {
  if (!a || !b) return false;
  return navAdresse({ ...a, fiche: "" }) === navAdresse({ ...b, fiche: "" });
}

// Vue racine = une entrée du menu, sans sous-vue.
function navEstRacine(r) { return !r.sous && NAV_RACINES.includes(r.page); }

// Vue parente, quand la vue a été ouverte directement par un lien.
function navParent(r) {
  if (r.sous) return { page: r.page, sous: "", params: {}, fiche: "" };
  if (NAV_PARENT[r.page]) return { page: NAV_PARENT[r.page], sous: "", params: {}, fiche: "" };
  return { page: "aujourdhui", sous: "", params: {}, fiche: "" };
}

// 1.40 : toute sous-vue du Bilan (#bilan/<clé>) est la liste derrière un chiffre, sur la période du Bilan
// (#bilan/ignoree, #bilan/ft-conseiller, #bilan/temps-web…) ; plus de renvoi vers la page Candidatures.
function navEstListeBilan(sous) { return !!String(sous || ""); }
function _navEstCandBilan(r) { return r.page === "bilan" && !!r.sous && !navEstListeBilan(r.sous); }

function _navLibelleIssue(k) {
  if (typeof crmBilanLibelle === "function" && crmBilanLibelle(k)) return crmBilanLibelle(k);
  if (typeof CRM_FT_LISTES !== "undefined" && CRM_FT_LISTES[k]) return CRM_FT_LISTES[k];
  const I = typeof _crmIssues === "function" ? _crmIssues() : {};
  const m = I && I[k];
  return m ? m.label : k;
}

// Fil d'Ariane : [{ libelle, adresse }] du plus haut au courant (vide pour une racine).
function navFil(r) {
  if (navEstRacine(r)) return [];
  if (r.sous && r.page === "bilan") return [
    { libelle: "Bilan", adresse: "#bilan" },
    { libelle: _navLibelleIssue(r.sous), adresse: navAdresse({ ...r, fiche: "" }) },
  ];
  const p = navParent(r);
  return [
    { libelle: NAV_LIBELLES[p.page] || p.page, adresse: navAdresse(p) },
    { libelle: NAV_LIBELLES[r.page] || r.page, adresse: navAdresse({ ...r, fiche: "" }) },
  ];
}

// Pose l'état des listes d'après l'adresse (les filtres viennent de l'adresse, pas de la mémoire).
function navAppliquer(r) {
  if (typeof window === "undefined") return;
  window._bilanListe = r.page === "bilan" && navEstListeBilan(r.sous) ? r.sous : "";
  if (r.page === "candidatures" || _navEstCandBilan(r)) {
    window._candIssue  = r.page === "bilan" ? r.sous : (r.params.issue || "");
    window._candFiltre = r.params.statut || "all";
    window._candQuery  = r.params.q || "";
    window._candLimite = 200;
  } else if (r.page === "entreprises") {
    window._entFiltre = r.params.filtre || "vivant";
    window._entQuery  = r.params.q || "";
  }
}

// Adresse correspondant à l'état courant d'une liste (appelée quand un filtre change).
function navDepuisEtat(r) {
  const n = { page: r.page, sous: r.sous, params: {}, fiche: r.fiche };
  if (r.page === "candidatures" || _navEstCandBilan(r)) {
    if (r.page === "bilan" && window._candIssue !== r.sous) { n.page = "candidatures"; n.sous = ""; }
    if (n.page === "candidatures" && window._candIssue) n.params.issue = window._candIssue;
    if (window._candFiltre && window._candFiltre !== "all") n.params.statut = window._candFiltre;
    if (window._candQuery) n.params.q = window._candQuery;
  } else if (r.page === "entreprises") {
    if (window._entFiltre && window._entFiltre !== "vivant") n.params.filtre = window._entFiltre;
    if (window._entQuery) n.params.q = window._entQuery;
  } else n.params = { ...r.params };
  return n;
}

// ── Navigateur ───────────────────────────────────────────────

if (typeof window !== "undefined") window._navRoute = null;

function navRouteCourante() { return navAnalyser(location.hash); }

function _navEtat() { return history.state && typeof history.state === "object" ? history.state : { n: 0 }; }

function _navDefilements() {
  const main = document.getElementById("main-content");
  const root = document.getElementById("simple-root");
  return {
    fen: window.scrollY || 0,
    main: main ? main.scrollTop : 0,
    int: root && typeof _tdbGarderDefilement === "function" ? _tdbGarderDefilement(root) : {},
  };
}
function _navRendreDefilements(d) {
  if (!d) return;
  const main = document.getElementById("main-content");
  const root = document.getElementById("simple-root");
  if (root && d.int && typeof _tdbRendreDefilement === "function") _tdbRendreDefilement(root, d.int);
  if (main) main.scrollTop = d.main || 0;
  window.scrollTo(0, d.fen || 0);
}

// Mémorise le défilement de la vue qu'on quitte, dans sa propre entrée d'historique.
function _navMemoriser() {
  try { history.replaceState({ ..._navEtat(), defil: _navDefilements() }, "", location.hash || "#aujourdhui"); } catch (e) {}
}

// Aller vers une vue (nouvelle entrée d'historique, sauf remplacer=true).
async function navAller(adresse, remplacer) {
  const r = navAnalyser(adresse);
  const etat = _navEtat();
  if (remplacer) history.replaceState({ n: etat.n || 0, de: etat.de || "" }, "", navAdresse(r));
  else { const de = location.hash || "#aujourdhui"; _navMemoriser(); history.pushState({ n: (etat.n || 0) + 1, de }, "", navAdresse(r)); }
  await navAfficher(r, null);
}

// Dessine la vue r (sans toucher à l'historique), puis rétablit défilement et fiche.
async function navAfficher(r, defil) {
  const ancienne = window._navRoute;
  window._navRoute = r;
  if (typeof crmCloseDossier === "function" && document.getElementById("crm-panel")?.classList.contains("open")) crmCloseDossier();
  navAppliquer(r);
  const ecran = _navEstCandBilan(r) ? "candidatures" : r.page;
  currentPage = ecran;
  await renderPage(ecran);
  if (window._navRoute !== r) return;      // une autre navigation est passée entre-temps
  updateNavActive(r.page);
  navDecorer(r);
  if (defil) _navRendreDefilements(defil);
  else if (!navMemeVue(ancienne, r)) { const m = document.getElementById("main-content"); if (m) m.scrollTop = 0; }
  if (r.fiche) _navOuvrirFiche(r.fiche);
}

function _navOuvrirFiche(cle) {
  const S = window._crm;
  // 1.44 : « cand:<id> » = fiche d'une candidature (historique de cette offre).
  const cand = String(cle || "").startsWith("cand:") && S && S.itemById ? S.itemById.get("appt:" + cle.slice(5)) : null;
  if (cand) {
    window._navSilence = true;
    try { crmOuvrirCandidature(cand.id); } finally { window._navSilence = false; }
    return;
  }
  if (!S || !S.dossierByKey || !S.dossierByKey.get(cle)) {   // dossier introuvable : on retire la fiche de l'adresse
    const r = { ...window._navRoute, fiche: "" }; window._navRoute = r;
    history.replaceState(_navEtat(), "", navAdresse(r));
    return;
  }
  window._navSilence = true;
  try { crmOpenDossier(cle); } finally { window._navSilence = false; }
}

// Flèche « ← » : vue précédente si elle est dans l'appli, sinon page parente.
function navRetour() {
  const r = window._navRoute || navRouteCourante();
  if ((_navEtat().n || 0) > 0) history.back();
  else navAller(navAdresse(navParent(r)), true);
}

// Fil d'Ariane cliquable : on remonte dans l'historique si la vue visée est juste avant.
function navVers(adresse) {
  const vise = navAdresse(navAnalyser(adresse));
  const de = _navEtat().de;
  if (de && navAdresse(navAnalyser(de)) === vise) history.back();
  else navAller(vise);
}

// Flèche + fil d'Ariane en tête des vues non racines.
function navDecorer(r) {
  const main = document.getElementById("main-content");
  if (!main) return;
  main.querySelectorAll(".kd-ariane").forEach(x => x.remove());
  const fil = navFil(r);
  if (!fil.length) return;
  const nav = document.createElement("nav");
  nav.className = "kd-ariane";
  nav.setAttribute("aria-label", "Fil d'Ariane");
  nav.innerHTML = `<button type="button" class="kd-retour" onclick="navRetour()" title="Revenir à la vue précédente" aria-label="Revenir à la vue précédente">←</button>`
    + fil.map((f, i) => i === fil.length - 1
      ? `<span aria-current="page">${_navEsc(f.libelle)}</span>`
      : `<a href="${_navEsc(f.adresse)}" onclick="event.preventDefault();navVers('${_navEsc(f.adresse)}')">${_navEsc(f.libelle)}</a><span class="kd-ariane-sep" aria-hidden="true">›</span>`).join("");
  const tete = main.querySelector(".page-header");
  if (tete) tete.parentNode.insertBefore(nav, tete); else main.insertBefore(nav, main.firstChild);
}

function _navEsc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// Un filtre de liste a changé : l'adresse suit (sans nouvelle entrée d'historique).
function navSynchroniser() {
  const r = window._navRoute;
  if (!r) return;
  const n = navDepuisEtat(r);
  const avant = navAdresse(r), apres = navAdresse(n);
  if (avant === apres) return;
  window._navRoute = n;
  try { history.replaceState(_navEtat(), "", apres); } catch (e) {}
  if (navFil(n).length !== navFil(r).length || n.page !== r.page) { updateNavActive(n.page); navDecorer(n); }
}

// Fiche ouverte : nouvelle entrée d'historique (le Retour la referme).
function navFicheOuverte(cle) {
  const r = window._navRoute;
  if (!r || window._navSilence || r.fiche === cle) return;
  const n = { ...r, fiche: cle };
  window._navRoute = n;
  if (r.fiche) history.replaceState(_navEtat(), "", navAdresse(n));
  else { const de = location.hash; _navMemoriser(); history.pushState({ n: (_navEtat().n || 0) + 1, de, fiche: true }, "", navAdresse(n)); }
}

// Fermeture par la croix, le fond ou Échap : retour exact à la liste d'origine.
function navFicheFermee() {
  const r = window._navRoute;
  if (!r || !r.fiche) return;
  const n = { ...r, fiche: "" };
  window._navRoute = n;
  if (_navEtat().fiche) { window._navIgnorerPop = true; history.back(); }
  else history.replaceState(_navEtat(), "", navAdresse(n));
}

if (typeof window !== "undefined" && window.addEventListener) window.addEventListener("popstate", ev => {
  if (typeof currentUser === "undefined" || !currentUser) return;
  const r = navRouteCourante();
  const ancienne = window._navRoute;
  if (window._navIgnorerPop) { window._navIgnorerPop = false; if (navMemeVue(ancienne, r) && !r.fiche) { window._navRoute = r; return; } }
  if (navMemeVue(ancienne, r)) {            // seule la fiche change : la liste reste telle quelle
    window._navRoute = r;
    if (r.fiche) _navOuvrirFiche(r.fiche);
    else if (document.getElementById("crm-panel")?.classList.contains("open")) crmCloseDossier();
    return;
  }
  navAfficher(r, ev.state && ev.state.defil);
});

if (typeof module !== "undefined") module.exports = { navAnalyser, navAdresse, navMemeVue, navEstRacine, navParent, navFil, navDepuisEtat, navEstListeBilan };
