"""
Tests du module stockage.py.

Lancer tous les tests depuis le dossier du projet :
    python -m unittest -v
"""

import json
import os
import tempfile
import unittest

import stockage
from stockage import Depot, ErreurDonnees


class TestFichier(unittest.TestCase):
    """Lecture et écriture du fichier JSON."""

    def setUp(self):
        # Chaque test travaille dans un dossier temporaire, effacé à la fin.
        self.dossier = tempfile.TemporaryDirectory()
        self.chemin = os.path.join(self.dossier.name, "donnees.json")

    def tearDown(self):
        self.dossier.cleanup()

    def test_fichier_absent_donne_donnees_vides(self):
        self.assertEqual(stockage.charger(self.chemin), stockage.donnees_vides())

    def test_depot_cree_le_fichier(self):
        Depot(self.chemin)
        self.assertTrue(os.path.exists(self.chemin))

    def test_aller_retour(self):
        depot = Depot(self.chemin)
        depot.ajouter_entreprise({"nom": "Électro Ouest", "ville": "Brest"})
        relu = stockage.charger(self.chemin)
        self.assertEqual(relu, depot.donnees)
        # Les accents sont écrits tels quels (fichier lisible par un humain).
        with open(self.chemin, encoding="utf-8") as f:
            self.assertIn("Électro Ouest", f.read())

    def test_copie_bak_et_pas_de_fichier_temporaire(self):
        depot = Depot(self.chemin)
        depot.ajouter_entreprise({"nom": "A"})
        depot.ajouter_entreprise({"nom": "B"})
        # Le .bak contient la version d'avant (une seule entreprise).
        with open(self.chemin + ".bak", encoding="utf-8") as f:
            self.assertEqual(len(json.load(f)["entreprises"]), 1)
        restes = [n for n in os.listdir(self.dossier.name) if n.startswith(".tmp_")]
        self.assertEqual(restes, [])

    def test_fichier_abime(self):
        with open(self.chemin, "w", encoding="utf-8") as f:
            f.write("{ pas du json")
        with self.assertRaises(ErreurDonnees):
            stockage.charger(self.chemin)

    def test_version_future_refusee(self):
        with open(self.chemin, "w", encoding="utf-8") as f:
            json.dump({"version": 999}, f)
        with self.assertRaises(ErreurDonnees):
            stockage.charger(self.chemin)

    def test_fichier_avec_bom_windows(self):
        # Le Bloc-notes de Windows peut ajouter un BOM au début du fichier.
        with open(self.chemin, "w", encoding="utf-8-sig") as f:
            json.dump(stockage.donnees_vides(), f)
        self.assertEqual(stockage.charger(self.chemin)["version"], 1)

    def test_import_lien_casse_refuse(self):
        donnees = stockage.donnees_vides()
        donnees["candidatures"].append(
            {"entreprise_id": "inconnu", "statut": "a_faire"})
        with self.assertRaises(ErreurDonnees):
            stockage.normaliser(donnees)


class TestModifications(unittest.TestCase):
    """Ajout, modification et suppression des objets."""

    def setUp(self):
        self.dossier = tempfile.TemporaryDirectory()
        self.depot = Depot(os.path.join(self.dossier.name, "donnees.json"))
        self.entreprise = self.depot.ajouter_entreprise({"nom": "Réseaux Dupont"})
        self.periode = self.depot.ajouter_periode(
            {"nom": "PFMP janvier 2027", "debut": "2027-01-04", "fin": "2027-01-29"})
        self.candidature = self.depot.ajouter_candidature(
            {"entreprise_id": self.entreprise["id"],
             "periode_id": self.periode["id"]})

    def tearDown(self):
        self.dossier.cleanup()

    def test_statut_par_defaut(self):
        self.assertEqual(self.candidature["statut"], "a_faire")

    def test_creation_ajoute_un_evenement(self):
        self.assertEqual(len(self.candidature["evenements"]), 1)
        self.assertIn("créée", self.candidature["evenements"][0]["commentaire"])

    def test_changer_statut_ajoute_un_evenement(self):
        c = self.depot.changer_statut(self.candidature["id"], "refuse", "Pas de place")
        self.assertEqual(c["statut"], "refuse")
        # 1er événement : la création ; 2e : le changement de statut.
        self.assertEqual(len(c["evenements"]), 2)
        self.assertEqual(c["evenements"][-1]["type"], "changement_statut")
        self.assertIn("Pas de place", c["evenements"][-1]["commentaire"])

    def test_statut_inconnu_refuse(self):
        with self.assertRaises(ErreurDonnees):
            self.depot.changer_statut(self.candidature["id"], "peut_etre")

    def test_doublon_refuse(self):
        with self.assertRaises(ErreurDonnees):
            self.depot.ajouter_candidature(
                {"entreprise_id": self.entreprise["id"],
                 "periode_id": self.periode["id"]})

    def test_date_invalide_refusee(self):
        with self.assertRaises(ErreurDonnees):
            self.depot.modifier_candidature(
                self.candidature["id"], {"relance_prevue": "16/9/26"})

    def test_periode_fin_avant_debut(self):
        with self.assertRaises(ErreurDonnees):
            self.depot.ajouter_periode(
                {"nom": "X", "debut": "2027-05-28", "fin": "2027-05-10"})

    def test_periode_utilisee_non_supprimable(self):
        with self.assertRaises(ErreurDonnees):
            self.depot.supprimer_periode(self.periode["id"])

    def test_evenements_tries_par_date(self):
        aid = self.candidature["id"]
        self.depot.ajouter_evenement(aid, {"date": "2026-10-05", "type": "relance"})
        c = self.depot.ajouter_evenement(aid, {"date": "2026-09-30", "type": "appel"})
        types = [v["type"] for v in c["evenements"]]
        # L'événement de création (daté d'aujourd'hui) arrive en dernier.
        self.assertEqual(types[:2], ["appel", "relance"])

    def test_supprimer_entreprise_supprime_ses_candidatures(self):
        self.depot.supprimer_entreprise(self.entreprise["id"])
        self.assertEqual(self.depot.donnees["candidatures"], [])

    def test_contacts(self):
        eid = self.entreprise["id"]
        contact = self.depot.ajouter_contact(eid, {"nom": "M. Martin", "role": "Tuteur"})
        self.depot.modifier_contact(eid, contact["id"], {"nom": "M. Martin", "telephone": "0600"})
        self.assertEqual(self.depot.donnees["entreprises"][0]["contacts"][0]["telephone"], "0600")
        self.depot.supprimer_contact(eid, contact["id"])
        self.assertEqual(self.depot.donnees["entreprises"][0]["contacts"], [])

    def test_contact_vide_refuse(self):
        with self.assertRaises(ErreurDonnees):
            self.depot.ajouter_contact(self.entreprise["id"], {"nom": " "})

    def test_supprimer_evenement(self):
        aid = self.candidature["id"]
        c = self.depot.ajouter_evenement(aid, {"type": "appel"})   # date du jour par défaut
        vid = c["evenements"][-1]["id"]
        c = self.depot.supprimer_evenement(aid, vid)
        self.assertNotIn(vid, [v["id"] for v in c["evenements"]])

    def test_champs_inconnus_ignores(self):
        e = self.depot.ajouter_entreprise({"nom": "Z", "pirate": "<script>"})
        self.assertNotIn("pirate", e)


if __name__ == "__main__":
    unittest.main()
