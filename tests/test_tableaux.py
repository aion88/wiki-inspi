import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))
import inspi_tableaux as TB  # noqa: E402
import inspilib as L  # noqa: E402


@pytest.fixture
def vault(tmp_path):
    (tmp_path / "Library").mkdir()
    (tmp_path / "Library" / "a.md").write_text(
        '---\ntype: image\nprojet: "site-osteo"\ntags: [x]\n---\n# A\n\nbody\n', encoding="utf-8")
    return tmp_path


def test_set_note_writes_list_and_index(vault):
    out = TB.set_note(vault, "Library/a.md", ["Typo", "typo", " Sites  web ", "site-osteo"])
    assert out == ["Typo", "Sites web", "site-osteo"]
    fm, body = L.read_frontmatter(vault / "Library" / "a.md")
    assert fm["tableaux"] == ["Typo", "Sites web"] and fm["projet"] == "site-osteo"
    assert "body" in body
    assert TB.of_note(fm) == ["Typo", "Sites web", "site-osteo"]
    assert json.loads((vault / ".wiki-inspi" / "tableaux.json").read_text()) == ["Typo", "Sites web", "site-osteo"]


def test_removing_projet_tableau_drops_projet_line(vault):
    TB.set_note(vault, "Library/a.md", ["Typo"])
    fm, _ = L.read_frontmatter(vault / "Library" / "a.md")
    assert "projet" not in fm and fm["tableaux"] == ["Typo"]
    TB.set_note(vault, "Library/a.md", [])
    fm, _ = L.read_frontmatter(vault / "Library" / "a.md")
    assert "tableaux" not in fm and fm["tags"] == ["x"]


def test_names_cannot_inject(vault):
    TB.set_note(vault, "Library/a.md", ['x"\n---\nevil: 1', "[[link]]|#tag"])
    fm, _ = L.read_frontmatter(vault / "Library" / "a.md")
    assert "evil" not in fm
    assert all("[" not in t and "\n" not in t and "---" not in t for t in fm["tableaux"])


@pytest.mark.parametrize("rel", ["../x.md", "Library/../../x.md", "Moodboards/a.md", "Library/a.txt", "Library/none.md"])
def test_rejects_paths_outside_notes(vault, rel):
    with pytest.raises(ValueError):
        TB.set_note(vault, rel, ["T"])


def test_remember_keeps_order_and_empty_boards(vault):
    TB.remember(vault, ["B", "A"])
    TB.remember(vault, ["a", "C"])
    assert TB.all_names(vault) == ["B", "A", "C"]


def test_enricher_keeps_tableaux_list():
    import enrich

    lines = enrich._passthrough_lines({"tableaux": ["Typo", "Logo é"], "projet": "p"})
    assert 'tableaux: ["Typo", "Logo é"]' in lines and "projet: p" in lines
