"""Optional application-wide authentication for a controlled production pilot."""
import base64
import binascii
from hmac import compare_digest
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import HTTPException
from starlette.responses import JSONResponse


ROLES = {'viewer', 'planner', 'reviewer', 'admin'}

PUBLIC_READ_PATHS = {
    '/', '/api/routes', '/api/routes/compare', '/api/data/coverage',
    '/api/data/capabilities', '/api/rankings', '/api/route-groups', '/api/models',
    '/api/evaluation', '/api/pilot/timetable', '/api/pilot/route-design',
    '/api/pilot/recent-boardings', '/api/pilot/forecasts', '/api/pilot/hourly-benchmark',
}
PUBLIC_ROUTE_PATH = re.compile(
    r'/api/(?:routes/[^/]+/(?:history|hourly|geometry|audit|published-performance)'
    r'|live/routes/[^/]+/(?:vehicles|alerts|history|latest-loads)|monitor/[^/]+)'
)



def configured_users():
    path = os.environ.get('ROUTER_USERS_FILE')
    if not path:
        if os.environ.get('ROUTER_REQUIRE_AUTH') == '1':
            raise RuntimeError('ROUTER_USERS_FILE is required when authentication is enforced.')
        return {}
    users = json.loads(Path(path).read_text(encoding='utf-8-sig'))
    if not isinstance(users, dict) or not users:
        raise RuntimeError('Configure at least one RouteRanker user.')
    for name, user in users.items():
        if (not name or ':' in name or not isinstance(user, dict)
                or user.get('role') not in ROLES or not isinstance(user.get('password'), str)
                or len(user['password']) < 16):
            raise RuntimeError('Each configured user needs a valid role and a password of at least 16 characters.')
    return users


def install_auth(app):
    users = configured_users()
    public_read = os.environ.get('ROUTER_PUBLIC_READ') == '1'
    trusted = {item.strip().rstrip('/') for item in os.environ.get('ROUTER_TRUSTED_ORIGINS', '').split(',') if item.strip()}

    @app.middleware('http')
    async def authorize(request, call_next):
        request.state.actor = 'local-demo'
        request.state.role = 'admin'
        if not users:
            if request.method not in ('GET','HEAD','OPTIONS'):
                host = request.headers.get('x-forwarded-host', request.headers.get('host',''))
                origin = request.headers.get('origin')
                if (urlsplit('//'+host).hostname not in ('localhost','127.0.0.1','::1','testserver')
                        or (origin and urlsplit(origin).hostname not in ('localhost','127.0.0.1','::1','testserver'))):
                    return JSONResponse({'detail':'Remote write access requires configured sign-in.'},status_code=403)
            return await call_next(request)
        if request.method in ('GET','HEAD') and request.url.path == '/api/health':
            return await call_next(request)
        header = request.headers.get('authorization', '')
        try:
            scheme, encoded = header.split(' ',1)
            if scheme.lower() != 'basic' or len(encoded) > 8192:
                raise ValueError()
            name, password = base64.b64decode(encoded, validate=True).decode('utf-8').split(':',1)
        except (ValueError, UnicodeError, binascii.Error):
            name, password = '', ''
        user = users.get(name)
        if not user or not compare_digest(user['password'].encode(),password.encode()):
            path = request.url.path
            if (public_read and request.method in ('GET','HEAD')
                    and not request.query_params.get('session_id')
                    and (path in PUBLIC_READ_PATHS or PUBLIC_ROUTE_PATH.fullmatch(path))):
                request.state.actor = 'public-viewer'
                request.state.role = 'viewer'
                response = await call_next(request)
                response.headers['Cache-Control'] = 'private, no-store'
                return response
            return JSONResponse({'detail':'Sign in to RouteRanker.'},status_code=401,
                                headers={'WWW-Authenticate':'Basic realm="RouteRanker", charset="UTF-8"'})
        request.state.actor, request.state.role = name,user['role']
        if request.method not in ('GET','HEAD','OPTIONS'):
            origin = request.headers.get('origin')
            direct_origin = f'{request.url.scheme}://{request.url.netloc}'
            if origin and origin != direct_origin and origin not in trusted:
                return JSONResponse({'detail':'This origin cannot change planning records.'},status_code=403)
            if request.headers.get('sec-fetch-site') == 'cross-site':
                return JSONResponse({'detail':'Cross-site changes are disabled.'},status_code=403)
            if user['role'] == 'viewer':
                return JSONResponse({'detail':'Viewer access is read-only.'},status_code=403)
        response = await call_next(request)
        response.headers['Cache-Control'] = 'private, no-store'
        return response


def require_role(request, *roles):
    if request.state.role not in (*roles,'admin'):
        raise HTTPException(403,'This action requires '+ ' or '.join(roles) +' access.')
