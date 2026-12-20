"""Bonsai Kazari — sezione "Le mie piante".

Legge le schede .md da PIANTE_DIR (la cartella Drive sincronizzata sul NAS),
le espone via API e serve l'interfaccia web. Le foto stanno in FOTO_DIR,
archiviate per data di scatto (vedi gallery.py).
"""
from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request
import asyncio
import shutil
from datetime import datetime
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles

from .gallery import Gallery, IndiceIlleggibile
from .storage import backup, safe_write
from .parser import (
    append_user_intervento_md,
    delete_user_intervento_md,
    update_user_intervento_md,
    build_calendar_payload,
    build_standard_filename,
    ensure_auto_target_in_markdown,
    normalize_rilevazioni_section_items,
    resolve_size_target_preset,
    normalize_stile_section_items,
    parse_filename_metadata,
    sync_stile_in_markdown,
    update_header_md,
    update_section_md,
    extract_plant_matrice_operations,
    GRUPPI,
    assegna_protocollo,
    conserva_voci,
    profilo_nutrizionale,
    titolo_sezione_coltivazione,
    crescita_indisturbata,
    gruppo_botanico,
    _find_value,
    is_protocollo_per_gruppo,
    parse_protocollo_gruppi,
    parse_markdown,
    slugify,
)

PIANTE_DIR = Path(os.environ.get("PIANTE_DIR", "/data/piante"))
FOTO_DIR = Path(os.environ.get("FOTO_DIR", "/data/foto"))
PLANTS_FOTO_DIR = Path(os.environ.get("PLANTS_FOTO_DIR", str(FOTO_DIR / "plants")))
STYLES_FOTO_DIR = Path(os.environ.get("STYLES_FOTO_DIR", str(FOTO_DIR / "styles")))
STATIC_DIR = Path(__file__).parent / "static"
MAX_MD = 1_000_000
MAX_FOTO = 30_000_000
MAX_FOTO_PER_RICHIESTA = 40

PIANTE_DIR.mkdir(parents=True, exist_ok=True)
app = FastAPI(title="Bonsai Kazari", version="2.26.0")
SCRITTURE = asyncio.Lock()


@app.middleware("http")
async def una_modifica_alla_volta(request, call_next):
    """Due salvataggi insieme non devono sovrascriversi a vicenda."""
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return await call_next(request)
    async with SCRITTURE:
        return await call_next(request)


@app.exception_handler(IndiceIlleggibile)
def indice_illeggibile(_, exc):
    return JSONResponse({"detail": str(exc)}, status_code=503)


def _walk_md(base: Path, ricorsivo: bool = True):
    """File .md sotto base, senza entrare nelle cartelle delle foto, di backup o nascoste."""
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if ricorsivo and not d.startswith(".")
                   and d.lower() not in ("gallery", "_cestino", "old", "0ld")]
        for name in files:
            if name.endswith(".md") and not name.startswith("."):
                yield Path(root) / name


# --------------------------------------------------------------------------
# Accesso ai file
# --------------------------------------------------------------------------
def _is_ignored_path(path: Path) -> bool:
    """Esclude la cartella 0ld/old e i file ausiliari non-pianta."""
    parts_low = {part.lower() for part in path.parts}
    if "0ld" in parts_low or "old" in parts_low:
        return True
    low = path.name.lower()
    if any(
        k in low
        for k in (
            "prontuario",
            "fertirrigazione",
            "chemtl",
            "matrice",
            "shohin kazari",
            "main_v1",
            "collezione e protocollo",
        )
    ):
        return True
    return False


def _plants_scan_dirs() -> list[Path]:
    """Restituisce le cartelle in cui cercare le schede .md delle piante (priorità a 'Plants')."""
    candidates = [
        PIANTE_DIR / "Plants",
        PIANTE_DIR,
        PIANTE_DIR.parent / "Plants",
        Path("/data/Plants"),
        Path("/data/piante"),
        Path("/data"),
    ]
    dirs: list[Path] = []
    seen: set[Path] = set()
    for c in candidates:
        if not c or not c.exists() or not c.is_dir():
            continue
        if any(part.lower() in ("0ld", "old") for part in c.parts):
            continue
        res = c.resolve()
        if res not in seen:
            seen.add(res)
            dirs.append(c)
    return dirs


def _files() -> dict[str, Path]:
    """id -> percorso. L'id deriva dal nome file, mai usato direttamente come path."""
    out: dict[str, Path] = {}
    seen_files: set[Path] = set()
    for scan_dir in _plants_scan_dirs():
        # Evita di scansionare /data intero se sono già presenti sottocartelle dedicate
        for p in sorted(_walk_md(scan_dir, ricorsivo=scan_dir != Path("/data"))):
            if not p.is_file() or _is_ignored_path(p):
                continue
            res = p.resolve()
            if res in seen_files:
                continue
            seen_files.add(res)
            base = slugify(p.stem)
            pid, i = base, 2
            while pid in out:
                pid, i = f"{base}-{i}", i + 1
            out[pid] = p
    return out


def _resolve_plants_foto_dir() -> Path:
    return PLANTS_FOTO_DIR if PLANTS_FOTO_DIR.is_dir() else FOTO_DIR


# Parole che non identificano una pianta: da sole non bastano ad abbinare una cartella
_GENERICHE = {"shohin", "mame", "kifu", "komono", "chuhin", "omono", "keshitsubo", "katade", "mochi",
              "bonsai", "conifera", "latifoglia", "chokkan", "moyogi", "shakan", "kengai", "han",
              "fukinagashi", "bunjingi", "hokidachi", "sokan", "kabudachi", "yose", "ishisuki"}


def _parole(text: str) -> set[str]:
    return {t for t in re.split(r"[^a-z0-9]+", text.lower()) if len(t) >= 3 and not t.isdigit()}


class _PhotoGalleryBridge:
    """Collega ogni pianta a una cartella foto e ricorda il collegamento in _collegamenti.json."""

    def __init__(self, plants_provider):
        self._plants_provider = plants_provider
        self._inner: Gallery | None = None
        self._visto = None

    def _gallery(self) -> Gallery:
        d = _resolve_plants_foto_dir()
        if self._inner is None or self._inner.root != d:
            self._inner, self._visto = Gallery(d), None
        return self._inner

    def _file(self) -> Path:
        return self._gallery().root / "_collegamenti.json"

    def _links(self) -> dict[str, str] | None:
        """None se il file esiste ma è illeggibile: in quel caso non va sovrascritto."""
        f = self._file()
        if not f.is_file():
            return {}
        try:
            raw = json.loads(f.read_text(encoding="utf-8"))
            return raw if isinstance(raw, dict) else None
        except (OSError, ValueError):
            return None

    def _folders(self) -> set[str]:
        return {c.name for c in self._gallery().root.iterdir()
                if c.is_dir() and not c.name.startswith((".", "_")) and c.name not in ("styles", "style", "plants")}

    def link(self, pid: str, folder: str) -> None:
        links = self._links()
        if links is not None and links.get(pid) != folder:
            links[pid] = folder
            safe_write(self._file(), json.dumps(links, ensure_ascii=False, indent=1))

    def unlink(self, pid: str) -> None:
        links = self._links()
        if links and links.pop(pid, None) is not None:
            safe_write(self._file(), json.dumps(links, ensure_ascii=False, indent=1))

    def _match(self) -> None:
        """Abbina le cartelle con nome diverso dall'id, solo se non ci sono dubbi."""
        plants, folders, links = self._plants_provider(), self._folders(), self._links()
        if links is None:
            return
        chiave = (frozenset(plants), frozenset(folders), frozenset(links.items()))
        if chiave == self._visto:
            return
        self._visto = chiave
        occupate = {links[p] for p in plants if links.get(p) in folders} | (folders & set(plants))
        senza = [p for p in plants if p not in folders and links.get(p) not in folders]
        if not senza or not folders - occupate:
            return
        parole_piante = {}
        for pid in senza:
            path = plants[pid]
            d = parse_markdown(path.read_text(encoding="utf-8", errors="replace"))
            parole_piante[pid] = _parole(" ".join(str(x or "") for x in (
                pid, path.stem, d.get("titolo"), d.get("sottotitolo"), d.get("specie"))))
        proposte: dict[str, list[str]] = {}
        for cartella in folders - occupate:
            richieste = _parole(cartella) - _GENERICHE
            if not richieste:
                continue
            candidate = [p for p in senza if richieste <= parole_piante[p]]
            if len(candidate) == 1:
                proposte.setdefault(candidate[0], []).append(cartella)
        for pid, cartelle in proposte.items():
            if len(cartelle) == 1:
                self.link(pid, cartelle[0])

    def resolve_pid(self, pid: str) -> str:
        root = self._gallery().root
        folder = (self._links() or {}).get(pid)
        if folder and (root / folder).is_dir():
            return folder
        if (root / pid).is_dir():
            return pid
        self._match()
        return (self._links() or {}).get(pid, pid)

    def trash(self, pid: str) -> None:
        """Sposta le foto di una pianta eliminata in _cestino/, senza cancellarle."""
        folder = self.resolve_pid(pid)
        root = self._gallery().root
        altri = [p for p in self._plants_provider() if p != pid and self.resolve_pid(p) == folder]
        if (root / folder).is_dir() and not altri:
            dest = root / "_cestino"
            dest.mkdir(exist_ok=True)
            shutil.move(str(root / folder), str(dest / f"{folder}_{datetime.now():%Y%m%d-%H%M%S}"))
        self.unlink(pid)

    def profile_id(self, pid: str):
        return self._gallery().profile_id(self.resolve_pid(pid))

    def count(self, pid: str) -> int:
        return self._gallery().count(self.resolve_pid(pid))

    def list(self, pid: str):
        return self._gallery().list(self.resolve_pid(pid))

    def add(self, pid: str, data: bytes, filename: str, ms: int | None):
        return self._gallery().add(self.resolve_pid(pid), data, filename, ms)

    def path(self, pid: str, fid: str, w: str = "orig"):
        return self._gallery().path(self.resolve_pid(pid), fid, w)

    def set_profile(self, pid: str, fid: str) -> bool:
        return self._gallery().set_profile(self.resolve_pid(pid), fid)

    def set_date(self, pid: str, fid: str, data: str) -> bool:
        return self._gallery().set_date(self.resolve_pid(pid), fid, data)

    def delete(self, pid: str, fid: str) -> bool:
        return self._gallery().delete(self.resolve_pid(pid), fid)


gal = _PhotoGalleryBridge(_files)


def _load(pid: str, path: Path) -> dict:
    md = path.read_text(encoding="utf-8", errors="replace")
    data = parse_markdown(md)
    fmeta = parse_filename_metadata(path.name)
    if fmeta.get("taglia") and (not data.get("categoria") or not resolve_size_target_preset(data.get("categoria"))):
        data["categoria"] = fmeta["taglia"]
    if not data.get("stile") and fmeta.get("stile"):
        data["stile"] = fmeta["stile"]

    normalize_rilevazioni_section_items(data.get("sezioni") or [], data.get("categoria"))

    profilo = gal.profile_id(pid)
    data.update(
        id=pid, file=path.name, anno_target=fmeta.get("anno"), markdown=md,
        foto=bool(profilo), foto_v=profilo, foto_n=gal.count(pid),
    )
    return data


def _get(pid: str) -> str:
    if pid not in _files():
        raise HTTPException(404, "Pianta non trovata")
    return pid

@app.delete("/api/piante/{pid}")
def elimina_pianta(pid: str):
    _get(pid)
    files_map = _files()
    path = files_map[pid]
    try:
        gal.trash(pid)
        backup(path)
        path.unlink()
    except FileNotFoundError:
        raise HTTPException(404, "File pianta non trovato")

    # Rimuovi l'id da eventuali collezioni Kazari
    try:
        store = _read_kazari_store()
        changed = False
        for kz in store.get("kazari") or []:
            pids = kz.get("piante_ids") or []
            if pid in pids:
                kz["piante_ids"] = [x for x in pids if x != pid]
                changed = True
        if changed:
            _write_kazari_store(store)
    except Exception:
        pass

    return {"ok": True, "deleted_id": pid}



def _natural(name: str):
    return [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", name.lower())]


def _find_aux_md(*patterns: str, latest: bool = False) -> tuple[str | None, str | None]:
    """Primo file che corrisponde; con latest=True, la versione più recente (es. ChemTL_v1.2 prima di v1.1)."""
    trovati: list[Path] = []
    search_dirs = [PIANTE_DIR, PIANTE_DIR.parent, Path("/data")]
    seen: set[Path] = set()
    for base_dir in search_dirs:
        if not base_dir or not base_dir.exists():
            continue
        res_dir = base_dir.resolve()
        if res_dir in seen:
            continue
        seen.add(res_dir)
        for p in sorted(_walk_md(base_dir)):
            if not p.is_file():
                continue
            if any(part.lower() in ("0ld", "old") for part in p.parts):
                continue
            low = p.name.lower()
            if any(pat in low for pat in patterns):
                if not latest:
                    return p.read_text(encoding="utf-8", errors="replace"), p.name
                trovati.append(p)
    if trovati:
        best = max(trovati, key=lambda x: _natural(x.name))
        return best.read_text(encoding="utf-8", errors="replace"), best.name
    return None, None


# --------------------------------------------------------------------------
# API piante
# --------------------------------------------------------------------------


# --------------------------------------------------------------------------
# Gestione Kazari (Collezioni multiple per obiettivi)
# --------------------------------------------------------------------------
KAZARI_FILE = PIANTE_DIR / "_kazari_collezioni.json"


def _default_kazari_store() -> dict:
    """Inizializza lo store con il Kazari predefinito 'Shohin Kazari'."""
    all_pids = list(_files().keys())
    return {
        "active_id": "shohin-kazari",
        "kazari": [
            {
                "id": "shohin-kazari",
                "nome": "Shohin Kazari",
                "obiettivo": "Esposizione e coltivazione esemplari Shohin",
                "piante_ids": all_pids,
            }
        ],
    }


def _read_kazari_store() -> dict:
    valid_pids = set(_files().keys())
    if not KAZARI_FILE.exists():
        store = _default_kazari_store()
        _write_kazari_store(store)
        return store
    try:
        raw = json.loads(KAZARI_FILE.read_text(encoding="utf-8"))
        if not isinstance(raw, dict) or not isinstance(raw.get("kazari"), list):
            raise ValueError("Formato kazari non valido")
    except Exception:
        raise HTTPException(503, f"{KAZARI_FILE.name} è illeggibile: non lo modifico. Ripristinalo da .backup o da Drive.")

    cleaned_list: list[dict] = []
    seen_ids: set[str] = set()
    for item in raw.get("kazari", []):
        if not isinstance(item, dict):
            continue
        nome = str(item.get("nome") or "").strip() or "Kazari"
        kid = slugify(str(item.get("id") or nome)) or "kazari"
        base_kid, idx = kid, 2
        while kid in seen_ids:
            kid, idx = f"{base_kid}-{idx}", idx + 1
        seen_ids.add(kid)
        raw_pids = item.get("piante_ids") or []
        pids = []
        seen_p = set()
        slug_lookup = {slugify(v): v for v in valid_pids}
        for pid in raw_pids:
            sp = str(pid).strip()
            resolved = sp if sp in valid_pids else slug_lookup.get(slugify(sp))
            if resolved and resolved not in seen_p:
                seen_p.add(resolved)
                pids.append(resolved)
        cleaned_list.append(
            {
                "id": kid,
                "nome": nome,
                "obiettivo": str(item.get("obiettivo") or "").strip(),
                "piante_ids": pids,
            }
        )

    if not cleaned_list:
        store = _default_kazari_store()
        _write_kazari_store(store)
        return store

    active_id = str(raw.get("active_id") or "")
    if active_id not in {k["id"] for k in cleaned_list}:
        active_id = cleaned_list[0]["id"]

    return {"active_id": active_id, "kazari": cleaned_list}


def _write_kazari_store(store: dict) -> None:
    try:
        KAZARI_FILE.parent.mkdir(parents=True, exist_ok=True)
        safe_write(KAZARI_FILE, json.dumps(store, ensure_ascii=False, indent=2))
    except OSError as exc:
        raise HTTPException(500, f"Impossibile salvare i Kazari: {exc}")



SUBSTRATI_FILE = PIANTE_DIR / ".substrati.json"


def _default_substrati_store() -> dict:
    return {
        "presets": [
            {
                "id": "miscela-conifere-drenante",
                "nome": "Miscela Conifere Drenante",
                "note": "Alta ossigenazione radicale per pini, ginepri e larici.",
                "componenti": [
                    {"name": "Pomice", "pct": 45},
                    {"name": "Akadama", "pct": 30},
                    {"name": "Lapillo vulcanico", "pct": 15},
                    {"name": "Zeolite", "pct": 10},
                ],
            },
            {
                "id": "miscela-caducifoglie-equilibrata",
                "nome": "Miscela Caducifoglie Equilibrata",
                "note": "Buona ritenzione idrica e struttura stabile per aceri, carpini e olmi.",
                "componenti": [
                    {"name": "Akadama", "pct": 55},
                    {"name": "Pomice", "pct": 30},
                    {"name": "Zeolite", "pct": 15},
                ],
            },
        ]
    }


def _clean_substrate_components(raw_list) -> list[dict]:
    cleaned: list[dict] = []
    if not isinstance(raw_list, list):
        return cleaned
    for item in raw_list:
        if not isinstance(item, dict):
            continue
        nm = str(item.get("name") or item.get("nome") or "").strip()
        try:
            pct = float(item.get("pct") if item.get("pct") is not None else item.get("percentuale", 0))
        except (ValueError, TypeError):
            pct = 0.0
        if nm and pct > 0:
            pct_clean = int(pct) if pct.is_integer() else round(pct, 1)
            cleaned.append({"name": nm, "pct": pct_clean})
    return cleaned


def _read_substrati_store() -> dict:
    if not SUBSTRATI_FILE.exists():
        store = _default_substrati_store()
        _write_substrati_store(store)
        return store
    try:
        raw = json.loads(SUBSTRATI_FILE.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        raise HTTPException(503, f"{SUBSTRATI_FILE.name} è illeggibile: non lo modifico. Ripristinalo da .backup o da Drive.")
    items_in = raw.get("presets") if isinstance(raw, dict) else None
    if not isinstance(items_in, list):
        store = _default_substrati_store()
        _write_substrati_store(store)
        return store
    cleaned_list: list[dict] = []
    seen_ids: set[str] = set()
    for item in items_in:
        if not isinstance(item, dict):
            continue
        nome = str(item.get("nome") or "").strip()
        if not nome:
            continue
        sid = slugify(str(item.get("id") or nome)) or "miscela"
        if sid in seen_ids:
            continue
        seen_ids.add(sid)
        comps = _clean_substrate_components(item.get("componenti"))
        if not comps:
            continue
        cleaned_list.append(
            {
                "id": sid,
                "nome": nome,
                "note": str(item.get("note") or "").strip(),
                "componenti": comps,
            }
        )
    return {"presets": cleaned_list}


def _write_substrati_store(store: dict) -> None:
    try:
        SUBSTRATI_FILE.parent.mkdir(parents=True, exist_ok=True)
        safe_write(SUBSTRATI_FILE, json.dumps(store, ensure_ascii=False, indent=2))
    except OSError as exc:
        raise HTTPException(500, f"Impossibile salvare i preset di substrato: {exc}")


def _build_substrato_section_md(nome: str, note: str, componenti: list[dict]) -> str:
    lines = [f"- **Miscela:** {nome}"]
    if note:
        lines.append(f"- **Note Miscela:** {note}")
    lines.append("- **Composizione:**")
    for c in componenti:
        lines.append(f"  - **{c['name']}:** {c['pct']}%")
    return "\n".join(lines)


def _apply_substrate_to_plant_file(path: Path, preset: dict) -> None:
    safe_write(path, _substrate_in_text(path.read_text(encoding="utf-8", errors="replace"), preset))


def _substrate_in_text(old_md: str, preset: dict) -> str:
    parsed = parse_markdown(old_md)
    sec_title = "Substrato"
    for s in parsed.get("sezioni") or []:
        tl = (s.get("title") or "").lower()
        if "substrato" in tl or "composizione miscela" in tl:
            sec_title = s["title"]
            break
    new_body = _build_substrato_section_md(
        preset["nome"],
        preset.get("note") or "",
        preset["componenti"],
    )
    return update_section_md(old_md, sec_title, new_body)


@app.get("/api/substrati")
def get_substrati():
    return _read_substrati_store()


@app.post("/api/substrati", status_code=201)
def create_substrato(payload: dict):
    nome = str((payload or {}).get("nome") or "").strip()
    if not nome:
        raise HTTPException(400, "Il nome del substrato è obbligatorio")
    note = str((payload or {}).get("note") or "").strip()
    comps = _clean_substrate_components((payload or {}).get("componenti"))
    if not comps:
        raise HTTPException(400, "Inserisci almeno un componente con percentuale > 0")

    store = _read_substrati_store()
    existing_ids = {p["id"] for p in store["presets"]}
    base_id = slugify(nome) or "miscela"
    sid, idx = base_id, 2
    while sid in existing_ids:
        sid, idx = f"{base_id}-{idx}", idx + 1

    new_preset = {
        "id": sid,
        "nome": nome,
        "note": note,
        "componenti": comps,
    }
    store["presets"].append(new_preset)
    _write_substrati_store(store)

    piante_ids_in = (payload or {}).get("piante_ids") or []
    assigned_ids: list[str] = []
    if isinstance(piante_ids_in, list) and piante_ids_in:
        files_map = _files()
        for raw_pid in piante_ids_in:
            pid = str(raw_pid).strip()
            if pid in files_map:
                _apply_substrate_to_plant_file(files_map[pid], new_preset)
                assigned_ids.append(pid)

    return {
        "ok": True,
        "preset": new_preset,
        "presets": store["presets"],
        "assigned_count": len(assigned_ids),
        "assigned_ids": assigned_ids,
    }


@app.put("/api/substrati/{sid}")
def update_substrato(sid: str, payload: dict):
    store = _read_substrati_store()
    target = next((x for x in store["presets"] if x["id"] == sid), None)
    if not target:
        raise HTTPException(404, "Preset di substrato non trovato")

    if "nome" in (payload or {}):
        nuovo_nome = str(payload.get("nome") or "").strip()
        if not nuovo_nome:
            raise HTTPException(400, "Il nome del substrato non può essere vuoto")
        target["nome"] = nuovo_nome
    if "note" in (payload or {}):
        target["note"] = str(payload.get("note") or "").strip()
    if "componenti" in (payload or {}):
        comps = _clean_substrate_components(payload.get("componenti"))
        if not comps:
            raise HTTPException(400, "Inserisci almeno un componente valido")
        target["componenti"] = comps

    _write_substrati_store(store)
    return {"ok": True, "preset": target, "presets": store["presets"]}


@app.delete("/api/substrati/{sid}")
def delete_substrato(sid: str):
    store = _read_substrati_store()
    before = len(store["presets"])
    store["presets"] = [x for x in store["presets"] if x["id"] != sid]
    if len(store["presets"]) == before:
        raise HTTPException(404, "Preset di substrato non trovato")
    _write_substrati_store(store)
    return {"ok": True, "presets": store["presets"]}


@app.post("/api/substrati/{sid}/assign")
def assign_substrato_batch(sid: str, payload: dict):
    store = _read_substrati_store()
    target = next((x for x in store["presets"] if x["id"] == sid), None)
    if not target:
        raise HTTPException(404, "Preset di substrato non trovato")
    raw_ids = (payload or {}).get("piante_ids") or []
    if not isinstance(raw_ids, list) or not raw_ids:
        raise HTTPException(400, "Seleziona almeno una pianta")

    files_map = _files()
    assigned_ids: list[str] = []
    for raw_pid in raw_ids:
        pid = str(raw_pid).strip()
        if pid in files_map:
            _apply_substrate_to_plant_file(files_map[pid], target)
            assigned_ids.append(pid)

    if not assigned_ids:
        raise HTTPException(404, "Nessuna scheda valida trovata")
    return {
        "ok": True,
        "preset": target,
        "assigned_count": len(assigned_ids),
        "assigned_ids": assigned_ids,
    }



VASI_PRESET_FILE = PIANTE_DIR / ".vasi_preset.json"


def _default_vasi_store() -> dict:
    return {
        "presets": [
            {
                "id": "certr-treviso-ovale-16x6",
                "nome": "Certré Treviso Ovale 16×6 cm",
                "tipologia": "Vaso da Coltivazione",
                "materiale": "Grès",
                "forma": "Ovale",
                "larghezza": "16 cm",
                "altezza": "6 cm",
                "profondita": "12 cm",
                "vaso_kazari": "Modello Certré Treviso — Ovale (16 cm, H 6 cm)",
                "note": "Profilo elegante per Shohin e pre-bonsai in transizione.",
            },
        ]
    }


def _cm(val) -> float | None:
    m = re.search(r"(-?\d+(?:[.,]\d+)?)\s*(mm|cm)?", str(val or ""))
    if not m:
        return None
    n = float(m.group(1).replace(",", "."))
    return n / 10 if (m.group(2) or "").lower() == "mm" else n


def capacita_litri(larghezza, altezza, profondita, forma="", tipologia="") -> float | None:
    """Volume utile stimato in litri (stesso calcolo dell'interfaccia)."""
    l, a, p = _cm(larghezza), _cm(altezza), _cm(profondita)
    if not l or not a or not p or min(l, a, p) <= 0:
        return None
    t = f"{forma} {tipologia}".lower()
    f = 0.72
    if "meshpot" in t or "coltivazione" in t:
        f = 0.88
    elif any(k in t for k in ("oval", "rotond", "tond", "circol")):
        f = 0.62
    elif any(k in t for k in ("quadrat", "rettangol")):
        f = 0.74
    return l * a * p * f / 1000


def capacita_testo(litri: float | None) -> str:
    if not litri:
        return ""
    if litri >= 1:
        return f"{round(litri, 2):g}".replace(".", ",") + " L"
    return f"{max(10, round(litri * 1000 / 5) * 5)} mL"


# Densità apparente indicativa (g/mL, materiale asciutto) per stimare il peso della miscela
DENSITA = {"akadama": 0.85, "kanuma": 0.8, "pomice": 0.6, "lapillo": 1.0, "kiryu": 0.75, "zeolite": 0.9,
           "ghiaia": 1.4, "sabbia": 1.5, "perlite": 0.1, "torba": 0.25, "humus": 0.5, "corteccia": 0.25, "cocco": 0.2}


def _clean_vaso_preset(raw: dict, fallback_id: str = "") -> dict | None:
    if not isinstance(raw, dict):
        return None
    nome = str(raw.get("nome") or raw.get("vaso_kazari") or "").strip()
    tipologia = str(raw.get("tipologia") or "").strip()
    materiale = str(raw.get("materiale") or "").strip()
    forma = str(raw.get("forma") or "").strip()
    larghezza = str(raw.get("larghezza") or "").strip()
    altezza = str(raw.get("altezza") or "").strip()
    profondita = str(raw.get("profondita") or "").strip()
    capacita = str(raw.get("capacita") or "").strip() or capacita_testo(
        capacita_litri(larghezza, altezza, profondita, forma, tipologia))
    vaso_kazari = str(raw.get("vaso_kazari") or nome).strip()
    note = str(raw.get("note") or "").strip()
    if not nome and not vaso_kazari and not tipologia:
        return None
    if not nome:
        nome = vaso_kazari or tipologia
    if not vaso_kazari:
        vaso_kazari = nome
    sid = slugify(str(raw.get("id") or fallback_id or nome)) or "vaso-preset"
    return {
        "id": sid,
        "nome": nome,
        "tipologia": tipologia,
        "materiale": materiale,
        "forma": forma,
        "larghezza": larghezza,
        "altezza": altezza,
        "profondita": profondita,
        "capacita": capacita,
        "vaso_kazari": vaso_kazari,
        "note": note,
    }


def _read_vasi_store() -> dict:
    if not VASI_PRESET_FILE.exists():
        _write_vasi_store(_default_vasi_store())
    try:
        raw = json.loads(VASI_PRESET_FILE.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        raise HTTPException(503, f"{VASI_PRESET_FILE.name} è illeggibile: non lo modifico. Ripristinalo da .backup o da Drive.")
    items_in = raw.get("presets") if isinstance(raw, dict) else None
    if not isinstance(items_in, list):
        store = _default_vasi_store()
        _write_vasi_store(store)
        return store
    cleaned: list[dict] = []
    seen_ids: set[str] = set()
    for item in items_in:
        obj = _clean_vaso_preset(item)
        if not obj or obj["id"] in seen_ids:
            continue
        seen_ids.add(obj["id"])
        cleaned.append(obj)
    if raw.get("seed", 0) < 2:  # inserisce i Meshpot una sola volta; se li elimini non tornano
        for nome, d in (("Meshpot quadrato 19×19×9 cm", ("19 cm", "9 cm", "19 cm")),
                        ("Meshpot quadrato 11×11×11 cm", ("11 cm", "11 cm", "11 cm"))):
            if any((c["tipologia"], c["larghezza"], c["altezza"], c["profondita"]) == ("Meshpot", *d) for c in cleaned):
                continue
            obj = _clean_vaso_preset({"nome": nome, "tipologia": "Meshpot", "materiale": "Plastica", "forma": "Quadrato",
                                      "larghezza": d[0], "altezza": d[1], "profondita": d[2]})
            if obj["id"] in seen_ids:
                continue
            seen_ids.add(obj["id"])
            cleaned.append(obj)
        store = {"presets": cleaned, "seed": 2}
        _write_vasi_store(store)
        return store
    return {"presets": cleaned, "seed": raw.get("seed", 2)}


def _write_vasi_store(store: dict) -> None:
    try:
        VASI_PRESET_FILE.parent.mkdir(parents=True, exist_ok=True)
        safe_write(VASI_PRESET_FILE, json.dumps(store, ensure_ascii=False, indent=2))
    except OSError as exc:
        raise HTTPException(500, f"Impossibile salvare i preset vaso: {exc}")


def _format_dims_str(larghezza: str, altezza: str, profondita: str) -> str:
    l_s = (larghezza or "").strip()
    a_s = (altezza or "").strip()
    p_s = (profondita or "").strip()
    if l_s or a_s or p_s:
        return f"{l_s or '—'} × {a_s or '—'} × {p_s or '—'}"
    return ""


def _build_coltivazione_vaso_md(modalita: str, data: dict, storico_vasi: list[dict] | None = None) -> str:
    lines = [f"- **Modalità Coltivazione:** {modalita or 'In Vaso'}"]
    if (data.get("tipologia") or "").strip():
        lines.append(f"- **Tipologia:** {data['tipologia'].strip()}")
    if (data.get("materiale") or "").strip():
        lines.append(f"- **Materiale:** {data['materiale'].strip()}")
    if (data.get("forma") or "").strip():
        lines.append(f"- **Forma:** {data['forma'].strip()}")
    dims = _format_dims_str(data.get("larghezza") or "", data.get("altezza") or "", data.get("profondita") or "")
    if dims:
        lines.append(f"- **Dimensioni:** {dims}")
    if (data.get("larghezza") or "").strip():
        lines.append(f"- **Larghezza:** {data['larghezza'].strip()}")
    if (data.get("altezza") or "").strip():
        lines.append(f"- **Altezza:** {data['altezza'].strip()}")
    if (data.get("profondita") or "").strip():
        lines.append(f"- **Profondità:** {data['profondita'].strip()}")
    cap = (data.get("capacita") or "").strip() or capacita_testo(capacita_litri(
        data.get("larghezza"), data.get("altezza"), data.get("profondita"), data.get("forma"), data.get("tipologia")))
    if cap:
        lines.append(f"- **Capacità:** {cap}")
    if (data.get("vaso_kazari") or "").strip():
        lines.append(f"- **Vaso da Kazari:** {data['vaso_kazari'].strip()}")
    if (data.get("note") or "").strip():
        lines.append(f"- **Note:** {data['note'].strip()}")
    vasi_list = storico_vasi if storico_vasi is not None else []
    if vasi_list:
        lines.append("- **Storico Vasi / Contenitori:**")
        for v in vasi_list:
            dt = (v.get("data") or "").strip() or "—"
            vs = (v.get("vaso") or "Contenitore").strip()
            nt = (v.get("note") or "").strip()
            lines.append(f"  - **{dt}:** {vs}{f' ({nt})' if nt else ''}")
    return "\n".join(lines)


@app.get("/api/vasi-preset")
def get_vasi_preset():
    return _read_vasi_store()


@app.post("/api/vasi-preset", status_code=201)
def create_vasi_preset(payload: dict):
    body = payload or {}
    obj = _clean_vaso_preset(body)
    if not obj:
        raise HTTPException(400, "Specifica almeno un nome o una tipologia per il tipo di vaso")
    store = _read_vasi_store()
    existing_ids = {x["id"] for x in store["presets"]}
    base_id = obj["id"] or "vaso-preset"
    sid, idx = base_id, 2
    while sid in existing_ids:
        sid, idx = f"{base_id}-{idx}", idx + 1
    obj["id"] = sid
    store["presets"].append(obj)
    _write_vasi_store(store)
    return {"ok": True, "preset": obj, "presets": store["presets"]}


@app.put("/api/vasi-preset/{vid}")
def update_vasi_preset(vid: str, payload: dict):
    store = _read_vasi_store()
    target = next((x for x in store["presets"] if x["id"] == vid), None)
    if not target:
        raise HTTPException(404, "Preset vaso non trovato")
    body = payload or {}
    if "nome" in body:
        nuovo_nome = str(body.get("nome") or "").strip()
        if not nuovo_nome:
            raise HTTPException(400, "Il nome del preset vaso non può essere vuoto")
        target["nome"] = nuovo_nome
    for fld in ("tipologia", "materiale", "forma", "larghezza", "altezza", "profondita", "capacita", "vaso_kazari", "note"):
        if fld in body:
            target[fld] = str(body.get(fld) or "").strip()
    if not target.get("vaso_kazari"):
        target["vaso_kazari"] = target["nome"]
    if not str(body.get("capacita") or "").strip():
        target["capacita"] = capacita_testo(capacita_litri(
            target.get("larghezza"), target.get("altezza"), target.get("profondita"),
            target.get("forma"), target.get("tipologia")))
    _write_vasi_store(store)
    return {"ok": True, "preset": target, "presets": store["presets"]}


@app.delete("/api/vasi-preset/{vid}")
def delete_vasi_preset(vid: str):
    store = _read_vasi_store()
    before = len(store["presets"])
    store["presets"] = [x for x in store["presets"] if x["id"] != vid]
    if len(store["presets"]) == before:
        raise HTTPException(404, "Preset vaso non trovato")
    _write_vasi_store(store)
    return {"ok": True, "presets": store["presets"]}


def _apply_vaso_preset_to_plant_file(path: Path, preset: dict) -> None:
    safe_write(path, _vaso_in_text(path.read_text(encoding="utf-8", errors="replace"), preset))


def _corpo_sezione(raw: str, titolo: str) -> str:
    righe = raw.replace("\r\n", "\n").split("\n")
    inizio = None
    for i, riga in enumerate(righe):
        m = re.match(r"^##\s+(.+?)\s*$", riga)
        if m and not riga.startswith("###"):
            if inizio is not None:
                return "\n".join(righe[inizio:i])
            if re.sub(r"^\d+\s*[.)]\s*", "", m.group(1)).strip() == titolo:
                inizio = i + 1
    return "\n".join(righe[inizio:]) if inizio is not None else ""


def _vaso_in_text(raw: str, preset: dict) -> str:
    """Scrive il vaso nella sezione Coltivazione della scheda (o in Bonsai & Hardware), conservando le altre voci."""
    titolo = titolo_sezione_coltivazione(parse_markdown(raw)["sezioni"])
    sec_match = None
    if titolo:
        sec_body = _corpo_sezione(raw, titolo)
        sec_match = True

    new_body = _build_coltivazione_vaso_md("In Vaso", preset, [])
    if sec_match:
        if re.search(r"(?im)^\s*[-*]\s*\*\*Contenitore Attuale:\*\*", sec_body):
            new_body += f"\n- **Contenitore Attuale:** {preset['nome']}"
        updated = update_section_md(raw, titolo, conserva_voci(raw, titolo, new_body))
    else:
        updated = raw.rstrip() + "\n\n## Coltivazione\n" + new_body + "\n"
    return updated


@app.post("/api/vasi-preset/{vid}/assign")
def assign_vaso_preset_batch(vid: str, payload: dict):
    store = _read_vasi_store()
    target = next((x for x in store["presets"] if x["id"] == vid), None)
    if not target:
        raise HTTPException(404, "Preset vaso non trovato")
    raw_ids = (payload or {}).get("piante_ids") or []
    if not isinstance(raw_ids, list) or not raw_ids:
        raise HTTPException(400, "Seleziona almeno una pianta")

    files_map = _files()
    assigned_ids: list[str] = []
    for raw_pid in raw_ids:
        pid = str(raw_pid).strip()
        if pid in files_map:
            _apply_vaso_preset_to_plant_file(files_map[pid], target)
            assigned_ids.append(pid)

    if not assigned_ids:
        raise HTTPException(404, "Nessuna scheda valida trovata")
    return {
        "ok": True,
        "preset": target,
        "assigned_count": len(assigned_ids),
        "assigned_ids": assigned_ids,
    }


@app.get("/api/kazari")
def get_kazari():
    return _read_kazari_store()


@app.post("/api/kazari")
def create_kazari(payload: dict):
    nome = str((payload or {}).get("nome") or "").strip()
    if not nome:
        raise HTTPException(400, "Il nome del Kazari è obbligatorio")
    obiettivo = str((payload or {}).get("obiettivo") or "").strip()
    piante_ids_in = (payload or {}).get("piante_ids") or []
    valid_pids = set(_files().keys())

    store = _read_kazari_store()
    existing_ids = {k["id"] for k in store["kazari"]}
    base_id = slugify(nome) or "kazari"
    kid, i = base_id, 2
    while kid in existing_ids:
        kid, i = f"{base_id}-{i}", i + 1

    clean_pids = [p for p in dict.fromkeys(str(x).strip() for x in piante_ids_in) if p in valid_pids]
    new_item = {
        "id": kid,
        "nome": nome,
        "obiettivo": obiettivo,
        "piante_ids": clean_pids,
    }
    store["kazari"].append(new_item)
    store["active_id"] = kid
    _write_kazari_store(store)
    return store


@app.put("/api/kazari/{kid}")
def update_kazari(kid: str, payload: dict):
    store = _read_kazari_store()
    target = next((k for k in store["kazari"] if k["id"] == kid), None)
    if not target:
        raise HTTPException(404, "Kazari non trovato")

    if "nome" in (payload or {}):
        nuovo_nome = str(payload.get("nome") or "").strip()
        if not nuovo_nome:
            raise HTTPException(400, "Il nome del Kazari non può essere vuoto")
        target["nome"] = nuovo_nome

    if "obiettivo" in (payload or {}):
        target["obiettivo"] = str(payload.get("obiettivo") or "").strip()

    if "piante_ids" in (payload or {}) and isinstance(payload.get("piante_ids"), list):
        valid_pids = set(_files().keys())
        target["piante_ids"] = [
            p for p in dict.fromkeys(str(x).strip() for x in payload["piante_ids"]) if p in valid_pids
        ]

    if payload and payload.get("set_active"):
        store["active_id"] = kid

    _write_kazari_store(store)
    return store


@app.delete("/api/kazari/{kid}")
def delete_kazari(kid: str):
    store = _read_kazari_store()
    if len(store["kazari"]) <= 1:
        raise HTTPException(400, "Deve rimanere almeno un Kazari attivo")
    before = len(store["kazari"])
    store["kazari"] = [k for k in store["kazari"] if k["id"] != kid]
    if len(store["kazari"]) == before:
        raise HTTPException(404, "Kazari non trovato")
    if store.get("active_id") == kid:
        store["active_id"] = store["kazari"][0]["id"]
    _write_kazari_store(store)
    return store




# --------------------------------------------------------------------------
# Ricerca Tassonomica / Botanica automatica per Procedura Guidata
# --------------------------------------------------------------------------
BOTANICAL_PROFILES: list[dict[str, str]] = [
    {
        "match": "chaenomeles",
        "specie": "Chaenomeles speciosa (Sweet) Nakai",
        "nome_volgare": "Cotogno da fiore / Fior di pesco giapponese / Boke",
        "divisione": "Magnoliophyta (Latifoglia decidua da fiore)",
        "famiglia": "Rosaceae",
        "genere": "Chaenomeles",
        "categoria": "Latifoglia da fiore",
    },
    {
        "match": "pseudolarix",
        "specie": "Pseudolarix amabilis (J. Nelson) Rehder",
        "nome_volgare": "Larice dorato / Golden Larch / Jin-song",
        "divisione": "Pinophyta (Conifera caducifoglia)",
        "famiglia": "Pinaceae",
        "genere": "Pseudolarix",
        "categoria": "Conifera caducifoglia",
    },
    {
        "match": "acer palmatum",
        "specie": "Acer palmatum Thunb.",
        "nome_volgare": "Acero palmato giapponese / Iroha-momiji",
        "divisione": "Magnoliophyta (Latifoglia decidua)",
        "famiglia": "Sapindaceae",
        "genere": "Acer",
        "categoria": "Latifoglia",
    },
    {
        "match": "acer buergerianum",
        "specie": "Acer buergerianum Miq.",
        "nome_volgare": "Acero tridente / Kaede",
        "divisione": "Magnoliophyta (Latifoglia decidua)",
        "famiglia": "Sapindaceae",
        "genere": "Acer",
        "categoria": "Latifoglia",
    },
    {
        "match": "pinus parviflora",
        "specie": "Pinus parviflora Siebold & Zucc.",
        "nome_volgare": "Pino bianco giapponese / Goyomatsu",
        "divisione": "Pinophyta (Conifera sempreverde a 5 aghi)",
        "famiglia": "Pinaceae",
        "genere": "Pinus",
        "categoria": "Conifera",
    },
    {
        "match": "pinus thunbergii",
        "specie": "Pinus thunbergii Parl.",
        "nome_volgare": "Pino nero giapponese / Kuromatsu",
        "divisione": "Pinophyta (Conifera sempreverde)",
        "famiglia": "Pinaceae",
        "genere": "Pinus",
        "categoria": "Conifera",
    },
    {
        "match": "pinus sylvestris",
        "specie": "Pinus sylvestris L.",
        "nome_volgare": "Pino silvestre",
        "divisione": "Pinophyta (Conifera sempreverde)",
        "famiglia": "Pinaceae",
        "genere": "Pinus",
        "categoria": "Conifera",
    },
    {
        "match": "juniperus chinensis",
        "specie": "Juniperus chinensis L.",
        "nome_volgare": "Ginepro cinese / Shimpaku",
        "divisione": "Pinophyta (Conifera sempreverde squamiforme)",
        "famiglia": "Cupressaceae",
        "genere": "Juniperus",
        "categoria": "Conifera",
    },
    {
        "match": "cryptomeria",
        "specie": "Cryptomeria japonica (L.f.) D.Don",
        "nome_volgare": "Crittomeria / Cedro giapponese / Sugi",
        "divisione": "Pinophyta (Conifera sempreverde)",
        "famiglia": "Cupressaceae",
        "genere": "Cryptomeria",
        "categoria": "Conifera",
    },
    {
        "match": "larix decidua",
        "specie": "Larix decidua Mill.",
        "nome_volgare": "Larice europeo",
        "divisione": "Pinophyta (Conifera caducifoglia)",
        "famiglia": "Pinaceae",
        "genere": "Larix",
        "categoria": "Conifera caducifoglia",
    },
    {
        "match": "cotoneaster",
        "specie": "Cotoneaster microphyllus Wall. ex Lindl.",
        "nome_volgare": "Cotognastro",
        "divisione": "Magnoliophyta (Latifoglia sempreverde / semi-sempreverde)",
        "famiglia": "Rosaceae",
        "genere": "Cotoneaster",
        "categoria": "Latifoglia / Acidofila",
    },
    {
        "match": "rhododendron",
        "specie": "Rhododendron indicum (L.) Sweet",
        "nome_volgare": "Azalea Satsuki",
        "divisione": "Magnoliophyta (Latifoglia acidofila da fiore)",
        "famiglia": "Ericaceae",
        "genere": "Rhododendron",
        "categoria": "Acidofila da fiore",
    },
    {
        "match": "zelkova",
        "specie": "Zelkova serrata (Thunb.) Makino",
        "nome_volgare": "Olmo giapponese / Keyaki",
        "divisione": "Magnoliophyta (Latifoglia decidua)",
        "famiglia": "Ulmaceae",
        "genere": "Zelkova",
        "categoria": "Latifoglia",
    },
    {
        "match": "carpinus",
        "specie": "Carpinus betulus L.",
        "nome_volgare": "Carpino bianco",
        "divisione": "Magnoliophyta (Latifoglia decidua)",
        "famiglia": "Betulaceae",
        "genere": "Carpinus",
        "categoria": "Latifoglia",
    },
    {
        "match": "ficus",
        "specie": "Ficus microcarpa L.f.",
        "nome_volgare": "Ficus / Banyan cinese / Gajumaru",
        "divisione": "Magnoliophyta (Latifoglia sempreverde tropicale)",
        "famiglia": "Moraceae",
        "genere": "Ficus",
        "categoria": "Latifoglia sempreverde",
    },
    {
        "match": "ginkgo",
        "specie": "Ginkgo biloba L.",
        "nome_volgare": "Ginkgo / Albero di capelvenere / Icho",
        "divisione": "Ginkgophyta (Gimnosperma caducifoglia)",
        "famiglia": "Ginkgoaceae",
        "genere": "Ginkgo",
        "categoria": "Gimnosperma decidua",
    },
    {
        "match": "punica",
        "specie": "Punica granatum L.",
        "nome_volgare": "Melograno / Zakuro",
        "divisione": "Magnoliophyta (Latifoglia decidua da fiore/frutto)",
        "famiglia": "Lythraceae",
        "genere": "Punica",
        "categoria": "Latifoglia da fiore/frutto",
    },
    {
        "match": "prunus",
        "specie": "Prunus incisa Thunb.",
        "nome_volgare": "Ciliegio Fuji / Mame-zakura",
        "divisione": "Magnoliophyta (Latifoglia decidua da fiore)",
        "famiglia": "Rosaceae",
        "genere": "Prunus",
        "categoria": "Latifoglia da fiore",
    },
    {
        "match": "malus",
        "specie": "Malus halliana Koehne",
        "nome_volgare": "Melo da fiore / Kaido",
        "divisione": "Magnoliophyta (Latifoglia decidua da fiore/frutto)",
        "famiglia": "Rosaceae",
        "genere": "Malus",
        "categoria": "Latifoglia da fiore/frutto",
    },
    {
        "match": "olea",
        "specie": "Olea europaea L.",
        "nome_volgare": "Olivo / Olivastro",
        "divisione": "Magnoliophyta (Latifoglia sempreverde mediterranea)",
        "famiglia": "Oleaceae",
        "genere": "Olea",
        "categoria": "Latifoglia sempreverde",
    },
    {
        "match": "quercus",
        "specie": "Quercus robur L.",
        "nome_volgare": "Farnia / Quercia",
        "divisione": "Magnoliophyta (Latifoglia decidua)",
        "famiglia": "Fagaceae",
        "genere": "Quercus",
        "categoria": "Latifoglia",
    },
]


GBIF_API = "https://api.gbif.org/v1"
GBIF_BACKBONE = "d7dddbf4-2cf0-4f39-9b2a-bb099caae36c"
_CLASSI_DIVISIONE = {
    "pinopsida": ("Pinophyta", "Conifera"),
    "ginkgoopsida": ("Ginkgophyta", "Latifoglia"),
    "cycadopsida": ("Cycadophyta", "Cicadacea"),
    "gnetopsida": ("Gnetophyta", ""),
    "magnoliopsida": ("Magnoliophyta", "Latifoglia"),
    "liliopsida": ("Magnoliophyta", "Monocotiledone"),
}


def _gbif_json(path: str, **params) -> dict | list | None:
    url = f"{GBIF_API}{path}" + ("?" + urllib.parse.urlencode(params) if params else "")
    req = urllib.request.Request(url, headers={"User-Agent": "BonsaiKazari/2.23", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=6) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _gbif_nomi_volgari(key) -> str:
    """Nomi comuni italiani (in mancanza, inglesi) dal GBIF; massimo tre, senza doppioni."""
    try:
        dati = _gbif_json(f"/species/{key}/vernacularNames", limit=200)
    except Exception:
        return ""
    risultati = (dati or {}).get("results") if isinstance(dati, dict) else dati
    per_lingua: dict[str, list[str]] = {"it": [], "en": []}
    visti: set[str] = set()
    for r in risultati or []:
        nome = str(r.get("vernacularName") or "").strip()
        lingua = str(r.get("language") or "").lower()[:3]
        lk = "it" if lingua in ("ita", "it") else "en" if lingua in ("eng", "en") else None
        if not nome or not lk or nome.lower() in visti:
            continue
        visti.add(nome.lower())
        per_lingua[lk].append(nome[:1].upper() + nome[1:])
    scelti = per_lingua["it"][:3] or per_lingua["en"][:2]
    return " / ".join(scelti)


def _gbif_record(d: dict, fonte: str) -> dict:
    classe = str(d.get("class") or "").strip()
    phylum = str(d.get("phylum") or "").strip()
    divisione, categoria = _CLASSI_DIVISIONE.get(classe.lower(), (phylum, ""))
    genere = str(d.get("genus") or "").strip()
    if genere.lower() in GENERI_ACIDOFILE_LOOKUP:
        categoria = "Latifoglia acidofila"
    return {
        "found": True,
        "source": fonte,
        "specie": str(d.get("scientificName") or d.get("canonicalName") or "").strip(),
        "nome_volgare": "",
        "divisione": divisione,
        "famiglia": str(d.get("family") or "").strip(),
        "genere": genere,
        "categoria": categoria,
    }


def _lookup_gbif_species(query: str) -> dict | None:
    """Database online gratuito GBIF (Backbone Taxonomy): nome scientifico o comune -> tassonomia + nomi volgari."""
    q = query.strip()
    try:
        rec = None
        key = None
        m = _gbif_json("/species/match", name=q)
        if isinstance(m, dict) and m.get("matchType") in ("EXACT", "FUZZY", "VARIANT") and m.get("rank") in (
            "SPECIES", "SUBSPECIES", "VARIETY", "FORM", "CULTIVAR", "GENUS", "HYBRID"
        ) and m.get("kingdom") == "Plantae":
            rec, key = _gbif_record(m, "GBIF – Global Biodiversity Information Facility"), m.get("usageKey")
        else:  # nome comune (es. "acero giapponese"): ricerca testuale
            r = _gbif_json("/species/search", q=q, rank="SPECIES", datasetKey=GBIF_BACKBONE, status="ACCEPTED", limit=5)
            hit = next((x for x in (r or {}).get("results", []) if x.get("kingdom") == "Plantae"), None)
            if hit:
                rec, key = _gbif_record(hit, "GBIF – Global Biodiversity Information Facility"), hit.get("key")
        if not rec or not rec["specie"]:
            return None
        if key:
            rec["nome_volgare"] = _gbif_nomi_volgari(key)
        return rec
    except Exception:
        return None


GENERI_ACIDOFILE_LOOKUP = {"rhododendron", "azalea", "camellia", "enkianthus", "stewartia", "vaccinium", "pieris", "kalmia", "gardenia"}


def _profilo_atlante(raw: str) -> dict | None:
    """Atlante interno (riserva offline): corrispondenza esatta, poi sui token, poi sul solo genere."""
    low = raw.lower()
    tokens = [t for t in re.split(r"[^a-z0-9]+", low) if len(t) >= 3]
    trovato = None
    for prof in BOTANICAL_PROFILES:
        m_key = prof["match"].lower()
        if m_key == low or m_key in low or low in m_key:
            trovato = prof
            break
    if not trovato and len(tokens) >= 2:
        for prof in BOTANICAL_PROFILES:
            p_tokens = re.findall(r"[a-z0-9]+", prof["match"].lower())
            if all(t in p_tokens for t in tokens[:2]):
                trovato = prof
                break
    if not trovato:
        trovato = next((p for p in BOTANICAL_PROFILES if tokens and tokens[0] == p["match"].split()[0].lower()), None)
    if not trovato:
        return None
    return {"found": True, "source": "Atlante interno Bonsai Kazari (offline)",
            **{k: trovato[k] for k in ("specie", "nome_volgare", "divisione", "famiglia", "genere", "categoria")}}


@app.get("/api/botanica")
def cerca_botanica(q: str = ""):
    raw = (q or "").strip()
    if not raw:
        raise HTTPException(400, "Inserisci il nome scientifico o comune da cercare")
    # 1. Database online GBIF; 2. atlante interno se offline o non trovato
    hit = _lookup_gbif_species(raw)
    if hit:
        if not hit["nome_volgare"]:
            atl = _profilo_atlante(raw)
            if atl and atl["genere"].lower() == hit["genere"].lower():
                hit["nome_volgare"] = atl["nome_volgare"]
        return hit
    atl = _profilo_atlante(raw)
    if atl:
        return atl
    parts = [p for p in re.split(r"\s+", raw) if p]
    return {
        "found": False,
        "source": "Deduzione nomenclatura (nessuna fonte raggiungibile o nessun risultato)",
        "specie": raw,
        "nome_volgare": "",
        "divisione": "",
        "famiglia": "",
        "genere": parts[0].capitalize() if parts else "",
        "categoria": "",
    }


def _prossimi_per_pianta(records: list[dict]) -> dict[str, int]:
    """Interventi in programma (da oggi in poi) per ogni pianta: date future scritte nella scheda
    più le concimazioni del protocollo ChemTL che riguardano la pianta (esclusi i turni da saltare)."""
    oggi = datetime.now().date()
    conteggio = {r["id"]: 0 for r in records}
    for r in records:
        for it in r.get("interventi_utente") or []:
            if it.get("stato") == "pianificato":
                conteggio[r["id"]] += 1
                continue
            for iso in it.get("date") or []:
                try:
                    d = datetime.fromisoformat(iso).date()
                except ValueError:
                    continue
                if d > oggi:
                    conteggio[r["id"]] += 1
    md, _ = _find_aux_md("chemtl", "prontuario", "fertirrigazione", latest=True)
    if md and is_protocollo_per_gruppo(md):
        for e in assegna_protocollo(parse_protocollo_gruppi(md), records):
            try:
                d = datetime.fromisoformat(e["data"]).date()
            except ValueError:
                continue
            if d >= oggi:
                for p in e["piante"]:
                    if not p.get("salta") and p["id"] in conteggio:
                        conteggio[p["id"]] += 1
    return conteggio


@app.get("/api/piante")
def elenco():
    records = [_load(pid, path) for pid, path in _files().items()]
    prossimi = _prossimi_per_pianta(records)
    piante = []
    for d in records:
        item = {
            k: d[k]
            for k in (
                "id", "file", "foto", "foto_v", "foto_n", "titolo", "sottotitolo",
                "specie", "categoria", "stile", "prossimo_intervento", "interventi_utente", "valido",
            )
        }
        item["n_prossimi"] = prossimi.get(d["id"], 0)
        piante.append(item)
    return {"totale": len(piante), "piante": piante}


@app.get("/api/calendario")
def calendario():
    records = [_load(pid, path) for pid, path in _files().items()]
    prontuario_md, prontuario_name = _find_aux_md("chemtl", "prontuario", "fertirrigazione", latest=True)
    matrice_md, matrice_name = _find_aux_md("main_v1", "matrice", "shohin kazari", "collezione e protocollo")
    aux_found = [n for n in (prontuario_name, matrice_name) if n]
    return build_calendar_payload(
        records,
        prontuario_md=prontuario_md,
        matrice_md=matrice_md,
        aux_found=aux_found,
    )


def _protocollo_pianta(plant: dict, all_records: list[dict]) -> dict | None:
    """Gruppo botanico della pianta e prossimi interventi del protocollo ChemTL."""
    md, nome = _find_aux_md("chemtl", "prontuario", "fertirrigazione", latest=True)
    gruppo, motivo = gruppo_botanico(plant)
    out = {"gruppo": gruppo, "gruppo_label": GRUPPI[gruppo], "motivo": motivo, "file": nome,
           "crescita_indisturbata": crescita_indisturbata(plant), "prossimi": []}
    if md and is_protocollo_per_gruppo(md):
        oggi = datetime.now().date().isoformat()
        tutti = [e for e in assegna_protocollo(parse_protocollo_gruppi(md), all_records) if e["gruppo"] == gruppo]
        miei = [e | {"salta": bool(next((p for p in e["piante"] if p["id"] == plant["id"]), {}).get("salta"))} for e in tutti]
        out["grafico"] = profilo_nutrizionale(miei, md)
        eventi = [e for e in tutti if e["data"] >= oggi]
        for e in eventi[:4]:
            mia = next((p for p in e["piante"] if p["id"] == plant["id"]), {})
            out["prossimi"].append({k: e[k] for k in ("data", "titolo", "dettaglio")} | {"salta": bool(mia.get("salta"))})
    return out


@app.get("/api/piante/{pid}")
def dettaglio(pid: str):
    _get(pid)
    files_map = _files()
    all_records = [_load(i, p) for i, p in files_map.items()]
    plant = next(r for r in all_records if r["id"] == pid)
    matrice_md, _ = _find_aux_md("main_v1", "matrice", "shohin kazari", "collezione e protocollo")
    plant["protocollo"] = _protocollo_pianta(plant, all_records)
    plant["operazioni_matrice"] = extract_plant_matrice_operations(
        plant,
        matrice_md=matrice_md,
        all_piante=all_records,
    )
    normalize_stile_section_items(
        plant.get("sezioni") or [],
        plant.get("stile"),
        plant.get("categoria"),
        operazioni_matrice=plant.get("operazioni_matrice"),
        interventi_utente=plant.get("interventi_utente"),
    )
    return plant


@app.get("/api/piante/{pid}/md", response_class=PlainTextResponse)
def scarica_md(pid: str):
    _get(pid)
    path = _files()[pid]
    return PlainTextResponse(
        path.read_text(encoding="utf-8", errors="replace"),
        headers={"Content-Disposition": f'attachment; filename="{path.name}"'},
    )


@app.put("/api/piante/{pid}/sezione")
async def aggiorna_sezione(pid: str, payload: dict):
    _get(pid)
    sec_title = str(payload.get("sezione_titolo") or "Rilevazioni & Target Dimensionale").strip()
    body_md = str(payload.get("markdown_sezione") or "")
    if len(body_md) > MAX_MD:
        raise HTTPException(413, "Contenuto sezione troppo grande")
    path = _files()[pid]
    old_md = path.read_text(encoding="utf-8", errors="replace")

    has_header_update = payload.get("titolo") is not None and bool(str(payload.get("titolo")).strip())
    new_titolo = str(payload.get("titolo")).strip() if has_header_update else ""
    new_stile_titolo = ""
    new_fascia_titolo = ""
    if has_header_update:
        existing_parsed = parse_markdown(old_md)
        existing_sub = str(existing_parsed.get("sottotitolo") or "").strip()
        if "stile_titolo" in payload or "fascia_titolo" in payload:
            new_stile_titolo = str(payload.get("stile_titolo") or "").strip()
            new_fascia_titolo = str(payload.get("fascia_titolo") or "").strip()
        elif existing_sub:
            sub_parts = [part.strip() for part in existing_sub.split("/") if part.strip()]
            new_stile_titolo = sub_parts[0] if len(sub_parts) >= 1 else ""
            new_fascia_titolo = sub_parts[1] if len(sub_parts) >= 2 else ""
        old_md = update_header_md(old_md, new_titolo, new_stile_titolo, new_fascia_titolo)

    fmeta = parse_filename_metadata(path.name)
    body_md = conserva_voci(old_md, sec_title, body_md)
    updated_md = update_section_md(old_md, sec_title, body_md)
    parsed_after = parse_markdown(updated_md)
    eff_cat = parsed_after.get("categoria") or fmeta.get("taglia")
    eff_style = parsed_after.get("stile") or fmeta.get("stile")
    low = sec_title.lower()
    ricalcola = any(k in low for k in ("rilevazion", "target", "dimension", "tassonom", "botanich"))
    if ricalcola:
        updated_md = ensure_auto_target_in_markdown(updated_md, eff_cat)
    if low.strip() == "stile" or (ricalcola and any(
        (s.get("title") or "").strip().lower() == "stile" for s in parsed_after.get("sezioni") or []
    )):
        updated_md = sync_stile_in_markdown(updated_md, eff_style if sec_title.strip().lower() != "stile" else None, eff_cat)

    if has_header_update:
        updated_md = update_header_md(updated_md, new_titolo, new_stile_titolo, new_fascia_titolo)

    safe_write(path, updated_md)
    return {"ok": True}


def _pianificato(stato: str, data_iso: str) -> bool:
    """'pianificato' / 'eseguito' esplicito; se vuoto: pianificato solo se la data è futura."""
    s = (stato or "").strip().lower()
    if s in ("pianificato", "da_fare"):
        return True
    if s == "eseguito":
        return False
    return data_iso > datetime.now().date().isoformat()


@app.post("/api/piante/{pid}/interventi", status_code=201)
def aggiungi_intervento(
    pid: str,
    data: str = Form(...),
    tipo: str = Form(...),
    descrizione: str = Form(""),
    stato: str = Form(""),
):
    _get(pid)
    data_str = data.strip()
    if not re.fullmatch(r"20\d{2}-\d{2}-\d{2}", data_str):
        raise HTTPException(400, "Data non valida: usa il formato AAAA-MM-GG")
    tipo_str = tipo.strip()
    if not tipo_str:
        raise HTTPException(400, "Seleziona il tipo di intervento")
    path = _files()[pid]
    old_md = path.read_text(encoding="utf-8", errors="replace")
    updated_md = append_user_intervento_md(old_md, data_str, tipo_str, descrizione, _pianificato(stato, data_str))
    safe_write(path, updated_md)
    return {"ok": True}


@app.put("/api/piante/{pid}/interventi/{uid}")
def modifica_intervento(
    pid: str,
    uid: str,
    data: str = Form(...),
    tipo: str = Form(...),
    descrizione: str = Form(""),
    stato: str = Form(""),
):
    _get(pid)
    data_str = data.strip()
    if not re.fullmatch(r"20\d{2}-\d{2}-\d{2}", data_str):
        raise HTTPException(400, "Data non valida: usa il formato AAAA-MM-GG")
    tipo_str = tipo.strip()
    if not tipo_str:
        raise HTTPException(400, "Seleziona il tipo di intervento")
    path = _files()[pid]
    old_md = path.read_text(encoding="utf-8", errors="replace")
    updated_md, ok = update_user_intervento_md(old_md, uid.strip(), data_str, tipo_str, descrizione, _pianificato(stato, data_str))
    if not ok:
        raise HTTPException(404, "Intervento non trovato nella scheda Markdown")
    safe_write(path, updated_md)
    return {"ok": True}


@app.delete("/api/piante/{pid}/interventi/{uid}")
def elimina_intervento(pid: str, uid: str):
    _get(pid)
    path = _files()[pid]
    old_md = path.read_text(encoding="utf-8", errors="replace")
    updated_md, ok = delete_user_intervento_md(old_md, uid.strip())
    if not ok:
        raise HTTPException(404, "Intervento non trovato nella scheda Markdown")
    safe_write(path, updated_md)
    return {"ok": True}


# --------------------------------------------------------------------------
# API foto / galleria
# --------------------------------------------------------------------------
def _client_times(raw: str | None, n: int) -> list[int | None]:
    try:
        vals = json.loads(raw) if raw else []
        vals = [int(v) if isinstance(v, (int, float)) else None for v in vals]
    except (ValueError, TypeError):
        vals = []
    return (vals + [None] * n)[:n]


async def _importa(pid: str, uploads: list[UploadFile], modificati: str | None) -> dict:
    uploads = [u for u in uploads if u and u.filename]
    if len(uploads) > MAX_FOTO_PER_RICHIESTA:
        raise HTTPException(413, f"Troppe foto in una volta (max {MAX_FOTO_PER_RICHIESTA})")
    times = _client_times(modificati, len(uploads))
    res = {"aggiunte": 0, "duplicate": 0, "errori": []}
    for up, ms in zip(uploads, times):
        data = await up.read()
        if len(data) > MAX_FOTO:
            res["errori"].append(f"{up.filename}: troppo grande (max 30 MB)")
            continue
        try:
            _, new = gal.add(pid, data, up.filename or "", ms)
        except ValueError as exc:
            res["errori"].append(f"{up.filename}: {exc}")
            continue
        res["aggiunte" if new else "duplicate"] += 1
    return res


@app.get("/api/piante/{pid}/galleria")
def galleria(pid: str):
    _get(pid)
    return gal.list(pid)


@app.post("/api/piante/{pid}/galleria")
async def galleria_aggiungi(
    pid: str,
    foto: list[UploadFile] = File(default=[]),
    modificati: str | None = Form(None),
):
    _get(pid)
    res = await _importa(pid, foto, modificati)
    if not (res["aggiunte"] or res["duplicate"]):
        raise HTTPException(400, "; ".join(res["errori"]) or "Nessuna foto ricevuta")
    return res


@app.get("/api/piante/{pid}/galleria/{fid}")
def galleria_foto(pid: str, fid: str, w: str = "orig"):
    _get(pid)
    p = gal.path(pid, fid, w)
    if not p:
        raise HTTPException(404, "Foto non trovata")
    return FileResponse(p, headers={"Cache-Control": "public, max-age=86400"})


@app.put("/api/piante/{pid}/galleria/{fid}/profilo")
def galleria_profilo(pid: str, fid: str):
    _get(pid)
    if not gal.set_profile(pid, fid):
        raise HTTPException(404, "Foto non trovata")
    return {"ok": True}


@app.put("/api/piante/{pid}/galleria/{fid}/data")
def galleria_data(pid: str, fid: str, data: str = Form(...)):
    _get(pid)
    try:
        ok = gal.set_date(pid, fid, data)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if not ok:
        raise HTTPException(404, "Foto non trovata")
    return {"ok": True}


@app.delete("/api/piante/{pid}/galleria/{fid}")
def galleria_elimina(pid: str, fid: str):
    _get(pid)
    if not gal.delete(pid, fid):
        raise HTTPException(404, "Foto non trovata")
    return {"ok": True}


@app.get("/api/piante/{pid}/foto")
def foto_profilo(pid: str, w: str = "large"):
    """Foto profilo della pianta (quella scelta, altrimenti la più recente)."""
    _get(pid)
    fid = gal.profile_id(pid)
    p = gal.path(pid, fid, w) if fid else None
    if not p:
        raise HTTPException(404, "Nessuna foto")
    return FileResponse(p, headers={"Cache-Control": "public, max-age=3600"})


@app.post("/api/piante/{pid}/foto")
async def foto_singola(pid: str, foto: UploadFile = File(...), modificati: str | None = Form(None)):
    """Compatibilità: aggiunge una foto alla galleria."""
    _get(pid)
    res = await _importa(pid, [foto], modificati)
    if not (res["aggiunte"] or res["duplicate"]):
        raise HTTPException(400, "; ".join(res["errori"]))
    return res


# --------------------------------------------------------------------------
# Aggiunta pianta
# --------------------------------------------------------------------------
def _con_gruppo_botanico(md: str, parsed: dict) -> str:
    """In fase di creazione assegna il protocollo nutrizionale: scrive 'Gruppo Botanico' in Tassonomia se manca."""
    sezioni = parsed.get("sezioni") or []
    if _find_value(sezioni, "gruppo botanico"):
        return md
    tass = next((s["title"] for s in sezioni
                 if any(k in (s.get("title") or "").lower() for k in ("tassonom", "botanich"))), None)
    if not tass:
        return md
    gruppo, _ = gruppo_botanico(parsed)
    righe = md.replace("\r\n", "\n").split("\n")
    inizio = None
    for i, riga in enumerate(righe):
        if re.match(r"^##\s+", riga) and not riga.startswith("###"):
            if inizio is not None:
                fine = i
                break
            if re.sub(r"^\d+\s*[.)]\s*", "", riga[2:].strip()) == tass:
                inizio = i
    else:
        fine = len(righe)
        if inizio is None:
            return md
    while fine > inizio + 1 and not righe[fine - 1].strip():
        fine -= 1
    righe.insert(fine, f"- **Gruppo Botanico:** {GRUPPI[gruppo]}")
    return "\n".join(righe)


@app.post("/api/piante", status_code=201)
async def aggiungi(
    file: UploadFile | None = File(None),
    testo: str | None = Form(None),
    nome_file: str | None = Form(None),
    foto: list[UploadFile] = File(default=[]),
    modificati: str | None = Form(None),
    sovrascrivi: bool = Form(False),
    kazari_id: str | None = Form(None),
    substrato_id: str | None = Form(None),
    vaso_id: str | None = Form(None),
):
    """Aggiunge una pianta da un file .md caricato oppure da testo incollato."""
    if file is not None and file.filename:
        raw = await file.read()
        if len(raw) > MAX_MD:
            raise HTTPException(413, "File troppo grande")
        md = raw.decode("utf-8", errors="replace")
        stem = Path(file.filename).stem
    elif testo and testo.strip():
        md = testo
        stem = ""
    else:
        raise HTTPException(400, "Carica un file .md oppure incolla il testo")

    parsed = parse_markdown(md)
    if not parsed["valido"]:
        raise HTTPException(
            422,
            "Markdown non valido: serve un titolo '# ...' e almeno una sezione '## ...'",
        )
    md = _con_gruppo_botanico(md, parsed)

    if nome_file and nome_file.strip():
        stem = nome_file.strip()
    elif not stem:
        stem = build_standard_filename(parsed)
    stem = re.sub(r"\.md$", "", stem, flags=re.I)
    for ch in ("\\", "/", ":", "*", "?", '"', "<", ">", "|", "'"):
        stem = stem.replace(ch, "_")
    stem = stem.replace("\u2019", "_")
    stem = re.sub(r"[\x00-\x1f\s-]+", "_", stem)
    stem = re.sub(r"_+", "_", stem).strip("_ .")[:120] or "pianta"
    plants_dir = PIANTE_DIR / "Plants"
    save_dir = plants_dir if plants_dir.exists() and plants_dir.is_dir() else PIANTE_DIR
    target = save_dir / f"{stem}.md"
    if target.resolve().parent != save_dir.resolve():
        raise HTTPException(400, "Nome file non valido")
    if target.exists() and not sovrascrivi:
        raise HTTPException(409, f"Esiste già una scheda '{target.name}'")

    # preset scelti nella procedura guidata: verificati prima di scrivere la scheda
    preset_sub = preset_vaso = None
    if (substrato_id or "").strip():
        preset_sub = next((x for x in _read_substrati_store()["presets"] if x["id"] == substrato_id.strip()), None)
        if not preset_sub:
            raise HTTPException(404, "Preset di substrato non trovato")
    if (vaso_id or "").strip():
        preset_vaso = next((x for x in _read_vasi_store()["presets"] if x["id"] == vaso_id.strip()), None)
        if not preset_vaso:
            raise HTTPException(404, "Preset di vaso non trovato")

    safe_write(target, md)
    if preset_sub:
        _apply_substrate_to_plant_file(target, preset_sub)
    if preset_vaso:
        _apply_vaso_preset_to_plant_file(target, preset_vaso)
    pid = next(i for i, p in _files().items() if p == target)
    gal.link(pid, pid)
    res = await _importa(pid, foto, modificati) if foto else None

    assigned_kazari_id = None
    kz_clean = (kazari_id or "").strip()
    if kz_clean and kz_clean != "__none__":
        try:
            kstore = _read_kazari_store()
            target_kz = next((k for k in kstore["kazari"] if k["id"] == kz_clean), None)
            if target_kz is not None:
                if pid not in target_kz["piante_ids"]:
                    target_kz["piante_ids"].append(pid)
                kstore["active_id"] = kz_clean
                _write_kazari_store(kstore)
                assigned_kazari_id = kz_clean
        except Exception:
            pass

    return {"ok": True, "id": pid, "file": target.name, "foto": res, "kazari_id": assigned_kazari_id}


@app.get("/api/modello", response_class=PlainTextResponse)
def modello():
    return PlainTextResponse(
        (Path(__file__).parent / "modello.md").read_text(encoding="utf-8"),
        headers={"Content-Disposition": 'attachment; filename="modello-pianta.md"'},
    )


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.get("/api/style-image/{style_id}")
def get_style_image(style_id: str):
    safe_id = re.sub(r"[^a-z0-9_-]", "", style_id.lower())
    if not safe_id:
        raise HTTPException(status_code=400, detail="ID stile non valido")
    aliases = {safe_id, safe_id.replace("_", "-"), safe_id.replace("-", "_")}
    if safe_id == "bunjingi":
        aliases.update({"bujinji", "bunjinji", "letterato"})
    elif safe_id == "moyogi":
        aliases.update({"mojogi", "eretto_informale"})
    elif safe_id == "ishisuki":
        aliases.update({"ishizuki"})
    elif safe_id == "han_kengai":
        aliases.update({"hankengai", "semicascata"})
    elif safe_id == "yose_ue":
        aliases.update({"yoseue", "bosco"})

    candidates_dirs = [
        STYLES_FOTO_DIR,
        FOTO_DIR / "styles",
        FOTO_DIR / "style",
        FOTO_DIR,
        PIANTE_DIR.parent / "foto" / "styles",
        PIANTE_DIR.parent / "style_assets",
        PIANTE_DIR / "_style_assets",
        Path(__file__).parent / "static" / "style_assets",
    ]
    exts = (".png", ".jpg", ".jpeg", ".webp")
    seen_dirs: set[Path] = set()
    for d in candidates_dirs:
        if d in seen_dirs:
            continue
        seen_dirs.add(d)
        if not d.is_dir():
            continue
        for stem in aliases:
            for ext in exts:
                fp = d / f"{stem}{ext}"
                if fp.is_file():
                    return FileResponse(fp)
        try:
            for entry in d.iterdir():
                if entry.is_file() and entry.suffix.lower() in exts:
                    low_raw = entry.stem.lower()
                    low_stem = re.sub(r"[^a-z0-9]+", "_", low_raw).strip("_")
                    if (
                        low_stem in aliases
                        or low_raw in aliases
                        or any(a in low_stem for a in aliases if len(a) >= 5)
                    ):
                        return FileResponse(entry)
        except Exception:
            pass
    raise HTTPException(status_code=404, detail="Immagine stile non presente")


@app.post("/api/operazioni/rinvaso")
def rinvaso_multiplo(payload: dict):
    """Rinvaso su più piante: intervento + substrato + vaso, ogni scheda scritta una sola volta."""
    p = payload or {}
    data_str = str(p.get("data") or "").strip()
    if not re.fullmatch(r"20\d{2}-\d{2}-\d{2}", data_str):
        raise HTTPException(400, "Data non valida: usa il formato AAAA-MM-GG")
    ids = p.get("pianta_ids")
    if not isinstance(ids, list) or not ids:
        raise HTTPException(400, "Seleziona almeno una pianta")
    sub_p = vaso_p = None
    if p.get("substrato_id"):
        sub_p = next((x for x in _read_substrati_store()["presets"] if x["id"] == p["substrato_id"]), None)
        if not sub_p:
            raise HTTPException(404, "Ricetta di substrato non trovata")
    if p.get("vaso_id"):
        vaso_p = next((x for x in _read_vasi_store()["presets"] if x["id"] == p["vaso_id"]), None)
        if not vaso_p:
            raise HTTPException(404, "Preset vaso non trovato")
    parti = ["Rinvaso"]
    if vaso_p:
        parti.append(f"vaso: {vaso_p['nome']}")
    if sub_p:
        parti.append(f"substrato: {sub_p['nome']}")
    note = str(p.get("note") or "").strip()
    descr = " · ".join(parti[1:]) + (f" — {note}" if note and len(parti) > 1 else note)
    files_map = _files()
    fatti: list[str] = []
    for raw in ids:
        pid = str(raw).strip()
        path = files_map.get(pid)
        if not path:
            continue
        md = path.read_text(encoding="utf-8", errors="replace")
        if sub_p:
            md = _substrate_in_text(md, sub_p)
        if vaso_p:
            md = _vaso_in_text(md, vaso_p)
        md = append_user_intervento_md(md, data_str, "Rinvaso (Uekae)", descr)
        safe_write(path, md)
        fatti.append(pid)
    if not fatti:
        raise HTTPException(404, "Nessuna scheda valida trovata tra quelle selezionate")
    return {"ok": True, "updated_count": len(fatti), "updated_ids": fatti}


@app.post("/api/interventi/batch")
def aggiungi_intervento_batch(
    data: str = Form(...),
    tipo: str = Form(...),
    descrizione: str = Form(""),
    pianta_ids: str = Form(...),
    stato: str = Form(""),
):
    data_str = data.strip()
    if not re.fullmatch(r"20\d{2}-\d{2}-\d{2}", data_str):
        raise HTTPException(400, "Data non valida: usa il formato AAAA-MM-GG")
    tipo_str = tipo.strip()
    if not tipo_str:
        raise HTTPException(400, "Seleziona il tipo di intervento")
    try:
        raw_ids = json.loads(pianta_ids)
    except Exception:
        raw_ids = [x.strip() for x in pianta_ids.split(",") if x.strip()]
    if not isinstance(raw_ids, list) or not raw_ids:
        raise HTTPException(400, "Seleziona almeno una pianta")

    files_map = _files()
    updated_ids: list[str] = []
    for raw_pid in raw_ids:
        pid = str(raw_pid).strip()
        if pid not in files_map:
            continue
        path = files_map[pid]
        old_md = path.read_text(encoding="utf-8", errors="replace")
        updated_md = append_user_intervento_md(old_md, data_str, tipo_str, descrizione, _pianificato(stato, data_str))
        safe_write(path, updated_md)
        updated_ids.append(pid)

    if not updated_ids:
        raise HTTPException(404, "Nessuna scheda valida trovata tra quelle selezionate")
    return {"ok": True, "updated_count": len(updated_ids), "updated_ids": updated_ids}


app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")



