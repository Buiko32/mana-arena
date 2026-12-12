"""Desktop and mobile smoke test using a matching local Chrome/ChromeDriver pair."""

import shutil
import socket
import subprocess
import threading
import time

import httpx
import pytest
import uvicorn

from app.main import create_app

pytestmark = pytest.mark.skipif(
    not shutil.which("chromedriver") or not shutil.which("google-chrome"),
    reason="Chrome and ChromeDriver required for browser smoke tests",
)


def wait_until(check, timeout=12):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            if check():
                return
        except httpx.ConnectError:
            pass
        time.sleep(0.1)
    raise AssertionError(f"Browser condition not met in {timeout}s: {check}")


@pytest.fixture
def local_site(tmp_path):
    app = create_app(
        data_dir=tmp_path, admin_username="organizer", admin_password="Browser-test-admin-42",
        session_secret="temporary-browser-test-only-long-secret-42", cookie_secure=False,
    )
    server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{sock.getsockname()[1]}"
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            wait_until(lambda: server.started)
            yield url
        finally:
            server.should_exit = True
            thread.join(timeout=5)


@pytest.fixture
def browser():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    driver = subprocess.Popen(["chromedriver", f"--port={port}"])
    try:
        with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=25, trust_env=False) as client:
            wait_until(lambda: client.get("/status").is_success)

            def post(path, **body):
                response = client.post(path, json=body)
                assert response.is_success, response.text
                return response.json()["value"]

            session = post("/session", capabilities={"alwaysMatch": {
                "browserName": "chrome",
                "goog:chromeOptions": {"args": ["--headless", "--disable-dev-shm-usage"]},
            }})["sessionId"]
            try:
                yield lambda path, **body: post(f"/session/{session}/{path}", **body)
            finally:
                client.delete(f"/session/{session}")
    finally:
        driver.terminate()
        driver.wait(timeout=5)


def test_desktop_and_mobile_views(local_site, browser):
    def js(script, *args):
        return browser("execute/sync", script=script, args=list(args))

    def visible(selector):
        return js("return !!document.querySelector(arguments[0])?.getClientRects().length", selector)

    with httpx.Client(base_url=local_site, trust_env=False) as client:
        client.post("/api/access/login", json={"password": "Shared-access-passphrase-42"}).raise_for_status()
        login = client.post("/api/admin/login", json={
            "username": "organizer", "password": "Browser-test-admin-42",
        }).raise_for_status()
        profile = client.post("/api/admin/players", json={"name": "Ada"},
                              headers={"X-CSRF-Token": login.json()["csrf_token"]}).raise_for_status()
        profile_path = "/profilo/" + profile.json()["id"]

    browser("url", url=local_site + "/")
    js("document.querySelector('input[type=password]').value = arguments[0];"
       "document.querySelector('#access-form').requestSubmit()", "Shared-access-passphrase-42")
    wait_until(lambda: visible("#tournament-home"))
    for width, height in [(1440, 900), (390, 844)]:
        browser("goog/cdp/execute", cmd="Emulation.setDeviceMetricsOverride",
                params={"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 600})
        for path, selector in [("/", "#tournament-home"), ("/#live", "#live"),
                               ("/#global-ranking", "#global-ranking"), ("/#admin-view", "#admin-view"),
                               (profile_path, "#profile-tab-overview"), ("/segnavita", "#life-setup")]:
            browser("url", url=local_site + path)
            wait_until(lambda: visible(selector))
            assert js("return innerWidth") == width
            assert js("return [...document.querySelectorAll('link[rel=stylesheet]')].every(l => !!l.sheet)")
            if path == "/#live":
                assert js("return typeof window.openLiveGames === 'function'")
            if path == profile_path:
                js("document.querySelector('#profile-tab-achievements').click()")
                assert visible("#profile-achievements")
            if path == "/segnavita":
                js("document.querySelector('[data-format=ffa]').click()")
                assert visible('[data-format=ffa][aria-pressed=true]')
