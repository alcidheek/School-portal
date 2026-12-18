import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, test } from 'node:test';
import ts from 'typescript';
import { JSDOM } from 'jsdom';

// Follow the project's real-component tests; mock only the HTTP boundary.
registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (error) {
      if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
        for (const extension of ['.ts', '.tsx']) { try { return next(specifier + extension, context); } catch { /* Try the next extension. */ } }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export default {};', shortCircuit: true };
    if (url.endsWith('.tsx')) return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText };
    return next(url, context);
  },
});
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5173' });
for (const key of ['window', 'document', 'localStorage', 'HTMLElement', 'Event']) globalThis[key] = dom.window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement } = await import('react');
const { createRoot } = await import('react-dom/client');
const { default: Timetable } = await import('../src/pages/admin/Timetable.tsx');
const originalFetch = globalThis.fetch;
const json = (data, status = 200) => new Response(JSON.stringify(data), { status });
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const sessions = [{ id: 'old', name: '2025/2026', is_active: false }, { id: 'current', name: '2026/2027', is_active: true }];
const terms = [
  { id: 'second', academic_session_id: 'current', name: 'SECOND_TERM', is_active: false },
  { id: 'first', academic_session_id: 'current', name: 'FIRST_TERM', is_active: true },
];
const classes = [{ id: 'c1', name: 'JSS 1A' }, { id: 'c2', name: 'JSS 1B' }];
const users = [{ id: 't1', full_name: 'Ada Teacher', role: 'TEACHER', is_active: true }, { id: 'inactive', full_name: 'Inactive Teacher', role: 'TEACHER', is_active: false }];
const eligibility = {
  subjects: [{ id: 'math', name: 'Mathematics' }, { id: 'english', name: 'English' }, { id: 'art', name: 'Art' }],
  subject_teachers: [{ subject_id: 'math', teacher: { id: 't1', name: 'Ada Teacher' } }, { subject_id: 'art', teacher: { id: 'inactive', name: 'Inactive Teacher' } }],
};
function lesson(overrides = {}) {
  return { id: 'lesson1', academic_session_id: 'current', term_id: 'first', class_id: 'c1', subject_id: 'math', teacher_id: 't1', day_of_week: 1, start_time: '08:15:30', end_time: '09:05:45', class_name: 'JSS 1A', subject_name: 'Mathematics', academic_session_name: '2026/2027', term_name: 'FIRST_TERM', ...overrides };
}
let root, requests, state;
async function mount(responder = () => undefined, initial = []) {
  state = initial; requests = []; localStorage.setItem('token', 'test-token');
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), init });
    const custom = await responder(String(url), init); if (custom !== undefined) return custom;
    const path = new URL(url).pathname;
    if (path.endsWith('/academic-sessions')) return json(sessions);
    if (path.endsWith('/terms')) return json(path.includes('/current/') ? terms : [{ id: 'old-first', academic_session_id: 'old', name: 'FIRST_TERM', is_active: false }]);
    if (path.endsWith('/classes')) return json(classes);
    if (path.endsWith('/users')) return json({ users });
    if (path.endsWith('/term-configuration')) return json(eligibility);
    if (path.endsWith('/timetable') && init.method === 'GET') return json({ timetable: state });
    throw new Error(`Unexpected request: ${init.method} ${url}`);
  };
  document.body.innerHTML = '<div id="root"></div>'; root = createRoot(document.getElementById('root'));
  await act(async () => root.render(createElement(Timetable)));
}
const filters = () => document.querySelectorAll('.timetable-filters select');
const modal = () => document.querySelector('[role="dialog"]');
const formSelects = () => modal().querySelectorAll('select');
function button(text, scope = document) { const found = [...scope.querySelectorAll('button')].find(item => item.textContent.trim() === text); assert.ok(found, `Missing button: ${text}`); return found; }
async function click(text, scope = document) { await act(async () => button(text, scope).click()); }
async function select(element, value) { assert.ok(element); await act(async () => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); }); }
async function input(element, value) { await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value').set.call(element, value); element.dispatchEvent(new Event('input', { bubbles: true })); }); }
async function submit() { await act(async () => modal().querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))); }
async function chooseClass() { await select(filters()[2], 'c1'); }
async function completeForm() { await select(formSelects()[3], 'math'); const inputs = modal().querySelectorAll('input'); await input(inputs[0], '10:10:15'); await input(inputs[1], '11:00:30'); }
afterEach(async () => { if (root) await act(async () => root.unmount()); root = undefined; localStorage.clear(); globalThis.fetch = originalFetch; });

test('loads active filters, resets dependent selections and uses first existing historical term', async () => {
  await mount(); assert.equal(filters()[0].value, 'current'); assert.equal(filters()[1].value, 'first');
  assert.equal(button('Add Lesson').disabled, true); await chooseClass(); assert.equal(button('Add Lesson').disabled, false);
  assert.ok(requests.some(({ url }) => url.includes('academic_session_id=current&term_id=first&class_id=c1')));
  await select(filters()[0], 'old'); assert.equal(filters()[2].value, ''); assert.equal(filters()[1].value, 'old-first'); assert.equal(button('Add Lesson').disabled, true);
});

test('real arbitrary lesson intervals, names, distinct summaries and Week/List switching', async () => {
  await mount(() => undefined, [lesson(), lesson({ id: 'lesson2', day_of_week: 3, start_time: '10:00:00', end_time: '11:35:00' })]); await chooseClass();
  assert.deepEqual([...document.querySelectorAll('.timetable-stat-card strong')].map(item => item.textContent), ['2', '1', '1', 'JSS 1A']);
  assert.equal(document.querySelectorAll('.timetable-lesson-card').length, 2); assert.match(document.querySelector('.timetable-week-grid').textContent, /08:15:30 – 09:05:45/); assert.match(document.body.textContent, /Ada Teacher/);
  await act(async () => document.querySelector('.timetable-lesson-card').click()); assert.ok(button('Edit Lesson'));
  await click('List View'); assert.equal(document.querySelectorAll('.timetable-list-table tbody tr').length, 2); assert.match(document.querySelector('.timetable-list-table').textContent, /Wednesday/);
  await click('Week View'); assert.equal(document.querySelectorAll('.timetable-lesson-card').length, 2);
});

test('adds eligible lesson, preserves seconds and refreshes all schedule views', async () => {
  await mount((url, init) => { if (init.method === 'POST') { const data = JSON.parse(init.body); assert.deepEqual(data, { academic_session_id: 'current', term_id: 'first', class_id: 'c1', subject_id: 'math', teacher_id: 't1', day_of_week: 1, start_time: '10:10:15', end_time: '11:00:30' }); state = [lesson(data)]; return json(lesson(data), 201); } });
  await chooseClass(); await click('Add Lesson'); assert.equal(button('Save Lesson').disabled, true);
  assert.deepEqual([...formSelects()[3].options].map(option => option.value), ['', 'math']);
  await completeForm(); assert.equal(formSelects()[4].value, 't1'); await submit();
  assert.equal(modal(), null); assert.match(document.body.textContent, /Lesson created/); assert.equal(document.querySelector('.timetable-stat-card strong').textContent, '1');
});

test('edits prefilled lesson and preserves unchanged valid identity and second precision', async () => {
  await mount((url, init) => { if (init.method === 'PATCH') { assert.ok(url.endsWith('/lesson1')); const data = JSON.parse(init.body); assert.equal(data.start_time, '08:15:30'); assert.equal(data.end_time, '09:30:45'); assert.equal(data.teacher_id, 't1'); assert.equal(data.term_id, 'first'); state = [lesson(data)]; return json(lesson(data)); } }, [lesson()]);
  await chooseClass(); await click('List View'); await click('Edit');
  assert.equal(formSelects()[3].value, 'math'); assert.equal(modal().querySelector('input').value, '08:15:30');
  await input(modal().querySelectorAll('input')[1], '09:30:45'); await submit(); assert.equal(modal(), null); assert.match(document.body.textContent, /09:30:45/);
});

test('confirmed deletion waits for server, blocks duplicate actions, and refreshes after 204', async () => {
  const pending = deferred();
  await mount((url, init) => init.method === 'DELETE' ? pending.promise : undefined, [lesson()]); await chooseClass(); await click('List View'); await click('Delete');
  assert.match(modal().textContent, /Mathematics with JSS 1A on Monday/); await click('Confirm Delete'); assert.equal(button('Deleting…').disabled, true); assert.equal(button('Cancel', modal()).disabled, true); assert.equal(document.querySelector('.timetable-stat-card strong').textContent, '1');
  state = []; await act(async () => pending.resolve(new Response(null, { status: 204 }))); assert.equal(modal(), null); assert.equal(document.querySelector('.timetable-stat-card strong').textContent, '0'); assert.equal(requests.filter(request => request.init.method === 'DELETE').length, 1);
});

test('save conflicts keep the form and entered data; submitting disables all actions', async () => {
  const pending = deferred(); await mount((url, init) => init.method === 'POST' ? pending.promise : undefined); await chooseClass(); await click('Add Lesson'); await completeForm(); await submit();
  assert.equal(button('Saving…').disabled, true); assert.equal(modal().querySelector('fieldset').disabled, true); assert.equal(button('Cancel', modal()).disabled, true);
  await act(async () => pending.resolve(json({ error: 'class or teacher timetable overlaps an existing lesson' }, 409)));
  assert.match(modal().textContent, /overlaps an existing lesson/); assert.equal(modal().querySelector('input').value, '10:10:15'); assert.equal(button('Save Lesson').disabled, false);
});

test('validates reversed and equal time ranges without a mutation', async () => {
  await mount(); await chooseClass(); await click('Add Lesson'); await completeForm();
  await input(modal().querySelectorAll('input')[1], '10:10:15'); await submit(); assert.match(modal().textContent, /End time must be after start time/);
  assert.equal(requests.filter(request => request.init.method === 'POST').length, 0);
});

test('delete error retains the lesson and allows retry or cancellation', async () => {
  await mount((url, init) => init.method === 'DELETE' ? json({ error: 'Unable to delete this lesson' }, 409) : undefined, [lesson()]); await chooseClass(); await click('List View'); await click('Delete'); await click('Confirm Delete');
  assert.match(modal().textContent, /Unable to delete this lesson/); assert.equal(document.querySelectorAll('.timetable-list-table tbody tr').length, 1); await click('Cancel', modal()); assert.equal(modal(), null);
});

test('unauthorized timetable response uses existing session invalidation and exposes an error', async () => {
  let invalidated = false; const listener = () => { invalidated = true; }; window.addEventListener('school-session-invalid', listener);
  try { await mount((url, init) => url.includes('/timetable?') && init.method === 'GET' ? json({ error: 'invalid or expired token' }, 401) : undefined); await chooseClass(); assert.equal(invalidated, true); assert.equal(localStorage.getItem('token'), null); assert.match(document.body.textContent, /invalid or expired token/); }
  finally { window.removeEventListener('school-session-invalid', listener); }
});

test('loading options disables Add and filter controls until responses resolve', async () => {
  const pending = deferred(); await mount(url => url.endsWith('/academic-sessions') ? pending.promise : undefined);
  assert.equal(filters()[0].disabled, true); assert.equal(button('Add Lesson').disabled, true); assert.match(document.body.textContent, /Loading timetable options/);
  await act(async () => pending.resolve(json(sessions))); assert.equal(filters()[0].value, 'current'); assert.equal(filters()[0].disabled, false);
});

test('late term response cannot restore terms for a previously selected session', async () => {
  const pending = deferred(); await mount(url => url.includes('/current/terms') ? pending.promise : undefined);
  assert.equal(filters()[1].disabled, true); await select(filters()[0], 'old'); assert.equal(filters()[1].value, 'old-first');
  await act(async () => pending.resolve(json(terms))); assert.equal(filters()[1].value, 'old-first'); assert.equal(filters()[0].value, 'old');
});

test('late timetable responses cannot overwrite a newer class selection', async () => {
  const pending = deferred(); await mount(url => url.includes('/timetable?') && url.includes('class_id=c1') ? pending.promise : undefined, [lesson({ id: 'new', class_id: 'c2', class_name: 'JSS 1B', subject_name: 'English' })]);
  await chooseClass(); assert.match(document.body.textContent, /Loading timetable…/); await select(filters()[2], 'c2'); assert.match(document.querySelector('.timetable-week-grid').textContent, /English/);
  await act(async () => pending.resolve(json({ timetable: [lesson()] }))); assert.doesNotMatch(document.querySelector('.timetable-week-grid').textContent, /Mathematics/); assert.equal(document.querySelectorAll('.timetable-stat-card strong')[3].textContent, 'JSS 1B');
});

test('late form eligibility cannot restore subjects for the previous class', async () => {
  const pending = deferred(); await mount(url => url.includes('/c1/term-configuration') ? pending.promise : url.includes('/c2/term-configuration') ? json({ subjects: [], subject_teachers: [] }) : undefined);
  await chooseClass(); await click('Add Lesson'); assert.equal(button('Save Lesson').disabled, true); await select(formSelects()[2], 'c2');
  await act(async () => pending.resolve(json(eligibility))); assert.deepEqual([...formSelects()[3].options].map(option => option.value), ['']); assert.equal(button('Save Lesson').disabled, true);
});

test('empty periods never fabricate terms or lessons', async () => {
  await mount(url => url.endsWith('/terms') ? json([]) : undefined); assert.match(document.body.textContent, /No terms exist/); await chooseClass(); assert.equal(button('Add Lesson').disabled, true); assert.equal(requests.filter(request => request.url.includes('/timetable?')).length, 0);
});

test('timetable load failure can be retried', async () => {
  let fail = true; await mount(url => url.includes('/timetable?') && fail ? json({ error: 'unavailable' }, 503) : undefined, [lesson()]); await chooseClass(); assert.match(document.body.textContent, /Server error/);
  fail = false; await click('Retry'); assert.equal(document.querySelectorAll('.timetable-lesson-card').length, 1);
});

test('changing lesson academic context resets dependencies and follows the saved class', async () => {
  await mount((url, init) => {
    if (init.method === 'POST') {
      const data = JSON.parse(init.body);
      assert.equal(data.academic_session_id, 'old'); assert.equal(data.term_id, 'old-first'); assert.equal(data.class_id, 'c2');
      state = [lesson({ ...data, class_name: 'JSS 1B' })]; return json(lesson(data), 201);
    }
  });
  await chooseClass(); await click('Add Lesson'); await completeForm();
  await select(formSelects()[0], 'old'); assert.equal(formSelects()[1].value, 'old-first'); assert.equal(formSelects()[3].value, '');
  await select(formSelects()[2], 'c2'); await select(formSelects()[3], 'math'); await submit();
  assert.equal(modal(), null); assert.equal(filters()[0].value, 'old'); assert.equal(filters()[1].value, 'old-first'); assert.equal(filters()[2].value, 'c2');
});

test('modal closes on Escape and restores keyboard focus', async () => {
  await mount(); await chooseClass(); const trigger = button('Add Lesson'); trigger.focus(); await click('Add Lesson');
  assert.equal(document.activeElement, modal());
  await act(async () => modal().dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  assert.equal(modal(), null); assert.equal(document.activeElement, trigger);
});
