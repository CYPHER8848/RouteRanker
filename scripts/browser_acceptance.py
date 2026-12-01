"""Shared connection settings for the local browser acceptance journeys."""
import json
import os
import base64
from urllib.request import Request, urlopen

from playwright.sync_api import Error, expect


UI_URL = os.environ.get("ROUTER_UI_URL", "http://127.0.0.1:8001").rstrip("/")
API_URL = os.environ.get("ROUTER_API_URL", "http://127.0.0.1:8001").rstrip("/")
TIMEOUT = 120_000


def open_workspace(playwright, width=1440):
    expect.set_options(timeout=TIMEOUT)
    channel = os.environ.get("ROUTER_BROWSER_CHANNEL", "chromium")
    try:
        browser = playwright.chromium.launch(channel=channel, headless=True)
    except Error as error:
        if (os.name != "nt" or "ROUTER_BROWSER_CHANNEL" in os.environ
                or "executable doesn't exist" not in str(error).lower()):
            raise
        browser = playwright.chromium.launch(channel="msedge", headless=True)
    credentials = {}
    if os.environ.get('ROUTER_TEST_USERNAME') and os.environ.get('ROUTER_TEST_PASSWORD'):
        credentials['http_credentials'] = {'username': os.environ['ROUTER_TEST_USERNAME'],
                                          'password': os.environ['ROUTER_TEST_PASSWORD']}
    page = browser.new_page(accept_downloads=True, viewport={"width": width, "height": 1000}, **credentials)
    page.set_default_timeout(TIMEOUT)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(UI_URL, wait_until="domcontentloaded")
    expect(page.get_by_role("heading", name="Route review", exact=True)).to_be_visible(timeout=TIMEOUT)
    return browser, page, errors


def api(path, body=None):
    headers = {"Content-Type": "application/json"}
    if os.environ.get('ROUTER_TEST_USERNAME') and os.environ.get('ROUTER_TEST_PASSWORD'):
        secret = os.environ['ROUTER_TEST_USERNAME'] + ':' + os.environ['ROUTER_TEST_PASSWORD']
        headers['Authorization'] = 'Basic ' + base64.b64encode(secret.encode()).decode()
    request = Request(f"{API_URL}/api/{path}",
                      data=json.dumps(body).encode() if body is not None else None,
                      headers=headers)
    with urlopen(request, timeout=120) as response:
        return json.load(response)


def button(page, name):
    return page.get_by_role("button", name=name, exact=True)
