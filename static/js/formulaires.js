// formulaires.js — Les fenêtres pour créer ou modifier :
//   * une candidature (et son entreprise) ;
//   * les périodes de stage.

import { etat, recharger, entrepriseParId, villesConnues } from "./etat.js";
import { api } from "./api.js";
import { el, toast } from "./outils.js";

// Champs de l'entreprise affichés dans le formulaire.
const CHAMPS_ENTREPRISE = [
  { nom: "nom", libelle: "Nom de l'entreprise *", requis: true },
  { nom: "adresse", libelle: "Adresse (numéro et rue)" },
  { nom: "code_postal", libelle: "Code postal", petit: true },
  { nom: "ville", libelle: "Ville", liste: "liste-villes" },
  { nom: "telephone", libelle: "Téléphone", type: "tel" },
  { nom: "email", libelle: "E-mail", type: "email" },
  { nom: "site_web", libelle: "Site web" },
  { nom: "secteur", libelle: "Secteur (ex. réseaux, électronique)", liste: "liste-secteurs" },
];

/** Crée un champ avec son étiquette : <label>Texte <input></label> */
function champ({ nom, libelle, type = "text", requis = false, liste = null }, valeur = "") {
  return el("label", { class: "champ" },
    el("span", {}, libelle),
    el("input", { name: nom, type, value: valeur, required: requis, list: liste }));
}

/** Liste déroulante des périodes (avec « Sans période »). */
function selectPeriode(valeur) {
  const select = el("select", { name: "periode_id" },
    el("option", { value: "" }, "Sans période"),
    etat.donnees.periodes.map((p) => el("option", { value: p.id }, p.nom)));
  select.value = valeur || "";
  return select;
}

/** Zone pour afficher une erreur dans un formulaire. */
function zoneErreur() {
  return el("p", { class: "erreur-formulaire", role: "alert", hidden: true });
}

function montrerErreur(zone, message) {
  zone.textContent = message;
  zone.hidden = false;
}

// ---------------------------------------------------------------------------
// Fenêtre « Candidature »
// ---------------------------------------------------------------------------

/**
 * Ouvre la fenêtre de candidature.
 *   - sans argument : création (nouvelle entreprise ou entreprise existante) ;
 *   - avec un identifiant : modification de la candidature et de son entreprise ;
 *   - avec entrepriseImposee : création pour une entreprise déjà connue
 *     (bouton « Postuler sur une autre période » de la fiche).
 */
export function ouvrirFormulaireCandidature(candidatureId = null, entrepriseImposee = null) {
  const dialogue = document.getElementById("dialogue-candidature");
  const candidature = candidatureId
    ? etat.donnees.candidatures.find((c) => c.id === candidatureId)
    : null;
  const entreprise = candidature ? entrepriseParId(candidature.entreprise_id) : null;
  const creation = !candidature;
  const erreur = zoneErreur();

  // Listes de suggestions (villes et secteurs déjà saisis).
  const secteurs = [...new Set(etat.donnees.entreprises.map((e) => e.secteur).filter(Boolean))];
  const suggestions = [
    el("datalist", { id: "liste-villes" }, villesConnues().map((v) => el("option", { value: v }))),
    el("datalist", { id: "liste-secteurs" }, secteurs.map((s) => el("option", { value: s }))),
  ];

  // Bloc « Entreprise » : tous les champs.
  const blocEntreprise = el("fieldset", { class: "grille" },
    el("legend", {}, "Entreprise"),
    CHAMPS_ENTREPRISE.map((c) => champ(c, entreprise ? entreprise[c.nom] : "")),
    el("label", { class: "champ large" },
      el("span", {}, "Notes"),
      el("textarea", { name: "notes", rows: 3 }, entreprise ? entreprise.notes : "")),
  );

  // En création : on peut choisir une entreprise déjà connue
  // (pour postuler chez elle sur une autre période).
  let choixEntreprise = null;
  if (creation && etat.donnees.entreprises.length) {
    const triees = [...etat.donnees.entreprises].sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
    choixEntreprise = el("select", { name: "entreprise_existante" },
      el("option", { value: "" }, "— Nouvelle entreprise —"),
      triees.map((e) => el("option", { value: e.id }, e.ville ? `${e.nom} (${e.ville})` : e.nom)));
    choixEntreprise.addEventListener("change", () => {
      // Entreprise existante choisie : on cache les champs de l'entreprise.
      const existante = choixEntreprise.value !== "";
      blocEntreprise.hidden = existante;
      blocEntreprise.querySelector('[name="nom"]').required = !existante;
    });
  }

  if (choixEntreprise && entrepriseImposee) {
    choixEntreprise.value = entrepriseImposee;
    choixEntreprise.dispatchEvent(new Event("change"));   // cache les champs
  }

  // Période proposée par défaut : celle de la candidature, sinon la première
  // période libre pour l'entreprise imposée, sinon le filtre actif.
  let periodeParDefaut = candidature ? candidature.periode_id : "";
  if (entrepriseImposee) {
    const prises = etat.donnees.candidatures
      .filter((c) => c.entreprise_id === entrepriseImposee).map((c) => c.periode_id);
    const libre = etat.donnees.periodes.find((p) => !prises.includes(p.id));
    periodeParDefaut = libre ? libre.id : "";
  } else if (creation && etat.filtres.periode !== "aucune") {
    periodeParDefaut = etat.filtres.periode;
  }

  // Bloc « Candidature » : période, statut (création seulement), relance.
  const selectStatut = el("select", { name: "statut" },
    Object.entries(etat.info.statuts).map(([code, libelle]) => el("option", { value: code }, libelle)));
  const blocCandidature = el("fieldset", { class: "grille" },
    el("legend", {}, "Candidature"),
    el("label", { class: "champ" }, el("span", {}, "Période de stage"),
      selectPeriode(periodeParDefaut)),
    creation && el("label", { class: "champ" }, el("span", {}, "Statut"), selectStatut),
    el("label", { class: "champ" }, el("span", {}, "Relance prévue le"),
      el("input", { name: "relance_prevue", type: "date", value: candidature ? candidature.relance_prevue : "" })),
  );

  const formulaire = el("form", { class: "formulaire" },
    el("h2", {}, creation ? "Nouvelle candidature" : `Modifier « ${entreprise.nom} »`),
    choixEntreprise && el("label", { class: "champ" }, el("span", {}, "Entreprise"), choixEntreprise),
    blocEntreprise,
    blocCandidature,
    !creation && el("p", { class: "petit" },
      "Pour changer le statut, utilise la liste dans le tableau : l'historique garde une trace du changement."),
    erreur,
    el("div", { class: "boutons" },
      el("button", { type: "button", onclick: () => dialogue.close() }, "Annuler"),
      el("button", { type: "submit", class: "principal" }, "Enregistrer")),
    suggestions,
  );

  formulaire.addEventListener("submit", async (evenement) => {
    evenement.preventDefault();   // on gère l'envoi nous-mêmes
    const valeurs = Object.fromEntries(new FormData(formulaire));
    const infosEntreprise = {};
    for (const c of CHAMPS_ENTREPRISE) infosEntreprise[c.nom] = valeurs[c.nom];
    infosEntreprise.notes = valeurs.notes;

    try {
      if (creation) {
        await creerCandidature(valeurs, infosEntreprise);
        toast("Candidature ajoutée.");
      } else {
        await api.modifierEntreprise(entreprise.id, infosEntreprise);
        await api.modifierCandidature(candidature.id, {
          periode_id: valeurs.periode_id || null,
          relance_prevue: valeurs.relance_prevue,
        });
        toast("Modifications enregistrées.");
      }
      dialogue.close();
    } catch (e) {
      montrerErreur(erreur, e.message);
    }
    await recharger();
  });

  dialogue.replaceChildren(formulaire);
  dialogue.showModal();
  formulaire.querySelector("select, input").focus();
}

// ---------------------------------------------------------------------------
// Fenêtre « Entreprise » (modifier les coordonnées depuis la fiche)
// ---------------------------------------------------------------------------

export function ouvrirFormulaireEntreprise(entrepriseId) {
  const dialogue = document.getElementById("dialogue-entreprise");
  const entreprise = entrepriseParId(entrepriseId);
  const erreur = zoneErreur();
  const formulaire = el("form", { class: "formulaire" },
    el("h2", {}, `Modifier « ${entreprise.nom} »`),
    el("fieldset", { class: "grille" },
      el("legend", {}, "Entreprise"),
      CHAMPS_ENTREPRISE.map((c) => champ(c, entreprise[c.nom])),
      el("label", { class: "champ large" },
        el("span", {}, "Notes"),
        el("textarea", { name: "notes", rows: 4 }, entreprise.notes))),
    erreur,
    el("div", { class: "boutons" },
      el("button", { type: "button", onclick: () => dialogue.close() }, "Annuler"),
      el("button", { type: "submit", class: "principal" }, "Enregistrer")),
    el("datalist", { id: "liste-villes" }, villesConnues().map((v) => el("option", { value: v }))),
  );
  formulaire.addEventListener("submit", async (evenement) => {
    evenement.preventDefault();
    try {
      await api.modifierEntreprise(entreprise.id, Object.fromEntries(new FormData(formulaire)));
      toast("Entreprise enregistrée.");
      dialogue.close();
      await recharger();
    } catch (e) {
      montrerErreur(erreur, e.message);
    }
  });
  dialogue.replaceChildren(formulaire);
  dialogue.showModal();
}

/** Crée l'entreprise (si nouvelle), puis la candidature. */
async function creerCandidature(valeurs, infosEntreprise) {
  let entrepriseId = valeurs.entreprise_existante;
  let nouvelle = null;
  if (!entrepriseId) {
    nouvelle = await api.ajouterEntreprise(infosEntreprise);
    entrepriseId = nouvelle.id;
  }
  try {
    await api.ajouterCandidature({
      entreprise_id: entrepriseId,
      periode_id: valeurs.periode_id || null,
      statut: valeurs.statut,
      relance_prevue: valeurs.relance_prevue,
    });
  } catch (e) {
    // La candidature est refusée (ex. doublon) : on annule la création
    // de l'entreprise pour ne pas laisser une entreprise « fantôme ».
    if (nouvelle) await api.supprimerEntreprise(nouvelle.id);
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Fenêtre « Périodes »
// ---------------------------------------------------------------------------

export function ouvrirPeriodes() {
  const dialogue = document.getElementById("dialogue-periodes");
  afficherPeriodes(dialogue);
  if (!dialogue.open) dialogue.showModal();
}

/** Une ligne de formulaire pour une période (existante ou nouvelle). */
function lignePeriode(dialogue, periode, erreur) {
  const nouvelle = !periode;
  const formulaire = el("form", { class: "ligne-periode" },
    el("input", { name: "nom", value: periode ? periode.nom : "", required: true,
      placeholder: "ex. PFMP janvier 2027", "aria-label": "Nom de la période" }),
    el("label", {}, "du ", el("input", { name: "debut", type: "date", value: periode ? periode.debut : "" })),
    el("label", {}, "au ", el("input", { name: "fin", type: "date", value: periode ? periode.fin : "" })),
    el("button", { type: "submit", class: nouvelle ? "principal" : "" }, nouvelle ? "Ajouter" : "Enregistrer"),
    !nouvelle && el("button", {
      type: "button", class: "discret danger",
      onclick: async () => {
        if (!confirm(`Supprimer la période « ${periode.nom} » ?`)) return;
        await executer(dialogue, erreur, () => api.supprimerPeriode(periode.id), "Période supprimée.");
      },
    }, "Supprimer"),
  );
  formulaire.addEventListener("submit", async (evenement) => {
    evenement.preventDefault();
    const valeurs = Object.fromEntries(new FormData(formulaire));
    await executer(dialogue, erreur,
      () => nouvelle ? api.ajouterPeriode(valeurs) : api.modifierPeriode(periode.id, valeurs),
      nouvelle ? "Période ajoutée." : "Période enregistrée.");
  });
  return formulaire;
}

/** Lance une action, affiche l'erreur éventuelle, puis redessine la fenêtre. */
async function executer(dialogue, erreur, action, messageOk) {
  try {
    await action();
    toast(messageOk);
    await recharger();
    afficherPeriodes(dialogue);
  } catch (e) {
    montrerErreur(erreur, e.message);
  }
}

function afficherPeriodes(dialogue) {
  const erreur = zoneErreur();
  const periodes = [...etat.donnees.periodes].sort((a, b) => (a.debut || "").localeCompare(b.debut || ""));
  dialogue.replaceChildren(el("div", { class: "formulaire" },
    el("h2", {}, "Périodes de stage"),
    el("p", { class: "petit" },
      "Une période = une PFMP (ex. janvier 2027, mai 2027). Chaque candidature est liée à une période."),
    periodes.map((p) => lignePeriode(dialogue, p, erreur)),
    el("h3", {}, "Nouvelle période"),
    lignePeriode(dialogue, null, erreur),
    erreur,
    el("div", { class: "boutons" },
      el("button", { type: "button", onclick: () => dialogue.close() }, "Fermer")),
  ));
}
