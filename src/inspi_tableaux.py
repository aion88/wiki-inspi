"""Tableaux (Pinterest-style boards): a `tableaux:` list in each note's frontmatter.

An image can sit in several tableaux; nothing is moved, so Obsidian links and moodboards keep
working. The ordered list of tableau names (including empty ones just created) lives in
<vault>/.wiki-inspi/tableaux.json. `projet:` (set by `inspi import --projet`) counts as a tableau:
the gallery shows it, and removing that tableau from a note drops the `projet:` line.
"""
from __future__ import annotations

import json
import os
import re
import unicodedata
from pathlib import Path

MAX_NAME = 60
MAX_PER_NOTE = 30
NOTE_DIRS = ("Library", "Inbox")
_FM = re.compile(r"\A---\n(.*?)\n---[ \t]*(?=\n|\Z)", re.DOTALL)


def clean_name(s: object) -> str:
    s = unicodedata.normalize("NFC", str(s or ""))
    s = "".join(" " if unicodedata.category(c)[0] == "C" else c for c in s)
    s = re.sub(r"[\[\]|#^\"\\]", "", s)  # no wiki-link / tag / YAML-quote syntax
    s = re.sub(r"-{3,}", "-", s)  # "---" would split the frontmatter for naive readers
    return re.sub(r"\s+", " ", s).strip()[:MAX_NAME].strip()


def clean_list(names) -> list[str]:
    out: list[str] = []
    for n in names or []:
        c = clean_name(n)
        if c and c.casefold() not in {o.casefold() for o in out}:
            out.append(c)
    return out[:MAX_PER_NOTE]


def _index(vault: Path) -> Path:
    return vault / ".wiki-inspi" / "tableaux.json"


def all_names(vault: Path) -> list[str]:
    try:
        data = json.loads(_index(vault).read_text(encoding="utf-8"))
        return clean_list(data if isinstance(data, list) else [])
    except (OSError, ValueError):
        return []


def _write_atomic(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def remember(vault: Path, names) -> list[str]:
    cur = all_names(vault)
    known = {n.casefold() for n in cur}
    for n in clean_list(names):
        if n.casefold() not in known:
            cur.append(n)
            known.add(n.casefold())
    _write_atomic(_index(vault), json.dumps(cur, ensure_ascii=False, indent=1))
    return cur


def note_path(vault: Path, rel: str) -> Path:
    rel = str(rel or "")
    if not rel.endswith(".md") or rel.split("/", 1)[0] not in NOTE_DIRS:
        raise ValueError("not a Library/ or Inbox/ note")
    p = (vault / rel).resolve()
    root = vault.resolve()
    if not any(p.is_relative_to(root / d) for d in NOTE_DIRS) or not p.is_file():
        raise ValueError("unknown note")
    return p


def set_note(vault: Path, rel: str, names) -> list[str]:
    """Replace the note's tableaux. Returns the cleaned list written."""
    p = note_path(vault, rel)
    names = clean_list(names)
    text = p.read_text(encoding="utf-8")
    m = _FM.match(text)
    if not m:
        raise ValueError("note has no frontmatter")
    lines = m.group(1).split("\n")
    projet = None
    for ln in lines:
        if ln.startswith("projet:"):
            projet = ln.split(":", 1)[1].strip().strip('"')
    keep = [ln for ln in lines if not ln.startswith("tableaux:")]
    if projet and projet.casefold() not in {n.casefold() for n in names}:
        keep = [ln for ln in keep if not ln.startswith("projet:")]
    rest = [n for n in names if not (projet and n.casefold() == projet.casefold())]
    if rest:
        keep.append("tableaux: " + json.dumps(rest, ensure_ascii=False))
    new = "---\n" + "\n".join(keep) + "\n---" + text[m.end():]
    _write_atomic(p, new)
    remember(vault, names)
    return names


def of_note(fm: dict) -> list[str]:
    """Tableaux shown for a note: its `tableaux:` list plus its `projet:`."""
    raw = fm.get("tableaux") or []
    if isinstance(raw, str):
        raw = [raw]
    names = clean_list(raw if isinstance(raw, list) else [])
    pj = clean_name(fm.get("projet") or "")
    if pj and pj.casefold() not in {n.casefold() for n in names}:
        names.append(pj)
    return names
