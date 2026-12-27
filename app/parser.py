"""Parser delle schede bonsai in Markdown (formato "Pinus Pentaphylla").

Struttura attesa:
    # Titolo — sottotitolo
    ## 1. Titolo sezione
    - **Chiave:** valore
      - **Sotto-chiave:** valore
      - **40%** Voce di una lista

Il parser è generico: ogni sezione "##" diventa una sezione, ogni punto elenco
diventa un nodo (con eventuali figli in base all'indentazione). Poi estrae
alcuni campi "ben noti" per la scheda di riepilogo e il grafico del substrato,
oltre ai dati per la sezione Calendario, le finestre operative da Matrice Master
e lo storico interventi utente.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import re
import unicodedata

BULLET = re.compile(r"^(\s*)[-*]\s+(.*)$")
H1 = re.compile(r"^#\s+(.+?)\s*$")
H2 = re.compile(r"^##\s+(.+?)\s*$")
KEYVAL = re.compile(r"^\*\*(.+?):\*\*\s*(.*)$")
PERCENT = re.compile(r"^\*\*(\d+(?:[.,]\d+)?)\s*%\*\*\s*(.+)$")
NUM_PREFIX = re.compile(r"^\d+\s*[.)]\s*")

ISO_DATE_RE = re.compile(r"\b(20\d{2})-(\d{2})-(\d{2})\b")
DMY_DATE_RE = re.compile(r"\b(\d{1,2})/(\d{1,2})(?:/(20\d{2}))?\b")
BRACKET_RANGE_RE = re.compile(
    r"\[(\d{1,2})/(\d{1,2})(?:/(20\d{2}))?\s*[-–—]\s*(\d{1,2})/(\d{1,2})(?:/(20\d{2}))?\]"
)
BRACKET_SINGLE_RE = re.compile(r"\[(\d{1,2})/(\d{1,2})(?:/(20\d{2}))?\]")

MESI_IT = {
    "gennaio": 1, "febbraio": 2, "marzo": 3, "aprile": 4,
    "maggio": 5, "giugno": 6, "luglio": 7, "agosto": 8,
    "settembre": 9, "ottobre": 10, "novembre": 11, "dicembre": 12,
}

MESI_SHORT = {
    1: "Gen", 2: "Feb", 3: "Mar", 4: "Apr",
    5: "Mag", 6: "Giu", 7: "Lug", 8: "Ago",
    9: "Set", 10: "Ott", 11: "Nov", 12: "Dic",
}

STAGIONI_MESI = {
    "inverno": [12, 1, 2],
    "fine inverno": [2, 3],
    "inizio primavera": [3],
    "primavera": [3, 4, 5],
    "inizio estate": [6],
    "estate": [6, 7, 8],
    "inizio autunno": [9],
    "autunno": [9, 10, 11],
}



KNOWN_STYLES = {
    "chokkan": "Chokkan",
    "moyogi": "Moyogi",
    "shakan": "Shakan",
    "kengai": "Kengai",
    "han_kengai": "Han-Kengai",
    "fukinagashi": "Fukinagashi",
    "bunjingi": "Bunjingi",
    "hokidachi": "Hokidachi",
    "sokan": "Sokan",
    "kabudachi": "Kabudachi",
    "yose_ue": "Yose-ue",
    "ishisuki": "Ishisuki",
    "sekijoju": "Sekijoju",
    "ikadabuki": "Ikadabuki",
    "nejikan": "Nejikan",
    "sharimiki": "Sharimiki",
    "sabamiki": "Sabamiki",
    "bankin": "Bankin",
}


def parse_filename_metadata(filename: str) -> dict:
    """Estrae Anno, Taglia, Stile ed Essenza da Anno_Taglia_Stile_Essenza.md."""
    stem = re.sub(r"\.md$", "", filename.strip(), flags=re.I)
    norm = re.sub(r"[\s\-|]+", "_", stem)
    norm = re.sub(r"_+", "_", norm).strip("_")
    parts = [p for p in norm.split("_") if p]
    meta = {"anno": None, "taglia": None, "stile": None, "essenza": None}
    if len(parts) < 3 or not re.fullmatch(r"20\d{2}", parts[0]):
        return meta

    meta["anno"] = parts[0]
    meta["taglia"] = parts[1].replace("_", " ").title()
    rest = parts[2:]
    if not rest:
        return meta

    if len(rest) >= 2:
        two_tok = f"{rest[0]}_{rest[1]}".lower()
        if two_tok in KNOWN_STYLES:
            meta["stile"] = KNOWN_STYLES[two_tok]
            ess_tokens = rest[2:]
            if ess_tokens:
                meta["essenza"] = " ".join(ess_tokens)
            return meta

    one_tok = rest[0].lower()
    if one_tok in KNOWN_STYLES:
        meta["stile"] = KNOWN_STYLES[one_tok]
        ess_tokens = rest[1:]
    else:
        meta["stile"] = rest[0].capitalize()
        ess_tokens = rest[1:]

    if ess_tokens:
        meta["essenza"] = " ".join(ess_tokens)
    return meta


def build_standard_filename(parsed: dict, year: int = 2027) -> str:
    """Costruisce uno stem coerente con Anno_Taglia_Stile_Essenza."""
    def clean_tok(s: str) -> str:
        s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
        s = re.sub(r"[^a-zA-Z0-9]+", "_", s)
        return re.sub(r"_+", "_", s).strip("_")

    taglia = clean_tok(parsed.get("categoria") or "Shohin") or "Shohin"
    stile_raw = (parsed.get("stile") or "Bonsai").split("/")[0].strip()
    stile = clean_tok(stile_raw) or "Bonsai"
    essenza_raw = parsed.get("titolo") or parsed.get("specie") or "Pianta"
    essenza = clean_tok(essenza_raw) or "Pianta"
    return f"{year}_{taglia}_{stile}_{essenza}"


def slugify(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return text or "pianta"


def strip_md(text: str) -> str:
    """Rimuove la marcatura inline (grassetto, corsivo, codice) e gli escape."""
    text = re.sub(r"\\([\\`*_{}\[\]()#+\-.!|])", r"\1", text)
    text = re.sub(r"`([^`]*)`", r"\1", text)
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"\*(.+?)\*", r"\1", text)
    return text.strip()


def _unscape_md(md: str) -> str:
    return re.sub(r"\\([\\`*_{}\[\]()#+\-.!|])", r"\1", md.replace("\r\n", "\n"))


def _node(raw: str) -> dict:
    node: dict = {"text": raw, "key": None, "value": raw, "percent": None, "children": []}
    m = PERCENT.match(raw)
    if m:
        node["percent"] = float(m.group(1).replace(",", "."))
        node["key"] = None
        node["value"] = m.group(2).strip()
        return node
    m = KEYVAL.match(raw)
    if m:
        node["key"] = m.group(1).strip()
        node["value"] = m.group(2).strip()
    return node


def _walk(nodes):
    for n in nodes:
        yield n
        yield from _walk(n["children"])


def _format_month_span(months: list[int]) -> str:
    if not months:
        return ""
    ordered = sorted(set(months))
    if len(ordered) == 1:
        return MESI_SHORT[ordered[0]]
    spans: list[str] = []
    start = ordered[0]
    prev = ordered[0]
    for m in ordered[1:]:
        expected_next = 1 if prev == 12 else prev + 1
        if m == expected_next:
            prev = m
        else:
            spans.append(MESI_SHORT[start] if start == prev else f"{MESI_SHORT[start]} – {MESI_SHORT[prev]}")
            start = prev = m
    spans.append(MESI_SHORT[start] if start == prev else f"{MESI_SHORT[start]} – {MESI_SHORT[prev]}")
    return ", ".join(spans)


PIPE_INTERVENTO_RE = re.compile(r"^\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(.*?)\s*$")

def _parse_pipe_intervento(text: str) -> tuple[str, str, str] | None:
    """Riconosce il formato 'Data | Tipo di Intervento | Descrizione'."""
    m = PIPE_INTERVENTO_RE.match(strip_md(text))
    if not m:
        return None
    raw_date, tipo, desc = m.group(1).strip(), m.group(2).strip(), m.group(3).strip()
    if not tipo:
        return None
    return raw_date, tipo, desc

PENDING_MARK = "⏳"


def _split_stato(desc: str) -> tuple[str, bool]:
    """Separa il segno ⏳ finale (intervento ancora da eseguire) dalla descrizione."""
    d = (desc or "").strip()
    if d.endswith(PENDING_MARK):
        return d[: -len(PENDING_MARK)].rstrip(), True
    return d, False


def _riga_intervento(data_iso: str, tipo: str, descrizione: str, pianificato: bool) -> str:
    tipo_clean = re.sub(r"[|\r\n]+", " ", tipo).strip()
    desc_clean = re.sub(r"[\r\n]+", " ", descrizione).strip()
    desc_clean, _ = _split_stato(desc_clean)
    line = f"- **{data_iso.strip()} | {tipo_clean} |** {desc_clean}".rstrip()
    return f"{line} {PENDING_MARK}" if pianificato else line


def _intervento_uid(data_raw: str, tipo: str, dettaglio: str, occ: int = 0) -> str:
    sig = f"{data_raw.strip().lower()}|{tipo.strip().lower()}|{dettaglio.strip().lower()}|{occ}"
    return hashlib.sha1(sig.encode("utf-8")).hexdigest()[:12]


def _extract_user_interventi(sections: list[dict]) -> list[dict]:
    """Estrae solo gli interventi effettivi inseriti dall'utente (con data o formato Data | Tipo | Descrizione)."""
    log: list[dict] = []
    seen_counts: dict[str, int] = {}
    for sec in sections:
        if not _is_interventi_section(sec.get("title", "")):
            continue
        for node in _walk(sec.get("items", [])):
            raw_clean = strip_md(node.get("text") or "")
            pipe = _parse_pipe_intervento(raw_clean)
            if pipe:
                raw_date, tipo, desc = pipe
                desc, pending = _split_stato(desc)
                dates = _extract_iso_dates(raw_date, default_year=2027)
                if not dates:
                    dates = _extract_iso_dates(f"{raw_date} {desc}", default_year=2027)
                months = _extract_months_from_text(raw_date) or ([int(d.split("-")[1]) for d in dates] if dates else [])
                base_sig = f"{raw_date.strip().lower()}|{tipo.strip().lower()}|{desc.strip().lower()}"
                occ = seen_counts.get(base_sig, 0)
                seen_counts[base_sig] = occ + 1
                log.append({
                    "uid": _intervento_uid(raw_date, tipo, desc, occ),
                    "data_raw": raw_date,
                    "tipo": tipo,
                    "titolo": tipo,
                    "dettaglio": desc,
                    "stato": "pianificato" if (pending or any(d > dt.date.today().isoformat() for d in dates)) else "eseguito",
                    "date": dates,
                    "mesi": months,
                    "periodo_mesi": _format_month_span(months),
                })
                continue

            voce_titolo, voce_dettaglio = _node_summary(node)
            combined = f"{voce_titolo}: {voce_dettaglio}" if voce_dettaglio else voce_titolo
            dates = _extract_iso_dates(combined, default_year=2027)
            if not dates:
                # Ignora voci generiche non datate (es. "Periodo Potature", "Filatura", "Legno Secco")
                continue
            months = sorted({int(d.split("-")[1]) for d in dates})
            base_sig = f"{dates[0].strip().lower()}|{voce_titolo.strip().lower()}|{voce_dettaglio.strip().lower()}"
            occ = seen_counts.get(base_sig, 0)
            seen_counts[base_sig] = occ + 1
            log.append({
                "uid": _intervento_uid(dates[0], voce_titolo, voce_dettaglio, occ),
                "data_raw": dates[0],
                "tipo": voce_titolo,
                "titolo": voce_titolo,
                "dettaglio": voce_dettaglio,
                "stato": "pianificato" if any(d > dt.date.today().isoformat() for d in dates) else "eseguito",
                "date": dates,
                "mesi": months,
                "periodo_mesi": _format_month_span(months),
            })
    # Ordine cronologico inverso: dal più recente / futuro verso il più vecchio
    log.sort(key=lambda it: (it["date"][0] if it.get("date") else it.get("data_raw") or ""), reverse=True)
    return log


def _mutate_user_intervento_md(
    md: str,
    target_uid: str,
    new_line: str | None = None,
) -> tuple[str, bool]:
    """Modifica (se new_line != None) o rimuove (se new_line is None) l'intervento con uid dato."""
    lines = md.replace("\r\n", "\n").split("\n")
    in_interventi = False
    seen_counts: dict[str, int] = {}

    for idx, line in enumerate(lines):
        m_h2 = H2.match(line)
        if m_h2 and not line.startswith("###"):
            sec_title = NUM_PREFIX.sub("", m_h2.group(1).strip())
            in_interventi = _is_interventi_section(sec_title)
            continue
        if not in_interventi:
            continue

        stripped = line.strip()
        if not stripped.startswith(("-", "*", "+")):
            continue
        item_text = re.sub(r"^[-*+]\s+", "", stripped)
        raw_clean = strip_md(_unscape_md(item_text))
        pipe = _parse_pipe_intervento(raw_clean)
        if pipe:
            raw_date, tipo, desc = pipe
            desc, _p = _split_stato(desc)
            base_sig = f"{raw_date.strip().lower()}|{tipo.strip().lower()}|{desc.strip().lower()}"
            occ = seen_counts.get(base_sig, 0)
            seen_counts[base_sig] = occ + 1
            uid = _intervento_uid(raw_date, tipo, desc, occ)
        else:
            if ":" in raw_clean:
                k_part, v_part = raw_clean.split(":", 1)
                voce_titolo, voce_dettaglio = k_part.strip(), v_part.strip()
            else:
                voce_titolo, voce_dettaglio = raw_clean.strip(), ""
            combined = f"{voce_titolo}: {voce_dettaglio}" if voce_dettaglio else voce_titolo
            dates = _extract_iso_dates(combined, default_year=2027)
            if not dates:
                continue
            base_sig = f"{dates[0].strip().lower()}|{voce_titolo.strip().lower()}|{voce_dettaglio.strip().lower()}"
            occ = seen_counts.get(base_sig, 0)
            seen_counts[base_sig] = occ + 1
            uid = _intervento_uid(dates[0], voce_titolo, voce_dettaglio, occ)

        if uid == target_uid:
            indent = re.match(r"^(\s*)", line).group(1)
            if new_line is None:
                del lines[idx]
            else:
                lines[idx] = f"{indent}{new_line}"
            return "\n".join(lines), True

    return md, False


def update_user_intervento_md(
    md: str,
    uid: str,
    data_iso: str,
    tipo: str,
    descrizione: str,
    pianificato: bool = False,
) -> tuple[str, bool]:
    formatted = _riga_intervento(data_iso, tipo, descrizione, pianificato)
    return _mutate_user_intervento_md(md, uid, new_line=formatted)


def delete_user_intervento_md(md: str, uid: str) -> tuple[str, bool]:
    return _mutate_user_intervento_md(md, uid, new_line=None)


def append_user_intervento_md(md: str, data_iso: str, tipo: str, descrizione: str, pianificato: bool = False) -> str:
    """Inserisce un nuovo intervento in formato '- **AAAA-MM-GG | Tipo |** Descrizione' nella sezione Interventi.
    Se `pianificato` la riga termina con ⏳ (ancora da eseguire)."""
    new_line = _riga_intervento(data_iso, tipo, descrizione, pianificato)

    lines = md.replace("\r\n", "\n").split("\n")
    sec_start = None
    sec_end = len(lines)

    for idx, line in enumerate(lines):
        m = H2.match(line)
        if m and not line.startswith("###"):
            sec_title = NUM_PREFIX.sub("", m.group(1).strip())
            if sec_start is not None:
                sec_end = idx
                break
            if _is_interventi_section(sec_title):
                sec_start = idx

    if sec_start is not None:
        insert_at = sec_start + 1
        while insert_at < sec_end and not lines[insert_at].strip():
            insert_at += 1
        lines.insert(insert_at, new_line)
        return "\n".join(lines)

    max_num = 0
    for line in lines:
        m = H2.match(line)
        if m:
            nm = re.match(r"^(\d+)\s*[.)]\s*", m.group(1).strip())
            if nm:
                max_num = max(max_num, int(nm.group(1)))
    header = f"## {max_num + 1}. Interventi" if max_num > 0 else "## Interventi"
    if lines and lines[-1].strip():
        lines.append("")
    lines.extend([header, new_line, ""])
    return "\n".join(lines)


def parse_markdown(md: str) -> dict:
    clean_md = _unscape_md(md)
    title = ""
    sections: list[dict] = []
    current: dict | None = None
    stack: list[tuple[int, dict]] = []

    for line in clean_md.split("\n"):
        if not line.strip() or line.strip() in ("---", "***", "___"):
            continue

        m = H1.match(line)
        if m and not line.startswith("##"):
            if not title:
                title = m.group(1).strip()
            continue

        m = H2.match(line)
        if m and not line.startswith("###"):
            raw_title = m.group(1).strip()
            current = {"title": NUM_PREFIX.sub("", raw_title), "items": []}
            sections.append(current)
            stack = []
            continue

        if current is None:
            continue

        m = BULLET.match(line)
        if m:
            indent = len(m.group(1).replace("\t", "    "))
            node = _node(m.group(2).strip())
            while stack and stack[-1][0] >= indent:
                stack.pop()
            if stack:
                stack[-1][1]["children"].append(node)
            else:
                current["items"].append(node)
            stack.append((indent, node))
        else:
            node = _node(line.strip())
            node["plain"] = True
            current["items"].append(node)
            stack = []

    normalize_substrato_section_items(sections)
    return _summarize(title, sections)


def _find_value(sections: list[dict], *needles: str) -> str | None:
    for sec in sections:
        for n in _walk(sec["items"]):
            if n["key"] and any(nd in n["key"].lower() for nd in needles):
                if n["value"]:
                    return n["value"]
    return None


def _substrate(sections: list[dict]) -> dict | None:
    for sec in sections:
        if "substrato" not in sec["title"].lower():
            continue
        parts = [
            {"nome": strip_md(n["value"]), "percentuale": n["percent"]}
            for n in _walk(sec["items"])
            if n["percent"] is not None
        ]
        if not parts:
            continue
        ricetta = _find_value([sec], "ricetta")
        return {
            "ricetta": strip_md(ricetta) if ricetta else None,
            "componenti": parts,
        }
    return None


def _summarize(title: str, sections: list[dict]) -> dict:
    nome, _, sottotitolo = title.partition(" — ")
    if not sottotitolo:
        nome, _, sottotitolo = title.partition(" - ")
    specie = _find_value(sections, "specie")
    raw_taglia = _find_value(sections, "classe", "taglia", "categoria taglia")
    raw_cat = _find_value(sections, "categoria")
    stile = _find_value(sections, "obiettivo di stile", "stile")
    prossimo = _find_value(sections, "data intervento", "prossimo intervento")

    def short(v: str | None) -> str | None:
        if not v:
            return None
        v = strip_md(v)
        return re.split(r"\s*\(", v, maxsplit=1)[0].strip(" .;") or v

    size_candidate = short(raw_taglia)
    if not resolve_size_target_preset(size_candidate):
        cat_short = short(raw_cat)
        if resolve_size_target_preset(cat_short):
            size_candidate = cat_short
        elif sottotitolo and "/" in sottotitolo:
            tail = sottotitolo.split("/")[-1].strip()
            if resolve_size_target_preset(tail):
                size_candidate = tail
        elif not size_candidate:
            size_candidate = cat_short

    return {
        "titolo": nome.strip() or "Senza titolo",
        "sottotitolo": sottotitolo.strip(),
        "specie": strip_md(specie) if specie else None,
        "nome_comune": _find_value(sections, "nome volgare", "nome comune"),
        "categoria": size_candidate,
        "categoria_botanica": short(raw_cat),
        "stile": short(stile),
        "prossimo_intervento": short(prossimo),
        "substrato": _substrate(sections),
        "interventi_utente": _extract_user_interventi(sections),
        "sezioni": sections,
        "valido": bool(title and sections),
    }


def _safe_date(year: int, month: int, day: int) -> str | None:
    try:
        return dt.date(year, month, day).isoformat()
    except ValueError:
        return None


def _extract_iso_dates(text: str, default_year: int = 2027) -> list[str]:
    found: list[str] = []
    for m in ISO_DATE_RE.finditer(text):
        d = _safe_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        if d and d not in found:
            found.append(d)

    cleaned = re.sub(r"\b\d{1,2}/\d{1,2}(?:/20\d{2})?\s*[-–—]\s*\d{1,2}/\d{1,2}(?:/20\d{2})?\b", " ", text)
    for m in DMY_DATE_RE.finditer(cleaned):
        day, month = int(m.group(1)), int(m.group(2))
        year = int(m.group(3)) if m.group(3) else default_year
        d = _safe_date(year, month, day)
        if d and d not in found:
            found.append(d)

    for m in re.finditer(
        r"\b(\d{1,2})\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)(?:\s+(20\d{2}))?\b",
        text,
        flags=re.I,
    ):
        day = int(m.group(1))
        month = MESI_IT[m.group(2).lower()]
        year = int(m.group(3)) if m.group(3) else default_year
        d = _safe_date(year, month, day)
        if d and d not in found:
            found.append(d)

    return found


def _extract_months_from_text(text: str) -> list[int]:
    low = text.lower()
    months: set[int] = set()

    for name, m_num in MESI_IT.items():
        if re.search(rf"\b{name}\b", low):
            months.add(m_num)

    month_names = list(MESI_IT.keys())
    for m in re.finditer(rf"\b({'|'.join(month_names)})\s*[-–—/]+\s*({'|'.join(month_names)})\b", low):
        start_m = MESI_IT[m.group(1)]
        end_m = MESI_IT[m.group(2)]
        cur = start_m
        guard = 0
        while guard < 13:
            months.add(cur)
            if cur == end_m:
                break
            cur = 1 if cur == 12 else cur + 1
            guard += 1

    for stag in ("fine inverno", "inizio primavera", "inizio estate", "inizio autunno", "primavera", "estate", "autunno", "inverno"):
        if re.search(rf"\b{re.escape(stag)}\b", low):
            for m_num in STAGIONI_MESI[stag]:
                months.add(m_num)

    return sorted(months)


def _node_summary(node: dict) -> tuple[str, str]:
    child_texts = []
    for c in _walk(node.get("children", [])):
        txt = strip_md(c["text"])
        if txt:
            child_texts.append(txt)
    detail_children = " · ".join(child_texts)

    if node.get("key"):
        label = strip_md(node["key"])
        val = strip_md(node["value"])
        detail = val if not detail_children else (f"{val} — {detail_children}" if val else detail_children)
        return label, detail

    full = strip_md(node["text"])
    if ":" in full:
        head, tail = full.split(":", 1)
        head = head.strip()
        tail = tail.strip()
        detail = tail if not detail_children else (f"{tail} — {detail_children}" if tail else detail_children)
        return head or "Intervento", detail or full

    return "Intervento", (f"{full} — {detail_children}" if full and detail_children else (full or detail_children))


def _collect_physiological_notes(sections: list[dict]) -> list[str]:
    notes: list[str] = []
    for sec in sections:
        t = sec["title"].lower()
        if any(k in t for k in ("fisiolog", "nutrizion", "eccezion", "note")):
            for n in _walk(sec["items"]):
                txt = strip_md(n["text"])
                if txt and txt not in notes:
                    notes.append(txt)
    return notes[:6]


def _is_interventi_section(title: str) -> bool:
    t = title.lower().strip()
    if "interventi" not in t:
        return False
    if any(skip in t for skip in ("potature", "filatura", "materiale", "propagazione", "semina")):
        return False
    return True


def parse_prontuario_markdown(md: str) -> tuple[list[dict], list[dict]]:
    """Estrae fertirrigazioni/trattamenti con data puntuale e finestre/periodi dal prontuario."""
    clean = _unscape_md(md)
    year = 2027
    m_year = re.search(r"\b(20\d{2})\b", clean[:400])
    if m_year:
        year = int(m_year.group(1))

    current_phase = ""
    daily_events: list[dict] = []
    period_events: list[dict] = []

    for raw_line in clean.split("\n"):
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("### "):
            current_phase = strip_md(line[4:])
            continue
        if not line.startswith(("* ", "- ")):
            continue

        item_text = strip_md(line[2:])
        if not item_text:
            continue

        rng_match = BRACKET_RANGE_RE.search(item_text)
        if rng_match:
            d1, m1, y1_s, d2, m2, y2_s = rng_match.groups()
            y1 = int(y1_s) if y1_s else year
            y2 = int(y2_s) if y2_s else year
            start_iso = _safe_date(y1, int(m1), int(d1))
            end_iso = _safe_date(y2, int(m2), int(d2))
            desc = re.sub(r"^\s*\[[^\]]+\]\s*", "", item_text).strip()
            titolo, dettaglio = desc.split(":", 1) if ":" in desc else ("Protocollo / Finestra", desc)
            months = list(range(int(m1), int(m2) + 1)) if y1 == y2 and int(m1) <= int(m2) else _extract_months_from_text(item_text + " " + current_phase)
            period_events.append({
                "fonte": "prontuario",
                "categoria": "fertirrigazione",
                "titolo": titolo.strip(),
                "dettaglio": dettaglio.strip(),
                "periodo_testo": f"{int(d1):02d}/{int(m1):02d}/{y1} – {int(d2):02d}/{int(m2):02d}/{y2}",
                "data_inizio": start_iso,
                "data_fine": end_iso,
                "mesi": months or [3],
                "fase": current_phase,
            })
            continue

        sng_match = BRACKET_SINGLE_RE.search(item_text)
        if sng_match:
            d_s, m_s, y_s = sng_match.groups()
            y_val = int(y_s) if y_s else year
            iso = _safe_date(y_val, int(m_s), int(d_s))
            desc = re.sub(r"^\s*\[[^\]]+\]\s*", "", item_text).strip()
            if ":" in desc:
                titolo, dettaglio = desc.split(":", 1)
            else:
                titolo, dettaglio = "Fertirrigazione / Trattamento", desc
            if iso:
                daily_events.append({
                    "data": iso,
                    "fonte": "prontuario",
                    "categoria": "fertirrigazione",
                    "titolo": titolo.strip(),
                    "dettaglio": dettaglio.strip(),
                    "fase": current_phase,
                })
            continue

        if item_text.startswith("[") and "]" in item_text:
            bracket_lbl, _, rest = item_text[1:].partition("]")
            months = _extract_months_from_text(bracket_lbl + " " + current_phase)
            if months:
                period_events.append({
                    "fonte": "prontuario",
                    "categoria": "fertirrigazione",
                    "titolo": bracket_lbl.strip(),
                    "dettaglio": rest.strip(" :"),
                    "periodo_testo": bracket_lbl.strip(),
                    "data_inizio": None,
                    "data_fine": None,
                    "mesi": months,
                    "fase": current_phase,
                })

    return daily_events, period_events


# ---------------------------------------------------------------------------
# Protocollo per gruppo botanico (ChemTL v1.1): Conifere / Latifoglie / Acidofile
# ---------------------------------------------------------------------------
GRUPPI = {"conifere": "Conifere", "latifoglie": "Latifoglie", "acidofile": "Acidofile"}
DATE_HEADING_RE = re.compile(r"^###\s*\[(20\d{2})-(\d{2})-(\d{2})\]\s*(.*)$")
GENERI_CONIFERE = {"pinus", "juniperus", "larix", "taxus", "cedrus", "picea", "abies", "cupressus", "chamaecyparis",
                   "thuja", "thujopsis", "cryptomeria", "podocarpus", "tsuga", "sequoia", "metasequoia", "taxodium",
                   "cephalotaxus", "pseudotsuga", "cunninghamia"}
GENERI_ACIDOFILE = {"rhododendron", "azalea", "camellia", "enkianthus", "stewartia", "vaccinium", "pieris",
                    "kalmia", "gardenia", "leucothoe", "andromeda"}


def _split_top(text: str, sep: str = "|") -> list[str]:
    """Divide sul separatore solo fuori dalle parentesi (i dosaggi contengono '|')."""
    parts, depth, cur = [], 0, []
    for ch in text:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        if ch == sep and depth == 0:
            parts.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    parts.append("".join(cur).strip())
    return parts


def is_protocollo_per_gruppo(md: str) -> bool:
    return bool(re.search(r"(?m)^###\s*\[20\d{2}-\d{2}-\d{2}\]", md or ""))


def parse_protocollo_gruppi(md: str) -> list[dict]:
    """Un evento per data e per gruppo botanico, dal formato '### [AAAA-MM-GG] ...' + '- **GRUPPO:** Azione | Prodotti | Note: ...'."""
    clean = _unscape_md(md)
    fase = ""
    data = giorno = None
    events: list[dict] = []
    for raw in clean.split("\n"):
        line = raw.strip()
        m = DATE_HEADING_RE.match(line)
        if m:
            data = _safe_date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            giorno = strip_md(m.group(4)).strip()
            continue
        if line.startswith("### "):
            fase, data, giorno = strip_md(line[4:]), None, None
            continue
        if line.startswith("## "):
            data = None
            continue
        if not data or not line.startswith(("- ", "* ")):
            continue
        mg = re.match(r"^[-*]\s+\*\*([A-ZÀ-Ü ]+):\*\*\s*(.*)$", line)
        if not mg or mg.group(1).strip().lower() not in GRUPPI:
            continue
        gruppo = mg.group(1).strip().lower()
        campi = _split_top(strip_md(mg.group(2)))
        azione = campi[0] if campi else ""
        note = ""
        prodotti = ""
        for c in campi[1:]:
            if c.lower().startswith("note:"):
                note = c[5:].strip()
            elif not prodotti:
                prodotti = c
        dettaglio = prodotti + (f" — Note: {note}" if note else "")
        events.append({
            "data": data, "fonte": "prontuario", "categoria": "fertirrigazione",
            "gruppo": gruppo, "gruppo_label": GRUPPI[gruppo],
            "titolo": azione or "Fertirrigazione", "dettaglio": dettaglio.strip(" —"),
            "prodotti": prodotti, "note": note, "fase": fase, "giorno": giorno or "",
        })
    return events


def _flag_si(val: str | None) -> bool | None:
    v = (val or "").strip().lower()
    if not v or v.startswith(("[", "da ")):
        return None
    if v.startswith(("s", "y", "true", "1", "vero")):
        return True
    if v.startswith(("n", "f", "0", "falso")):
        return False
    return None


def gruppo_botanico(rec: dict) -> tuple[str, str]:
    """(gruppo, motivo). Ordine: campo 'Gruppo Botanico' nella scheda, Kanuma nel substrato, divisione/genere."""
    sez = rec.get("sezioni") or []
    esplicito = _find_value(sez, "gruppo botanico", "protocollo nutrizionale", "gruppo nutrizionale")
    if esplicito:
        low = esplicito.lower()
        for k in GRUPPI:
            if k[:6] in low:
                return k, "indicato nella scheda"
    testo = " ".join(str(rec.get(k) or "") for k in ("specie", "titolo", "nome_comune")).lower()
    genere = next((t for t in re.findall(r"[a-z]+", testo) if t in GENERI_CONIFERE | GENERI_ACIDOFILE), "")
    sub_txt = " ".join(
        f"{n.get('key') or ''} {n.get('value') or ''}"
        for s in sez if "substrato" in (s.get("title") or "").lower() for n in _walk(s.get("items") or [])
    ).lower()
    if "kanuma" in sub_txt:
        return "acidofile", "Kanuma nel substrato"
    if genere in GENERI_ACIDOFILE:
        return "acidofile", f"genere {genere.capitalize()}"
    divisione = (_find_value(sez, "divisione") or "").lower()
    if "pinophyta" in divisione or "gimnosperm" in divisione or "conifer" in divisione:
        return "conifere", "divisione botanica"
    if genere in GENERI_CONIFERE:
        return "conifere", f"genere {genere.capitalize()}"
    return "latifoglie", "predefinito (nessun indizio di conifera o acidofila)"


def crescita_indisturbata(rec: dict) -> bool:
    """Eccezione del protocollo: esemplari in crescita indisturbata / post-filatura (es. Pinus parviflora)."""
    esplicito = _flag_si(_find_value(rec.get("sezioni") or [], "crescita indisturbata", "post-filatura", "post filatura"))
    if esplicito is not None:
        return esplicito
    return "parviflora" in str(rec.get("specie") or rec.get("titolo") or "").lower()


def _salta_evento(ev: dict, primo_30: str | None) -> bool:
    """Per gli esemplari in crescita indisturbata: niente OrtoFast e un solo richiamo di Vialca 30-10-10 (maggio)."""
    if ev["gruppo"] != "conifere":
        return False
    prod = ev.get("prodotti", "")
    if "ortofast" in prod.lower():
        return True
    return "30-10-10" in prod and ev["data"] != primo_30


def assegna_protocollo(events: list[dict], piante_records: list[dict]) -> list[dict]:
    """Aggiunge a ogni evento l'elenco delle piante del gruppo, segnalando chi deve saltare."""
    per_gruppo: dict[str, list[dict]] = {k: [] for k in GRUPPI}
    for r in piante_records:
        g, _ = gruppo_botanico(r)
        per_gruppo[g].append({"id": r["id"], "titolo": r.get("titolo") or r["id"], "indisturbata": crescita_indisturbata(r)})
    maggio = sorted(e["data"] for e in events
                    if e["gruppo"] == "conifere" and "30-10-10" in e.get("prodotti", "") and e["data"][5:7] == "05")
    primo_30 = maggio[0] if maggio else None
    for ev in events:
        ev["piante"] = [
            {"id": p["id"], "titolo": p["titolo"], "salta": bool(p["indisturbata"] and _salta_evento(ev, primo_30))}
            for p in per_gruppo[ev["gruppo"]]
        ]
    return events


NPK_PREDEFINITI = {"ortofast": (20, 10, 10), "ortoslow": (12, 12, 17), "ortofruit": (5, 6, 14)}
MESI_PROTOCOLLO = ["Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov"]


def _num_it(txt: str) -> float | None:
    m = re.search(r"\d+(?:,\d+)?(?:\.\d+)?", txt or "")
    return float(m.group(0).replace(",", ".")) if m else None


def catalogo_npk(md: str) -> dict[str, tuple[float, float, float]]:
    """NPK dei concimi granulari dal catalogo prodotti (es. 'Bionee *OrtoFast* (20-10-10)')."""
    out = dict(NPK_PREDEFINITI)
    for m in re.finditer(r"\*(Orto\w+)\*\s*\((\d+)-(\d+)-(\d+)\)", md or ""):
        out[m.group(1).lower()] = (float(m.group(2)), float(m.group(3)), float(m.group(4)))
    return out


def _dose_grammi(inside: str) -> float | None:
    """Grammi di prodotto di un intervento: granulare = g/vaso (centro dell'intervallo), liquido = dose per tanica da 6 L."""
    parti = _split_top(inside)
    if "/vaso" in inside.lower():
        r = re.search(r"(\d+(?:,\d+)?)\s*[–-]\s*(\d+(?:,\d+)?)", parti[0])
        if r:
            return (float(r.group(1).replace(",", ".")) + float(r.group(2).replace(",", "."))) / 2
        return _num_it(parti[0])
    if len(parti) >= 2 and re.search(r"\bg\b", parti[1]) and "ml" not in parti[1].lower():
        return _num_it(parti[1])
    return None


def profilo_nutrizionale(events: list[dict], catalogo_md: str = "") -> dict:
    """Grammi di N, P2O5, K2O al mese (marzo-novembre) dagli interventi del protocollo, esclusi quelli da saltare."""
    npk = catalogo_npk(catalogo_md)
    tot = {k: [0.0] * len(MESI_PROTOCOLLO) for k in "NPK"}
    for ev in events:
        if ev.get("salta"):
            continue
        mese = int(ev["data"][5:7]) - 3
        if not 0 <= mese < len(MESI_PROTOCOLLO):
            continue
        for comp in _split_top(ev.get("prodotti", ""), "+"):
            m = re.match(r"^(.*?)\s*\((.*)\)\s*$", comp.strip())
            if not m:
                continue
            nome, inside = m.group(1), m.group(2)
            r = re.search(r"(\d+)-(\d+)-(\d+)", nome)
            if r:
                valori = tuple(float(x) for x in r.groups())
            else:
                valori = next((v for k, v in npk.items() if k in nome.lower()), None)
            g = _dose_grammi(inside)
            if not valori or not g:
                continue
            for chiave, pct in zip("NPK", valori):
                tot[chiave][mese] += g * pct / 100
    return {"mesi": MESI_PROTOCOLLO, **{k: [round(v, 2) for v in vals] for k, vals in tot.items()}}


def _split_md_row(line: str) -> list[str]:
    parts = [c.strip() for c in line.strip().strip("|").split("|")]
    return [strip_md(p) for p in parts]


def _match_plant_id(essenza: str, stile: str, piante_records: list[dict]) -> str | None:
    """Cerca di collegare un'essenza della matrice a una scheda pianta esistente (supporta nomi file con '|' o '_')."""
    e_low = re.sub(r"\(.*?\)", "", essenza).lower().strip()
    e_tokens = [t for t in re.split(r"[^a-z0-9]+", e_low) if len(t) >= 4]
    if not e_tokens:
        return None
    best_id = None
    best_score = 0
    for p in piante_records:
        fname = p.get("file") or ""
        fmeta = parse_filename_metadata(fname)
        raw_file = re.sub(r"\.md$", "", fname, flags=re.I).replace("|", " ").replace("_", " ")
        hay = " ".join([
            p.get("titolo") or "",
            p.get("sottotitolo") or "",
            p.get("specie") or "",
            p.get("stile") or "",
            fmeta.get("stile") or "",
            fmeta.get("essenza") or "",
            raw_file,
        ]).lower()
        score = sum(1 for tok in e_tokens if tok in hay)
        if stile and stile.lower().split()[0] in hay:
            score += 1
        if score > best_score and score >= len(e_tokens):
            best_score = score
            best_id = p.get("id")
    return best_id


def _parse_matrice_rows(md: str, piante_records: list[dict] | None = None) -> list[dict]:
    """Legge tutte le righe della tabella nel file Shohin Kazari / Matrice Master."""
    clean = _unscape_md(md)
    piante_records = piante_records or []
    headers: list[str] | None = None
    parsed_rows: list[dict] = []

    for line in clean.split("\n"):
        s = line.strip()
        if not s.startswith("|"):
            continue
        cells = _split_md_row(s)
        if not cells:
            continue
        if headers is None:
            headers = [c.lower() for c in cells]
            continue
        if all(re.fullmatch(r":?-+:?", c) for c in cells):
            continue

        row = {headers[i]: cells[i] for i in range(min(len(headers), len(cells)))}
        essenza = row.get("essenza") or row.get("specie") or "Essenza"
        stile = row.get("stile", "")
        in_possesso = row.get("in possesso", "")
        tipologia = row.get("tipologia", "")
        talea = row.get("talea (% succ.)", "")
        margotta = row.get("margotta (% succ.)", "")
        seme_anni = row.get("seme a shohin", "")
        per_pot = row.get("periodo potature", "")
        per_fil = row.get("periodo filatura", "")
        mat_fil = row.get("materiale filatura", "")
        trunk_chop = row.get("trunk chop", "")

        posseduta = in_possesso.lower().startswith("sì") or in_possesso.lower().startswith("si")
        pianta_id = _match_plant_id(essenza, stile, piante_records)

        parsed_rows.append({
            "essenza": essenza,
            "stile": stile,
            "pianta_id": pianta_id,
            "posseduta": posseduta,
            "in_possesso": in_possesso,
            "tipologia": tipologia,
            "talea": talea,
            "margotta": margotta,
            "seme_anni": seme_anni,
            "per_pot": per_pot,
            "per_fil": per_fil,
            "mat_fil": mat_fil,
            "trunk_chop": trunk_chop,
        })
    return parsed_rows


def extract_plant_matrice_operations(
    plant_record: dict,
    matrice_md: str | None,
    all_piante: list[dict] | None = None,
) -> dict | None:
    """Restituisce per la singola pianta le 5 categorie operative dal file Shohin Kazari."""
    if not matrice_md:
        return None
    piante_list = all_piante or [plant_record]
    rows = _parse_matrice_rows(matrice_md, piante_records=piante_list)
    pid = plant_record.get("id")

    matched = [r for r in rows if r.get("pianta_id") == pid]
    if not matched:
        # Fallback sul genere / specie della scheda
        specie_str = (plant_record.get("specie") or plant_record.get("titolo") or "").lower()
        tokens = [t for t in re.split(r"[^a-z0-9]+", specie_str) if len(t) >= 4]
        for r in rows:
            e_low = r["essenza"].lower()
            if tokens and all(tok in e_low for tok in tokens[:2]):
                matched.append(r)

    if not matched:
        return None

    # Se la pianta ha più righe (es. cultivar o stili), uniamo in modo pulito
    r0 = matched[0]

    pot_months: set[int] = set()
    pot_notes: list[str] = []
    fil_months: set[int] = set()
    fil_notes: list[str] = []
    prop_months: set[int] = set()
    prop_notes: list[str] = []
    tc_months: set[int] = set()
    tc_states: list[str] = []
    tc_notes: list[str] = []
    sem_months: set[int] = set()
    sem_notes: list[str] = []

    for r in matched:
        if r["per_pot"]:
            pot_months.update(_extract_months_from_text(r["per_pot"]))
            if r["per_pot"] not in pot_notes:
                pot_notes.append(r["per_pot"])

        if r["per_fil"]:
            fil_months.update(_extract_months_from_text(r["per_fil"]))
            lbl = r["per_fil"] + (f" · Materiale: {r['mat_fil']}" if r["mat_fil"] else "")
            if lbl not in fil_notes:
                fil_notes.append(lbl)

        talea, margotta = r["talea"], r["margotta"]
        has_talea = bool(talea and talea != "—" and not talea.lower().startswith("molto bassa (~5%)"))
        has_margotta = bool(margotta and margotta != "—")
        if has_talea or has_margotta:
            pm = set(_extract_months_from_text("primavera estate"))
            if "post-fioritura" in (r["per_pot"] or "").lower():
                pm.update([6, 7])
            prop_months.update(pm)
            tec = " / ".join([x for x in (
                f"Talea ({talea})" if has_talea else "",
                f"Margotta ({margotta})" if has_margotta else "",
            ) if x])
            if tec and tec not in prop_notes:
                prop_notes.append(tec)
        elif (talea or margotta):
            txt_na = f"Talea: {talea or '—'} · Margotta: {margotta or '—'}"
            if txt_na not in prop_notes:
                prop_notes.append(txt_na)

        tc_val = r["trunk_chop"] or ""
        if tc_val:
            if tc_val not in tc_states:
                tc_states.append(tc_val)
            stile_txt = r["stile"] or plant_record.get("stile") or ""
            if tc_val.lower().startswith(("sì", "si")):
                tc_months.update([3, 4, 5, 6])
                note = f"Stato da Matrice: {tc_val}" + (f" · Stile: {stile_txt}" if stile_txt else "") + " · Finestra operativa: Mar – Giu"
            else:
                note = f"Stato da Matrice: {tc_val}" + (f" · Stile: {stile_txt}" if stile_txt else "")
            if note not in tc_notes:
                tc_notes.append(note)

        if r["seme_anni"] and r["seme_anni"] != "—":
            sem_months.update([2, 3, 4, 10, 11])
            s_note = f"Stima da seme a Shohin: {r['seme_anni']}" + (f" · {r['tipologia']}" if r["tipologia"] else "")
            if s_note not in sem_notes:
                sem_notes.append(s_note)

    tc_state_label = " / ".join(tc_states) if tc_states else ""
    tc_span = _format_month_span(sorted(tc_months))
    if tc_state_label and tc_span:
        tc_summary = f"{tc_span} ({tc_state_label})"
    elif tc_state_label:
        tc_summary = tc_state_label
    else:
        tc_summary = tc_span or "Non indicato"

    # Estrae eventuali linee guida operative per specie dalla scheda Markdown della pianta
    scheda_notes: dict[str, list[str]] = {
        "potatura": [],
        "filatura": [],
        "propagazione": [],
        "trunk_chop": [],
        "semina": [],
    }
    for sec in plant_record.get("sezioni") or []:
        stitle = (sec.get("title") or "").lower()
        if not any(k in stitle for k in ("fisiolog", "linee guida", "eccezion", "note", "interventi")):
            continue
        for node in _walk(sec.get("items") or []):
            k_raw = (node.get("key") or "").strip()
            v_raw = (node.get("value") or "").strip()
            t_raw = (node.get("text") or "").strip()
            kl = k_raw.lower()
            if not k_raw:
                continue
            # Salta gli interventi datati (es. 2027-03-01 | ...)
            if _parse_pipe_intervento(strip_md(t_raw)) or _extract_iso_dates(k_raw):
                continue
            val_clean = strip_md(v_raw) if v_raw else ""
            if not val_clean:
                continue
            if "potatur" in kl:
                if val_clean not in scheda_notes["potatura"]:
                    scheda_notes["potatura"].append(val_clean)
            elif "filatur" in kl:
                if val_clean not in scheda_notes["filatura"]:
                    scheda_notes["filatura"].append(val_clean)
            elif "legno secco" in kl or "jin" in kl or "shari" in kl:
                lbl_ls = f"Legno Secco (Jin & Shari): {val_clean}"
                if lbl_ls not in scheda_notes["potatura"]:
                    scheda_notes["potatura"].append(lbl_ls)
            elif "rinvas" in kl:
                lbl_rn = f"Rinvaso: {val_clean}"
                if lbl_rn not in scheda_notes["potatura"]:
                    scheda_notes["potatura"].append(lbl_rn)
            elif "propagaz" in kl or "margott" in kl or "tale" in kl:
                if val_clean not in scheda_notes["propagazione"]:
                    scheda_notes["propagazione"].append(val_clean)
            elif "trunk chop" in kl or "capitozz" in kl:
                if val_clean not in scheda_notes["trunk_chop"]:
                    scheda_notes["trunk_chop"].append(val_clean)
            elif "semin" in kl or "stratificaz" in kl:
                if val_clean not in scheda_notes["semina"]:
                    scheda_notes["semina"].append(val_clean)

    return {
        "essenza": r0["essenza"],
        "stile": r0["stile"] or plant_record.get("stile") or "",
        "categorie": {
            "potatura": {
                "mesi": sorted(pot_months),
                "periodo_testo": _format_month_span(sorted(pot_months)) or "Non indicato",
                "dettaglio": " · ".join(pot_notes),
                "note_scheda": scheda_notes["potatura"],
            },
            "filatura": {
                "mesi": sorted(fil_months),
                "periodo_testo": _format_month_span(sorted(fil_months)) or "Non indicato",
                "dettaglio": " · ".join(fil_notes),
                "note_scheda": scheda_notes["filatura"],
            },
            "propagazione": {
                "mesi": sorted(prop_months),
                "periodo_testo": _format_month_span(sorted(prop_months)) or "Non indicata",
                "dettaglio": " · ".join(prop_notes),
                "note_scheda": scheda_notes["propagazione"],
            },
            "trunk_chop": {
                "mesi": sorted(tc_months),
                "periodo_testo": tc_summary,
                "stato": tc_state_label,
                "dettaglio": " · ".join(tc_notes),
                "note_scheda": scheda_notes["trunk_chop"],
            },
            "semina": {
                "mesi": sorted(sem_months),
                "periodo_testo": _format_month_span(sorted(sem_months)) or "Non indicata",
                "dettaglio": " · ".join(sem_notes),
                "note_scheda": scheda_notes["semina"],
            },
        },
    }


def _merge_essence_month_entry(
    target_list: list[dict],
    base_info: dict,
    m_num: int,
    dettaglio: str,
):
    for existing in target_list:
        if existing["essenza"] == base_info["essenza"] and existing["stile"] == base_info["stile"]:
            if m_num not in existing["mesi"]:
                existing["mesi"].append(m_num)
                existing["mesi"].sort()
                existing["periodo_mesi"] = _format_month_span(existing["mesi"])
            if dettaglio and dettaglio not in existing["dettagli"]:
                existing["dettagli"].append(dettaglio)
                existing["dettaglio"] = " · ".join(existing["dettagli"])
            return

    target_list.append({
        **base_info,
        "mesi": [m_num],
        "periodo_mesi": _format_month_span([m_num]),
        "dettagli": [dettaglio] if dettaglio else [],
        "dettaglio": dettaglio,
    })


def parse_matrice_guidance(md: str, piante_records: list[dict] | None = None) -> dict[int, dict[str, list[dict]]]:
    """Estrae dalla Matrice Master le finestre mensili per filatura, potatura, propagazione, trunk chop e semina."""
    rows = _parse_matrice_rows(md, piante_records=piante_records)
    by_month: dict[int, dict[str, list[dict]]] = {
        m: {"filatura": [], "potatura": [], "propagazione": [], "trunk_chop": [], "semina": []}
        for m in range(1, 13)
    }

    for r in rows:
        base_info = {
            "essenza": r["essenza"],
            "stile": r["stile"],
            "pianta_id": r["pianta_id"],
            "posseduta": r["posseduta"],
            "in_possesso": r["in_possesso"],
        }

        for m_num in _extract_months_from_text(r["per_fil"]):
            _merge_essence_month_entry(
                by_month[m_num]["filatura"],
                base_info,
                m_num,
                f"{r['per_fil']}" + (f" · {r['mat_fil']}" if r["mat_fil"] else ""),
            )

        for m_num in _extract_months_from_text(r["per_pot"]):
            _merge_essence_month_entry(
                by_month[m_num]["potatura"],
                base_info,
                m_num,
                r["per_pot"],
            )

        talea, margotta = r["talea"], r["margotta"]
        has_talea = bool(talea and talea != "—" and not talea.lower().startswith("molto bassa (~5%)"))
        has_margotta = bool(margotta and margotta != "—")
        if has_talea or has_margotta:
            prop_months = _extract_months_from_text("primavera estate")
            if "post-fioritura" in (r["per_pot"] or "").lower():
                prop_months = sorted(set(prop_months + [6, 7]))
            tecniche = " / ".join([x for x in (
                f"Talea ({talea})" if has_talea else "",
                f"Margotta ({margotta})" if has_margotta else "",
            ) if x])
            for m_num in prop_months:
                _merge_essence_month_entry(
                    by_month[m_num]["propagazione"],
                    base_info,
                    m_num,
                    tecniche or r["tipologia"],
                )

        if r["trunk_chop"] and r["trunk_chop"].lower().startswith(("sì", "si")):
            for m_num in [3, 4, 5, 6]:
                _merge_essence_month_entry(
                    by_month[m_num]["trunk_chop"],
                    base_info,
                    m_num,
                    f"Trunk chop: {r['trunk_chop']} · Finestra ripresa vegetativa (mar–giu)",
                )

        if r["seme_anni"] and r["seme_anni"] != "—":
            for m_num in [2, 3, 4, 10, 11]:
                _merge_essence_month_entry(
                    by_month[m_num]["semina"],
                    base_info,
                    m_num,
                    f"Stima seme → Shohin: {r['seme_anni']}" + (f" ({r['tipologia']})" if r["tipologia"] else ""),
                )

    return by_month


def build_calendar_payload(
    piante_records: list[dict],
    prontuario_md: str | None = None,
    matrice_md: str | None = None,
    aux_found: list[str] | None = None,
) -> dict:
    """Aggrega interventi delle schede pianta, prontuario fertirrigazioni e linee guida mensili."""
    events_by_date: dict[str, list[dict]] = {}
    periods: list[dict] = []
    plant_notes_by_id: dict[str, list[str]] = {}

    def add_day_event(iso_date: str, ev: dict):
        events_by_date.setdefault(iso_date, []).append(ev)

    for p in piante_records:
        pid = p["id"]
        titolo_pianta = p.get("titolo") or pid
        stile = p.get("stile") or ""
        sezioni = p.get("sezioni") or []
        plant_notes_by_id[pid] = _collect_physiological_notes(sezioni)

        for sec in sezioni:
            if not _is_interventi_section(sec.get("title", "")):
                continue

            for item in _extract_user_interventi([sec]):
                voce_titolo = item["titolo"]
                voce_dettaglio = item["dettaglio"]
                dates = item["date"]
                months = item["mesi"]

                if dates:
                    for iso in dates:
                        add_day_event(iso, {
                            "data": iso,
                            "fonte": "pianta",
                            "categoria": "intervento",
                            "pianta_id": pid,
                            "pianta_titolo": titolo_pianta,
                            "stile": stile,
                            "titolo": voce_titolo,
                            "dettaglio": voce_dettaglio,
                        })
                elif months:
                    periods.append({
                        "fonte": "pianta",
                        "categoria": "intervento",
                        "pianta_id": pid,
                        "pianta_titolo": titolo_pianta,
                        "stile": stile,
                        "titolo": voce_titolo,
                        "dettaglio": voce_dettaglio,
                        "periodo_testo": voce_titolo if not voce_dettaglio else f"{voce_titolo} — {voce_dettaglio}",
                        "mesi": months,
                    })

    prontuario_daily: list[dict] = []
    if prontuario_md:
        if is_protocollo_per_gruppo(prontuario_md):
            p_daily, p_periods = assegna_protocollo(parse_protocollo_gruppi(prontuario_md), piante_records), []
        else:
            p_daily, p_periods = parse_prontuario_markdown(prontuario_md)
        prontuario_daily = p_daily
        for ev in p_daily:
            add_day_event(ev["data"], ev)
        periods.extend(p_periods)

    for iso, day_list in events_by_date.items():
        cur_dt = dt.date.fromisoformat(iso)
        nearby_fert = []
        for fev in prontuario_daily:
            if fev["data"] == iso:
                continue
            f_dt = dt.date.fromisoformat(fev["data"])
            diff = (f_dt - cur_dt).days
            if -14 <= diff <= 14:
                nearby_fert.append({
                    "data": fev["data"],
                    "giorni_offset": diff,
                    "titolo": fev["titolo"],
                    "dettaglio": fev["dettaglio"],
                })
        for ev in day_list:
            if ev.get("fonte") == "pianta":
                ev["concimazioni_vicine"] = nearby_fert[:5]
                ev["note_fisiologiche"] = plant_notes_by_id.get(ev.get("pianta_id", ""), [])[:3]
            elif ev.get("fonte") == "prontuario":
                ev["piante_in_periodo"] = [
                    {
                        "pianta_id": per["pianta_id"],
                        "pianta_titolo": per["pianta_titolo"],
                        "titolo": per["titolo"],
                        "periodo_testo": per["periodo_testo"],
                    }
                    for per in periods
                    if per.get("fonte") == "pianta" and cur_dt.month in per.get("mesi", [])
                ][:8]

    for iso in events_by_date:
        events_by_date[iso].sort(key=lambda x: (0 if x.get("fonte") == "pianta" else 1, x.get("titolo", "")))

    monthly_guidance = (
        parse_matrice_guidance(matrice_md, piante_records=piante_records)
        if matrice_md
        else {m: {"filatura": [], "potatura": [], "propagazione": [], "trunk_chop": [], "semina": []} for m in range(1, 13)}
    )

    return {
        "events_by_date": events_by_date,
        "periods": periods,
        "monthly_guidance": monthly_guidance,
        "aux_found": aux_found or [],
    }


def _is_rilevazioni_section_title(title: str) -> bool:
    t = title.lower().strip()
    return any(k in t for k in ("rilevazion", "target", "dimension"))


COLT_CHIAVI = ("modalità coltivazione", "modalita coltivazione", "tipologia", "materiale", "forma", "dimensioni",
               "larghezza", "altezza", "profondità", "profondita", "capacità", "capacita", "vaso da kazari",
               "vaso kazari", "vaso definitivo", "storico", "contenitore attuale")


def _is_sezione_coltivazione(title: str) -> bool:
    t = (title or "").lower().strip()
    if any(k in t for k in ("tassonom", "botanich", "rilevazion", "target", "dimension", "classe", "misurazion",
                            "substrato", "composizione miscela", "interventi")) or _is_stile_section_title(t):
        return False
    return _is_coltivazione_section_title(t)


def titolo_sezione_coltivazione(sections: list[dict]) -> str | None:
    """Sezione dei vasi: preferisce quella chiamata 'Coltivazione', altrimenti la prima tra Bonsai/Hardware/Vaso."""
    cand = [s["title"] for s in sections if _is_sezione_coltivazione(s.get("title", ""))]
    return next((t for t in cand if "coltivazion" in t.lower()), cand[0] if cand else None)


def conserva_voci(old_md: str, section_title: str, new_body: str) -> str:
    """Riporta nel nuovo testo le voci della vecchia sezione che il modulo di modifica non conosce."""
    if _is_rilevazioni_section_title(section_title):
        stesso, noti = _is_rilevazioni_section_title, _REL_CHIAVI + _REL_GRUPPI
    elif _is_stile_section_title(section_title):
        stesso, noti = _is_stile_section_title, ("stile", "descrizione", "altezza rami", "trunk chop")
    elif _is_sezione_coltivazione(section_title):
        stesso, noti = _is_sezione_coltivazione, COLT_CHIAVI
    else:
        return new_body
    sec = next((s for s in parse_markdown(old_md)["sezioni"] if stesso(s.get("title", ""))), None)
    if not sec:
        return new_body
    presenti = {m.strip().lower() for m in re.findall(r"\*\*(.+?):\*\*", new_body)}
    righe = {re.sub(r"^\s*[-*+]\s+", "", r).replace("**", "").strip() for r in new_body.split("\n")}

    def ignote(nodes):
        out = []
        for n in nodes:
            k = (n.get("key") or "").strip().lower()
            if stesso is _is_sezione_coltivazione and k.startswith("storico"):
                continue  # lo storico vasi viene riscritto per intero
            gruppo = k in _REL_GRUPPI and not n.get("value")
            gestita = k in presenti or (k.startswith(noti) and not k.startswith("altezza totale dal"))
            testo = (n.get("text") or "").replace("**", "").strip()
            if gruppo or gestita:
                out.extend(ignote(n.get("children") or []))
            elif k or testo not in righe:
                out.append(n)
        return out

    extra = _render_nodes(ignote(sec.get("items") or []))
    return "\n".join([new_body.rstrip(), *extra]) if extra else new_body


def update_header_md(md: str, titolo: str, stile: str = "", fascia: str = "") -> str:
    """Aggiorna la riga H1 '# Titolo — Stile / Fascia' nel file Markdown."""
    cleaned = md.lstrip("\ufeff").replace("\r\n", "\n")
    lines = cleaned.split("\n")
    clean_title = titolo.strip() or "Senza titolo"
    sub_parts = [p.strip() for p in (stile, fascia) if p and p.strip()]
    new_h1 = f"# {clean_title} — {' / '.join(sub_parts)}" if sub_parts else f"# {clean_title}"

    out: list[str] = []
    replaced = False
    for line in lines:
        stripped = line.lstrip()
        if H1.match(stripped) and not stripped.startswith("##"):
            if not replaced:
                out.append(new_h1)
                replaced = True
            continue
        out.append(line)

    if replaced:
        return "\n".join(out)

    body = "\n".join(out).lstrip("\n")
    return f"{new_h1}\n\n{body}" if body else f"{new_h1}\n"


def update_section_md(md: str, section_title: str, body_md: str) -> str:
    """Sostituisce o crea una sezione '##' nel file Markdown preservando il resto del documento."""
    normalized_body = body_md.replace("\r\n", "\n").strip()
    lines = md.replace("\r\n", "\n").split("\n")
    target_low = section_title.strip().lower()

    sec_start = None
    sec_end = len(lines)
    matched_header = None

    for idx, line in enumerate(lines):
        m = H2.match(line)
        if m and not line.startswith("###"):
            raw_h2 = m.group(1).strip()
            clean_h2 = NUM_PREFIX.sub("", raw_h2).strip()
            if sec_start is not None:
                sec_end = idx
                break
            if (
                clean_h2.lower() == target_low
                or raw_h2.lower() == target_low
                or (_is_rilevazioni_section_title(target_low) and _is_rilevazioni_section_title(clean_h2))
                or (_is_stile_section_title(target_low) and _is_stile_section_title(clean_h2))
                or (any(k in target_low for k in ("tassonom", "botanich")) and any(k in clean_h2.lower() for k in ("tassonom", "botanich")))
            ):
                sec_start = idx
                matched_header = line

    body_lines = normalized_body.split("\n") if normalized_body else []

    if sec_start is not None:
        replacement = [matched_header]
        if body_lines:
            replacement.append("")
            replacement.extend(body_lines)
        replacement.append("")
        new_lines = lines[:sec_start] + replacement + lines[sec_end:]
        out = "\n".join(new_lines)
        return re.sub(r"\n{3,}", "\n\n", out).strip() + "\n"

    max_num = 0
    for line in lines:
        m = H2.match(line)
        if m:
            nm = re.match(r"^(\d+)\s*[.)]\s*", m.group(1).strip())
            if nm:
                max_num = max(max_num, int(nm.group(1)))

    header_title = section_title.strip() or "Rilevazioni & Target Dimensionale"
    header = f"## {max_num + 1}. {header_title}" if max_num > 0 and not NUM_PREFIX.match(header_title) else f"## {header_title}"
    extra = [header]
    if body_lines:
        extra.append("")
        extra.extend(body_lines)
    base_txt = "\n".join(lines).rstrip()
    return f"{base_txt}\n\n" + "\n".join(extra) + "\n"


BONSAI_SIZE_TARGETS: dict[str, dict[str, str]] = {
    "keshitsubo": {
        "taglia": "Keshitsubo",
        "label": "≤ 7 cm — Keshitsubo",
        "altezza": "≤ 7 cm (Standard Keshitsubo)",
        "tronco": "Ø 0,8 – 1,5 cm (rapporto ~1:6)",
        "nebari": "Ø 1,2 – 2,2 cm",
    },
    "mame": {
        "taglia": "Mame",
        "label": "7 – 15 cm — Mame",
        "altezza": "≤ 15 cm (7–15 cm, Standard Mame)",
        "tronco": "Ø 1,5 – 2,5 cm (rapporto ~1:6)",
        "nebari": "Ø 2,2 – 3,8 cm",
    },
    "shohin": {
        "taglia": "Shohin",
        "label": "15 – 20 cm — Shohin",
        "altezza": "≤ 20 cm (15–20 cm, Standard Shohin)",
        "tronco": "Ø 2,5 – 3,5 cm (rapporto ~1:6)",
        "nebari": "Ø 3,5 – 5,5 cm",
    },
    "komono": {
        "taglia": "Komono",
        "label": "20 – 25 cm — Komono",
        "altezza": "≤ 25 cm (20–25 cm, Standard Komono)",
        "tronco": "Ø 3,0 – 4,5 cm (rapporto ~1:6)",
        "nebari": "Ø 4,5 – 6,5 cm",
    },
    "katade-mochi": {
        "taglia": "Katade-mochi",
        "label": "25 – 35 cm — Katade-mochi",
        "altezza": "≤ 35 cm (25–35 cm, Standard Katade-mochi)",
        "tronco": "Ø 4,0 – 6,0 cm (rapporto ~1:6)",
        "nebari": "Ø 6,0 – 9,0 cm",
    },
    "chuhin": {
        "taglia": "Chuhin",
        "label": "35 – 45 cm — Chuhin",
        "altezza": "≤ 45 cm (35–45 cm, Standard Chuhin)",
        "tronco": "Ø 5,5 – 7,5 cm (rapporto ~1:6)",
        "nebari": "Ø 8,0 – 11,5 cm",
    },
    "omono": {
        "taglia": "Omono",
        "label": "45 – 80 cm — Omono / Dai",
        "altezza": "45 – 80 cm (Standard Omono / Dai)",
        "tronco": "Ø 7,5 – 13,0 cm (rapporto ~1:6)",
        "nebari": "Ø 11,0 – 20,0 cm",
    },
    "hachi-uye": {
        "taglia": "Hachi-uye",
        "label": "102 – 152 cm — Hachi-uye",
        "altezza": "102 – 152 cm (Standard Hachi-uye)",
        "tronco": "Ø 17,0 – 25,0 cm (rapporto ~1:6)",
        "nebari": "Ø 26,0 – 38,0 cm",
    },
    "imperial": {
        "taglia": "Imperial",
        "label": "152 – 203 cm — Imperial",
        "altezza": "152 – 203 cm (Standard Imperial)",
        "tronco": "Ø 25,0 – 34,0 cm (rapporto ~1:6)",
        "nebari": "Ø 38,0 – 51,0 cm",
    },
}


def resolve_size_target_preset(taglia_or_cat: str | None) -> dict[str, str] | None:
    raw = (taglia_or_cat or "").strip().lower()
    if not raw:
        return None
    for key, spec in BONSAI_SIZE_TARGETS.items():
        if key in raw or spec["taglia"].lower() in raw:
            return spec
    if "hachi" in raw:
        return BONSAI_SIZE_TARGETS["hachi-uye"]
    if "dai" in raw:
        return BONSAI_SIZE_TARGETS["omono"]
    return None


def _clean_val_or_empty(val: str | None) -> str:
    s = str(val or "").strip()
    if not s or re.fullmatch(r"(\[da (rilevare|definire|calcolare|verificare)\]|da rilevare|n/d|nd|-|—)", s, flags=re.I):
        return ""
    return s


_REL_CHIAVI = (
    "altezza totale", "altezza attuale", "altezza tronco", "ingombro orizzontale",
    "larghezza tronco", "calibro tronco", "calibro base", "larghezza nebari", "largezza nebari",
    "data rilevazione", "data inserimento", "note anatomiche", "impostazione strutturale",
    "classe", "taglia", "categoria taglia", "target altezza finale", "altezza target",
    "target calibro tronco", "target calibro tonco", "target calibro base", "età certa", "eta certa",
    "età stimata", "eta stimata",
)
_REL_GRUPPI = ("target", "rilevazioni attuali")


def _leftover(nodes: list[dict], usati: list[str]) -> list[dict]:
    """Voci che lo schema dell'app non rappresenta: vanno conservate così come sono."""
    out: list[dict] = []
    for n in nodes or []:
        k = (n.get("key") or "").strip().lower()
        v = _clean_val_or_empty(n.get("value"))
        if k.startswith("larghezza nebari (calibro)"):
            continue  # parametro rimosso dalle Misurazioni
        figli = _leftover(n.get("children") or [], usati)
        if k in _REL_GRUPPI and not v:
            out.extend(figli)
            continue
        noto = k.startswith(_REL_CHIAVI) and not k.startswith("altezza totale dal")
        assorbito = noto and (not v or v in usati)
        if not assorbito:
            out.append({**n, "children": figli})
        else:
            out.extend(figli)
    return out


def _render_nodes(nodes: list[dict], livello: int = 0) -> list[str]:
    lines: list[str] = []
    for n in nodes or []:
        pad = "  " * livello
        testo = n.get("text") or ""
        if n.get("key"):
            corpo = f"**{n['key']}:** {n.get('value') or ''}".rstrip()
        else:
            corpo = testo or n.get("value") or ""
        if n.get("plain") and (not n.get("key") or testo.startswith(("#", "|", ">"))):
            lines.append(testo)
        else:
            lines.append(f"{pad}- {corpo}")
        lines.extend(_render_nodes(n.get("children") or [], livello + 1))
    return lines


def normalize_rilevazioni_section_items(sections: list[dict], categoria: str | None) -> None:
    """Normalizza e riordina la sezione Rilevazioni & Target Dimensionale in-place:
    1. 'Target' in cima con Taglia, Target Altezza Finale, Target Calibro Tronco, Larghezza Nebari
    2. 'Rilevazioni Attuali' subito sotto (4 misure principali + Note Anatomiche in fondo)
    """
    preset = resolve_size_target_preset(categoria)

    for sec in sections:
        if not _is_rilevazioni_section_title(sec.get("title", "")):
            continue

        vals_by_key: dict[str, str] = {}
        extra_notes: list[str] = []

        def collect(nodes: list[dict]):
            for n in nodes or []:
                k_raw = (n.get("key") or "").strip()
                v_raw = (n.get("value") or "").strip()
                k_low = k_raw.lower()
                if k_raw and v_raw:
                    if k_low in ("altezza totale", "altezza attuale"):
                        if not _clean_val_or_empty(vals_by_key.get("altezza totale")):
                            vals_by_key["altezza totale"] = _clean_val_or_empty(v_raw)
                    elif k_low.startswith("altezza totale (chioma"):
                        if not _clean_val_or_empty(vals_by_key.get("altezza totale")):
                            vals_by_key["altezza totale"] = _clean_val_or_empty(v_raw)
                    elif k_low in ("altezza tronco",):
                        if not _clean_val_or_empty(vals_by_key.get("altezza tronco")):
                            vals_by_key["altezza tronco"] = _clean_val_or_empty(v_raw)
                    elif k_low.startswith("altezza tronco / struttura"):
                        if not _clean_val_or_empty(vals_by_key.get("altezza tronco")):
                            vals_by_key["altezza tronco"] = _clean_val_or_empty(v_raw)
                    elif k_low.startswith("ingombro orizzontale"):
                        vals_by_key["ingombro orizzontale"] = _clean_val_or_empty(v_raw)
                    elif k_low.startswith("larghezza tronco") or k_low.startswith("calibro tronco") or k_low.startswith("calibro base"):
                        if not _clean_val_or_empty(vals_by_key.get("larghezza tronco (calibro)")):
                            vals_by_key["larghezza tronco (calibro)"] = _clean_val_or_empty(v_raw)
                    elif k_low.startswith("data rilevazione") or k_low == "data inserimento":
                        if not _clean_val_or_empty(vals_by_key.get("data rilevazione")):
                            vals_by_key["data rilevazione"] = _clean_val_or_empty(v_raw)
                    elif k_low.startswith("note anatomiche"):
                        cv = _clean_val_or_empty(v_raw)
                        if cv:
                            vals_by_key["note anatomiche"] = cv
                    elif k_low.startswith("impostazione strutturale"):
                        cv = _clean_val_or_empty(v_raw)
                        if cv:
                            extra_notes.append(cv)
                    elif k_low in ("classe", "taglia", "categoria taglia"):
                        vals_by_key["taglia"] = _clean_val_or_empty(v_raw)
                    elif k_low in ("target altezza finale", "altezza target"):
                        vals_by_key["target altezza finale"] = _clean_val_or_empty(v_raw)
                    elif k_low in ("target calibro tronco", "target calibro tonco"):
                        vals_by_key["target calibro tronco"] = _clean_val_or_empty(v_raw)
                    elif k_low in ("larghezza nebari", "largezza nebari", "target calibro base"):
                        vals_by_key["larghezza nebari"] = _clean_val_or_empty(v_raw)
                    elif k_low in ("età certa", "eta certa"):
                        vals_by_key["età certa"] = _clean_val_or_empty(v_raw)
                    elif k_low in ("età stimata", "eta stimata"):
                        vals_by_key["età stimata"] = _clean_val_or_empty(v_raw)
                if n.get("children"):
                    collect(n["children"])

        collect(sec.get("items") or [])

        # Se nel documento o nel form è stata scelta una Taglia specifica, ha priorità
        chosen_preset = resolve_size_target_preset(vals_by_key.get("taglia")) or preset

        note_anat = vals_by_key.get("note anatomiche", "")
        if extra_notes:
            joined_extra = "; ".join(x for x in extra_notes if x not in note_anat)
            if joined_extra:
                note_anat = f"{note_anat}; {joined_extra}".strip("; ").strip()

        taglia_val = (chosen_preset["taglia"] if chosen_preset else vals_by_key.get("taglia")) or "[Da rilevare]"
        # Un target scritto a mano vince; quelli standard seguono la Taglia scelta
        def target(campo: str, chiave: str) -> str:
            mio = vals_by_key.get(chiave) or ""
            standard = {s[campo] for s in BONSAI_SIZE_TARGETS.values()}
            if mio and mio not in standard:
                return mio
            return (chosen_preset[campo] if chosen_preset else mio) or "[Da rilevare]"

        target_h_val = target("altezza", "target altezza finale")
        target_t_val = target("tronco", "target calibro tronco")
        target_n_val = target("nebari", "larghezza nebari")

        target_children = [
            {"key": "Taglia", "value": taglia_val, "children": []},
            {"key": "Target Altezza Finale", "value": target_h_val, "children": []},
            {"key": "Target Calibro Tronco", "value": target_t_val, "children": []},
            {"key": "Larghezza Nebari", "value": target_n_val, "children": []},
        ]

        current_children = [
            {"key": "Data Rilevazione", "value": vals_by_key.get("data rilevazione") or dt.date.today().isoformat(), "children": []},
            {"key": "Altezza Totale", "value": vals_by_key.get("altezza totale") or "[Da rilevare]", "children": []},
            {"key": "Altezza Tronco", "value": vals_by_key.get("altezza tronco") or "[Da rilevare]", "children": []},
            {"key": "Ingombro Orizzontale", "value": vals_by_key.get("ingombro orizzontale") or "[Da rilevare]", "children": []},
            {"key": "Larghezza Tronco (Calibro)", "value": vals_by_key.get("larghezza tronco (calibro)") or "[Da rilevare]", "children": []},
            *(
                [{"key": "Età Certa", "value": vals_by_key["età certa"], "children": []}]
                if vals_by_key.get("età certa")
                else (
                    [{"key": "Età Stimata", "value": vals_by_key["età stimata"], "children": []}]
                    if vals_by_key.get("età stimata")
                    else []
                )
            ),
            {"key": "Note Anatomiche", "value": note_anat or "[Da rilevare]", "children": []},
        ]

        usati = [c["value"] for c in target_children + current_children]
        usati += [taglia_val.lower(), *note_anat.split("; ")]
        extra = _leftover(sec.get("items") or [], usati)
        sec["items"] = [
            {"key": "Target", "value": "", "children": target_children},
            {"key": "Rilevazioni Attuali", "value": "", "children": current_children},
            *extra,
        ]


def ensure_auto_target_in_markdown(md: str, categoria: str | None) -> str:
    """Aggiorna automaticamente nel Markdown grezzo la sezione Rilevazioni & Target Dimensionale
    calcolando Target Altezza Finale, Target Calibro Tronco e Larghezza Nebari in base alla Taglia."""
    parsed = parse_markdown(md)
    effective_cat = categoria or parsed.get("categoria")
    normalize_rilevazioni_section_items(parsed["sezioni"], effective_cat)

    rel_sec = next((s for s in parsed["sezioni"] if _is_rilevazioni_section_title(s.get("title", ""))), None)
    if not rel_sec:
        return md

    # Se l'utente ha selezionato una nuova Taglia in Target, aggiorna anche eventuali campi Categoria in Tassonomia
    chosen_taglia = None
    for grp in rel_sec.get("items") or []:
        if (grp.get("key") or "").lower() == "target":
            for ch in grp.get("children") or []:
                if (ch.get("key") or "").lower() in ("classe", "taglia"):
                    cv = _clean_val_or_empty(ch.get("value"))
                    if cv:
                        chosen_taglia = cv
                    break

    new_body = "\n".join(_render_nodes(rel_sec.get("items") or []))
    updated = update_section_md(md, rel_sec["title"], new_body)

    if chosen_taglia:
        updated = re.sub(
            r"(?im)^(\s*[-*]\s*\*\*Categoria(?:\s*/\s*Taglia)?:\*\*\s*).*$",
            rf"\g<1>{chosen_taglia}",
            updated,
        )

    return updated


BONSAI_STYLE_SPECS: dict[str, dict[str, str | float]] = {
    "chokkan": {
        "stile": "Chokkan",
        "label": "Chokkan — Eretto Formale",
        "descrizione": "Tronco perfettamente dritto e conico con apice centrato sul nebari; palchi alternati e simmetrici che si accorciano progressivamente verso la cima.",
        "branch_min_pct": 0.22,
        "branch_max_pct": 0.30,
        "branch_note": "1° ramo (sashi-eda) a ~1/4–1/3 dell'altezza; 2° ramo opposto più in alto, 3° di profondità.",
        "trunk_chop_default": "Spesso richiesto su materiale grezzo per creare conicità marcata e movimento apicale.",
    },
    "moyogi": {
        "stile": "Moyogi",
        "label": "Moyogi — Eretto Informale",
        "descrizione": "Tronco sinuoso a S con conicità armonica e apice allineato sopra il nebari; rami principali inseriti sull'esterno delle curve.",
        "branch_min_pct": 0.22,
        "branch_max_pct": 0.32,
        "branch_note": "1° ramo sull'esterno della prima curva principale (~22–32% dell'altezza).",
        "trunk_chop_default": "Consigliato su pre-bonsai vigorosi per impostare la prima curva e la conicità.",
    },
    "shakan": {
        "stile": "Shakan",
        "label": "Shakan — Inclinato",
        "descrizione": "Tronco inclinato nettamente da un lato (15°–45°) con radici ancorate sul lato opposto e 1° ramo di bilanciamento.",
        "branch_min_pct": 0.20,
        "branch_max_pct": 0.30,
        "branch_note": "1° ramo di contrappeso opposto all'inclinazione a ~20–30% dell'altezza.",
        "trunk_chop_default": "Utile se si parte da fusto alto per ricostruire l'apice inclinato.",
    },
    "kengai": {
        "stile": "Kengai",
        "label": "Kengai — Cascata",
        "descrizione": "Tronco che ricade ben oltre il fondo del vaso come un albero abbarbicato su una scogliera; chioma principale sviluppata verso il basso.",
        "branch_min_pct": 0.12,
        "branch_max_pct": 0.22,
        "branch_note": "Punto di piega e primo ramo guida vicino al bordo vaso (12–22% della quota verticale).",
        "trunk_chop_default": "Generalmente non richiesto (si sfrutta l'allungamento apicale da piegare verso il basso).",
    },
    "han_kengai": {
        "stile": "Han-Kengai",
        "label": "Han-Kengai — Semicascata",
        "descrizione": "Tronco proiettato orizzontalmente oltre il bordo del vaso senza scendere sotto la base del contenitore, con corona apicale compatta.",
        "branch_min_pct": 0.15,
        "branch_max_pct": 0.25,
        "branch_note": "Ramo principale di proiezione orizzontale vicino al bordo vaso (~15–25% della quota).",
        "trunk_chop_default": "Raramente necessario; si privilegia filatura e tiranti precoci.",
    },
    "fukinagashi": {
        "stile": "Fukinagashi",
        "label": "Fukinagashi — Battuto dal Vento",
        "descrizione": "Tronco e tutti i rami direzionati dalla stessa parte a simulare l'azione costante dei venti dominanti.",
        "branch_min_pct": 0.20,
        "branch_max_pct": 0.35,
        "branch_note": "Rami principali orientati sottovento a partire da ~20–35% dell'altezza.",
        "trunk_chop_default": "Opzionale; utile solo per ridurre fusti troppo rigidi.",
    },
    "bunjingi": {
        "stile": "Bunjingi",
        "label": "Bunjingi — Letterato",
        "descrizione": "Tronco esile, slanciato e privo di rami nella parte inferiore, con chioma essenziale e leggera concentrata nel terzo superiore.",
        "branch_min_pct": 0.58,
        "branch_max_pct": 0.72,
        "branch_note": "1° ramo alto nel terzo superiore (~58–72% dell'altezza) con fusto inferiore pulito.",
        "trunk_chop_default": "Non tipico (si preserva la lunghezza e la sinuosità del tronco slanciato).",
    },
    "hokidachi": {
        "stile": "Hokidachi",
        "label": "Hokidachi — Scopa Rovesciata",
        "descrizione": "Tronco dritto che si divide a raggiera da un unico punto formando una chioma emisferica fitta e fine.",
        "branch_min_pct": 0.30,
        "branch_max_pct": 0.40,
        "branch_note": "Punto di biforcazione primaria a ~1/3 dell'altezza (30–40%).",
        "trunk_chop_default": "Spesso richiesto a 1/3 dell'altezza per stimolare la corona radiale.",
    },
    "sokan": {
        "stile": "Sokan",
        "label": "Sokan — Tronco Doppio",
        "descrizione": "Due tronchi (padre e figlio) di diverso diametro e altezza che emergono dallo stesso nebari con chioma unificata.",
        "branch_min_pct": 0.25,
        "branch_max_pct": 0.35,
        "branch_note": "1° ramo esterno sul tronco principale a ~25–35% dell'altezza.",
        "trunk_chop_default": "Consigliato per differenziare l'altezza tra tronco principale e secondario.",
    },
    "kabudachi": {
        "stile": "Kabudachi",
        "label": "Kabudachi — Ceppaia / Multitronco",
        "descrizione": "Più tronchi in numero dispari che nascono da un unico apparato radicale formando un boschetto compatto.",
        "branch_min_pct": 0.25,
        "branch_max_pct": 0.38,
        "branch_note": "Rami principali solo sui lati esterni della ceppaia a ~25–38% dell'altezza.",
        "trunk_chop_default": "Utile alla base per stimolare polloni multipli.",
    },
    "yose_ue": {
        "stile": "Yose-ue",
        "label": "Yose-ue — Bosco",
        "descrizione": "Composizione di più esemplari (numero dispari) piantati insieme per ricreare la profondità prospettica di un bosco.",
        "branch_min_pct": 0.30,
        "branch_max_pct": 0.45,
        "branch_note": "Impalcatura a ~30–45% sugli alberi perimetrali, libera verso l'interno.",
        "trunk_chop_default": "Non tipico (si selezionano piante già proporzionate).",
    },
    "ishisuki": {
        "stile": "Ishisuki",
        "label": "Ishisuki — Abbarbicato su Roccia",
        "descrizione": "Esemplare coltivato direttamente nelle cavità di una roccia che funge da contenitore naturale.",
        "branch_min_pct": 0.22,
        "branch_max_pct": 0.35,
        "branch_note": "Rami principali a ~22–35% dell'altezza della parte arborea.",
        "trunk_chop_default": "Opzionale in fase di pre-impostazione.",
    },
    "sekijoju": {
        "stile": "Sekijoju",
        "label": "Sekijoju — Radici su Roccia",
        "descrizione": "Radici esposte che avvolgono saldamente una roccia prima di affondare nel substrato del vaso.",
        "branch_min_pct": 0.22,
        "branch_max_pct": 0.32,
        "branch_note": "1° ramo a ~22–32% dell'altezza sopra il colletto sulla roccia.",
        "trunk_chop_default": "Opzionale per compattare la chioma sopra la roccia.",
    },
    "ikadabuki": {
        "stile": "Ikadabuki",
        "label": "Ikadabuki — Zattera",
        "descrizione": "Tronco coricato orizzontalmente nel terreno dai cui rami verticali si sviluppano più tronchi allineati.",
        "branch_min_pct": 0.25,
        "branch_max_pct": 0.35,
        "branch_note": "Rami principali dei singoli fusti a ~25–35% dell'altezza massima.",
        "trunk_chop_default": "Non tipico.",
    },
    "nejikan": {
        "stile": "Nejikan",
        "label": "Nejikan — Tronco Contorto",
        "descrizione": "Tronco fortemente ritorto su se stesso con venature elicoidali e movimento drammatico.",
        "branch_min_pct": 0.25,
        "branch_max_pct": 0.35,
        "branch_note": "Rami principali inseriti sulle anse esterne a ~25–35% dell'altezza.",
        "trunk_chop_default": "Opzionale per accentuare la conicità.",
    },
    "sharimiki": {
        "stile": "Sharimiki",
        "label": "Sharimiki — Legno Secco / Scortecciato",
        "descrizione": "Tronco caratterizzato da ampie vene di legno secco sbiancato (shari) affiancate a vene linfatiche vive.",
        "branch_min_pct": 0.25,
        "branch_max_pct": 0.35,
        "branch_note": "1° ramo vivo a ~25–35% dell'altezza in contrasto con lo shari.",
        "trunk_chop_default": "Opzionale (spesso abbinato a jin apicale).",
    },
    "sabamiki": {
        "stile": "Sabamiki",
        "label": "Sabamiki — Tronco Cavo / Spaccato",
        "descrizione": "Tronco scavato o spaccato da fulmini e intemperie che mostra una cavità centrale invecchiata.",
        "branch_min_pct": 0.25,
        "branch_max_pct": 0.35,
        "branch_note": "Rami principali a ~25–35% attorno alla cavità principale.",
        "trunk_chop_default": "Spesso derivato da capitozzatura o apertura del tronco.",
    },
    "bankin": {
        "stile": "Bankin",
        "label": "Bankin — Tronco Avvolto / Spirale",
        "descrizione": "Tronco piegato in spire strette e compatte tipico della scuola tradizionale.",
        "branch_min_pct": 0.25,
        "branch_max_pct": 0.35,
        "branch_note": "Rami principali sull'esterno delle spire a ~25–35% dell'altezza.",
        "trunk_chop_default": "Raramente necessario (lavorazione tramite piegatura precoce).",
    },
}


def resolve_style_spec(style_raw: str | None) -> dict | None:
    raw = (style_raw or "").strip().lower()
    if not raw:
        return None
    norm = re.sub(r"[\s\-]+", "_", raw)
    for k, spec in BONSAI_STYLE_SPECS.items():
        if k in norm or spec["stile"].lower() in raw:
            return spec
    return None


def _extract_reference_height_cm(sections: list[dict], categoria: str | None) -> tuple[float | None, str]:
    """Estrae l'altezza di riferimento in cm (priorità a Target Altezza Finale, altrimenti Altezza Totale)."""
    target_h_str = ""
    current_h_str = ""
    for sec in sections:
        if not _is_rilevazioni_section_title(sec.get("title", "")):
            continue
        def walk(nodes: list[dict]):
            nonlocal target_h_str, current_h_str
            for n in nodes or []:
                kl = (n.get("key") or "").strip().lower()
                val = _clean_val_or_empty(n.get("value"))
                if val:
                    if kl.startswith("target altezza finale") or kl.startswith("altezza target"):
                        target_h_str = val
                    elif kl.startswith("altezza totale") and not current_h_str:
                        current_h_str = val
                if n.get("children"):
                    walk(n["children"])
        walk(sec.get("items") or [])

    def parse_cm(s: str) -> float | None:
        if not s:
            return None
        m_range = re.search(r"(\d+(?:[.,]\d+)?)\s*[–\-]\s*(\d+(?:[.,]\d+)?)\s*cm", s, flags=re.I)
        if m_range:
            return float(m_range.group(2).replace(",", "."))
        m_single = re.search(r"(\d+(?:[.,]\d+)?)\s*cm", s, flags=re.I)
        if m_single:
            return float(m_single.group(1).replace(",", "."))
        return None

    h_t = parse_cm(target_h_str)
    if h_t and h_t > 0:
        return h_t, f"su target {h_t:g} cm"

    preset = resolve_size_target_preset(categoria)
    if preset:
        h_p = parse_cm(preset["altezza"])
        if h_p and h_p > 0:
            return h_p, f"su target {h_p:g} cm ({preset['taglia']})"

    h_c = parse_cm(current_h_str)
    if h_c and h_c > 0:
        return h_c, f"su altezza attuale {h_c:g} cm"

    return None, ""


def compute_branch_height_recommendation(style_raw: str | None, height_cm: float | None, source_lbl: str = "") -> str:
    spec = resolve_style_spec(style_raw)
    min_pct = float(spec["branch_min_pct"]) if spec else 0.25
    max_pct = float(spec["branch_max_pct"]) if spec else 0.33
    note = str(spec["branch_note"]) if spec else "1° ramo a ~1/4–1/3 dell'altezza totale."

    if height_cm and height_cm > 0:
        h_min = round(height_cm * min_pct, 1)
        h_max = round(height_cm * max_pct, 1)
        fmt_min = f"{h_min:g}".replace(".", ",")
        fmt_max = f"{h_max:g}".replace(".", ",")
        suffix = f" ({source_lbl})" if source_lbl else ""
        return f"{fmt_min} – {fmt_max} cm dal colletto{suffix} · {note}"
    return f"~{int(min_pct*100)}–{int(max_pct*100)}% dell'altezza finale · {note}"


def _is_stile_section_title(title: str) -> bool:
    t = title.lower().strip()
    return t == "stile" or t.startswith("stile ") or "impostazione stilistica" in t


def normalize_stile_section_items(
    sections: list[dict],
    stile: str | None,
    categoria: str | None,
    operazioni_matrice: dict | None = None,
    interventi_utente: list[dict] | None = None,
    prefer_explicit_style: bool = False,
) -> None:
    """Normalizza o crea la sezione 'Stile' con:
    - Stile Scelto
    - Descrizione Stile
    - Altezza Rami Principali (calcolata dall'altezza target/attuale e dallo stile)
    - Trunk Chop (collegato a Calendario Operazioni / Diario Interventi e stile)
    """
    stile_sec = next((s for s in sections if _is_stile_section_title(s.get("title", ""))), None)
    vals: dict[str, str] = {}

    if stile_sec:
        def collect(nodes: list[dict]):
            for n in nodes or []:
                kl = (n.get("key") or "").strip().lower()
                val = _clean_val_or_empty(n.get("value"))
                if val:
                    if kl in ("stile", "stile scelto", "stile bonsai"):
                        vals["stile"] = val
                    elif kl.startswith("descrizione"):
                        vals["descrizione"] = val
                    elif kl.startswith("altezza rami"):
                        vals["altezza_rami"] = val
                    elif kl.startswith("trunk chop"):
                        vals["trunk_chop"] = val
                if n.get("children"):
                    collect(n["children"])
        collect(stile_sec.get("items") or [])

    if prefer_explicit_style and _clean_val_or_empty(stile):
        effective_style_raw = _clean_val_or_empty(stile)
    else:
        effective_style_raw = vals.get("stile") or _clean_val_or_empty(stile)

    spec = resolve_style_spec(effective_style_raw)
    style_display = str(spec["stile"]) if spec else (effective_style_raw or "[Da definire]")

    if prefer_explicit_style and spec:
        desc_val = str(spec["descrizione"])
    else:
        desc_val = vals.get("descrizione") or (str(spec["descrizione"]) if spec else "[Inserisci descrizione dello stile]")

    h_cm, h_src = _extract_reference_height_cm(sections, categoria)
    branch_val = compute_branch_height_recommendation(style_display, h_cm, h_src)

    user_tc = [
        it for it in (interventi_utente or [])
        if "trunk chop" in f"{it.get('tipo','')} {it.get('titolo','')} {it.get('dettaglio','')}".lower()
        or "capitozz" in f"{it.get('tipo','')} {it.get('titolo','')} {it.get('dettaglio','')}".lower()
    ]
    matrice_tc = ((operazioni_matrice or {}).get("categorie") or {}).get("trunk_chop") or {}
    matrice_stato = str(matrice_tc.get("stato") or "").strip()
    matrice_periodo = str(matrice_tc.get("periodo_testo") or "").strip()

    if user_tc:
        last_tc = user_tc[0]
        d_str = (last_tc.get("date") or [last_tc.get("data_raw") or ""])[0]
        tc_val = f"Registrato in Interventi ({d_str or 'scheda'})"
        if matrice_stato:
            tc_val += f" · Calendario Operazioni: {matrice_stato}"
    elif matrice_stato:
        tc_val = f"{matrice_stato} (Calendario Operazioni{f' · {matrice_periodo}' if matrice_periodo and matrice_periodo != 'Non indicato' else ''})"
    elif spec:
        tc_val = str(spec["trunk_chop_default"])
    else:
        tc_val = "Verifica nella tab Interventi → Calendario Operazioni."

    note_mie = [
        n for n in ((stile_sec or {}).get("items") or [])
        if not (n.get("key") or "").strip().lower().startswith(("stile", "descrizione", "altezza rami", "trunk chop"))
    ]
    new_items = [
        {"key": "Stile Scelto", "value": style_display, "children": []},
        {"key": "Descrizione Stile", "value": desc_val, "children": []},
        {"key": "Altezza Rami Principali", "value": branch_val, "children": []},
        {"key": "Trunk Chop", "value": tc_val, "children": []},
        *note_mie,
    ]

    if stile_sec:
        stile_sec["title"] = "Stile"
        stile_sec["items"] = new_items
    else:
        new_sec = {"title": "Stile", "items": new_items}
        rel_idx = next((i for i, s in enumerate(sections) if _is_rilevazioni_section_title(s.get("title", ""))), -1)
        if rel_idx >= 0:
            sections.insert(rel_idx + 1, new_sec)
        else:
            sections.append(new_sec)


def sync_stile_in_markdown(md: str, stile: str | None, categoria: str | None) -> str:
    """Salva o aggiorna la sezione '## Stile' nel Markdown e allinea il campo Stile in Tassonomia."""
    parsed = parse_markdown(md)
    effective_cat = categoria or parsed.get("categoria")
    effective_style = stile or parsed.get("stile")

    normalize_rilevazioni_section_items(parsed["sezioni"], effective_cat)
    normalize_stile_section_items(
        parsed["sezioni"],
        effective_style,
        effective_cat,
        interventi_utente=parsed.get("interventi_utente"),
        prefer_explicit_style=bool(stile),
    )

    stile_sec = next((s for s in parsed["sezioni"] if _is_stile_section_title(s.get("title", ""))), None)
    if not stile_sec:
        return md

    chosen_style = next(
        (it["value"] for it in stile_sec.get("items") or []
         if it.get("key") == "Stile Scelto" and _clean_val_or_empty(it.get("value"))),
        None,
    )
    lines_out = _render_nodes(stile_sec.get("items") or [])

    updated = update_section_md(md, "Stile", "\n".join(lines_out))

    if chosen_style:
        updated = re.sub(
            r"(?im)^(\s*[-*]\s*\*\*(?:Obiettivo di )?Stile:\*\*\s*).*$",
            rf"\g<1>{chosen_style}",
            updated,
        )

    return updated


COLTIVAZIONE_MODALITA_OPTIONS: list[str] = [
    "In Vaso",
    "In Terra Piena",
    "Su Roccia",
    "Su Lastra di Pietra",
]


def _is_coltivazione_section_title(title: str) -> bool:
    t = (title or "").lower().strip()
    return any(k in t for k in ("coltivazion", "bonsai", "hardware", "vaso"))


def _is_substrato_section_title(title: str) -> bool:
    t = (title or "").lower().strip()
    return "substrato" in t or "composizione miscela" in t


def normalize_substrato_section_items(sections: list[dict]) -> None:
    """Rinomina 'Nome Ricetta Assegnata' in 'Miscela' nelle sezioni Substrato."""
    for sec in sections:
        if not _is_substrato_section_title(sec.get("title", "")):
            continue

        def rename_nodes(nodes: list[dict]):
            for n in nodes or []:
                k = (n.get("key") or "").strip()
                if re.fullmatch(r"nome\s+ricetta(?:\s+assegnata)?", k, flags=re.I) or k.lower() == "ricetta":
                    n["key"] = "Miscela"
                if n.get("children"):
                    rename_nodes(n["children"])

        rename_nodes(sec.get("items") or [])
