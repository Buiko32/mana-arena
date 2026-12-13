import hashlib
import re

import pytest

from app import routes_pages as pages


@pytest.mark.parametrize("filename", ["index.html", "profile.html", "life.html"])
def test_every_local_asset_is_versioned_and_resolves(filename):
    html, assets = pages.render_page(filename)
    references = re.findall(r'(?:src|href)="(/static/[^"]+)"', html)
    assert list(dict.fromkeys(references)) == assets
    assert assets
    for url in assets:
        path, digest = url.removeprefix("/static/").split("?v=")
        assert hashlib.sha256((pages.STATIC_DIR / path).read_bytes()).hexdigest()[:12] == digest


def test_asset_cache_reuses_digest_and_invalidates_changed_file(tmp_path, monkeypatch):
    monkeypatch.setattr(pages, "STATIC_DIR", tmp_path)
    (tmp_path / "test.html").write_text('<script src="/static/main.js"></script>')
    script = tmp_path / "main.js"
    script.write_text("first")
    before = pages.render_page("test.html")
    hits = pages._asset_version.cache_info().hits
    assert pages.render_page("test.html") == before
    assert pages._asset_version.cache_info().hits > hits
    script.write_text("second")
    assert pages.render_page("test.html") != before


def test_grimorio_home_and_brand_have_transparent_backgrounds():
    from PIL import Image

    for name in ('mage.webp', 'seal.webp'):
        with Image.open(pages.STATIC_DIR / 'grimorio' / name) as image:
            alpha = image.getchannel('A')
            histogram = alpha.histogram()
            pixels = image.width * image.height
            # Retain soft engraving edges while rejecting flat or empty images.
            assert sum(histogram[:10]) > pixels * .20
            assert sum(histogram[245:]) > pixels * .40
            assert all(alpha.getpixel((x, y)) < 10
                       for x in (0, image.width - 1) for y in (0, image.height - 1))
