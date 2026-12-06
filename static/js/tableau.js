// tableau.js — Le tableau principal : une ligne par candidature.
// Gère aussi la recherche, les filtres et le tri.

import { etat, recharger, lignesCandidatures, villesConnues } from "./etat.js";
import { api } from "./api.js";
import { el, dateFr, aujourdhuiIso, sansAccents, toast } from "./outils.js";
import { ouvrirFormulaireCandidature, ouvrirPeriodes } from "./formulaires.js";

// Colonnes du tableau. triable: false = on ne peut pas trier sur cette colonne.
const COLONNES = [
  { cle: "entreprise", titre: "Entreprise" },
  { cle: "ville", titre: "Ville" },
  { cle: "contact", titre: "Contact", triable: false },
  { cle: "periode", titre: "Période" },
  { cle: "statut", titre: "Statut" },
  { cle: "relance", titre: "Relance prévue" },
  { cle: "derniere", titre: "Dernière action" },
  { cle: "actions", titre: "", triable: false },
];

// ---------------------------------------------------------------------------
// Filtres
// ---------------------------------------------------------------------------

/** Branche les champs de filtre (appelé une seule fois au démarrage). */
export function initialiserFiltres() {
  const champs = {
    texte: document.getElementById("filtre-texte"),
    statut: document.getElementById("filtre-statut"),
    periode: document.getElementById("filtre-periode"),
    ville: document.getElementById("filtre-ville"),
  };
  for (const [nom, champ] of Object.entries(champs)) {
    champ.addEventListener("input", () => {
      etat.filtres[nom] = champ.value;
      afficherTableau();
    });
  }
  document.getElementById("btn-effacer-filtres").addEventListener("click", () => {
    etat.filtres = { texte: "", statut: "", periode: "", ville: "" };
    for (const champ of Object.values(champs)) champ.value = "";
    afficherTableau();
  });
}

/** Remplit une liste déroulante en gardant le choix actuel. */
function remplirSelect(select, premierTexte, options) {
  const choix = select.value;
  select.replaceChildren(
    el("option", { value: "" }, premierTexte),
    ...options.map(([valeur, texte]) => el("option", { value: valeur }, texte)),
  );
  // Si l'option choisie n'existe plus (ex. ville supprimée), on revient à « tous ».
  select.value = options.some(([v]) => v === choix) ? choix : "";
  etat.filtres[select.id.replace("filtre-", "")] = select.value;
}

function mettreAJourListesFiltres() {
  remplirSelect(document.getElementById("filtre-statut"), "Tous les statuts",
    Object.entries(etat.info.statuts));
  remplirSelect(document.getElementById("filtre-periode"), "Toutes les périodes", [
    ...etat.donnees.periodes.map((p) => [p.id, p.nom]),
    ["aucune", "Sans période"],
  ]);
  remplirSelect(document.getElementById("filtre-ville"), "Toutes les villes",
    villesConnues().map((v) => [v, v]));
}

/** Vrai si la ligne correspond à tous les filtres. */
function correspond(ligne, filtres) {
  const { candidature, entreprise } = ligne;
  if (filtres.statut && candidature.statut !== filtres.statut) return false;
  if (filtres.periode && (candidature.periode_id || "aucune") !== filtres.periode) return false;
  if (filtres.ville && entreprise.ville !== filtres.ville) return false;
  if (filtres.texte) {
    // On cherche chaque mot tapé dans un grand texte qui regroupe tout.
    const meule = sansAccents([
      entreprise.nom, entreprise.ville, entreprise.adresse, entreprise.secteur,
      entreprise.notes, entreprise.telephone, entreprise.email,
      ...entreprise.contacts.flatMap((c) => [c.nom, c.role, c.telephone, c.email]),
    ].join(" "));
    const mots = sansAccents(filtres.texte).split(/\s+/).filter(Boolean);
    if (!mots.every((mot) => meule.includes(mot))) return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Tri
// ---------------------------------------------------------------------------

/** Valeur utilisée pour trier une ligne selon une colonne. */
function valeurDeTri(ligne, colonne) {
  const { candidature, entreprise, periode, derniere } = ligne;
  switch (colonne) {
    case "entreprise": return sansAccents(entreprise.nom);
    case "ville": return sansAccents(entreprise.ville) || "~";   // vide à la fin
    case "periode": return periode ? periode.debut || periode.nom : "~";
    case "statut": return Object.keys(etat.info.statuts).indexOf(candidature.statut);
    case "relance": return candidature.relance_prevue || "~";    // sans relance à la fin
    case "derniere": return derniere ? derniere.date : "";
    default: return "";
  }
}

function comparer(a, b) {
  const { colonne, sens } = etat.tri;
  const va = valeurDeTri(a, colonne);
  const vb = valeurDeTri(b, colonne);
  const resultat = typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "fr");
  // En cas d'égalité, on trie par nom d'entreprise.
  return resultat * sens || sansAccents(a.entreprise.nom).localeCompare(sansAccents(b.entreprise.nom), "fr");
}

function changerTri(colonne) {
  if (etat.tri.colonne === colonne) {
    etat.tri.sens = -etat.tri.sens;   // 2e clic : on inverse l'ordre
  } else {
    etat.tri = { colonne, sens: 1 };
  }
  afficherTableau();
}

// ---------------------------------------------------------------------------
// Dessin du tableau
// ---------------------------------------------------------------------------

function enTete() {
  return el("tr", {}, COLONNES.map((col) => {
    if (col.triable === false) return el("th", { scope: "col" }, col.titre);
    const actif = etat.tri.colonne === col.cle;
    const fleche = actif ? (etat.tri.sens === 1 ? " ▲" : " ▼") : "";
    return el("th", {
      scope: "col",
      "aria-sort": actif ? (etat.tri.sens === 1 ? "ascending" : "descending") : null,
    }, el("button", { type: "button", class: "tri", onclick: () => changerTri(col.cle) },
      col.titre + fleche));
  }));
}

/** Cellule « Contact » : téléphone et e-mail cliquables. */
function celluleContact(entreprise) {
  // On prend le contact de l'entreprise, sinon le premier contact de la liste.
  const premier = entreprise.contacts[0] || {};
  const telephone = entreprise.telephone || premier.telephone;
  const email = entreprise.email || premier.email;
  const nom = !entreprise.telephone && !entreprise.email && premier.nom ? premier.nom : "";
  return el("td", { "data-titre": "Contact" },
    nom && el("div", { class: "petit" }, nom),
    telephone && el("div", {}, el("a", { href: "tel:" + telephone.replace(/[^\d+]/g, "") }, telephone)),
    email && el("div", {}, el("a", { href: "mailto:" + email }, email)),
  );
}

/** Cellule « Relance prévue » avec un badge si la date est passée. */
function celluleRelance(candidature) {
  const relance = candidature.relance_prevue;
  const aujourdhui = aujourdhuiIso();
  let badge = null;
  // Une relance n'a plus de sens si le dossier est terminé (refusé ou validé).
  const termine = candidature.statut === "refuse" || candidature.statut === "valide";
  if (relance && !termine) {
    if (relance < aujourdhui) badge = el("span", { class: "badge badge-retard" }, "en retard");
    else if (relance === aujourdhui) badge = el("span", { class: "badge badge-jour" }, "aujourd'hui");
  }
  return el("td", { "data-titre": "Relance" }, dateFr(relance), badge && " ", badge);
}

/** Cellule « Statut » : une liste déroulante pour changer le statut. */
function celluleStatut(candidature) {
  const select = el("select", {
    class: "select-statut",
    "aria-label": "Changer le statut",
    onchange: async () => {
      try {
        await api.changerStatut(candidature.id, select.value);
        toast("Statut changé. L'historique est mis à jour.");
      } catch (erreur) {
        toast(erreur.message, "erreur");
      }
      await recharger();
    },
  }, Object.entries(etat.info.statuts).map(([code, libelle]) =>
    el("option", { value: code }, libelle)));
  select.value = candidature.statut;
  return el("td", { "data-titre": "Statut" }, select);
}

async function supprimerLigne(ligne) {
  const { candidature, entreprise } = ligne;
  // Si c'est la dernière candidature de l'entreprise, on supprime aussi
  // l'entreprise (sinon elle resterait invisible dans le fichier).
  const autres = etat.donnees.candidatures.filter(
    (c) => c.entreprise_id === entreprise.id && c.id !== candidature.id);
  const message = autres.length
    ? `Supprimer cette candidature chez « ${entreprise.nom} » ?`
    : `Supprimer « ${entreprise.nom} » et son historique ?\n(C'est sa seule candidature.)`;
  if (!confirm(message)) return;
  try {
    if (autres.length) await api.supprimerCandidature(candidature.id);
    else await api.supprimerEntreprise(entreprise.id);
    toast("Supprimé. L'ancienne version reste dans le fichier .bak.");
  } catch (erreur) {
    toast(erreur.message, "erreur");
  }
  await recharger();
}

function ligneTableau(ligne) {
  const { candidature, entreprise, periode, derniere } = ligne;
  const types = etat.info.types_evenements;
  return el("tr", { class: `ligne statut-${candidature.statut}` },
    el("td", { "data-titre": "Entreprise" },
      // Clic sur le nom : ouvre la fiche de l'entreprise.
      el("a", { class: "nom-entreprise", href: `#/entreprise/${encodeURIComponent(entreprise.id)}` },
        entreprise.nom),
      entreprise.secteur && el("div", { class: "petit" }, entreprise.secteur)),
    el("td", { "data-titre": "Ville" }, entreprise.ville),
    celluleContact(entreprise),
    el("td", { "data-titre": "Période" }, periode ? periode.nom : el("span", { class: "petit" }, "Sans période")),
    celluleStatut(candidature),
    celluleRelance(candidature),
    el("td", { "data-titre": "Dernière action" },
      derniere && el("div", {}, dateFr(derniere.date)),
      // Pour une note, son texte est plus parlant que le mot « Note ».
      derniere && el("div", { class: "petit" },
        derniere.type === "note" ? derniere.commentaire : types[derniere.type] || derniere.type)),
    el("td", { class: "actions" },
      el("button", { type: "button", class: "discret", title: "Modifier",
        onclick: () => ouvrirFormulaireCandidature(candidature.id) }, "Modifier"),
      el("button", { type: "button", class: "discret danger", title: "Supprimer",
        onclick: () => supprimerLigne(ligne) }, "Supprimer")),
  );
}

/** Message quand le tableau est vide. */
function messageVide(nbTotal) {
  const zone = document.getElementById("vide");
  zone.hidden = nbTotal > 0 && document.querySelector("#tableau tbody").children.length > 0;
  if (nbTotal === 0) {
    zone.replaceChildren(
      "Aucune candidature pour l'instant. ",
      etat.donnees.periodes.length === 0
        ? el("span", {}, "Commence par créer une ",
            el("button", { type: "button", class: "lien", onclick: ouvrirPeriodes }, "période de stage"),
            ", puis ajoute une candidature.")
        : el("span", {}, "Clique sur « + Nouvelle candidature »."));
  } else {
    zone.replaceChildren("Aucune candidature ne correspond aux filtres.");
  }
}

/** Redessine tout le tableau (appelé après chaque changement). */
export function afficherTableau() {
  mettreAJourListesFiltres();
  const toutes = lignesCandidatures();
  const visibles = toutes.filter((l) => correspond(l, etat.filtres)).sort(comparer);

  document.querySelector("#tableau thead").replaceChildren(enTete());
  document.querySelector("#tableau tbody").replaceChildren(...visibles.map(ligneTableau));
  document.getElementById("tableau").hidden = visibles.length === 0;
  document.getElementById("compteur").textContent = toutes.length
    ? `${visibles.length} candidature(s) affichée(s) sur ${toutes.length}`
    : "";
  messageVide(toutes.length);
}

