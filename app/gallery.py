"""Archivio foto per pianta, ordinato per data di creazione dello scatto.

Struttura su disco (dentro FOTO_DIR):
    <id-pianta>/index.json
    <id-pianta>/2026/2026-11-28_141530_ab12cd.jpg    (originale, per anno di scatto)
    <id-pianta>/.cache/<id-foto>_thumb.jpg            (miniature generate al volo)

La data di ogni foto viene letta, in ordine di priorità, da:
    1. EXIF (DateTimeOriginal): data di scatto vera
    2. nome file (IMG_20261128_141530.jpg, PXL_..., 2026-11-28 ...)
    3. data di modifica del file inviata dal browser
    4. momento del caricamento
La "fonte" viene salvata, così l'interfaccia può segnalare le date incerte.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import threading
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from PIL import Image, ImageOps

TZ = ZoneInfo(os.environ.get("APP_TZ", "Europe/Rome"))
FORMATI = {"JPEG": ".jpg", "PNG": ".png", "WEBP": ".webp"}
SIZES = {"thumb": 480, "large": 1920}
LEGACY_EXT = (".jpg", ".jpeg", ".png", ".webp")
FILENAME_DT = re.compile(
    r"(?<!\d)((?:19|20)\d{2})[-_.]?(\d{2})[-_.]?(\d{2})"
    r"(?:[-_ T.]?(\d{2})[-_.]?(\d{2})[-_.]?(\d{2}))?"
)
LOCK = threading.RLock()


class IndiceIlleggibile(Exception):
    """index.json presente ma non leggibile (es. sincronizzazione in corso): non va sovrascritto."""


def _now() -> datetime:
    return datetime.now(TZ).replace(tzinfo=None)


def _valid(dt: datetime | None) -> bool:
    return bool(dt and dt.year >= 1990 and dt <= _now() + timedelta(days=1))


def _exif_date(img: Image.Image) -> datetime | None:
    try:
        ex = img.getexif()
        try:
            sub = ex.get_ifd(0x8769)
        except Exception:
            sub = {}
        raw = sub.get(36867) or sub.get(36868) or ex.get(306)
        if isinstance(raw, bytes):
            raw = raw.decode(errors="ignore")
        if not raw:
            return None
        return datetime.strptime(raw.strip()[:19], "%Y:%m:%d %H:%M:%S")
    except Exception:
        return None


def _name_date(name: str) -> datetime | None:
    m = FILENAME_DT.search(name or "")
    if not m:
        return None
    y, mo, d, hh, mi, ss = (int(g) if g else 0 for g in m.groups())
    try:
        return datetime(y, mo, d, hh, mi, ss)
    except ValueError:
        return None


def detect_date(img: Image.Image, filename: str, client_ms: int | None) -> tuple[datetime, str]:
    dt = _exif_date(img)
    if _valid(dt):
        return dt, "exif"
    dt = _name_date(filename)
    if _valid(dt):
        return dt, "nome"
    if client_ms:
        try:
            dt = datetime.fromtimestamp(client_ms / 1000, TZ).replace(tzinfo=None)
            if _valid(dt):
                return dt, "file"
        except (OverflowError, OSError, ValueError):
            pass
    return _now().replace(microsecond=0), "caricamento"


class Gallery:
    def __init__(self, root: Path):
        self.root = root
        root.mkdir(parents=True, exist_ok=True)

    # ------------------------------------------------------------ indice
    def _dir(self, pid: str) -> Path:
        return self.root / pid

    def _read(self, pid: str) -> dict:
        p = self._dir(pid) / "index.json"
        idx = {"profilo": None, "foto": []}
        if p.is_file():
            try:
                idx = json.loads(p.read_text(encoding="utf-8"))
            except (OSError, ValueError) as exc:
                raise IndiceIlleggibile(f"Indice foto illeggibile ({pid}): riprova a sincronizzazione finita") from exc
        idx.setdefault("foto", [])
        return idx

    def _visibili(self, pid: str, idx: dict) -> list[dict]:
        """Solo le foto presenti su disco; le altre restano nell'indice finché arrivano."""
        return [e for e in idx["foto"] if (self._dir(pid) / e["file"]).is_file()]

    def _save(self, pid: str, idx: dict) -> None:
        d = self._dir(pid)
        d.mkdir(parents=True, exist_ok=True)
        tmp = d / "index.json.tmp"
        tmp.write_text(json.dumps(idx, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(tmp, d / "index.json")

    def _load(self, pid: str) -> dict:
        """Legge l'indice e migra l'eventuale vecchia foto singola <id>.<ext>."""
        with LOCK:
            idx = self._read(pid)
            for ext in LEGACY_EXT:
                f = self.root / f"{pid}{ext}"
                if not f.is_file():
                    continue
                try:
                    e, _ = self._add(pid, idx, f.read_bytes(), f.name, int(f.stat().st_mtime * 1000))
                except ValueError:
                    continue
                idx["profilo"] = e["id"]
                f.unlink()
                self._save(pid, idx)
            return idx

    # ------------------------------------------------------------ operazioni
    def _add(self, pid: str, idx: dict, data: bytes, filename: str, client_ms: int | None):
        try:
            Image.open(io.BytesIO(data)).verify()
            img = Image.open(io.BytesIO(data))
            fmt = img.format
        except Exception as exc:  # file non immagine, corrotto, troppo grande
            raise ValueError("formato non supportato o file danneggiato (usa jpg, png o webp)") from exc
        if fmt not in FORMATI:
            raise ValueError("formato non supportato (usa jpg, png o webp)")

        sha = hashlib.sha1(data).hexdigest()
        for e in idx["foto"]:
            if e["sha1"] == sha:
                path = self._dir(pid) / e["file"]
                if path.is_file():
                    return e, False
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
                return e, True

        dt, fonte = detect_date(img, filename, client_ms)
        fid = f"{dt:%Y-%m-%d_%H%M%S}_{sha[:6]}"
        rel = f"{dt:%Y}/{fid}{FORMATI[fmt]}"
        path = self._dir(pid) / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        entry = {
            "id": fid, "file": rel, "data": dt.isoformat(timespec="seconds"),
            "fonte": fonte, "sha1": sha, "originale": (filename or "")[:120],
        }
        idx["foto"].append(entry)
        return entry, True

    def add(self, pid: str, data: bytes, filename: str = "", client_ms: int | None = None):
        """Aggiunge una foto. Ritorna (voce, nuova?). ValueError se non è un'immagine valida."""
        with LOCK:
            idx = self._load(pid)
            entry, new = self._add(pid, idx, data, filename, client_ms)
            if new:
                self._save(pid, idx)  # salva anche le voci non ancora sincronizzate
            return entry, new

    def list(self, pid: str) -> dict:
        try:
            idx = self._load(pid)
        except IndiceIlleggibile:
            idx = {"profilo": None, "foto": []}
        fotos = sorted(self._visibili(pid, idx), key=lambda e: (e["data"], e["id"]))
        ids = {e["id"] for e in fotos}
        explicit = idx.get("profilo") if idx.get("profilo") in ids else None
        profilo = explicit or (fotos[-1]["id"] if fotos else None)  # default: la più recente
        return {
            "profilo": profilo,
            "profilo_scelto": bool(explicit),
            "foto": [{k: e[k] for k in ("id", "data", "fonte", "originale")} for e in fotos],
        }

    def profile_id(self, pid: str) -> str | None:
        return self.list(pid)["profilo"]

    def count(self, pid: str) -> int:
        return len(self.list(pid)["foto"])

    def _find(self, idx: dict, fid: str):
        return next((e for e in idx["foto"] if e["id"] == fid), None)

    def set_profile(self, pid: str, fid: str) -> bool:
        with LOCK:
            idx = self._load(pid)
            if not self._find(idx, fid):
                return False
            idx["profilo"] = fid
            self._save(pid, idx)
            return True

    def delete(self, pid: str, fid: str) -> bool:
        with LOCK:
            idx = self._load(pid)
            e = self._find(idx, fid)
            if not e:
                return False
            (self._dir(pid) / e["file"]).unlink(missing_ok=True)
            for size in SIZES:
                (self._dir(pid) / ".cache" / f"{fid}_{size}.jpg").unlink(missing_ok=True)
            idx["foto"].remove(e)
            if idx.get("profilo") == fid:
                idx["profilo"] = None
            self._save(pid, idx)
            return True

    def set_date(self, pid: str, fid: str, day: str) -> bool:
        """Corregge manualmente la data (YYYY-MM-DD); l'ora originale resta. Sposta il file nell'anno giusto."""
        try:
            d = datetime.strptime(day, "%Y-%m-%d")
        except ValueError:
            raise ValueError("data non valida (formato AAAA-MM-GG)")
        with LOCK:
            idx = self._load(pid)
            e = self._find(idx, fid)
            if not e or not (self._dir(pid) / e["file"]).is_file():
                return False
            old = datetime.fromisoformat(e["data"])
            new = d.replace(hour=old.hour, minute=old.minute, second=old.second)
            if not _valid(new):
                raise ValueError("data non valida")
            src = self._dir(pid) / e["file"]
            rel = f"{new:%Y}/{Path(e['file']).name}"
            dst = self._dir(pid) / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            if src != dst:
                os.replace(src, dst)
            e.update(file=rel, data=new.isoformat(timespec="seconds"), fonte="manuale")
            self._save(pid, idx)
            return True

    def path(self, pid: str, fid: str, size: str = "orig") -> Path | None:
        with LOCK:
            idx = self._load(pid)
            e = self._find(idx, fid)
        if not e or not (self._dir(pid) / e["file"]).is_file():
            return None
        src = self._dir(pid) / e["file"]
        if size not in SIZES:
            return src
        out = self._dir(pid) / ".cache" / f"{fid}_{size}.jpg"
        if not out.is_file():
            out.parent.mkdir(parents=True, exist_ok=True)
            with Image.open(src) as im:
                im = ImageOps.exif_transpose(im)
                im.thumbnail((SIZES[size], SIZES[size]), Image.LANCZOS)
                if im.mode in ("RGBA", "LA", "P"):
                    im = im.convert("RGBA")
                    bg = Image.new("RGB", im.size, (20, 24, 16))
                    bg.paste(im, mask=im.split()[-1])
                    im = bg
                else:
                    im = im.convert("RGB")
                tmp = out.with_suffix(".tmp")
                im.save(tmp, "JPEG", quality=84, optimize=True)
            os.replace(tmp, out)
        return out
