import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';
import ts from 'typescript';
import { JSDOM } from 'jsdom';

registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (error) {
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
        for (const ext of ['.ts', '.tsx']) { try { return next(specifier + ext, context); } catch { /* Try next extension. */ } }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (/\.(png|svg|jpg)$/.test(url)) return { format: 'module', source: 'export default "test-image";', shortCircuit: true };
    if (url.endsWith('.css')) return { format: 'module', source: 'export default {};', shortCircuit: true };
    if (url.endsWith('.tsx')) return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext } }).outputText };
    return next(url, context);
  },
});
const dom = new JSDOM('<html><body></body></html>', { url: 'http://localhost:5173' });
dom.window.matchMedia = () => ({ matches: true });
for (const key of ['window', 'document', 'localStorage', 'HTMLElement']) globalThis[key] = dom.window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createElement: h, act, StrictMode } = await import('react');
const { createRoot } = await import('react-dom/client');
const { MemoryRouter, Routes, Route, useLocation } = await import('react-router-dom');
const { default: App } = await import('../src/App.tsx');
const { default: Login } = await import('../src/pages/LoginPage.tsx');
const { authenticatedFetch } = await import('../src/services/authSession.ts');
const originalFetch = globalThis.fetch;
let root;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });
function Location() { return h('output', { id: 'location' }, useLocation().pathname); }
async function mount(path = '/sign-in') {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root'));
  await act(async () => root.render(h(StrictMode, null, h(MemoryRouter, { initialEntries: [path] },
    h(Location), h(Routes, null, h(Route, { path: '/sign-in', element: h(Login) }), h(Route, { path: '*', element: h(App) }))))));
}
function respond(role, notificationStatus = 200) {
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/auth/login') return json({ token: 'new-token', user: { id: 'user', email: 'teacher@example.com', role } });
    assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer new-token');
    if (path === '/api/v1/me') return json({ role });
    if (path.endsWith('/unread-count')) return json(notificationStatus === 200 ? { unread_count: 3 } : { error: 'Notification failure' }, notificationStatus);
    if (path === '/auth/logout') return json({ message: 'Signed out' });
    if (path.endsWith('/results/options')) return json({ sessions: [], terms: [], assignments: [] });
    return json({ error: 'Unavailable' }, 500);
  };
}
afterEach(async () => { if (root) await act(async () => root.unmount()); root = undefined; localStorage.clear(); globalThis.fetch = originalFetch; });
for (const role of ['TEACHER', 'ADMIN', 'STUDENT']) {
  test(`${role} login persists JWT, verifies role and navigates through real App routes`, async () => {
    respond(role); await mount();
    await act(async () => {
      for (const [id, value] of [['email', 'teacher@example.com'], ['password', 'test-password']]) {
        const input = document.getElementById(id);
        Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      }
    });
    await act(async () => document.querySelector('form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true })));
    assert.equal(document.getElementById('location').textContent, `/${role.toLowerCase()}/dashboard`);
    assert.equal(localStorage.getItem('token'), 'new-token');
    assert.equal(JSON.parse(localStorage.getItem('user')).role, role);
    if (role === 'TEACHER') {
      assert.match(document.body.textContent, /Teacher Dashboard/);
      assert.ok(document.querySelector('[aria-label="Teacher navigation"]'));
      assert.ok(document.querySelector('[aria-label="Notifications: 3 unread"]'));
      await act(async () => document.querySelector('.sidebar-logout').click());
      assert.equal(localStorage.getItem('token'), null);
      assert.equal(document.getElementById('location').textContent, '/');
    }
  });
}
for (const status of [403, 404, 500]) {
  test(`notification ${status} preserves teacher dashboard and session`, async () => {
    respond('TEACHER', status); localStorage.setItem('token', 'new-token');
    await mount('/teacher/dashboard');
    assert.match(document.body.textContent, /Teacher Dashboard/);
    assert.equal(localStorage.getItem('token'), 'new-token');
  });
}
test('teacher results renders within TeacherLayout Outlet', async () => {
  respond('TEACHER'); localStorage.setItem('token', 'new-token'); await mount('/teacher/results');
  assert.equal(document.getElementById('location').textContent, '/teacher/results');
  assert.ok(document.querySelector('[aria-label="Teacher navigation"]'));
  assert.ok(document.querySelector('.admin-page-content').textContent.length > 0);
});
test('teacher cannot enter admin routes; role mismatch preserves valid session', async () => {
  respond('TEACHER'); localStorage.setItem('token', 'new-token'); await mount('/admin/dashboard');
  assert.equal(document.getElementById('location').textContent, '/');
  assert.equal(localStorage.getItem('token'), 'new-token');
});
for (const message of ['invalid or expired token', 'invalid token claims']) {
  test(`${message} invalidates current JWT and redirects`, async () => {
    localStorage.setItem('token', 'new-token'); globalThis.fetch = async () => json({ error: message }, 401);
    await mount('/teacher/dashboard');
    assert.equal(localStorage.getItem('token'), null);
    assert.equal(document.getElementById('location').textContent, '/');
  });
}
for (const status of [401, 403]) {
  test(`stale ${status} cannot clear a newer login`, async () => {
    let resolve; globalThis.fetch = () => new Promise(done => { resolve = done; });
    localStorage.setItem('token', 'old-token');
    const pending = authenticatedFetch('/api/v1/me', { headers: { Authorization: 'Bearer old-token' } });
    localStorage.setItem('token', 'new-token');
    resolve(json({ error: status === 401 ? 'invalid or expired token' : 'Account is inactive' }, status));
    await pending; assert.equal(localStorage.getItem('token'), 'new-token');
  });
}
test('unauthenticated request failure cannot invalidate stored JWT', async () => {
  localStorage.setItem('token', 'new-token'); globalThis.fetch = async () => json({ error: 'authorization header required' }, 401);
  await authenticatedFetch('/api/v1/me'); assert.equal(localStorage.getItem('token'), 'new-token');
});
