"""
Tests du serveur : on le démarre pour de vrai sur un port libre,
puis on lui envoie des requêtes HTTP.
"""

import http.client
import json
import os
import tempfile
import threading
import unittest

import internship_finder
from stockage import Depot


class TestServeur(unittest.TestCase):

    def setUp(self):
        self.dossier = tempfile.TemporaryDirectory()
        depot = Depot(os.path.join(self.dossier.name, "donnees.json"))
        # Port 0 = le système choisit un port libre.
        self.serveur = internship_finder.creer_serveur(depot, 0)
        self.port = self.serveur.server_address[1]
        threading.Thread(target=self.serveur.serve_forever, daemon=True).start()

    def tearDown(self):
        self.serveur.shutdown()
        self.serveur.server_close()
        self.dossier.cleanup()

    def requete(self, methode, chemin, corps=None, entetes=None):
        """Envoie une requête et renvoie (code HTTP, réponse JSON)."""
        connexion = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        donnees = json.dumps(corps).encode("utf-8") if corps is not None else None
        connexion.request(methode, chemin, body=donnees, headers=entetes or {})
        reponse = connexion.getresponse()
        contenu = reponse.read()
        connexion.close()
        try:
            return reponse.status, json.loads(contenu)
        except ValueError:
            return reponse.status, contenu

    def test_ecoute_uniquement_en_local(self):
        self.assertEqual(self.serveur.server_address[0], "127.0.0.1")

    def test_page_accueil(self):
        code, contenu = self.requete("GET", "/")
        self.assertEqual(code, 200)
        self.assertIn(b"Internship Finder", contenu)

    def test_creer_puis_lire(self):
        code, e = self.requete("POST", "/api/entreprises", {"nom": "Test SARL"})
        self.assertEqual(code, 201)
        code, donnees = self.requete("GET", "/api/donnees")
        self.assertEqual(donnees["entreprises"][0]["id"], e["id"])

    def test_erreur_claire(self):
        code, reponse = self.requete("POST", "/api/entreprises", {"nom": ""})
        self.assertEqual(code, 400)
        self.assertIn("nom", reponse["erreur"])

    def test_site_externe_refuse(self):
        code, _ = self.requete("GET", "/api/donnees",
                               entetes={"Origin": "https://site-pirate.example"})
        self.assertEqual(code, 403)

    def test_mauvais_host_refuse(self):
        # Attaque « DNS rebinding » : le Host n'est pas 127.0.0.1.
        code, _ = self.requete("GET", "/api/donnees",
                               entetes={"Host": "pirate.example"})
        self.assertEqual(code, 403)

    def test_sortie_du_dossier_static_refusee(self):
        code, _ = self.requete("GET", "/../internship_finder.py")
        self.assertIn(code, (403, 404))

    def test_port_occupe(self):
        # Le port self.port est déjà pris : on doit en obtenir un autre.
        autre = internship_finder.creer_serveur(self.serveur.depot, self.port)
        try:
            self.assertNotEqual(autre.server_address[1], self.port)
        finally:
            autre.server_close()


if __name__ == "__main__":
    unittest.main()
