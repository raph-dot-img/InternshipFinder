// app.js — Démarrage de l'interface.
// Ce fichier est chargé par index.html. Il branche les boutons,
// choisit la vue à afficher (liste ou fiche) et lance le premier affichage.

import { etat, recharger, quandChange } from "./etat.js";
import { api } from "./api.js";
import { afficherTableau, initialiserFiltres } from "./tableau.js";
import { afficherFiche } from "./fiche.js";
import { ouvrirFormulaireCandidature, ouvrirPeriodes } from "./formulaires.js";

/**
 * Choisit la vue selon la fin de l'adresse (le « hash ») :
 *   http://127.0.0.1:8765/#/entreprise/a1b2c3d4  -> fiche de l'entreprise
 *   http://127.0.0.1:8765/                       -> liste
 * Avantage : le bouton « Précédent » du navigateur marche tout seul.
 */
function afficherVue() {
  const resultat = location.hash.match(/^#\/entreprise\/(.+)$/);
  const vueFiche = document.getElementById("vue-fiche");
  const vueListe = document.getElementById("vue-liste");
  if (resultat) {
    vueListe.hidden = true;
    vueFiche.hidden = false;
    afficherFiche(decodeURIComponent(resultat[1]));
  } else {
    vueFiche.hidden = true;
    vueListe.hidden = false;
    afficherTableau();
  }
}

async function demarrer() {
  try {
    etat.info = await api.info();      // statuts, types d'événements...
    initialiserFiltres();
    quandChange(afficherVue);           // redessiner la vue à chaque changement
    await recharger();                  // première lecture des données
  } catch (erreur) {
    const zone = document.getElementById("erreur-globale");
    zone.textContent = erreur.message;
    zone.hidden = false;
    return;
  }

  window.addEventListener("hashchange", () => {
    afficherVue();
    window.scrollTo(0, 0);
  });
  document.getElementById("btn-nouvelle").addEventListener("click",
    () => ouvrirFormulaireCandidature());
  document.getElementById("btn-periodes").addEventListener("click", ouvrirPeriodes);
}

demarrer();
