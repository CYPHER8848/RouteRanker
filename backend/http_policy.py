"""Response policy for same-origin packaged deployments."""


def install_http_policy(app):
    @app.middleware('http')
    async def response_policy(request, call_next):
        response = await call_next(request)
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
        response.headers['X-Frame-Options'] = 'DENY'
        if request.url.path.startswith('/api/'):
            response.headers['Cache-Control'] = 'private, no-store'
        elif 'text/html' in response.headers.get('content-type', ''):
            # Revalidate the entry point after a release so old hashed chunks are not reused.
            response.headers['Cache-Control'] = 'no-cache'
        return response
