"""
stockage.py — Lecture, écriture et modification du fichier de données JSON.

Ce module ne connaît rien du serveur web. On peut donc le tester seul
(voir tests/test_stockage.py).

Idées principales :
  * Toutes les données sont dans UN fichier JSON lisible (indenté).
  * Chaque écriture est « atomique » : on écrit d'abord dans un fichier
    temporaire, puis on le renomme. Si le PC s'éteint pendant l'écriture,
    l'ancien fichier reste intact.
  * Avant chaque écriture, on garde une copie de l'ancien fichier (.bak).
  * Le champ "version" permet de transformer (« migrer ») un vieux fichier
    quand le format change dans une future version de l'outil.
"""

import json
import os
import secrets
import shutil
import tempfile
import threading
import time
from datetime import date

# Version du format de fichier. À augmenter si on change la structure,
# et ajouter alors une étape dans migrer().
VERSION_ACTUELLE = 1

# Statuts possibles d'une candidature : code -> libellé affiché.
# Les couleurs sont dans static/style.css.
STATUTS = {
    "a_faire": "À contacter / action de ma part",
    "attente_entreprise": "En attente de l'entreprise",
    "attendre": "Attendre",
    "refuse": "Refusé",
    "valide": "Stage validé",
}

# Types d'événements de l'historique : code -> libellé affiché.
TYPES_EVENEMENTS = {
    "appel": "Appel",
    "email": "E-mail envoyé",
    "cv_depose": "CV déposé sur place",
    "entretien": "Entretien",
    "relance": "Relance",
    "refus": "Refus",
    "acceptation": "Acceptation",
    "changement_statut": "Changement de statut",
    "note": "Note",
}

# Champs texte autorisés pour chaque type d'objet.
# Tout autre champ envoyé par le navigateur est ignoré.
CHAMPS_ENTREPRISE = ["nom", "adresse", "code_postal", "ville", "site_web",
                     "telephone", "email", "secteur", "notes"]
CHAMPS_CONTACT = ["nom", "role", "telephone", "email"]
CHAMPS_ELEVE = ["nom", "classe"]

# Taille maximale d'un champ texte (évite un fichier énorme par erreur).
LONGUEUR_MAX = 5000


class ErreurDonnees(Exception):
    """Erreur prévue : donnée invalide, objet introuvable, fichier abîmé...
    Le message est en français et peut être montré tel quel à l'élève."""


# ---------------------------------------------------------------------------
# Petites fonctions utilitaires
# ---------------------------------------------------------------------------

def nouvel_id():
    """Renvoie un identifiant court et aléatoire, ex. 'a3f9c2d1'."""
    return secrets.token_hex(4)


def aujourd_hui():
    """Date du jour au format AAAA-MM-JJ."""
    return date.today().isoformat()


def texte(valeur, nom_champ):
    """Vérifie qu'une valeur est du texte (ou vide) et la nettoie."""
    if valeur is None:
        return ""
    if not isinstance(valeur, str):
        raise ErreurDonnees(f"Le champ « {nom_champ} » doit être du texte.")
    valeur = valeur.strip()
    if len(valeur) > LONGUEUR_MAX:
        raise ErreurDonnees(f"Le champ « {nom_champ} » est trop long.")
    return valeur


def date_iso(valeur, nom_champ, obligatoire=False):
    """Vérifie une date au format AAAA-MM-JJ. Renvoie '' si vide."""
    valeur = texte(valeur, nom_champ)
    if valeur == "":
        if obligatoire:
            raise ErreurDonnees(f"La date « {nom_champ} » est obligatoire.")
        return ""
    try:
        return date.fromisoformat(valeur).isoformat()
    except ValueError:
        raise ErreurDonnees(
            f"La date « {nom_champ} » n'est pas valide (format AAAA-MM-JJ).")


def donnees_vides():
    """Structure d'un fichier neuf."""
    return {
        "version": VERSION_ACTUELLE,
        "eleve": {"nom": "", "classe": ""},
        "periodes": [],
        "entreprises": [],
        "candidatures": [],
    }


# ---------------------------------------------------------------------------
# Migrations et vérification complète d'un fichier
# ---------------------------------------------------------------------------

def migrer(donnees):
    """Met à jour un fichier ancien vers VERSION_ACTUELLE.

    Exemple pour plus tard :
        if donnees["version"] == 1:
            ... transformer les données ...
            donnees["version"] = 2
    """
    if not isinstance(donnees, dict):
        raise ErreurDonnees("Le fichier ne contient pas des données valides.")
    version = donnees.get("version")
    if not isinstance(version, int):
        raise ErreurDonnees("Le fichier n'a pas de champ « version » valide.")
    if version > VERSION_ACTUELLE:
        raise ErreurDonnees(
            "Ce fichier vient d'une version plus récente de l'outil. "
            "Mets l'outil à jour.")
    # Aucune migration pour l'instant (on est en version 1).
    return donnees


def objets(liste, nom):
    """Vérifie qu'une valeur est une liste d'objets JSON ({...})."""
    if liste is None:
        return []
    if not isinstance(liste, list) or not all(isinstance(x, dict) for x in liste):
        raise ErreurDonnees(f"Le champ « {nom} » n'est pas une liste valide.")
    return liste


def normaliser(donnees):
    """Vérifie un fichier complet (au chargement ou à l'import).

    Renvoie une copie propre : champs connus seulement, dates vérifiées,
    liens entre objets vérifiés. Lève ErreurDonnees si c'est irréparable.
    """
    donnees = migrer(donnees)
    propre = donnees_vides()

    eleve = donnees.get("eleve") or {}
    if not isinstance(eleve, dict):
        raise ErreurDonnees("Le champ « eleve » n'est pas valide.")
    for champ in CHAMPS_ELEVE:
        propre["eleve"][champ] = texte(eleve.get(champ), champ)

    for p in objets(donnees.get("periodes"), "periodes"):
        periode = valider_periode(p)
        periode["id"] = texte(p.get("id"), "id") or nouvel_id()
        propre["periodes"].append(periode)

    for e in objets(donnees.get("entreprises"), "entreprises"):
        entreprise = valider_entreprise(e)
        entreprise["id"] = texte(e.get("id"), "id") or nouvel_id()
        entreprise["contacts"] = []
        for c in objets(e.get("contacts"), "contacts"):
            contact = valider_contact(c)
            contact["id"] = texte(c.get("id"), "id") or nouvel_id()
            entreprise["contacts"].append(contact)
        propre["entreprises"].append(entreprise)

    ids_entreprises = {e["id"] for e in propre["entreprises"]}
    ids_periodes = {p["id"] for p in propre["periodes"]}

    for c in objets(donnees.get("candidatures"), "candidatures"):
        if c.get("entreprise_id") not in ids_entreprises:
            raise ErreurDonnees(
                "Une candidature pointe vers une entreprise inconnue.")
        periode_id = c.get("periode_id") or None
        if periode_id is not None and periode_id not in ids_periodes:
            raise ErreurDonnees(
                "Une candidature pointe vers une période inconnue.")
        candidature = {
            "id": texte(c.get("id"), "id") or nouvel_id(),
            "entreprise_id": c["entreprise_id"],
            "periode_id": periode_id,
            "statut": valider_statut(c.get("statut")),
            "relance_prevue": date_iso(c.get("relance_prevue"), "relance prévue"),
            "cree_le": date_iso(c.get("cree_le"), "créée le") or aujourd_hui(),
            "evenements": [],
        }
        for v in objets(c.get("evenements"), "evenements"):
            evenement = valider_evenement(v)
            evenement["id"] = texte(v.get("id"), "id") or nouvel_id()
            candidature["evenements"].append(evenement)
        trier_evenements(candidature)
        propre["candidatures"].append(candidature)

    return propre


# ---------------------------------------------------------------------------
# Validation de chaque type d'objet
# (reçoit ce que le navigateur envoie, renvoie un dictionnaire propre)
# ---------------------------------------------------------------------------

def valider_periode(entree):
    nom = texte(entree.get("nom"), "nom")
    if not nom:
        raise ErreurDonnees("La période doit avoir un nom.")
    debut = date_iso(entree.get("debut"), "début")
    fin = date_iso(entree.get("fin"), "fin")
    # Les dates ISO se comparent bien comme du texte.
    if debut and fin and fin < debut:
        raise ErreurDonnees("La date de fin est avant la date de début.")
    return {"nom": nom, "debut": debut, "fin": fin}


def valider_entreprise(entree):
    entreprise = {champ: texte(entree.get(champ), champ)
                  for champ in CHAMPS_ENTREPRISE}
    if not entreprise["nom"]:
        raise ErreurDonnees("L'entreprise doit avoir un nom.")
    return entreprise


def valider_contact(entree):
    contact = {champ: texte(entree.get(champ), champ)
               for champ in CHAMPS_CONTACT}
    if not any(contact.values()):
        raise ErreurDonnees("Le contact est vide.")
    return contact


def valider_statut(statut):
    if statut not in STATUTS:
        raise ErreurDonnees(f"Statut inconnu : « {statut} ».")
    return statut


def valider_evenement(entree):
    type_ev = entree.get("type")
    if type_ev not in TYPES_EVENEMENTS:
        raise ErreurDonnees(f"Type d'événement inconnu : « {type_ev} ».")
    return {
        "date": date_iso(entree.get("date"), "date", obligatoire=True),
        "type": type_ev,
        "commentaire": texte(entree.get("commentaire"), "commentaire"),
    }


def trier_evenements(candidature):
    """Range l'historique du plus ancien au plus récent."""
    candidature["evenements"].sort(key=lambda v: v["date"])


# ---------------------------------------------------------------------------
# Lecture et écriture du fichier
# ---------------------------------------------------------------------------

def charger(chemin):
    """Lit le fichier JSON. S'il n'existe pas, renvoie des données vides."""
    if not os.path.exists(chemin):
        return donnees_vides()
    try:
        # utf-8-sig : accepte aussi un fichier modifié à la main
        # avec le Bloc-notes de Windows (qui ajoute parfois un « BOM »).
        with open(chemin, "r", encoding="utf-8-sig") as f:
            donnees = json.load(f)
    except json.JSONDecodeError as erreur:
        raise ErreurDonnees(
            f"Le fichier {chemin} est abîmé (ligne {erreur.lineno}). "
            f"Une copie de sauvegarde existe peut-être : {chemin}.bak")
    return normaliser(donnees)


def sauvegarder(chemin, donnees):
    """Écrit le fichier de façon sûre : copie .bak, puis écriture atomique."""
    dossier = os.path.dirname(os.path.abspath(chemin))
    os.makedirs(dossier, exist_ok=True)

    # 1. Copie de sauvegarde de l'ancienne version.
    if os.path.exists(chemin):
        shutil.copy2(chemin, chemin + ".bak")

    # 2. Écriture dans un fichier temporaire, dans le MÊME dossier
    #    (le renommage n'est atomique que sur le même disque).
    descripteur, chemin_tmp = tempfile.mkstemp(
        prefix=".tmp_", suffix=".json", dir=dossier)
    try:
        with os.fdopen(descripteur, "w", encoding="utf-8", newline="\n") as f:
            json.dump(donnees, f, ensure_ascii=False, indent=2)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())  # force l'écriture réelle sur le disque
        # 3. Remplacement de l'ancien fichier par le nouveau.
        remplacer(chemin_tmp, chemin)
    except BaseException:
        # En cas de problème, on supprime le fichier temporaire.
        if os.path.exists(chemin_tmp):
            os.remove(chemin_tmp)
        raise


def remplacer(source, destination, essais=5):
    """os.replace avec quelques essais.

    Sous Windows, un antivirus ou OneDrive peut bloquer le fichier
    quelques millisecondes. On réessaie au lieu d'échouer tout de suite.
    """
    for essai in range(essais):
        try:
            os.replace(source, destination)
            return
        except PermissionError:
            if essai == essais - 1:
                raise
            time.sleep(0.1 * (essai + 1))


# ---------------------------------------------------------------------------
# La classe Depot : les données en mémoire + toutes les modifications
# ---------------------------------------------------------------------------

class Depot:
    """Garde les données en mémoire et les sauvegarde après chaque modification.

    Le serveur peut traiter plusieurs requêtes en même temps.
    Le verrou (self.verrou) garantit qu'une seule modification
    se fait à la fois.
    """

    def __init__(self, chemin):
        self.chemin = os.path.abspath(chemin)
        self.verrou = threading.RLock()
        self.donnees = charger(self.chemin)
        # On crée le fichier tout de suite s'il n'existait pas.
        if not os.path.exists(self.chemin):
            sauvegarder(self.chemin, self.donnees)

    def _enregistrer(self):
        sauvegarder(self.chemin, self.donnees)

    # --- Recherche d'objets ------------------------------------------------

    def _trouver(self, liste, identifiant, nom):
        for objet in self.donnees[liste]:
            if objet["id"] == identifiant:
                return objet
        raise ErreurDonnees(f"{nom} introuvable.")

    def _trouver_contact(self, entreprise, contact_id):
        for contact in entreprise["contacts"]:
            if contact["id"] == contact_id:
                return contact
        raise ErreurDonnees("Contact introuvable.")

    # --- Élève ---------------------------------------------------------------

    def modifier_eleve(self, entree):
        with self.verrou:
            self.donnees["eleve"] = {c: texte(entree.get(c), c)
                                     for c in CHAMPS_ELEVE}
            self._enregistrer()
            return self.donnees["eleve"]

    # --- Périodes ----------------------------------------------------------

    def ajouter_periode(self, entree):
        with self.verrou:
            periode = valider_periode(entree)
            periode = {"id": nouvel_id(), **periode}
            self.donnees["periodes"].append(periode)
            self._enregistrer()
            return periode

    def modifier_periode(self, periode_id, entree):
        with self.verrou:
            periode = self._trouver("periodes", periode_id, "Période")
            periode.update(valider_periode(entree))
            self._enregistrer()
            return periode

    def supprimer_periode(self, periode_id):
        with self.verrou:
            periode = self._trouver("periodes", periode_id, "Période")
            utilisees = [c for c in self.donnees["candidatures"]
                         if c["periode_id"] == periode_id]
            if utilisees:
                # On refuse plutôt que de perdre des candidatures.
                raise ErreurDonnees(
                    f"Impossible : {len(utilisees)} candidature(s) utilisent "
                    "cette période. Supprime-les ou change leur période avant.")
            self.donnees["periodes"].remove(periode)
            self._enregistrer()

    # --- Entreprises -------------------------------------------------------

    def ajouter_entreprise(self, entree):
        with self.verrou:
            entreprise = {"id": nouvel_id(), **valider_entreprise(entree),
                          "contacts": []}
            self.donnees["entreprises"].append(entreprise)
            self._enregistrer()
            return entreprise

    def modifier_entreprise(self, entreprise_id, entree):
        with self.verrou:
            entreprise = self._trouver("entreprises", entreprise_id, "Entreprise")
            entreprise.update(valider_entreprise(entree))
            self._enregistrer()
            return entreprise

    def supprimer_entreprise(self, entreprise_id):
        """Supprime l'entreprise ET ses candidatures (sinon elles seraient orphelines).
        Le navigateur doit demander une confirmation avant."""
        with self.verrou:
            entreprise = self._trouver("entreprises", entreprise_id, "Entreprise")
            self.donnees["entreprises"].remove(entreprise)
            self.donnees["candidatures"] = [
                c for c in self.donnees["candidatures"]
                if c["entreprise_id"] != entreprise_id]
            self._enregistrer()

    # --- Contacts ----------------------------------------------------------

    def ajouter_contact(self, entreprise_id, entree):
        with self.verrou:
            entreprise = self._trouver("entreprises", entreprise_id, "Entreprise")
            contact = {"id": nouvel_id(), **valider_contact(entree)}
            entreprise["contacts"].append(contact)
            self._enregistrer()
            return contact

    def modifier_contact(self, entreprise_id, contact_id, entree):
        with self.verrou:
            entreprise = self._trouver("entreprises", entreprise_id, "Entreprise")
            contact = self._trouver_contact(entreprise, contact_id)
            contact.update(valider_contact(entree))
            self._enregistrer()
            return contact

    def supprimer_contact(self, entreprise_id, contact_id):
        with self.verrou:
            entreprise = self._trouver("entreprises", entreprise_id, "Entreprise")
            contact = self._trouver_contact(entreprise, contact_id)
            entreprise["contacts"].remove(contact)
            self._enregistrer()

    # --- Candidatures ------------------------------------------------------

    def _verifier_doublon(self, entreprise_id, periode_id, sauf_id=None):
        """Une seule candidature par couple (entreprise, période)."""
        if periode_id is None:
            return
        for c in self.donnees["candidatures"]:
            if (c["id"] != sauf_id and c["entreprise_id"] == entreprise_id
                    and c["periode_id"] == periode_id):
                raise ErreurDonnees(
                    "Il existe déjà une candidature pour cette entreprise "
                    "sur cette période.")

    def ajouter_candidature(self, entree):
        with self.verrou:
            entreprise_id = entree.get("entreprise_id")
            self._trouver("entreprises", entreprise_id, "Entreprise")
            periode_id = entree.get("periode_id") or None
            if periode_id is not None:
                self._trouver("periodes", periode_id, "Période")
            self._verifier_doublon(entreprise_id, periode_id)
            statut = valider_statut(entree.get("statut") or "a_faire")
            candidature = {
                "id": nouvel_id(),
                "entreprise_id": entreprise_id,
                "periode_id": periode_id,
                "statut": statut,
                "relance_prevue": date_iso(entree.get("relance_prevue"),
                                           "relance prévue"),
                "cree_le": aujourd_hui(),
                # L'historique commence dès la création.
                "evenements": [{
                    "id": nouvel_id(),
                    "date": aujourd_hui(),
                    "type": "note",
                    "commentaire": f"Candidature créée (statut : {STATUTS[statut]})",
                }],
            }
            self.donnees["candidatures"].append(candidature)
            self._enregistrer()
            return candidature

    def modifier_candidature(self, candidature_id, entree):
        """Modifie la période et la date de relance.
        Le statut se change avec changer_statut() (pour garder l'historique)."""
        with self.verrou:
            candidature = self._trouver("candidatures", candidature_id,
                                        "Candidature")
            if "periode_id" in entree:
                periode_id = entree.get("periode_id") or None
                if periode_id is not None:
                    self._trouver("periodes", periode_id, "Période")
                self._verifier_doublon(candidature["entreprise_id"],
                                       periode_id, sauf_id=candidature_id)
                candidature["periode_id"] = periode_id
            if "relance_prevue" in entree:
                candidature["relance_prevue"] = date_iso(
                    entree.get("relance_prevue"), "relance prévue")
            self._enregistrer()
            return candidature

    def supprimer_candidature(self, candidature_id):
        with self.verrou:
            candidature = self._trouver("candidatures", candidature_id,
                                        "Candidature")
            self.donnees["candidatures"].remove(candidature)
            self._enregistrer()

    def changer_statut(self, candidature_id, statut, commentaire=""):
        """Change le statut ET ajoute automatiquement un événement daté."""
        with self.verrou:
            candidature = self._trouver("candidatures", candidature_id,
                                        "Candidature")
            nouveau = valider_statut(statut)
            ancien = candidature["statut"]
            if nouveau == ancien:
                return candidature  # rien à faire
            texte_ev = f"{STATUTS[ancien]} → {STATUTS[nouveau]}"
            commentaire = texte(commentaire, "commentaire")
            if commentaire:
                texte_ev += f" : {commentaire}"
            candidature["statut"] = nouveau
            candidature["evenements"].append({
                "id": nouvel_id(),
                "date": aujourd_hui(),
                "type": "changement_statut",
                "commentaire": texte_ev,
            })
            trier_evenements(candidature)
            self._enregistrer()
            return candidature

    # --- Événements --------------------------------------------------------

    def ajouter_evenement(self, candidature_id, entree):
        with self.verrou:
            candidature = self._trouver("candidatures", candidature_id,
                                        "Candidature")
            if not entree.get("date"):
                entree = {**entree, "date": aujourd_hui()}
            evenement = {"id": nouvel_id(), **valider_evenement(entree)}
            candidature["evenements"].append(evenement)
            trier_evenements(candidature)
            self._enregistrer()
            return candidature

    def supprimer_evenement(self, candidature_id, evenement_id):
        with self.verrou:
            candidature = self._trouver("candidatures", candidature_id,
                                        "Candidature")
            avant = len(candidature["evenements"])
            candidature["evenements"] = [
                v for v in candidature["evenements"] if v["id"] != evenement_id]
            if len(candidature["evenements"]) == avant:
                raise ErreurDonnees("Événement introuvable.")
            self._enregistrer()
            return candidature

    # --- Import complet ----------------------------------------------------

    def remplacer_tout(self, nouvelles_donnees):
        """Remplace toutes les données (import d'un fichier JSON).
        L'ancien contenu reste dans le fichier .bak."""
        with self.verrou:
            self.donnees = normaliser(nouvelles_donnees)
            self._enregistrer()
            return self.donnees
