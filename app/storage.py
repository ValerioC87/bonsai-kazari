"""Salvataggio sicuro dei file di testo: copia di backup e scrittura atomica.

Le schede vivono in una cartella sincronizzata con Drive: un file non deve mai
restare scritto a metà, e la versione precedente deve essere recuperabile.
"""
from __future__ import annotations

import os
import shutil
from datetime import datetime
from pathlib import Path

BACKUP_DIR = ".backup"
MAX_COPIE = 20


def backup(path: Path) -> None:
    """Copia il file in .backup/ (estensione .bak, così non viene letto come scheda)."""
    if not path.is_file():
        return
    dest = path.parent / BACKUP_DIR
    dest.mkdir(exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S-%f")
    shutil.copyfile(path, dest / f"{path.name}.{stamp}.bak")
    prefisso = f"{path.name}."
    copie = sorted(p for p in dest.iterdir() if p.name.startswith(prefisso) and p.suffix == ".bak")
    for vecchia in copie[:-MAX_COPIE]:
        vecchia.unlink(missing_ok=True)


def safe_write(path: Path, text: str) -> None:
    data = text.encode("utf-8")
    stat = None
    if path.is_file():
        if path.read_bytes() == data:
            return
        stat = path.stat()
        backup(path)
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_bytes(data)
    if stat:  # mantiene permessi e proprietario, necessari alla sincronizzazione
        try:
            os.chmod(tmp, stat.st_mode)
            os.chown(tmp, stat.st_uid, stat.st_gid)
        except (OSError, AttributeError):
            pass
    os.replace(tmp, path)
