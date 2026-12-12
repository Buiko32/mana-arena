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
