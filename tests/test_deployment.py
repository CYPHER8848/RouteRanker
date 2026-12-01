"""Release checks that do not need installed data or a running database."""
import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.responses import HTMLResponse
from fastapi.testclient import TestClient
from backend.http_policy import install_http_policy
from scripts.check_deployment import verify_file, check


class DeploymentTests(unittest.TestCase):
    def test_missing_changed_and_outside_files_fail(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'data.csv').write_bytes(b'original')
            expected = hashlib.sha256(b'original').hexdigest()
            self.assertEqual(verify_file(root, 'data.csv', expected)['status'], 'passed')
            (root / 'data.csv').write_bytes(b'changed')
            for name, digest in [('data.csv', expected), ('missing.csv', None), ('../outside.csv', None)]:
                self.assertEqual(verify_file(root, name, digest)['status'], 'failed')

    def test_production_preflight_fails_closed_without_secrets(self):
        with TemporaryDirectory() as folder, patch.dict(os.environ, {'ROUTER_REQUIRE_AUTH': '', 'ROUTER_USERS_FILE': '', 'ROUTER_TRUSTED_ORIGINS': ''}):
            result = check(Path(folder), production=True)
            self.assertFalse(result['passed'])
            states = {row['item']: row['status'] for row in result['checks']}
            self.assertEqual(states['Required authentication'], 'failed')
            self.assertEqual(states['Real HTTPS origin'], 'failed')

    def test_html_revalidates_and_api_records_are_not_cached(self):
        app = FastAPI()
        install_http_policy(app)
        @app.get('/')
        def index():
            return HTMLResponse('<p>Workspace</p>')
        @app.get('/api/records')
        def records():
            return {'rows': []}
        with TestClient(app) as client:
            self.assertEqual(client.get('/').headers['cache-control'], 'no-cache')
            response = client.get('/api/records')
            self.assertEqual(response.headers['cache-control'], 'private, no-store')
            self.assertEqual(response.headers['x-content-type-options'], 'nosniff')
            self.assertEqual(response.headers['x-frame-options'], 'DENY')
