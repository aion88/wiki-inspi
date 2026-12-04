import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import inspi_import as I  # noqa: E402
import inspilib as L  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


def test_import_writes_stubs_with_projet(tmp_path):
    items = [
        {"source_url": "https://ex.com/a", "image_url": "https://cdn.ex.com/a.jpg", "title": "Grille suisse"},
        {"page_url": "https://ex.com/b"},  # alias, no image: the enricher uses og:image
    ]
    rep = I.run(tmp_path, items, projet="Site Ostéo")
    assert rep["projet"] == "site-osteo"
    assert len(rep["created"]) == 2
    fm, body = L.read_frontmatter(tmp_path / rep["created"][0])
    assert fm["projet"] == "site-osteo"
    assert fm["ingest_source"] == "import"
    assert fm["source_url"] == "https://ex.com/a"
    assert fm["image_url"] == "https://cdn.ex.com/a.jpg"
    assert rep["created"][0].startswith("Inbox/site-osteo-grille-suisse")
    fm2, _ = L.read_frontmatter(tmp_path / rep["created"][1])
    assert fm2["source_url"] == "https://ex.com/b" and "image_url" not in fm2


def test_import_skips_duplicates_and_invalid(tmp_path):
    (tmp_path / "Library").mkdir()
    (tmp_path / "Library" / "old.md").write_text(
        '---\nsource_url: "https://ex.com/a"\n---\n# Old\n', encoding="utf-8")
    items = [
        {"source_url": "https://ex.com/a"},          # already in Library
        {"source_url": "javascript:alert(1)"},       # not http(s)
        "nope",                                      # not an object
        {"source_url": "https://ex.com/c"},
        {"source_url": "https://ex.com/c"},          # duplicate inside the batch
    ]
    rep = I.run(tmp_path, items)
    assert rep["skipped_invalid"] == 2
    assert len(rep["skipped_duplicate"]) == 2
    assert len(rep["created"]) == 1


def test_import_never_overwrites(tmp_path):
    (tmp_path / "Inbox").mkdir()
    (tmp_path / "Inbox" / "same.md").write_text("mine", encoding="utf-8")
    rep = I.run(tmp_path, [{"source_url": "https://ex.com/x", "title": "Same"}])
    assert rep["created"] == ["Inbox/same-2.md"]
    assert (tmp_path / "Inbox" / "same.md").read_text() == "mine"


def test_import_dry_run_writes_nothing(tmp_path):
    rep = I.run(tmp_path, [{"source_url": "https://ex.com/x"}], dry_run=True)
    assert len(rep["created"]) == 1 and not (tmp_path / "Inbox").exists()


def test_import_title_cannot_break_frontmatter(tmp_path):
    rep = I.run(tmp_path, [{"source_url": "https://ex.com/x", "title": 'a"\n---\nevil: [[x]]'}])
    fm, body = L.read_frontmatter(tmp_path / rep["created"][0])
    assert "evil" not in fm and "[[x]]" not in body


def test_cli_import_and_search_by_projet(tmp_path):
    src = tmp_path / "refs.json"
    src.write_text(json.dumps([{"source_url": "https://ex.com/z"}]), encoding="utf-8")
    out = subprocess.run(
        [sys.executable, str(ROOT / "bin" / "inspi"), "import", str(src), "--projet", "acme",
         "--vault", str(tmp_path)], capture_output=True, text=True, check=True)
    assert json.loads(out.stdout)["created"]


def test_enricher_keeps_projet():
    import enrich

    lines = enrich._passthrough_lines({"projet": "acme", "other": "x", "pinterest_pin_id": "1"})
    assert "projet: acme" in lines and "pinterest_pin_id: 1" in lines
    assert not any(line.startswith("other") for line in lines)


def test_search_filters_on_projet(tmp_path):
    (tmp_path / "Library").mkdir()
    for slug, projet in (("a", "acme"), ("b", "other")):
        (tmp_path / "Library" / f"{slug}.md").write_text(
            f"---\nprojet: {projet}\ntags: [x]\n---\n# {slug}\n", encoding="utf-8")
    notes = L.load_notes(tmp_path)
    res = L.search(notes, "", None, {"projet": "acme"}, 0)
    assert [r["note"]["rel"] for r in res] == ["Library/a.md"]
