// fiche.js — La fiche d'une entreprise :
//   * ses coordonnées (liens tel:, mailto:, site web, carte) ;
//   * ses contacts (ajout, modification, suppression) ;
//   * ses candidatures, avec la frise des événements et l'ajout rapide.

import { etat, recharger, entrepriseParId } from "./etat.js";
import { api } from "./api.js";
import { el, dateFr, aujourdhuiIso, ajouterJours, urlComplete, lienCarte, toast } from "./outils.js";
import { ouvrirFormulaireCandidature, ouvrirFormulaireEntreprise } from "./formulaires.js";

/** Lance une action serveur, affiche un message, puis recharge les données. */
async function agir(action, messageOk) {
  try {
    await action();
    if (messageOk) toast(messageOk);
  } catch (erreur) {
    toast(erreur.message, "erreur");
  }
  await recharger();
}

/** Lien de téléphone : on garde seulement les chiffres et le « + ». */
function lienTel(numero) {
  return el("a", { href: "tel:" + numero.replace(/[^\d+]/g, "") }, numero);
}

// ---------------------------------------------------------------------------
// Coordonnées
// ---------------------------------------------------------------------------

function blocCoordonnees(entreprise) {
  const carte = lienCarte(entreprise);
  const adresse = [entreprise.adresse, [entreprise.code_postal, entreprise.ville].filter(Boolean).join(" ")]
    .filter(Boolean);
  // Une ligne <dt>/<dd> par information remplie.
  const lignes = [
    ["Adresse", adresse.length && el("span", {},
      adresse.join(", "), " ",
      el("a", { href: carte, target: "_blank", rel: "noopener" }, "(voir sur la carte)"))],
    ["Téléphone", entreprise.telephone && lienTel(entreprise.telephone)],
    ["E-mail", entreprise.email && el("a", { href: "mailto:" + entreprise.email }, entreprise.email)],
    ["Site web", entreprise.site_web && el("a", {
      href: urlComplete(entreprise.site_web), target: "_blank", rel: "noopener",
    }, entreprise.site_web)],
    ["Secteur", entreprise.secteur],
  ].filter(([, valeur]) => valeur);

  return el("section", { class: "bloc" },
    el("h3", {}, "Coordonnées"),
    lignes.length
      ? el("dl", { class: "infos" }, lignes.map(([titre, valeur]) => [el("dt", {}, titre), el("dd", {}, valeur)]))
      : el("p", { class: "petit" }, "Aucune coordonnée. Clique sur « Modifier l'entreprise »."),
    entreprise.notes && [el("h3", { style: "margin-top:1rem" }, "Notes"),
      el("p", { class: "notes" }, entreprise.notes)],
  );
}

// ---------------------------------------------------------------------------
// Contacts
// ---------------------------------------------------------------------------

/** Formulaire d'un contact (nouveau si contact est null). */
function formulaireContact(entreprise, contact, surAnnuler) {
  const valeur = (nom) => (contact ? contact[nom] : "");
  const formulaire = el("form", { class: "formulaire-ligne" },
    el("label", { class: "champ" }, el("span", {}, "Nom"), el("input", { name: "nom", value: valeur("nom") })),
    el("label", { class: "champ" }, el("span", {}, "Rôle"),
      el("input", { name: "role", value: valeur("role"), placeholder: "ex. tuteur, RH" })),
    el("label", { class: "champ" }, el("span", {}, "Téléphone"),
      el("input", { name: "telephone", type: "tel", value: valeur("telephone") })),
    el("label", { class: "champ" }, el("span", {}, "E-mail"),
      el("input", { name: "email", type: "email", value: valeur("email") })),
    el("button", { type: "submit", class: "principal" }, contact ? "Enregistrer" : "Ajouter"),
    el("button", { type: "button", onclick: surAnnuler }, "Annuler"),
  );
  formulaire.addEventListener("submit", (evenement) => {
    evenement.preventDefault();
    const valeurs = Object.fromEntries(new FormData(formulaire));
    agir(() => contact
      ? api.modifierContact(entreprise.id, contact.id, valeurs)
      : api.ajouterContact(entreprise.id, valeurs),
    contact ? "Contact enregistré." : "Contact ajouté.");
  });
  return formulaire;
}

function elementContact(entreprise, contact) {
  const li = el("li");
  const afficher = () => li.replaceChildren(
    el("div", {}, el("strong", {}, contact.nom || "(sans nom)"),
      contact.role && el("span", { class: "petit" }, " — " + contact.role)),
    contact.telephone && el("div", {}, lienTel(contact.telephone)),
    contact.email && el("div", {}, el("a", { href: "mailto:" + contact.email }, contact.email)),
    el("div", {},
      el("button", { type: "button", class: "discret",
        onclick: () => li.replaceChildren(formulaireContact(entreprise, contact, afficher)) }, "Modifier"),
      el("button", { type: "button", class: "discret danger", onclick: () => {
        if (confirm(`Supprimer le contact « ${contact.nom || contact.telephone || contact.email} » ?`)) {
          agir(() => api.supprimerContact(entreprise.id, contact.id), "Contact supprimé.");
        }
      } }, "Supprimer")),
  );
  afficher();
  return li;
}

function blocContacts(entreprise) {
  const zoneAjout = el("div");
  const boutonAjout = el("button", { type: "button", onclick: () => {
    boutonAjout.hidden = true;
    zoneAjout.replaceChildren(formulaireContact(entreprise, null, () => {
      zoneAjout.replaceChildren();
      boutonAjout.hidden = false;
    }));
  } }, "+ Ajouter un contact");

  return el("section", { class: "bloc" },
    el("h3", {}, "Contacts"),
    entreprise.contacts.length
      ? el("ul", { class: "liste-contacts" }, entreprise.contacts.map((c) => elementContact(entreprise, c)))
      : el("p", { class: "petit" }, "Aucun contact pour l'instant."),
    zoneAjout,
    boutonAjout,
  );
}

// ---------------------------------------------------------------------------
// Candidatures et frise des événements
// ---------------------------------------------------------------------------

/** Formulaire « Ajouter un événement » rapide. */
function formulaireEvenement(candidature) {
  const types = Object.entries(etat.info.types_evenements)
    // « Changement de statut » est ajouté automatiquement : on ne le propose pas.
    .filter(([code]) => code !== "changement_statut");
  const formulaire = el("form", { class: "formulaire-ligne ajout-evenement" },
    el("label", { class: "champ" }, el("span", {}, "Événement"),
      el("select", { name: "type" }, types.map(([code, libelle]) => el("option", { value: code }, libelle)))),
    el("label", { class: "champ" }, el("span", {}, "Date"),
      el("input", { name: "date", type: "date", value: aujourdhuiIso(), required: true })),
    el("label", { class: "champ large" }, el("span", {}, "Commentaire"),
      el("input", { name: "commentaire", placeholder: "ex. a parlé à M. Martin, rappeler lundi" })),
    el("label", { class: "champ" }, el("span", {}, "Prochaine relance"),
      el("select", { name: "relance" },
        el("option", { value: "" }, "Ne pas changer"),
        el("option", { value: "3" }, "Dans 3 jours"),
        el("option", { value: "7" }, "Dans 1 semaine"),
        el("option", { value: "14" }, "Dans 2 semaines"),
        el("option", { value: "aucune" }, "Plus de relance"))),
    el("button", { type: "submit", class: "principal" }, "Ajouter"),
  );
  formulaire.addEventListener("submit", (evenement) => {
    evenement.preventDefault();
    const { type, date, commentaire, relance } = Object.fromEntries(new FormData(formulaire));
    agir(async () => {
      await api.ajouterEvenement(candidature.id, { type, date, commentaire });
      if (relance) {
        // La relance se compte à partir d'aujourd'hui.
        const nouvelle = relance === "aucune" ? "" : ajouterJours(aujourdhuiIso(), Number(relance));
        await api.modifierCandidature(candidature.id, { relance_prevue: nouvelle });
      }
    }, "Événement ajouté.");
  });
  return formulaire;
}

/** La frise : du plus récent au plus ancien. */
function frise(candidature) {
  const types = etat.info.types_evenements;
  const evenements = [...candidature.evenements].reverse();
  if (!evenements.length) return el("p", { class: "petit" }, "Aucun événement.");
  return el("ol", { class: "frise" }, evenements.map((v) => el("li", {},
    el("span", { class: "date" }, dateFr(v.date)),
    el("span", { class: "type" }, types[v.type] || v.type),
    el("button", { type: "button", class: "discret danger petit", title: "Supprimer cet événement",
      onclick: () => {
        if (confirm("Supprimer cet événement de l'historique ?")) {
          agir(() => api.supprimerEvenement(candidature.id, v.id), "Événement supprimé.");
        }
      } }, "Supprimer"),
    v.commentaire && el("span", { class: "commentaire" }, v.commentaire),
  )));
}

function carteCandidature(candidature, seule) {
  const periode = etat.donnees.periodes.find((p) => p.id === candidature.periode_id);
  const titrePeriode = periode
    ? [periode.nom, periode.debut && ` (du ${dateFr(periode.debut)} au ${dateFr(periode.fin)})`]
    : "Sans période";

  const selectStatut = el("select", { class: "select-statut", "aria-label": "Statut",
    onchange: () => agir(() => api.changerStatut(candidature.id, selectStatut.value),
      "Statut changé. L'historique est mis à jour."),
  }, Object.entries(etat.info.statuts).map(([code, libelle]) => el("option", { value: code }, libelle)));
  selectStatut.value = candidature.statut;

  const champRelance = el("input", { type: "date", value: candidature.relance_prevue,
    "aria-label": "Relance prévue",
    onchange: () => agir(() => api.modifierCandidature(candidature.id, { relance_prevue: champRelance.value }),
      "Date de relance enregistrée."),
  });

  return el("article", { class: `carte statut-${candidature.statut}` },
    el("div", { class: "carte-entete" },
      el("h3", {}, titrePeriode),
      el("div", { class: "carte-reglages" },
        selectStatut,
        el("label", {}, "Relance : ", champRelance),
        // On ne peut pas supprimer la seule candidature ici : il faut supprimer l'entreprise.
        !seule && el("button", { type: "button", class: "discret danger", onclick: () => {
          if (confirm(`Supprimer la candidature « ${periode ? periode.nom : "sans période"} » et son historique ?`)) {
            agir(() => api.supprimerCandidature(candidature.id), "Candidature supprimée.");
          }
        } }, "Supprimer"))),
    formulaireEvenement(candidature),
    frise(candidature),
  );
}

// ---------------------------------------------------------------------------
// La fiche complète
// ---------------------------------------------------------------------------

export function afficherFiche(entrepriseId) {
  const zone = document.getElementById("vue-fiche");
  const entreprise = entrepriseParId(entrepriseId);
  if (!entreprise) {
    zone.replaceChildren(el("p", {}, "Cette entreprise n'existe plus. ",
      el("a", { href: "#/" }, "Retour à la liste")));
    return;
  }

  // Les candidatures de l'entreprise, triées par date de début de période.
  const debut = (c) => (etat.donnees.periodes.find((p) => p.id === c.periode_id) || {}).debut || "~";
  const candidatures = etat.donnees.candidatures
    .filter((c) => c.entreprise_id === entreprise.id)
    .sort((a, b) => debut(a).localeCompare(debut(b)));

  zone.replaceChildren(
    el("a", { href: "#/", class: "retour" }, "← Retour à la liste"),
    el("div", { class: "fiche-entete" },
      el("h2", {}, entreprise.nom),
      el("div", { class: "entete-actions" },
        el("button", { type: "button", onclick: () => ouvrirFormulaireEntreprise(entreprise.id) },
          "Modifier l'entreprise"),
        el("button", { type: "button", class: "discret danger", onclick: async () => {
          if (!confirm(`Supprimer « ${entreprise.nom} », ses contacts et tout son historique ?`)) return;
          try {
            await api.supprimerEntreprise(entreprise.id);
            toast("Entreprise supprimée. L'ancienne version reste dans le fichier .bak.");
            location.hash = "#/";   // retour à la liste
          } catch (erreur) {
            toast(erreur.message, "erreur");
          }
          await recharger();
        } }, "Supprimer l'entreprise"))),
    el("div", { class: "fiche-grille" }, blocCoordonnees(entreprise), blocContacts(entreprise)),
    el("div", { class: "fiche-entete" },
      el("h2", { style: "font-size:1.2rem" }, "Candidatures"),
      el("button", { type: "button", onclick: () => ouvrirFormulaireCandidature(null, entreprise.id) },
        "+ Postuler sur une autre période")),
    el("div", { style: "margin-top:0.75rem" },
      candidatures.map((c) => carteCandidature(c, candidatures.length === 1))),
  );
}
