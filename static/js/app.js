// app.js — Démarrage de l'interface.
// Ce fichier est chargé par index.html. Il branche les boutons
// et lance le premier affichage.

import { etat, recharger, quandChange } from "./etat.js";
import { api } from "./api.js";
import { afficherTableau, initialiserFiltres } from "./tableau.js";
import { ouvrirFormulaireCandidature, ouvrirPeriodes } from "./formulaires.js";

async function demarrer() {
  try {
    etat.info = await api.info();      // statuts, types d'événements...
    initialiserFiltres();
    quandChange(afficherTableau);       // redessiner le tableau à chaque changement
    await recharger();                  // première lecture des données
  } catch (erreur) {
    const zone = document.getElementById("erreur-globale");
    zone.textContent = erreur.message;
    zone.hidden = false;
    return;
  }

  document.getElementById("btn-nouvelle").addEventListener("click",
    () => ouvrirFormulaireCandidature());
  document.getElementById("btn-periodes").addEventListener("click", ouvrirPeriodes);
}

demarrer();
