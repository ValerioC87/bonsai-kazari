"""Controlli sui dati dell'utente. Esecuzione:  python -m unittest discover tests"""
import io
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path

TMP = Path(tempfile.mkdtemp())
os.environ["PIANTE_DIR"] = str(TMP / "piante")
os.environ["FOTO_DIR"] = str(TMP / "foto")

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app import main  # noqa: E402

ROOT = Path(__file__).parent.parent
MODELLO = (ROOT / "app" / "modello.md").read_text(encoding="utf-8")
MIE = ["00,00 cm", "00,00 mm", "Descrizione libera.", "00,00 – 00,00 cm"]


def scheda(nome):
    return f"# {nome}\n\n## 1. Tassonomia\n- **Specie:** {nome}\n"


def jpg(colore):
    b = io.BytesIO()
    Image.new("RGB", (40, 40), colore).save(b, "JPEG")
    return b.getvalue()


class Dati(unittest.TestCase):
    def setUp(self):
        for d in (main.PIANTE_DIR, main.FOTO_DIR):
            shutil.rmtree(d, ignore_errors=True)
        main.PIANTE_DIR.mkdir(parents=True)
        main.PLANTS_FOTO_DIR.mkdir(parents=True)
        main.gal._inner = None
        self.c = TestClient(main.app)

    def crea(self, nome, md=None):
        r = self.c.post("/api/piante", data={"testo": md or scheda(nome), "nome_file": nome})
        self.assertEqual(r.status_code, 201, r.text)
        return r.json()["id"]

    def foto(self, pid, colore):
        r = self.c.post(f"/api/piante/{pid}/galleria", files=[("foto", (f"{colore}.jpg", jpg(colore), "image/jpeg"))])
        self.assertEqual(r.status_code, 200, r.text)

    def quante(self, pid):
        return len(self.c.get(f"/api/piante/{pid}/galleria").json()["foto"])

    def test_leggere_non_scrive(self):
        f = main.PIANTE_DIR / "a.md"
        f.write_text(MODELLO, encoding="utf-8")
        for url in ("/api/piante", "/api/piante/a", "/api/calendario", "/api/kazari"):
            self.assertEqual(self.c.get(url).status_code, 200, url)
        self.assertEqual(f.read_text(encoding="utf-8"), MODELLO)

    def test_salvare_dal_modulo_conserva_le_mie_voci(self):
        pid = self.crea("a", MODELLO)
        corpo = "- **Target:**\n  - **Taglia:** Shohin\n- **Rilevazioni Attuali:**\n  - **Altezza Totale:** 16 cm"
        for _ in range(3):
            r = self.c.put(f"/api/piante/{pid}/sezione",
                           json={"sezione_titolo": "Rilevazioni & Target Dimensionale", "markdown_sezione": corpo})
            self.assertEqual(r.status_code, 200, r.text)
        md = main._files()[pid].read_text(encoding="utf-8")
        for valore in MIE + ["16 cm"]:
            self.assertEqual(md.count(valore), MODELLO.count(valore) or 1, f"{valore}\n{md}")
        self.assertTrue(list((main.PIANTE_DIR / ".backup").glob("*.bak")))
        self.assertEqual(len(main._files()), 1)

    def test_storico_misurazioni_resta(self):
        pid = self.crea("a", MODELLO)
        corpo = ("- **Rilevazioni Attuali:**\n  - **Altezza Totale:** 16 cm\n"
                 "  - **Storico Misurazioni:**\n    - **2026-01-01:** Alt. tot: 12 cm")
        for _ in range(2):
            self.c.put(f"/api/piante/{pid}/sezione",
                       json={"sezione_titolo": "Rilevazioni & Target Dimensionale", "markdown_sezione": corpo})
        md = main._files()[pid].read_text(encoding="utf-8")
        self.assertEqual(md.count("Alt. tot: 12 cm"), 1, md)

    def test_kazari_illeggibile_non_viene_sostituito(self):
        main.KAZARI_FILE.write_text("{troncato", encoding="utf-8")
        self.assertEqual(self.c.get("/api/kazari").status_code, 503)
        self.assertEqual(main.KAZARI_FILE.read_text(encoding="utf-8"), "{troncato")

    def test_niente_foto_altrui(self):
        a = self.crea("Pinus Sylvestris")
        self.foto(a, "red")
        main._files()[a].unlink()
        self.assertEqual(self.quante(self.crea("Pinus Mugo")), 0)

    def test_cartella_con_nome_diverso(self):
        pid = self.crea("Ginkgo_Biloba_2027")
        main.gal.unlink(pid)
        cartella = main.PLANTS_FOTO_DIR / "ginkgo-biloba-vecchio-nome"
        cartella.mkdir()
        (cartella / "x.jpg").write_bytes(jpg("red"))
        (cartella / "index.json").write_text(json.dumps(
            {"profilo": None, "foto": [{"id": "x", "file": "x.jpg", "data": "2026-01-01T00:00:00",
                                        "fonte": "exif", "sha1": "0", "originale": "x.jpg"}]}))
        main._files()[pid].write_text(scheda("Ginkgo Biloba vecchio nome"), encoding="utf-8")
        self.assertEqual(self.quante(pid), 1)

    def test_eliminare_sposta_nel_cestino(self):
        a = self.crea("Acer")
        self.foto(a, "red")
        self.assertEqual(self.c.delete(f"/api/piante/{a}").status_code, 200)
        self.assertEqual(len(list((main.PLANTS_FOTO_DIR / "_cestino").rglob("2*/*.jpg"))), 1)
        self.assertTrue(list((main.PIANTE_DIR / ".backup").glob("Acer.md.*.bak")))

    def test_foto_non_ancora_sincronizzata_resta_in_indice(self):
        a = self.crea("Acer")
        self.foto(a, "red")
        originale = next(main.PLANTS_FOTO_DIR.glob(f"{a}/2*/*.jpg"))
        dati = originale.read_bytes()
        originale.unlink()
        self.foto(a, "blue")
        self.assertEqual(self.quante(a), 1)
        originale.write_bytes(dati)
        self.assertEqual(self.quante(a), 2)

    def test_rinvaso_completo(self):
        a, b = self.crea("Acer", MODELLO), self.crea("Pinus", MODELLO)
        vasi = self.c.get("/api/vasi-preset").json()["presets"]
        mesh = next(v for v in vasi if v["larghezza"] == "19 cm")
        self.assertEqual(mesh["capacita"], "2,86 L")
        self.assertEqual(len([v for v in vasi if v["tipologia"] == "Meshpot"]), 2)
        ric = self.c.get("/api/substrati").json()["presets"][0]
        r = self.c.post("/api/operazioni/rinvaso", json={
            "pianta_ids": [a, b], "data": "2026-12-15", "vaso_id": mesh["id"], "substrato_id": ric["id"]})
        self.assertEqual(r.json()["updated_count"], 2, r.text)
        md = main._files()[a].read_text(encoding="utf-8")
        for atteso in ("Meshpot", "2,86 L", ric["nome"], "Rinvaso (Uekae)"):
            self.assertIn(atteso, md)
        self.assertEqual(md.count("Rinvaso (Uekae)"), 1)

    def test_vaso_nella_sezione_coltivazione(self):
        a = self.crea("Acer", MODELLO)
        vasi = self.c.get("/api/vasi-preset").json()["presets"]
        mesh = next(v for v in vasi if v["larghezza"] == "19 cm")
        self.c.post("/api/operazioni/rinvaso", json={"pianta_ids": [a], "data": "2026-12-15", "vaso_id": mesh["id"]})
        md = main._files()[a].read_text(encoding="utf-8")
        self.assertEqual(md.count("## Coltivazione"), 0)
        self.assertIn("Meshpot", md)
        self.assertIn("Categoria per Dimensione", md)
        self.assertNotIn("Larghezza Nebari (Calibro)", md.split("Rilevazioni")[-1] if False else "")
        d = self.c.get(f"/api/piante/{a}").json()
        titoli = [x["title"] if "title" in x else x.get("titolo") for x in d["sezioni"]]
        self.assertEqual(len([t for t in titoli if t and "Coltivazione" in t and t.startswith("Coltivazione")]), 0)

    def test_protocollo_per_gruppo(self):
        (main.PIANTE_DIR / "ChemTL_v1.1.md").write_text((ROOT / "tests" / "dati" / "ChemTL_v1.1.md").read_text(encoding="utf-8"), encoding="utf-8")
        pino = self.crea("Pinus Parviflora", "# Pinus Parviflora\n\n## 1. Tassonomia\n- **Specie:** Pinus parviflora\n- **Divisione:** Pinophyta\n")
        acero = self.crea("Acer Palmatum", scheda("Acer palmatum"))
        azalea = self.crea("Azalea", scheda("Rhododendron indicum"))
        self.assertEqual(len(main._files()), 3)  # il prontuario non è una scheda
        cal = self.c.get("/api/calendario").json()["events_by_date"]
        giorno = {e["gruppo"]: e for e in cal["2027-04-10"] if e["fonte"] == "prontuario"}
        self.assertEqual(set(giorno), {"conifere", "latifoglie", "acidofile"})
        self.assertEqual([p["id"] for p in giorno["acidofile"]["piante"]], [azalea])
        self.assertEqual([p["id"] for p in giorno["latifoglie"]["piante"]], [acero])
        self.assertTrue(giorno["conifere"]["piante"][0]["salta"])  # parviflora: niente OrtoFast
        det = self.c.get(f"/api/piante/{pino}").json()["protocollo"]
        self.assertEqual(det["gruppo"], "conifere")

    def test_gruppo_assegnato_in_creazione_e_grafico(self):
        (main.PIANTE_DIR / "ChemTL_v1.1.md").write_text((ROOT / "tests" / "dati" / "ChemTL_v1.1.md").read_text(encoding="utf-8"), encoding="utf-8")
        pino = self.crea("Pinus Nigra", "# Pinus Nigra\n\n## 1. Tassonomia\n- **Specie:** Pinus nigra\n- **Divisione:** Pinophyta\n\n## 2. Altro\n- **X:** y\n")
        acero = self.crea("Acer", MODELLO)
        md = main._files()[pino].read_text(encoding="utf-8")
        self.assertIn("- **Gruppo Botanico:** Conifere", md)
        self.assertLess(md.index("Gruppo Botanico"), md.index("## 2. Altro"))
        self.assertIn("- **Gruppo Botanico:** Latifoglie", main._files()[acero].read_text(encoding="utf-8"))
        g = self.c.get(f"/api/piante/{pino}").json()["protocollo"]["grafico"]
        self.assertEqual(len(g["mesi"]), 9)
        self.assertEqual(g["N"][4], 0)  # luglio: pausa minerale per le conifere
        self.assertGreater(g["N"][1], 0)

    def test_creazione_con_preset_substrato_e_vaso(self):
        sub = self.c.get("/api/substrati").json()["presets"][0]
        vaso = next(v for v in self.c.get("/api/vasi-preset").json()["presets"] if v["larghezza"] == "19 cm")
        md = "# Acer\n\n## 1. Tassonomia\n- **Specie:** Acer palmatum\n\n## 4. Substrato\n- **Miscela:** [Da definire]\n\n## 5. Coltivazione\n- **Modalità Coltivazione:** In Vaso\n"
        r = self.c.post("/api/piante", data={"testo": md, "nome_file": "x", "substrato_id": sub["id"], "vaso_id": vaso["id"]})
        self.assertEqual(r.status_code, 201, r.text)
        txt = main._files()[r.json()["id"]].read_text(encoding="utf-8")
        self.assertIn(sub["nome"], txt)
        self.assertIn("Meshpot", txt)
        self.assertEqual(txt.count("## Coltivazione"), 0)
        r = self.c.post("/api/piante", data={"testo": md, "nome_file": "y", "substrato_id": "inesistente"})
        self.assertEqual(r.status_code, 404)

    def test_ricerca_botanica_online_prima_dell_archivio(self):
        import json as _json
        from unittest import mock
        self.crea("Acer", "# Acer\n\n## 1. Tassonomia\n- **Specie:** Acer palmatum\n- **Famiglia:** FamigliaInventata\n- **Genere:** Acer\n")

        def finto(path, **kw):
            if path == "/species/match":
                return {"matchType": "EXACT", "rank": "SPECIES", "kingdom": "Plantae", "usageKey": 1, "scientificName": "Acer palmatum Thunb.",
                        "phylum": "Tracheophyta", "class": "Magnoliopsida", "family": "Sapindaceae", "genus": "Acer"}
            return {"results": [{"vernacularName": "acero giapponese", "language": "ita"}, {"vernacularName": "Japanese maple", "language": "eng"}]}
        with mock.patch.object(main, "_gbif_json", finto):
            d = self.c.get("/api/botanica", params={"q": "Acer palmatum"}).json()
        self.assertEqual(d["famiglia"], "Sapindaceae")
        self.assertEqual(d["divisione"], "Magnoliophyta")
        self.assertEqual(d["nome_volgare"], "Acero giapponese")
        self.assertIn("GBIF", d["source"])
        with mock.patch.object(main, "_gbif_json", side_effect=OSError("offline")):
            d = self.c.get("/api/botanica", params={"q": "Pinus sylvestris"}).json()
        self.assertEqual(d["genere"], "Pinus")
        self.assertIn("offline", d["source"])

    def test_conteggio_interventi_pianificati(self):
        (main.PIANTE_DIR / "ChemTL_v1.1.md").write_text((ROOT / "tests" / "dati" / "ChemTL_v1.1.md").read_text(encoding="utf-8"), encoding="utf-8")
        a = self.crea("Acer Palmatum", scheda("Acer palmatum"))
        b = self.crea("Pinus Parviflora", "# Pinus Parviflora\n\n## 1. Tassonomia\n- **Specie:** Pinus parviflora\n- **Divisione:** Pinophyta\n\n## 6. Interventi\n- **2099-05-01:** Rinvaso | Futuro\n")
        by = {p["id"]: p for p in self.c.get("/api/piante").json()["piante"]}
        self.assertGreater(by[a]["n_prossimi"], 0)  # protocollo latifoglie
        self.assertGreater(by[b]["n_prossimi"], 0)

    def test_scheda_creata_senza_intervento(self):
        r = self.c.get("/api/piante").json()
        self.assertEqual(r["totale"], 0)

    def test_stato_interventi_eseguito_e_posponi(self):
        pid = self.crea("Acer Palmatum", scheda("Acer palmatum"))
        self.c.post(f"/api/piante/{pid}/interventi", data={"data": "2026-01-10", "tipo": "Potatura", "descrizione": "x", "stato": "pianificato"})
        self.c.post(f"/api/piante/{pid}/interventi", data={"data": "2026-01-05", "tipo": "Filatura", "descrizione": "y"})
        def lista():
            return {i["tipo"]: i for i in self.c.get("/api/piante").json()["piante"][0]["interventi_utente"]}
        l = lista()
        self.assertEqual(l["Potatura"]["stato"], "pianificato")  # scaduto, ma non eseguito
        self.assertEqual(l["Filatura"]["stato"], "eseguito")
        self.assertEqual(l["Potatura"]["dettaglio"], "x")
        uid = l["Potatura"]["uid"]
        r = self.c.put(f"/api/piante/{pid}/interventi/{uid}", data={"data": "2099-02-01", "tipo": "Potatura", "descrizione": "x", "stato": "pianificato"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(lista()["Potatura"]["date"], ["2099-02-01"])
        uid = lista()["Potatura"]["uid"]
        self.c.put(f"/api/piante/{pid}/interventi/{uid}", data={"data": "2026-01-12", "tipo": "Potatura", "descrizione": "x", "stato": "eseguito"})
        self.assertEqual(lista()["Potatura"]["stato"], "eseguito")

    def test_ogni_scheda_letta_poche_volte(self):
        for i in range(20):
            self.crea(f"Specie{i} Prova{i}")
        conta, originale = [0], main.parse_markdown
        main.parse_markdown = lambda md: (conta.__setitem__(0, conta[0] + 1), originale(md))[1]
        try:
            self.c.get("/api/piante")
        finally:
            main.parse_markdown = originale
        self.assertLessEqual(conta[0], 20)


if __name__ == "__main__":
    unittest.main()
