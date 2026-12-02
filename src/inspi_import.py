"""inspi import: turn a list of web references into Inbox stubs the enricher classifies.

Input: a JSON list (file path, or "-" for stdin). Each item is an object with at least one of
`image_url` / `source_url` (the page the image comes from; `page_url` is accepted as an alias).
Optional: `title`, `author`, `site`.

    [{"source_url": "https://site/page", "image_url": "https://cdn/img.jpg", "title": "..."}]

Each item becomes `Inbox/<slug>.md` with `ingest_source: import` and, with --projet, a
`projet:` field that the enricher keeps on the classified note (search it with
`inspi search --projet <name>`). The enricher downloads `image_url` (or the page's og:image when
only `source_url` is given), so nothing is fetched here.

Never overwrites: an item whose image_url or source_url already exists in Inbox/ or Library/
is skipped and reported.
"""
from __future__ import annotations

import json
import os
import re
import sys
import unicodedata
import urllib.parse
from datetime import date
from pathlib import Path

import inspilib as L

SCAN_DIRS = ("Inbox", "Library")


def clean_line(s: object, limit: int = 300) -> str:
    s = unicodedata.normalize("NFC", str(s or ""))
    s = "".join(" " if unicodedata.category(c) in ("Cc", "Cf", "Zl", "Zp") else c for c in s)
    s = re.sub(r"-{3,}", "-", s)  # inspilib.read_frontmatter splits on any "---"
    return re.sub(r"\s+", " ", s).strip()[:limit]


def clean_url(s: object) -> str:
    u = re.sub(r"\s+", "", unicodedata.normalize("NFC", str(s or "")))[:2048]
    # "---" would split the frontmatter (see clean_line); %2D is the same character per RFC 3986
    u = re.sub(r"-(?=--)", "%2D", u)
    p = urllib.parse.urlparse(u)
    return u if p.scheme in ("http", "https") and p.netloc else ""


def slugify(s: str, limit: int = 60) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    s = re.sub(r"[^\w\s-]", "", s.lower()).strip()
    s = re.sub(r"[-\s_]+", "-", s).strip("-")
    return s[:limit].strip("-")


def q(s: str) -> str:
    """YAML double-quoted scalar (JSON strings are valid YAML)."""
    return json.dumps(s, ensure_ascii=True)


def md_text(s: str) -> str:
    return s.replace("[[", "[ [").replace("]]", "] ]").replace("```", "'''")


def known_urls(vault: Path) -> set[str]:
    seen: set[str] = set()
    for d in SCAN_DIRS:
        base = vault / d
        if not base.is_dir():
            continue
        for p in base.rglob("*.md"):
            fm, _ = L.read_frontmatter(p)
            for k in ("image_url", "source_url", "page_url"):
                v = fm.get(k) if fm else None
                if isinstance(v, str) and v:
                    seen.add(v.strip())
    return seen


def normalise(item: object) -> dict | None:
    if not isinstance(item, dict):
        return None
    image = clean_url(item.get("image_url"))
    source = clean_url(item.get("source_url") or item.get("page_url"))
    if not (image or source):
        return None
    return {
        "image_url": image,
        "source_url": source or image,
        "title": clean_line(item.get("title"), 200),
        "author": clean_line(item.get("author"), 120),
        "site": clean_line(item.get("site"), 120),
    }


def build_stub(it: dict, projet: str, today: str) -> str:
    fm = [
        "---",
        "type: image",
        f"captured: {today}",
        "ingest_source: import",
        f"source_url: {q(it['source_url'])}",
    ]
    if it["image_url"]:
        fm.append(f"image_url: {q(it['image_url'])}")
    if it["title"]:
        fm.append(f"page_title: {q(it['title'])}")
    if it["author"]:
        fm.append(f"author: {q(it['author'])}")
    if it["site"]:
        fm.append(f"site_name: {q(it['site'])}")
    if projet:
        fm.append(f"projet: {q(projet)}")
    fm += ["---", ""]
    title = it["title"] or urllib.parse.urlparse(it["source_url"]).netloc or "Import"
    body = [f"# {md_text(title)}", ""]
    if it["image_url"]:
        body += [f"![](<{urllib.parse.quote(it['image_url'], safe=':/?&=%#+@!$*,;~')}>)", ""]
    body += ["## Source", "", f"- Page: {md_text(it['source_url'])}"]
    if it["image_url"]:
        body.append(f"- Image: {md_text(it['image_url'])}")
    body.append("")
    return "\n".join(fm + body)


def unique_path(inbox: Path, slug: str) -> Path:
    for n in range(1, 1000):
        p = inbox / (f"{slug}.md" if n == 1 else f"{slug}-{n}.md")
        if not p.exists():
            return p
    raise RuntimeError("no free name in Inbox/")


def write_exclusive(path: Path, text: str) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(text)


def run(vault: Path, items: list, projet: str = "", dry_run: bool = False) -> dict:
    projet = slugify(projet, 80) if projet else ""
    inbox = vault / "Inbox"
    if not dry_run:
        inbox.mkdir(parents=True, exist_ok=True)
    seen = known_urls(vault)
    today = date.today().isoformat()
    report = {"created": [], "skipped_duplicate": [], "skipped_invalid": 0, "projet": projet}
    for raw in items:
        it = normalise(raw)
        if not it:
            report["skipped_invalid"] += 1
            continue
        keys = {u for u in (it["image_url"], it["source_url"]) if u}
        if keys & seen:
            report["skipped_duplicate"].append(it["image_url"] or it["source_url"])
            continue
        seen |= keys
        base = slugify(it["title"]) or slugify(urllib.parse.urlparse(it["source_url"]).netloc) or "import"
        if projet:
            base = f"{projet}-{base}"[:80].strip("-")
        path = unique_path(inbox, base)
        if not dry_run:
            write_exclusive(path, build_stub(it, projet, today))
        report["created"].append(str(path.relative_to(vault)))
    return report


def load_items(src: str) -> list:
    text = sys.stdin.read() if src == "-" else Path(src).read_text(encoding="utf-8")
    data = json.loads(text)
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        data = data["items"]
    if not isinstance(data, list):
        raise ValueError("expected a JSON list of {image_url, source_url, title, ...}")
    return data
