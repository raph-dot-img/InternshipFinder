// api.js — Toutes les communications avec le serveur Python.
// Chaque fonction renvoie une « promesse » : on l'utilise avec await.

async function requete(methode, url, corps) {
  const options = { method: methode, headers: {} };
  if (corps !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(corps);
  }

  let reponse;
  try {
    reponse = await fetch(url, options);
  } catch (e) {
    throw new Error(
      "Le serveur ne répond pas. Vérifie que la fenêtre noire (le terminal) est toujours ouverte.");
  }

  // Le serveur répond toujours en JSON, même en cas d'erreur.
  const donnees = await reponse.json().catch(() => ({}));
  if (!reponse.ok) {
    throw new Error(donnees.erreur || `Erreur du serveur (${reponse.status}).`);
  }
  return donnees;
}

// encodeURIComponent protège l'adresse si un identifiant contient un caractère spécial.
const id = encodeURIComponent;

export const api = {
  info: () => requete("GET", "/api/info"),
  donnees: () => requete("GET", "/api/donnees"),

  ajouterPeriode: (p) => requete("POST", "/api/periodes", p),
  modifierPeriode: (pid, p) => requete("PUT", `/api/periodes/${id(pid)}`, p),
  supprimerPeriode: (pid) => requete("DELETE", `/api/periodes/${id(pid)}`),

  ajouterEntreprise: (e) => requete("POST", "/api/entreprises", e),
  modifierEntreprise: (eid, e) => requete("PUT", `/api/entreprises/${id(eid)}`, e),
  supprimerEntreprise: (eid) => requete("DELETE", `/api/entreprises/${id(eid)}`),

  ajouterContact: (eid, c) => requete("POST", `/api/entreprises/${id(eid)}/contacts`, c),
  modifierContact: (eid, cid, c) => requete("PUT", `/api/entreprises/${id(eid)}/contacts/${id(cid)}`, c),
  supprimerContact: (eid, cid) => requete("DELETE", `/api/entreprises/${id(eid)}/contacts/${id(cid)}`),

  ajouterCandidature: (c) => requete("POST", "/api/candidatures", c),
  modifierCandidature: (aid, c) => requete("PUT", `/api/candidatures/${id(aid)}`, c),
  supprimerCandidature: (aid) => requete("DELETE", `/api/candidatures/${id(aid)}`),
  changerStatut: (aid, statut, commentaire = "") =>
    requete("POST", `/api/candidatures/${id(aid)}/statut`, { statut, commentaire }),
  ajouterEvenement: (aid, v) => requete("POST", `/api/candidatures/${id(aid)}/evenements`, v),
  supprimerEvenement: (aid, vid) =>
    requete("DELETE", `/api/candidatures/${id(aid)}/evenements/${id(vid)}`),
};
