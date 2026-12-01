"""Read-only deployment preflight. Prints no credentials and never imports data.

Run: python -m scripts.check_deployment [--database] [--production] [--output PATH]
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


def verify_file(root, relative, expected=None):
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        return {'item': relative, 'status': 'failed', 'reason': 'Path leaves the bundle'}
    if not path.is_file():
        return {'item': relative, 'status': 'failed', 'reason': 'Missing file'}
    if expected:
        with path.open('rb') as stream:
            actual = hashlib.file_digest(stream, 'sha256').hexdigest()
        if actual != expected:
            return {'item': relative, 'status': 'failed', 'reason': 'Fingerprint mismatch'}
    return {'item': relative, 'status': 'passed'}


def check(root=ROOT, database=False, production=False):
    checks = []
    def manifest(relative, inspect):
        result = verify_file(root, relative)
        checks.append(result)
        if result['status'] != 'passed':
            return
        try:
            inspect(json.loads((root / relative).read_text(encoding='utf-8-sig')))
        except (ValueError, KeyError, TypeError):
            result.update(status='failed', reason='Invalid manifest schema')

    def catalog(data):
        for section in ('tables', 'documents'):
            for item in data[section].values():
                checks.append(verify_file(root, item['path'], item['sha256']))
    manifest('documentation/dashboard_data_manifest.json', catalog)

    folder = 'data/processed/new_york/daily_replay_experiment'
    def model(data):
        for name, fingerprint in data['products'].items():
            checks.append(verify_file(root, folder + '/' + name, fingerprint))
    manifest(folder + '/manifest.json', model)

    for capture in ('20251230', '20260327', '20260409', '20260624', '20260903'):
        archive = f'data/raw/new_york/gtfs/archive/manhattan_{capture}.zip'
        manifest(archive + '.receipt.json', lambda data, name=archive: checks.append(verify_file(root, name, data['sha256'])))
    for path in ('frontend/dist/index.html',
                 'reports/historical_alignment/route_date_compatibility_audit.csv',
                 'reports/historical_alignment/unmatched_ridership.csv',
                 'data/processed/new_york/evaluation_evidence/index.json'):
        checks.append(verify_file(root, path))

    # An absent optional feature must remain a visible limitation, not a fake pass.
    for label, present in (
        ('Hourly benchmark products', (root / 'data/app/hourly_benchmark/benchmark.json').is_file()),
        ('Live vehicle key', bool(os.environ.get('MTA_BUS_TIME_API_KEY', '').strip())),
    ):
        checks.append({'item': label, 'status': 'passed' if present else 'warning',
                       'reason': 'Configured' if present else 'Optional feature unavailable until configured'})
    if database:
        try:
            from backend.db import connection, current_version
            with connection() as conn:
                version = current_version(conn)
                count = conn.execute('SELECT count(*) AS n FROM rr_routes WHERE data_version=%s', (version,)).fetchone()['n']
                checks.append({'item': 'Imported database', 'status': 'passed' if count else 'failed', 'routes': count})
        except Exception:
            checks.append({'item': 'Imported database', 'status': 'failed', 'reason': 'Connection or imported catalog unavailable; check server configuration'})
    if production:
        try:
            from backend.pilot_access import configured_users
            configured = os.environ.get('ROUTER_REQUIRE_AUTH') == '1' and bool(configured_users())
        except Exception:
            configured = False
        checks.append({'item': 'Required authentication', 'status': 'passed' if configured else 'failed'})
        origins = [urlsplit(value.strip()) for value in os.environ.get('ROUTER_TRUSTED_ORIGINS', '').split(',') if value.strip()]
        valid = bool(origins) and all(origin.scheme == 'https' and origin.hostname and origin.hostname != 'planning.example.org'
                                     and not origin.username and not origin.password and origin.path in ('', '/')
                                     and not origin.query and not origin.fragment for origin in origins)
        checks.append({'item': 'Real HTTPS origin', 'status': 'passed' if valid else 'failed'})
    return {'checked_at': datetime.now(timezone.utc).isoformat(),
            'passed': all(row['status'] != 'failed' for row in checks),
            'scope': 'production configuration' if production else 'local release inputs',
            'checks': checks,
            'boundary': 'Does not verify a running container, TLS endpoint, backup restore or prospective forecast acceptance.'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', action='store_true')
    parser.add_argument('--production', action='store_true')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    result = check(database=args.database, production=args.production)
    content = json.dumps(result, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(content + '\n', encoding='utf-8')
    print(content)
    raise SystemExit(0 if result['passed'] else 1)
