#!/usr/bin/env python3
"""Inbox stubs clipped from Instagram with no picture: download the post video (yt-dlp, no cookies),
cut a frame with ffmpeg, write `thumbnail:` and `video:` into the note. Usage: inspi_ig_fetch.py [--cookies-from-browser chrome]"""
import re, subprocess, sys
from urllib.parse import urlparse
from pathlib import Path
import inspilib as L

ALLOWED_IMG_HOSTS = ("cdninstagram.com", "fbcdn.net")


def _img_host_ok(url):
    u = urlparse(url)
    h = (u.hostname or "").lower()
    return u.scheme == "https" and any(h == d or h.endswith("." + d) for d in ALLOWED_IMG_HOSTS)


def embed_photo(sid, jpg):
    """Photo posts have no video: take the picture from the public embed page."""
    import html, urllib.request
    try:
        req = urllib.request.Request(f"https://www.instagram.com/p/{sid}/embed/captioned/", headers={"User-Agent": "Mozilla/5.0"})
        page = urllib.request.urlopen(req, timeout=30).read().decode("utf8", "ignore")
        m = re.search(r'class="EmbeddedMediaImage"[^>]*src="([^"]+)"', page)
        if not m:
            return False
        src = html.unescape(m.group(1))
        if not _img_host_ok(src):
            return False
        img = urllib.request.Request(src, headers={"User-Agent": "Mozilla/5.0"})
        jpg.write_bytes(urllib.request.urlopen(img, timeout=30).read())
        return jpg.stat().st_size > 1000
    except Exception:
        return False


def main(argv):
    vault = L.VAULT
    extra = []
    if "--cookies-from-browser" in argv:
        i = argv.index("--cookies-from-browser")
        if i + 1 >= len(argv) or argv[i + 1].startswith("-"):
            print("usage: inspi_ig_fetch.py [--cookies-from-browser BROWSER]  (--cookies-from-browser needs a value)", file=sys.stderr)
            sys.exit(2)
        extra = ["--cookies-from-browser", argv[i + 1]]
    att = vault / "_attachments"; att.mkdir(exist_ok=True)
    done = 0
    for n in L.load_notes(vault, ("Inbox",)):
        url = str(n["fm"].get("source_url") or "")
        m = re.search(r"instagram\.com/(?:p|reel|tv)/([\w-]+)", url)
        if n["image"] or not m:
            continue
        sid = m.group(1)
        vid, jpg = att / f"ig-{sid}.mp4", att / f"ig-{sid}.jpg"
        if not vid.exists():
            try:
                r = subprocess.run(["yt-dlp", "-q", "--no-warnings", "-f", "mp4/best", "-o", str(vid), *extra,
                                    f"https://www.instagram.com/p/{sid}/"], capture_output=True, text=True)
            except FileNotFoundError:
                print("FAIL", sid, "missing tool: yt-dlp"); continue
            if r.returncode or not vid.exists():
                if not embed_photo(sid, jpg):
                    print("FAIL", sid, (r.stderr or "").strip()[-200:]); continue
                vid = None
        if not jpg.exists() and vid:
            try:
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-ss", "1", "-i", str(vid), "-frames:v", "1", "-q:v", "2", str(jpg)])
                if not jpg.exists():  # clip shorter than 1 s
                    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(vid), "-frames:v", "1", "-q:v", "2", str(jpg)])
            except FileNotFoundError:
                print("FAIL", sid, "missing tool: ffmpeg"); continue
        if not jpg.exists():
            print("FAIL frame", sid); continue
        p = n["path"]; t = p.read_text()
        t = re.sub(r"^(thumbnail|video):.*\n", "", t, flags=re.M)
        vl = f'video: "_attachments/{vid.name}"\n' if vid else ""
        t = re.sub(r"^(source_url:.*\n)", rf'\1thumbnail: "_attachments/{jpg.name}"\n{vl}', t, count=1, flags=re.M)
        p.write_text(t); done += 1
        print("OK", sid, "video" if vid else "photo")
    print(f"{done} note(s) updated")

if __name__ == "__main__":
    main(sys.argv[1:])
