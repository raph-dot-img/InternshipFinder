"""
internship_finder.py — Point d'entrée de l'outil Internship Finder.

Lancement :
    python internship_finder.py
    python internship_finder.py --file mes_stages.json
    python internship_finder.py --port 9000 --sans-navigateur

Ce script :
  1. ouvre (ou crée) le fichier de données JSON ;
  2. démarre un petit serveur web sur 127.0.0.1 (ta machine uniquement) ;
  3. ouvre le navigateur sur la page de l'outil.

On utilise seulement la bibliothèque standard de Python : rien à installer.
"""

import argparse
import json
import mimetypes
import os
import re
import socket
import sys
import threading
import webbrowser
from datetime import date
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, unquote

import stockage
from stockage import Depot, ErreurDonnees

# Dossier où se trouve ce script (pour trouver static/ même si on lance
# le script depuis un autre dossier).
DOSSIER_SCRIPT = os.path.dirname(os.path.abspath(__file__))
DOSSIER_STATIC = os.path.join(DOSSIER_SCRIPT, "static")

ADRESSE = "127.0.0.1"          # Jamais "0.0.0.0" : les données restent sur le PC.
PORT_PAR_DEFAUT = 8765
FICHIER_PAR_DEFAUT = os.path.join(DOSSIER_SCRIPT, "recherche_stage.json")
TAILLE_MAX_REQUETE = 10 * 1024 * 1024   # 10 Mo, largement assez.


# ---------------------------------------------------------------------------
# Les routes de l'API
# ---------------------------------------------------------------------------
# Chaque route = (méthode HTTP, motif de l'URL, nom de la fonction).
# Dans le motif, (?P<id>[^/]+) capture un identifiant dans l'URL.

ID = r"(?P<{}>[A-Za-z0-9_-]+)"

ROUTES = [
    ("GET",    r"/api/donnees",                         "api_donnees"),
    ("GET",    r"/api/info",                            "api_info"),
    ("PUT",    r"/api/eleve",                           "api_modifier_eleve"),
    ("POST",   r"/api/periodes",                        "api_ajouter_periode"),
    ("PUT",    r"/api/periodes/" + ID.format("pid"),    "api_modifier_periode"),
    ("DELETE", r"/api/periodes/" + ID.format("pid"),    "api_supprimer_periode"),
    ("POST",   r"/api/entreprises",                     "api_ajouter_entreprise"),
    ("PUT",    r"/api/entreprises/" + ID.format("eid"), "api_modifier_entreprise"),
    ("DELETE", r"/api/entreprises/" + ID.format("eid"), "api_supprimer_entreprise"),
    ("POST",   r"/api/entreprises/" + ID.format("eid") + "/contacts",
               "api_ajouter_contact"),
    ("PUT",    r"/api/entreprises/" + ID.format("eid") + "/contacts/" + ID.format("cid"),
               "api_modifier_contact"),
    ("DELETE", r"/api/entreprises/" + ID.format("eid") + "/contacts/" + ID.format("cid"),
               "api_supprimer_contact"),
    ("POST",   r"/api/candidatures",                    "api_ajouter_candidature"),
    ("PUT",    r"/api/candidatures/" + ID.format("aid"), "api_modifier_candidature"),
    ("DELETE", r"/api/candidatures/" + ID.format("aid"), "api_supprimer_candidature"),
    ("POST",   r"/api/candidatures/" + ID.format("aid") + "/statut",
               "api_changer_statut"),
    ("POST",   r"/api/candidatures/" + ID.format("aid") + "/evenements",
               "api_ajouter_evenement"),
    ("DELETE", r"/api/candidatures/" + ID.format("aid") + "/evenements/" + ID.format("vid"),
               "api_supprimer_evenement"),
    ("GET",    r"/api/export/json",                     "api_export_json"),
    ("POST",   r"/api/import/json",                     "api_import_json"),
]

# On transforme les motifs texte en expressions régulières, une seule fois.
ROUTES = [(m, re.compile("^" + motif + "$"), nom) for m, motif, nom in ROUTES]


class Gestionnaire(BaseHTTPRequestHandler):
    """Traite chaque requête HTTP envoyée par le navigateur.

    self.server.depot contient les données (objet Depot).
    """

    server_version = "InternshipFinder"

    # --- Un point d'entrée par méthode HTTP --------------------------------

    def do_GET(self):
        self.traiter("GET")

    def do_POST(self):
        self.traiter("POST")

    def do_PUT(self):
        self.traiter("PUT")

    def do_DELETE(self):
        self.traiter("DELETE")

    # --- Sécurité ----------------------------------------------------------

    def requete_autorisee(self):
        """Protège contre les sites web malveillants.

        Un site ouvert dans ton navigateur peut essayer d'appeler
        http://127.0.0.1:<port>/api/... pour lire tes contacts.
        On accepte seulement les requêtes dont l'en-tête Host (et Origin,
        s'il existe) désigne bien notre serveur local.
        """
        port = self.server.server_address[1]
        hotes_ok = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if self.headers.get("Host") not in hotes_ok:
            return False
        origine = self.headers.get("Origin")
        if origine is not None and origine not in {"http://" + h for h in hotes_ok}:
            return False
        return True

    # --- Aiguillage --------------------------------------------------------

    def traiter(self, methode):
        if not self.requete_autorisee():
            self.envoyer_json({"erreur": "Requête refusée."}, 403)
            return

        chemin = unquote(urlsplit(self.path).path)

        if not chemin.startswith("/api/"):
            if methode == "GET":
                self.envoyer_fichier_statique(chemin)
            else:
                self.envoyer_json({"erreur": "Méthode non autorisée."}, 405)
            return

        for methode_route, motif, nom in ROUTES:
            resultat = motif.match(chemin)
            if resultat and methode_route == methode:
                try:
                    getattr(self, nom)(**resultat.groupdict())
                except ErreurDonnees as erreur:
                    # Erreur prévue (donnée invalide...) : message clair.
                    self.envoyer_json({"erreur": str(erreur)}, 400)
                except OSError as erreur:
                    # Problème disque (fichier bloqué, disque plein...).
                    self.log_error("Erreur d'écriture : %s", erreur)
                    self.envoyer_json({"erreur": "Impossible d'enregistrer "
                                       f"le fichier : {erreur}"}, 500)
                return
        self.envoyer_json({"erreur": "Adresse inconnue."}, 404)

    # --- Outils pour lire la requête et répondre ---------------------------

    def lire_json(self):
        """Lit le corps de la requête et le transforme en dictionnaire."""
        taille = int(self.headers.get("Content-Length") or 0)
        if taille > TAILLE_MAX_REQUETE:
            raise ErreurDonnees("Fichier trop gros.")
        brut = self.rfile.read(taille) if taille else b"{}"
        try:
            donnees = json.loads(brut.decode("utf-8-sig"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ErreurDonnees("Les données envoyées ne sont pas du JSON valide.")
        if not isinstance(donnees, dict):
            raise ErreurDonnees("Les données envoyées doivent être un objet JSON.")
        return donnees

    def envoyer_json(self, objet, code=200, nom_fichier=None):
        # On prend le verrou : une autre requête ne doit pas modifier
        # les données pendant qu'on les transforme en texte.
        with self.server.depot.verrou:
            corps = json.dumps(objet, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corps)))
        self.send_header("Cache-Control", "no-store")
        if nom_fichier:
            # Demande au navigateur de télécharger au lieu d'afficher.
            self.send_header("Content-Disposition",
                             f'attachment; filename="{nom_fichier}"')
        self.end_headers()
        self.wfile.write(corps)

    def envoyer_fichier_statique(self, chemin):
        """Envoie un fichier du dossier static/ (HTML, CSS, JS...)."""
        if chemin == "/":
            chemin = "/index.html"
        # On construit le chemin réel et on vérifie qu'il reste DANS static/
        # (sinon « /../../secret.txt » permettrait de lire n'importe quoi).
        chemin_reel = os.path.realpath(
            os.path.join(DOSSIER_STATIC, chemin.lstrip("/")))
        if not chemin_reel.startswith(os.path.realpath(DOSSIER_STATIC) + os.sep):
            self.envoyer_json({"erreur": "Interdit."}, 403)
            return
        if not os.path.isfile(chemin_reel):
            self.envoyer_json({"erreur": "Fichier introuvable."}, 404)
            return
        type_mime = mimetypes.guess_type(chemin_reel)[0] or "application/octet-stream"
        # Sous Windows, le registre peut donner un mauvais type pour .js :
        # on force les types importants.
        type_mime = {".js": "text/javascript", ".css": "text/css",
                     ".html": "text/html", ".svg": "image/svg+xml"}.get(
            os.path.splitext(chemin_reel)[1], type_mime)
        if type_mime.startswith("text/"):
            type_mime += "; charset=utf-8"
        with open(chemin_reel, "rb") as f:
            corps = f.read()
        self.send_response(200)
        self.send_header("Content-Type", type_mime)
        self.send_header("Content-Length", str(len(corps)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(corps)

    def log_message(self, format, *args):
        """Affiche seulement les erreurs dans le terminal (moins de bruit)."""
        if len(args) >= 2 and str(args[1]).startswith(("4", "5")):
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(),
                                            format % args))

    # --- Les fonctions de l'API (une par route) ----------------------------

    @property
    def depot(self):
        return self.server.depot

    def api_donnees(self):
        self.envoyer_json(self.depot.donnees)

    def api_info(self):
        self.envoyer_json({
            "fichier": self.depot.chemin,
            "version": stockage.VERSION_ACTUELLE,
            "statuts": stockage.STATUTS,
            "types_evenements": stockage.TYPES_EVENEMENTS,
            "aujourd_hui": date.today().isoformat(),
        })

    def api_modifier_eleve(self):
        self.envoyer_json(self.depot.modifier_eleve(self.lire_json()))

    def api_ajouter_periode(self):
        self.envoyer_json(self.depot.ajouter_periode(self.lire_json()), 201)

    def api_modifier_periode(self, pid):
        self.envoyer_json(self.depot.modifier_periode(pid, self.lire_json()))

    def api_supprimer_periode(self, pid):
        self.depot.supprimer_periode(pid)
        self.envoyer_json({"ok": True})

    def api_ajouter_entreprise(self):
        self.envoyer_json(self.depot.ajouter_entreprise(self.lire_json()), 201)

    def api_modifier_entreprise(self, eid):
        self.envoyer_json(self.depot.modifier_entreprise(eid, self.lire_json()))

    def api_supprimer_entreprise(self, eid):
        self.depot.supprimer_entreprise(eid)
        self.envoyer_json({"ok": True})

    def api_ajouter_contact(self, eid):
        self.envoyer_json(self.depot.ajouter_contact(eid, self.lire_json()), 201)

    def api_modifier_contact(self, eid, cid):
        self.envoyer_json(self.depot.modifier_contact(eid, cid, self.lire_json()))

    def api_supprimer_contact(self, eid, cid):
        self.depot.supprimer_contact(eid, cid)
        self.envoyer_json({"ok": True})

    def api_ajouter_candidature(self):
        self.envoyer_json(self.depot.ajouter_candidature(self.lire_json()), 201)

    def api_modifier_candidature(self, aid):
        self.envoyer_json(self.depot.modifier_candidature(aid, self.lire_json()))

    def api_supprimer_candidature(self, aid):
        self.depot.supprimer_candidature(aid)
        self.envoyer_json({"ok": True})

    def api_changer_statut(self, aid):
        entree = self.lire_json()
        self.envoyer_json(self.depot.changer_statut(
            aid, entree.get("statut"), entree.get("commentaire", "")))

    def api_ajouter_evenement(self, aid):
        self.envoyer_json(self.depot.ajouter_evenement(aid, self.lire_json()), 201)

    def api_supprimer_evenement(self, aid, vid):
        self.envoyer_json(self.depot.supprimer_evenement(aid, vid))

    def api_export_json(self):
        nom = f"recherche_stage_{date.today().isoformat()}.json"
        self.envoyer_json(self.depot.donnees, nom_fichier=nom)

    def api_import_json(self):
        self.envoyer_json(self.depot.remplacer_tout(self.lire_json()))


# ---------------------------------------------------------------------------
# Démarrage
# ---------------------------------------------------------------------------

class ServeurLocal(ThreadingHTTPServer):
    """Serveur web qui refuse de partager un port déjà utilisé.

    Piège Windows : par défaut, Python y active « SO_REUSEADDR », qui permet
    à DEUX programmes d'écouter le même port. Alors la détection du port
    occupé ne marche plus. On désactive cette option, et sous Windows on
    demande en plus un accès exclusif au port.
    """

    allow_reuse_address = os.name != "nt"
    daemon_threads = True  # les requêtes en cours n'empêchent pas l'arrêt

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET,
                                   socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def creer_serveur(depot, port_souhaite):
    """Crée le serveur. Si le port est pris, essaie les 20 suivants,
    puis laisse le système choisir un port libre (port 0)."""
    for port in list(range(port_souhaite, port_souhaite + 20)) + [0]:
        try:
            serveur = ServeurLocal((ADRESSE, port), Gestionnaire)
        except OSError:
            continue  # port occupé, on essaie le suivant
        serveur.depot = depot
        return serveur
    raise OSError("Aucun port libre trouvé.")


def lire_arguments(arguments=None):
    parseur = argparse.ArgumentParser(
        description="Internship Finder : suivi de tes candidatures de stage.")
    parseur.add_argument(
        "--file", default=FICHIER_PAR_DEFAUT,
        help="fichier de données JSON à ouvrir (créé s'il n'existe pas)")
    parseur.add_argument(
        "--port", type=int, default=PORT_PAR_DEFAUT,
        help=f"port souhaité (par défaut {PORT_PAR_DEFAUT})")
    parseur.add_argument(
        "--sans-navigateur", action="store_true",
        help="ne pas ouvrir le navigateur automatiquement")
    return parseur.parse_args(arguments)


def main():
    arguments = lire_arguments()

    try:
        depot = Depot(arguments.file)
    except ErreurDonnees as erreur:
        print("ERREUR :", erreur)
        print("Le fichier n'a pas été modifié.")
        sys.exit(1)

    serveur = creer_serveur(depot, arguments.port)
    adresse = f"http://127.0.0.1:{serveur.server_address[1]}/"

    print("=" * 60)
    print(" Internship Finder est lancé.")
    print(f" Adresse  : {adresse}")
    print(f" Données  : {depot.chemin}")
    print(" Pour arrêter : ferme cette fenêtre ou appuie sur Ctrl+C.")
    print("=" * 60)

    if not arguments.sans_navigateur:
        # On ouvre le navigateur un peu après le démarrage du serveur.
        threading.Timer(0.5, webbrowser.open, args=(adresse,)).start()

    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        print("\nArrêt du serveur. À bientôt !")
    finally:
        serveur.server_close()


if __name__ == "__main__":
    main()
