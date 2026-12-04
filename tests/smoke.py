"""Run against the frontend origin to verify static content and API proxying."""
import json
import struct
import sys
from urllib.error import HTTPError
import urllib.request

origin = sys.argv[1] if len(sys.argv) > 1 else 'http://frontend:8080'
for path in ('/', '/login'):
    with urllib.request.urlopen(origin + path, timeout=10) as response:
        page = response.read()
        assert b'<title>T360 | Browser CAD &amp; Tolerance Analysis</title>' in page
        assert b'href="/favicon.svg?v=' in page
        assert b'href="/apple-touch-icon.png?v=' in page
for icon, size in (
    ('favicon-16x16.png', 16),
    ('favicon-32x32.png', 32),
    ('apple-touch-icon.png', 180),
    ('android-chrome-192x192.png', 192),
    ('android-chrome-512x512.png', 512),
):
    with urllib.request.urlopen(f'{origin}/{icon}', timeout=10) as response:
        header = response.read(24)
        assert header[:8] == b'\x89PNG\r\n\x1a\n' and header[12:16] == b'IHDR', icon
        assert struct.unpack('>II', header[16:24]) == (size, size), icon
with urllib.request.urlopen(origin + '/favicon.svg', timeout=10) as response:
    assert b'viewBox="0 0 32 32"' in response.read()
with urllib.request.urlopen(origin + '/favicon.ico', timeout=10) as response:
    assert response.read(6) == b'\x00\x00\x01\x00\x03\x00'
with urllib.request.urlopen(origin + '/api/health', timeout=10) as response:
    assert json.load(response) == {'status': 'ok'}
payload = {'components': [
    {'name': 'Housing', 'nominal': 10, 'tolerance': 0.2},
    {'name': 'Shaft', 'nominal': 8, 'tolerance': 0.1, 'coefficient': -1}],
    'lower_spec': 1.5, 'upper_spec': 2.5, 'samples': 1000, 'seed': 42}
request = urllib.request.Request(origin + '/api/tolerance/analyze', data=json.dumps(payload).encode(),
                                 headers={'Content-Type': 'application/json'})
try:
    urllib.request.urlopen(request, timeout=10).close()
except HTTPError as error:
    assert error.code == 401
    assert json.load(error)['detail']['code'] == 'sign_in_required'
else:
    raise AssertionError('Tolerance analysis accepted a request without a session.')
print('Frontend routing, brand assets, API health, and protected tolerance analysis passed.')
