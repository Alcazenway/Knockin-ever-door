/* ================================================================
   CAMPAGNE.JS — inscription des envois de candidatures (v1.25)
   ----------------------------------------------------------------
   Code commun au navigateur (Réglages → Importer la campagne) et à la
   ligne de commande (scripts/inscrire_envoi.mjs). Aucune dépendance.

   Un envoi inscrit =
     • l'entreprise (retrouvée par son nom normalisé, sinon créée) ;
     • une candidature : appointments.appt_type = 'candidature',
       platform = 'gmail-campagne', cand_status = 'envoyee',
       job_url = lien Gmail du message envoyé (sert aussi d'anti-doublon) ;
     • une tâche « Relancer <entreprise> » à J+10.
   Rejouer l'inscription d'un même envoi ne crée rien de plus.
   ================================================================ */
(function (racine, fabrique) {
  const api = fabrique();
  if (typeof module === "object" && module.exports) module.exports = api;
  else racine.Campagne = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PLATEFORME = "gmail-campagne";
  const RELANCE_JOURS = 10;

  // Statuts d'une candidature (colonne appointments.cand_status).
  const STATUTS = {
    envoyee:    { emoji: "📤", label: "Envoyée",    css: "env" },
    reponse:    { emoji: "📩", label: "Réponse",    css: "rep" },
    entretien:  { emoji: "🤝", label: "Entretien",  css: "ent" },
    refus:      { emoji: "❌", label: "Refus",      css: "ref" },
    sans_suite: { emoji: "📁", label: "Sans suite", css: "sss" },
    embauche:   { emoji: "🎉", label: "Embauche",   css: "emb" },
  };
  // Statuts « terminés » : plus de relance à faire.
  const STATUTS_CLOS = ["refus", "sans_suite", "embauche"];

  function norm(s) {
    return String(s == null ? "" : s).toLowerCase()
      .normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/\s+/g, " ").trim();
  }

  // ── CSV (séparateur ; ou , détecté, guillemets "" , BOM) ─────
  function lireCSV(texte) {
    const t = String(texte || "").replace(/^﻿/, "");
    const premiere = t.split(/\r?\n/, 1)[0] || "";
    const sep = (premiere.split(";").length >= premiere.split(",").length) ? ";" : ",";
    const lignes = [];
    let champ = "", ligne = [], dansGuillemets = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (dansGuillemets) {
        if (c === '"') {
          if (t[i + 1] === '"') { champ += '"'; i++; }
          else dansGuillemets = false;
        } else champ += c;
      } else if (c === '"') dansGuillemets = true;
      else if (c === sep) { ligne.push(champ); champ = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && t[i + 1] === "\n") i++;
        ligne.push(champ); champ = "";
        if (ligne.some(x => x.trim() !== "")) lignes.push(ligne);
        ligne = [];
      } else champ += c;
    }
    ligne.push(champ);
    if (ligne.some(x => x.trim() !== "")) lignes.push(ligne);
    if (!lignes.length) return [];
    const entetes = lignes[0].map(h => norm(h).replace(/ /g, "_"));
    return lignes.slice(1).map(l => {
      const o = {};
      entetes.forEach((h, k) => { o[h] = (l[k] == null ? "" : String(l[k])).trim(); });
      return o;
    });
  }

  // ── Dates : 2026-12-08, 2026-12-08T10:15, 2026-12-08 10:15, 08/12/2026 [10:15] ─
  function lireDate(v) {
    const s = String(v || "").trim();
    if (!s) return null;
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) { const d = new Date(s); return isNaN(d) ? null : d; }
      return new Date(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 9, m[5] ? +m[5] : 0, m[6] ? +m[6] : 0);
    }
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2})[:h](\d{2}))?/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1], m[4] ? +m[4] : 9, m[5] ? +m[5] : 0);
    return null;
  }

  function jourISO(d) {
    const p = n => String(n).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  function dateRelance(dateEnvoi, jours) {
    const d = new Date(dateEnvoi);
    d.setDate(d.getDate() + (jours == null ? RELANCE_JOURS : jours));
    d.setHours(9, 0, 0, 0);
    return d;
  }

  function lienGmail(idMessage) {
    const id = String(idMessage || "").trim();
    return id ? "https://mail.google.com/mail/u/0/#all/" + encodeURIComponent(id) : "";
  }

  // Statut lu dans le CSV → statut de candidature (par défaut : envoyée).
  function statutDepuisTexte(s) {
    const n = norm(s);
    if (!n) return "envoyee";
    if (n.startsWith("refus") || n.includes("negati") || n.includes("non retenu")) return "refus";
    if (n.includes("entretien")) return "entretien";
    if (n.includes("reponse") || n.includes("repondu")) return "reponse";
    if (n.includes("embauch") || n.includes("retenu")) return "embauche";
    if (n.includes("sans suite") || n.includes("sans_suite")) return "sans_suite";
    return "envoyee";
  }

  // Une ligne du CSV de campagne (ou des arguments) → un envoi normalisé.
  // Colonnes reconnues : nom, commune, email_publie|email, poste_vise|poste,
  // secteur, date_envoi, id_message, statut, lot.
  function versEnvoi(l) {
    const o = l || {};
    return {
      nom:       (o.nom || o.entreprise || "").trim(),
      commune:   (o.commune || o.ville || "").trim(),
      email:     (o.email_publie || o.email || "").trim(),
      poste:     (o.poste_vise || o.poste || "").trim(),
      secteur:   (o.secteur || "").trim(),
      date:      lireDate(o.date_envoi || o.date),
      idMessage: (o.id_message || "").trim(),
      lot:       (o.lot || "").trim(),
      statut:    statutDepuisTexte(o.statut || ""),
    };
  }

  // Lignes du CSV qui correspondent à un envoi réel (date_envoi remplie).
  function lignesEnvoyees(lignes) {
    return (lignes || []).filter(l => String(l.date_envoi || "").trim() !== "" && String(l.nom || "").trim() !== "");
  }

  function verifierEnvoi(e) {
    const err = [];
    if (!e.nom) err.push("nom de l'entreprise manquant");
    if (!e.date) err.push("date d'envoi manquante ou illisible");
    return err;
  }

  // ── Adaptateur Supabase (même client en navigateur et en Node) ─
  function adaptateurSupabase(sb, userId) {
    const ok = r => { if (r.error) throw new Error(r.error.message || String(r.error)); return r.data; };
    return {
      async listerEntreprises() {
        const tout = [];
        for (let de = 0; ; de += 1000) {
          const lot = ok(await sb.from("companies").select("id, name, city, email, sector")
            .eq("user_id", userId).range(de, de + 999));
          tout.push(...lot);
          if (lot.length < 1000) return tout;
        }
      },
      async creerEntreprise(f) {
        return ok(await sb.from("companies").insert({ ...f, user_id: userId }).select().single());
      },
      async majEntreprise(id, f) {
        ok(await sb.from("companies").update(f).eq("id", id));
      },
      async trouverCandidature({ companyId, lien, jour }) {
        if (lien) {
          const r = ok(await sb.from("appointments").select("id").eq("user_id", userId)
            .eq("job_url", lien).limit(1));
          if (r.length) return r[0];
        }
        if (companyId && jour) {
          const r = ok(await sb.from("appointments").select("id, scheduled_at").eq("user_id", userId)
            .eq("company_id", companyId).eq("appt_type", "candidature").eq("platform", PLATEFORME)
            .gte("scheduled_at", jour + "T00:00:00").lte("scheduled_at", jour + "T23:59:59.999"));
          if (r.length) return r[0];
        }
        return null;
      },
      async creerCandidature(f) {
        return ok(await sb.from("appointments").insert({ ...f, user_id: userId }).select().single());
      },
      async creerTache(f) {
        return ok(await sb.from("tasks").insert({ ...f, user_id: userId }).select().single());
      },
    };
  }

  // ── Inscription d'un envoi ────────────────────────────────────
  // db = adaptateur (voir adaptateurSupabase). cache = { entreprises } facultatif
  // pour éviter de relire la liste à chaque ligne d'un import.
  async function inscrireEnvoi(db, envoi, opts) {
    const o = opts || {};
    const e = envoi;
    const err = verifierEnvoi(e);
    if (err.length) return { etat: "erreur", nom: e.nom, message: err.join(", ") };

    const cache = o.cache || {};
    if (!cache.entreprises) cache.entreprises = await db.listerEntreprises();
    const cible = norm(e.nom);
    let soc = cache.entreprises.find(c => norm(c.name) === cible) || null;
    const lien = lienGmail(e.idMessage);
    const jour = jourISO(e.date);

    if (soc) {
      const dup = await db.trouverCandidature({ companyId: soc.id, lien, jour });
      if (dup) return { etat: "deja", nom: e.nom, entreprise: soc.id, candidature: dup.id };
    } else if (lien) {
      const dup = await db.trouverCandidature({ companyId: null, lien, jour });
      if (dup) return { etat: "deja", nom: e.nom, candidature: dup.id };
    }
    if (o.essai) return { etat: "essai", nom: e.nom, nouvelleEntreprise: !soc };

    let entrepriseCreee = false;
    if (!soc) {
      soc = await db.creerEntreprise({
        name: e.nom, city: e.commune || null, email: e.email || null,
        sector: e.secteur || null, status: "active", source: "campagne",
      });
      cache.entreprises.push(soc);
      entrepriseCreee = true;
    } else {
      // Complète la fiche sans jamais rien écraser.
      const maj = {};
      if (e.commune && !soc.city)   maj.city = e.commune;
      if (e.email && !soc.email)    maj.email = e.email;
      if (e.secteur && !soc.sector) maj.sector = e.secteur;
      if (Object.keys(maj).length) { await db.majEntreprise(soc.id, maj); Object.assign(soc, maj); }
    }

    const notes = ["Candidature spontanée — campagne Poussan",
                   e.lot ? "lot " + e.lot : "", e.email ? "envoyée à " + e.email : ""]
                  .filter(Boolean).join(" · ");
    const cand = await db.creerCandidature({
      company_id: soc.id,
      title: e.poste ? "Candidature spontanée — " + e.poste : "Candidature spontanée",
      appt_type: "candidature",
      channel: "email",
      platform: PLATEFORME,
      scheduled_at: e.date.toISOString(),
      status: "done",
      result: "en_attente",
      cand_status: e.statut || "envoyee",
      job_url: lien || null,
      notes,
    });

    let tache = null;
    if (!STATUTS_CLOS.includes(e.statut)) {
      tache = await db.creerTache({
        company_id: soc.id,
        appointment_id: cand.id,
        title: "Relancer " + e.nom,
        task_type: "relance",
        due_date: dateRelance(e.date, o.relanceJours).toISOString(),
        status: "todo",
      });
    }
    return { etat: "cree", nom: e.nom, entreprise: soc.id, entrepriseCreee,
             candidature: cand.id, tache: tache && tache.id, relance: tache && tache.due_date };
  }

  // Importe toutes les lignes envoyées d'un CSV. Retourne le bilan.
  async function importerCSV(db, texte, opts) {
    const lignes = lignesEnvoyees(lireCSV(texte));
    const cache = {};
    const bilan = { lues: lignes.length, cree: 0, deja: 0, erreur: 0, essai: 0, details: [] };
    for (const l of lignes) {
      let r;
      try { r = await inscrireEnvoi(db, versEnvoi(l), Object.assign({}, opts, { cache })); }
      catch (err) { r = { etat: "erreur", nom: l.nom, message: err.message || String(err) }; }
      bilan[r.etat] = (bilan[r.etat] || 0) + 1;
      bilan.details.push(r);
    }
    return bilan;
  }

  return {
    PLATEFORME, RELANCE_JOURS, STATUTS, STATUTS_CLOS,
    norm, lireCSV, lireDate, jourISO, dateRelance, lienGmail, statutDepuisTexte,
    versEnvoi, lignesEnvoyees, verifierEnvoi,
    adaptateurSupabase, inscrireEnvoi, importerCSV,
  };
});
