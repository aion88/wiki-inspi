"""inspi_ig_fetch.py: argument errors, missing tools, embed host allowlist."""
import subprocess
import sys
from pathlib import Path

import pytest

HERE = Path(__file__).resolve().parent
for cand in (HERE.parent / "src", HERE.parent):  # public repo: ../src ; live ~/bin: ..
    if (cand / "inspi_ig_fetch.py").exists():
        sys.path.insert(0, str(cand))
import inspi_ig_fetch as F  # noqa: E402
import inspilib as L  # noqa: E402


@pytest.fixture
def inbox(tmp_path, monkeypatch):
    (tmp_path / "Inbox").mkdir()
    (tmp_path / "Inbox" / "stub.md").write_text(
        '---\nsource_url: https://www.instagram.com/p/ABC123/\n---\n\n# Stub\n', encoding="utf-8")
    monkeypatch.setattr(L, "VAULT", tmp_path)
    return tmp_path


def test_cookies_flag_without_value_exits_2(inbox, capsys):
    with pytest.raises(SystemExit) as e:
        F.main(["--cookies-from-browser"])
    assert e.value.code == 2
    assert "--cookies-from-browser" in capsys.readouterr().err


@pytest.mark.parametrize("tool", ["yt-dlp", "ffmpeg"])
def test_missing_tool_prints_fail_and_continues(inbox, capsys, monkeypatch, tool):
    def fake_run(cmd, *a, **k):
        if cmd[0] == tool:
            raise FileNotFoundError(2, "No such file", cmd[0])
        if cmd[0] == "yt-dlp":  # fake a download so ffmpeg is reached
            Path(cmd[cmd.index("-o") + 1]).write_bytes(b"x")
        return subprocess.CompletedProcess(cmd, 0, "", "")
    monkeypatch.setattr(F.subprocess, "run", fake_run)
    monkeypatch.setattr(F, "embed_photo", lambda sid, jpg: False)
    F.main([])
    out = capsys.readouterr().out
    assert f"FAIL ABC123 missing tool: {tool}" in out
    assert "0 note(s) updated" in out


class _Resp:
    def __init__(self, data): self.data = data
    def read(self): return self.data


@pytest.mark.parametrize("host,ok", [
    ("scontent.cdninstagram.com", True), ("scontent-x.fbcdn.net", True),
    ("evil.example.com", False), ("cdninstagram.com.evil.io", False), ("evilfbcdn.net", False),
])
def test_embed_photo_host_allowlist(tmp_path, monkeypatch, host, ok):
    import urllib.request
    seen = []
    page = f'<img class="EmbeddedMediaImage" src="https://{host}/a.jpg">'.encode()

    def fake_urlopen(req, timeout=0):
        seen.append(req.full_url)
        return _Resp(page if "/embed/" in req.full_url else b"x" * 2000)
    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    jpg = tmp_path / "a.jpg"
    assert F.embed_photo("ABC123", jpg) is ok
    assert any(host in u for u in seen) is ok
    assert jpg.exists() is ok
