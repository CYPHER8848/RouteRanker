"""Restore the pinned private RouteRanker bundle at Render image build time."""
from pathlib import Path
import hashlib
import tempfile
import zipfile

import httpx

ROOT = Path('/app')
RELEASE = 'https://api.github.com/repos/CYPHER8848/RouteRanker/releases/tags/render-backend-bundle-v1'
ASSET = 'router-render-bundle.zip'
PREFIXES = (
    'data/processed/new_york/',
    'data/raw/new_york/gtfs/archive/',
    'data/app/hourly_benchmark/',
    'reports/historical_alignment/',
)


def main():
    token = Path('/run/secrets/github_bundle_token').read_text().strip()
    expected = (ROOT/'documentation/render-bundle.sha256').read_text().strip()
    headers = {'Authorization': f'Bearer {token}', 'Accept': 'application/vnd.github+json'}
    with httpx.Client(timeout=60, follow_redirects=True) as client, tempfile.TemporaryDirectory() as temp:
        response = client.get(RELEASE, headers=headers)
        response.raise_for_status()
        asset_id = next(asset['id'] for asset in response.json()['assets'] if asset['name']==ASSET)
        asset_url = f'https://api.github.com/repos/CYPHER8848/RouteRanker/releases/assets/{int(asset_id)}'
        archive = Path(temp)/ASSET
        digest = hashlib.sha256()
        with client.stream('GET', asset_url, headers={**headers,'Accept':'application/octet-stream'}) as response:
            response.raise_for_status()
            with archive.open('wb') as stream:
                for chunk in response.iter_bytes():
                    stream.write(chunk)
                    digest.update(chunk)
        if digest.hexdigest() != expected:
            raise RuntimeError('Render bundle checksum mismatch.')
        with zipfile.ZipFile(archive) as bundle:
            for name in bundle.namelist():
                if not name.startswith(PREFIXES) or not (ROOT/name).resolve().is_relative_to(ROOT):
                    raise RuntimeError('Unexpected path in Render bundle.')
            bundle.extractall(ROOT)
    print('Verified backend data and model bundle installed.')


if __name__ == '__main__':
    main()
