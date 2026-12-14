"""Serve and inspect the Italian, same-origin tournament interface."""

from test_support import TestClient
from html.parser import HTMLParser
from io import BytesIO

from PIL import Image

from app.main import create_app


class StructureParser(HTMLParser):
    """Track explicit element ancestry for the form/manager sibling contract."""

    VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.ancestors = {}
        self.form_closed_before_fieldset = False
        self.dialog_forms = []
        self.dialog_close_buttons = []
        self.hero_mascots = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "form" and any(parent[1].get("id") == "confirm-dialog" for parent in self.stack):
            self.dialog_forms.append(attrs)
        if "data-dialog-close" in attrs:
            self.dialog_close_buttons.append((tag, attrs))
        if "mascot--" in attrs.get("class", ""):
            self.hero_mascots.append(attrs)
        element = (tag, attrs)
        element_id = attrs.get("id")
        if element_id:
            self.ancestors[element_id] = tuple(self.stack)
        if tag not in self.VOID:
            self.stack.append(element)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                if tag == "form" and any(parent[0] == "fieldset" for parent in self.stack[index + 1:]):
                    self.form_closed_before_fieldset = True
                del self.stack[index:]
                return


def test_root_and_static_assets_are_served_as_local_web_assets(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    with TestClient(app) as client:
        page = client.get("/")
        assert page.status_code == 200
        assert page.headers["content-type"].startswith("text/html")
        assert 'lang="it"' in page.text
        assert 'name="viewport"' in page.text
        for path, mime in (("/static/style.css", "text/css"), ("/static/brackets.js", "javascript"), ("/static/app.js", "javascript")):
            asset = client.get(path)
            assert asset.status_code == 200
            assert mime in asset.headers["content-type"]
        assert page.text.index('/static/brackets.js') < page.text.index('/static/app.js')
        assert "buildEliminationBracket" in client.get("/static/brackets.js").text


def test_public_and_admin_entry_points_are_labeled_and_keyboard_friendly(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    with TestClient(app) as client:
        page = client.get("/").text
    for marker in ('id="public-view"', 'id="admin-view"', 'aria-label="Navigazione principale"', 'id="login-form"', 'id="tournament-form"', 'id="players-list"'):
        assert marker in page
    assert '<h2 id="tournaments-title">Tornei</h2>' in page
    assert 'id="tournament-list"' in page
    assert 'Esplora i tornei' not in page
    assert 'id="arena-mascot"' not in page
    assert 'id="fantasy-mana-amount" aria-hidden="true"></span>' in page.split('</header>', 1)[0]
    assert "Il tavolo è" not in page
    assert "La strategia incontra" not in page
    assert "prefers-reduced-motion" in client.get("/static/style.css").text
    assert "scroll-margin-top" in client.get("/static/style.css").text
    assert "visibilitychange" in client.get("/static/app.js").text
    assert "document.visibilityState" in client.get("/static/app.js").text


def test_navigation_points_to_existing_view_ids_and_supports_legacy_admin_link(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    with TestClient(app) as client:
        page = client.get("/").text
        js = client.get("/static/app.js").text
    parser = StructureParser()
    parser.feed(page)
    assert 'href="#public-view"' in page and "public-view" in parser.ancestors
    assert 'href="#admin-view"' in page and "admin-view" in parser.ancestors
    assert "location.hash==='#admin'" in js and "location.hash==='#admin-view'" in js


def test_tournament_manager_is_outside_hidden_form_and_fieldsets_are_closed(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    with TestClient(app) as client:
        parser = StructureParser()
        parser.feed(client.get("/").text)
    assert not parser.form_closed_before_fieldset
    assert parser.stack == []
    manager_path = parser.ancestors["tournament-manager"]
    manager_ids = [attrs.get("id") for _, attrs in manager_path]
    assert "admin-events" in manager_ids
    assert manager_ids[-1] == "admin-events"
    assert "tournament-form" not in manager_ids
    assert not any(tag == "fieldset" for tag, _ in manager_path)


def test_confirmation_dialog_close_control_is_not_a_form_submit(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    with TestClient(app) as client:
        parser = StructureParser()
        parser.feed(client.get("/").text)
    assert parser.dialog_forms == []
    assert parser.dialog_close_buttons == [("button", {"type": "button", "class": "dialog-close", "data-dialog-close": None, "aria-label": "Chiudi"})]


def test_mascots_have_five_animated_local_assets(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    names = ("white", "blue", "black", "red", "green")
    with TestClient(app) as client:
        assets = [client.get(f"/static/mascots/{name}.gif") for name in names]
    assert all(response.status_code == 200 and response.headers.get("content-type", "").startswith("image/gif") for response in assets)
    for response in assets:
        with Image.open(BytesIO(response.content)) as image:
            assert image.is_animated and image.n_frames > 1
            first = image.convert("RGBA").tobytes()
            image.seek(image.n_frames // 4)
            assert image.convert("RGBA").tobytes() != first
            assert image.info.get("loop") == 0


def test_public_pairing_reveal_uses_accessible_dialog_and_local_script(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    with TestClient(app) as client:
        page = client.get("/").text
        js = client.get("/static/app.js").text
        helper = client.get("/static/reveal.js")
    assert helper.status_code == 200
    assert page.index('/static/reveal.js') < page.index('/static/app.js')
    for marker in ('id="reveal-dialog"', 'class="crystal-ball"', 'id="reveal-result"', 'aria-live="polite"'):
        assert marker in page
    assert 'data-reveal-open' in js and '/reveal' in js
    assert 'prefers-reduced-motion: reduce' in js


def test_static_interface_uses_only_local_assets_and_has_admin_workflow_controls(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin", admin_password="Valid-admin-passphrase-42", session_secret="ui-test-session-secret-at-least-32-bytes")
    with TestClient(app) as client:
        page = client.get("/").text
        js = client.get("/static/app.js").text
        css = client.get("/static/style.css").text
    assert "https://" not in page + js + css
    for marker in ("/api/public/tournaments", "/api/admin/players", "/api/admin/tournaments", "/api/admin/backup", "X-CSRF-Token", "createObjectURL"):
        assert marker in js
    for marker in ("result", "withdrawals", "rollback", "reset", "archive", "reopen", "audit", "export.csv", "restore", "password"):
        assert marker in js
    assert "bracket_slot" in js
    assert "single_elim" in js


def test_public_navigation_has_separate_ranking_and_visible_player_selector():
    from pathlib import Path
    page = Path('app/static/index.html').read_text(encoding='utf-8')
    js = Path('app/static/app.js').read_text(encoding='utf-8')
    assert 'id="player-identity"' in page.split('</header>')[0]
    assert 'Solo lettura' not in page
    assert 'Il tuo spazio per i tornei.' not in page
    assert "$('#global-ranking').hidden = !ranking" in js
    assert 'is-active-tournament' in js
    assert 'Eliminato' in js


def test_page_versions_script_and_stylesheet_urls_and_disables_html_cache(tmp_path):
    import hashlib
    import re
    from pathlib import Path
    app = create_app(data_dir=tmp_path, admin_username='admin', admin_password='Valid-admin-passphrase-42', session_secret='ui-test-session-secret-at-least-32-bytes')
    with TestClient(app) as client:
        response = client.get('/')
    assert 'no-cache' in response.headers['cache-control'] or 'no-store' in response.headers['cache-control']
    for asset in (
        'style.css', 'taste/motion.css', 'taste/motion.js', 'brackets.js', 'reveal.js',
        'app.js', 'player-results.js', 'history.js', 'admin-friendlies.js',
        'shop.css', 'shop-icons.js', 'shop.js',
    ):
        digest = hashlib.sha256((Path('app/static') / asset).read_bytes()).hexdigest()[:12]
        assert f'/static/{asset}?v={digest}' in response.text
    assert re.search(r'<section id="global-ranking"[^>]*\bhidden\b', response.text)


def test_tournament_form_hides_format_and_presets_and_highlights_players(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username='admin', admin_password='Valid-admin-passphrase-42', session_secret='ui-test-session-secret-at-least-32-bytes')
    with TestClient(app) as client:
        page = client.get('/').text
        js = client.get('/static/app.js').text
        css = client.get('/static/style.css').text
        results_js = client.get('/static/player-results.js').text
    assert 'data-preset=' not in page
    assert 'name="game_format"' not in page
    assert 'name="name"' in page and 'name="description"' in page
    assert 'id="personal-matches"' in page and 'data-personal-result' in js
    assert 'data-round-disclosure' in js and 'match-card-winner' in css
    assert 'data-result-type="tournament"' in results_js and 'data-result-type="friendly"' in results_js
    assert '👤' not in page and 'renderProfileButton' in js
    assert 'match-card-winner' in js and "player?.id===savedPlayer()" in js
    assert '.graph-player-row.is-me' in css and '.graph-player-row.is-winner' in css


def test_offline_counter_caches_only_its_own_versioned_shell(tmp_path):
    import re

    app = create_app(data_dir=tmp_path, admin_username="admin",
                     admin_password="Local-test-password-42", session_secret="test-secret-longer-than-thirty-two-bytes")
    with TestClient(app) as client:
        shell = client.get("/segnavita")
        worker = client.get("/life-worker.js")
        assert shell.status_code == worker.status_code == 200
        import json

        urls = re.findall(r'(?:href|src)="(/static/[^"]+)"', shell.text)
        scripts_and_styles = {
            "/static/shop-partner.js", "/static/shop-partner.css", "/static/theme.js", "/static/grimorio/seal.webp", "/static/style.css", "/static/life.css", "/static/grimorio.css",
            "/static/player-avatar.js", "/static/result-celebration.js", "/static/life-storage.js", "/static/life-screen.js", "/static/life-live.js", "/static/life-d20.js", "/static/life-bonuses.js", "/static/life.js", "/static/life-entry.js",
            "/static/live-arena.css", "/static/live-arena.js",
            "/static/fantasy-shell.css", "/static/fantasy-shell.js",
        }
        raster_assets = {f"/static/fantasy/{name}.webp" for name in (
            "logo", "arena", "arena-mobile", "frame", "arcano-m", "custode-m",
            "arcano-f", "elementale-f", "crystal-violet", "crystal-cyan",
            "frame-ember", "frame-frost", "frame-grove", "frame-void",
        )} | {f"/static/live-art/{name}.webp" for name in (
            "arcano", "custode", "ombra", "elementale",
        )}
        raster_assets.update({"/static/grimorio/heads.webp", "/static/grimorio/vestments.webp"})
        artwork = {"/static/" + path for path in re.findall(
            r"url\((grimorio/[^)]+\.(?:svg|ttf))\)", client.get("/static/grimorio.css").text)}
        assert len(artwork) == 7
        assert {url.split("?", 1)[0] for url in urls} == scripts_and_styles
        assert 'id="arena-summoner-open"' not in shell.text
        assert 'id="fantasy-mana-amount" aria-hidden="true"></span>' in shell.text.split('</header>', 1)[0]
        cached = json.loads(re.search(r"const assets = (\[.*?\]);", worker.text).group(1))
        assert set(cached) == {url for url in urls if "?v=" in url} | raster_assets | artwork
        assert {url.split("?", 1)[0] for url in cached} == scripts_and_styles | {url.split("?", 1)[0] for url in raster_assets} | artwork
        for url in cached:
            response = client.get(url)
            assert response.status_code == 200
            if url in artwork:
                assert response.content.startswith(b"<svg" if url.endswith(".svg") else b"\x00\x01")
            elif url in raster_assets:
                assert response.content[:4] == b"RIFF" and response.content[8:12] == b"WEBP"
            else:
                assert re.search(r"\?v=[0-9a-f]{12}$", url)
        assert set(urls).issubset(cached)
        assert "player-results.js" not in shell.text and "/static/app.js" not in shell.text
        assert "__CACHE_NAME__" not in worker.text and "__ASSETS__" not in worker.text

def test_player_profile_serves_a_standalone_page(tmp_path):
    app = create_app(data_dir=tmp_path, admin_username="admin",
                     admin_password="Local-test-password-42", session_secret="test-secret-longer-than-thirty-two-bytes")
    with TestClient(app) as client:
        home = client.get("/")
        assert 'id="profile-dialog"' not in home.text
        assert 'id="arena-summoner-open"' not in home.text
        assert 'data-fantasy-ui' in home.text
        assert 'arena-preview-toggle' not in home.text
        assert 'href="/profilo" id="profile-open"' in home.text
        for path in ("/profilo", "/profilo/nicholas"):
            response = client.get(path)
            assert response.status_code == 200
            assert response.headers["cache-control"] == "no-store"
            assert 'id="profile-content"' in response.text
            assert 'arena-preview-toggle' not in response.text
            assert 'id="fantasy-mana-amount"' in response.text.split('</header>', 1)[0]
            assert 'id="arena-summoner-open"' in response.text.split('<main', 1)[1]
            assert '/static/player-profile.js?v=' in response.text
            assert '/static/player-results.js' not in response.text
