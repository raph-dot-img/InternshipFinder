// etat.js — Les données de l'application, partagées par tous les fichiers JS.
//
// Principe simple : après CHAQUE modification, on relit toutes les données
// depuis le serveur (recharger), puis on redessine l'écran.
// Les données d'un élève sont petites : c'est rapide et ça évite les bugs.

import { api } from "./api.js";

export const etat = {
  info: null,      // statuts, types d'événements, chemin du fichier
  donnees: null,   // contenu du fichier JSON
  filtres: { texte: "", statut: "", periode: "", ville: "" },
  tri: { colonne: "relance", sens: 1 },   // sens : 1 = croissant, -1 = décroissant
};

// Liste des fonctions à appeler quand les données changent.
const ecouteurs = [];

export function quandChange(fonction) {
  ecouteurs.push(fonction);
}

export function redessiner() {
  ecouteurs.forEach((f) => f());
}

export async function recharger() {
  etat.donnees = await api.donnees();
  redessiner();
}

// --- Fonctions de recherche dans les données ---------------------------

export function entrepriseParId(eid) {
  return etat.donnees.entreprises.find((e) => e.id === eid);
}

export function periodeParId(pid) {
  return etat.donnees.periodes.find((p) => p.id === pid) || null;
}

/** Une « ligne » = une candidature + son entreprise + sa période. */
export function lignesCandidatures() {
  return etat.donnees.candidatures.map((candidature) => {
    const evenements = candidature.evenements;
    return {
      candidature,
      entreprise: entrepriseParId(candidature.entreprise_id),
      periode: periodeParId(candidature.periode_id),
      derniere: evenements.length ? evenements[evenements.length - 1] : null,
    };
  });
}

/** Liste des villes connues, sans doublon, triées. */
export function villesConnues() {
  const villes = new Set(etat.donnees.entreprises.map((e) => e.ville).filter(Boolean));
  return [...villes].sort((a, b) => a.localeCompare(b, "fr"));
}
