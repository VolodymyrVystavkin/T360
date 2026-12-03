"""Run against the frontend origin to verify static content and API proxying."""
import json
import sys
from urllib.error import HTTPError
import urllib.request

origin = sys.argv[1] if len(sys.argv) > 1 else 'http://frontend:8080'
for path in ('/', '/login'):
    with urllib.request.urlopen(origin + path, timeout=10) as response:
        assert b'<title>T360 | Browser CAD &amp; Tolerance Analysis</title>' in response.read()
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
print('Frontend routing, API health, and protected tolerance analysis passed.')
