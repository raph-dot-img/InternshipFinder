// outils.js — Petites fonctions utiles partout dans l'interface.

/**
 * Crée un élément HTML.
 * Exemple : el("a", { href: "tel:0600", class: "lien" }, "Appeler")
 *
 * Pourquoi ne pas utiliser innerHTML ? Parce que si un nom d'entreprise
 * contient du code (ex. "<script>"), innerHTML l'exécuterait.
 * Ici, le texte est toujours ajouté comme du texte simple : aucun risque.
 */
export function el(balise, attributs = {}, ...enfants) {
  const element = document.createElement(balise);
  for (const [cle, valeur] of Object.entries(attributs)) {
    if (valeur === null || valeur === undefined || valeur === false) continue;
    if (cle.startsWith("on")) {
      // onclick -> addEventListener("click", ...)
      element.addEventListener(cle.slice(2), valeur);
    } else if (cle === "class") {
      element.className = valeur;
    } else if (cle === "value") {
      element.value = valeur;
    } else if (valeur === true) {
      element.setAttribute(cle, "");
    } else {
      element.setAttribute(cle, valeur);
    }
  }
  for (const enfant of enfants.flat(Infinity)) {   // accepte des listes de listes
    if (enfant === null || enfant === undefined || enfant === false) continue;
    element.append(enfant instanceof Node ? enfant : String(enfant));
  }
  return element;
}

/** Date du jour au format AAAA-MM-JJ, à l'heure locale.
 *  Attention : new Date().toISOString() donne l'heure UTC. Entre minuit
 *  et 1 h du matin en France, cela donnerait la date de la veille ! */
export function aujourdhuiIso() {
  const d = new Date();
  const mois = String(d.getMonth() + 1).padStart(2, "0");
  const jour = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mois}-${jour}`;
}

/** Ajoute des jours à une date ISO. ajouterJours("2026-12-30", 7) -> "2027-01-06" */
export function ajouterJours(iso, jours) {
  const [annee, mois, jour] = iso.split("-").map(Number);
  const d = new Date(annee, mois - 1, jour + jours);   // JS gère le changement de mois
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const jj = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${jj}`;
}

/** Lien de recherche OpenStreetMap pour une adresse (ou "" si pas d'adresse). */
export function lienCarte(entreprise) {
  const adresse = [entreprise.adresse, entreprise.code_postal, entreprise.ville]
    .filter(Boolean).join(" ");
  return adresse ? "https://www.openstreetmap.org/search?query=" + encodeURIComponent(adresse) : "";
}

/** "2026-09-16" -> "16/09/2026". Renvoie "" si la date est vide. */
export function dateFr(iso) {
  if (!iso) return "";
  const [annee, mois, jour] = iso.split("-");
  return `${jour}/${mois}/${annee}`;
}

/** Enlève les accents et met en minuscules (pour la recherche).
 *  "Électricité" -> "electricite" */
export function sansAccents(texte) {
  return (texte || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** Ajoute https:// devant un site web s'il manque (ex. "www.exemple.fr"). */
export function urlComplete(site) {
  if (!site) return "";
  return /^https?:\/\//i.test(site) ? site : "https://" + site;
}

/** Affiche un petit message en bas de l'écran pendant quelques secondes. */
export function toast(message, type = "ok") {
  const zone = document.getElementById("toasts");
  const bulle = el("div", { class: `toast toast-${type}`, role: "status" }, message);
  zone.append(bulle);
  // Pas plus de 3 messages à la fois : on enlève les plus anciens.
  while (zone.children.length > 3) zone.firstElementChild.remove();
  setTimeout(() => bulle.remove(), type === "erreur" ? 6000 : 3000);
}
