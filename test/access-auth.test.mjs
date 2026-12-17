import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { scryptSync } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { createAccessAuth } from '../lib/access-auth.mjs';

test('login protects HTTP and WebSocket; rejects forgery, CSRF and repeated failures', async () => {
  assert.throws(() => createAccessAuth({ username: '', passwordHash: '' }));
  const salt = 'a'.repeat(32);
  const options = { username: 'test-user', passwordHash: `${salt}:${scryptSync('test-password', salt, 64).toString('hex')}` };
  const auth = createAccessAuth(options);
  const server = createServer(async (req, res) => {
    if (!await auth.handle(req, res)) {
      assert.equal(JSON.parse(req.headers['x-shogi-account']).id, 'owner');
      assert.equal('passwordHash' in JSON.parse(req.headers['x-shogi-account']), false);
      res.end('protected');
    }
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (!auth.authorized(req) || !auth.sameOrigin(req)) return socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
    wss.handleUpgrade(req, socket, head, ws => ws.close());
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path, options = {}) => fetch(origin + path, { redirect: 'manual', ...options });
  const login = (password = 'test-password') => request('/login', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-Proto': 'https' }, body: new URLSearchParams({ id: 'test-user', password }) });
  try {
    assert.equal((await request('/')).headers.get('location'), '/login');
    for (const path of ['/api/research', '/api/backups', '/api/tsume', '/api/saved-kifu']) assert.equal((await request(path)).status, 401);
    assert.match(await (await request('/login')).text(), /autocomplete="current-password"/);
    assert.equal((await request('/login', { method: 'POST', headers: { Origin: 'https://evil.example' } })).status, 403);
    assert.equal((await login('wrong')).status, 401);
    const response = await login(); assert.equal(response.status, 303);
    const fullCookie = response.headers.get('set-cookie');
    assert.match(fullCookie, /HttpOnly; SameSite=Strict/); assert.match(fullCookie, /; Secure$/);
    const cookie = fullCookie.split(';')[0];
    const signedInLogin = await request('/login', { headers: { Cookie: cookie } });
    assert.equal(signedInLogin.status, 303);
    assert.equal(signedInLogin.headers.get('location'), '/');
    assert.equal((await request('/login', { headers: { Cookie: cookie+'invalid' } })).status, 200);
    assert.equal(await (await request('/', { headers: { Cookie: cookie, 'X-Shogi-Account': '{"id":"forged"}' } })).text(), 'protected');
    assert.equal((await request('/api/research', { headers: { Cookie: cookie + 'x' } })).status, 401);
    assert.equal((await request('/api/research', { method: 'POST', headers: { Cookie: cookie, Origin: 'https://evil.example' } })).status, 403);
    assert.equal(createAccessAuth(options).authorized({ headers: { cookie } }), false, 'restart invalidates login');
    const denied = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { origin });
    await once(denied, 'unexpected-response');
    denied.terminate(); denied.on('error', () => {});
    const accepted = new WebSocket(origin.replace('http:', 'ws:') + '/ws', { origin, headers: { Cookie: cookie } });
    await once(accepted, 'open'); await once(accepted, 'close');
    const logout = await request('/logout', { method: 'POST', headers: { Cookie: cookie, Origin: origin } });
    assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
    const expired = await request('/api/research', { headers: { Cookie: cookie } });
    assert.equal(expired.status, 401);
    assert.match(expired.headers.get('set-cookie'), /Max-Age=0/);
    for (let i = 0; i < 5; i++) assert.equal((await login('wrong')).status, 401);
    assert.equal((await login()).status, 429);
  } finally { wss.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
