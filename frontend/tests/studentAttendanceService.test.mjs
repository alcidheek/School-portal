import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, afterEach, beforeEach, test } from "node:test";
import { JSDOM } from "jsdom";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
        return next(specifier + ".ts", context);
      }
      throw error;
    }
  },
});

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;
const originalStorage = globalThis.localStorage;
const dom = new JSDOM("", { url: "http://localhost:5173" });
globalThis.window = dom.window;
globalThis.localStorage = dom.window.localStorage;

const {
  getStudentAttendanceOptions,
  getStudentAttendancePage,
} = await import("../src/services/studentAttendanceService.ts");

const period = { academic_session_id: "session", term_id: "term" };
const emptyPage = {
  attendance: [],
  summary: { present_days: 0, absent_days: 0, attendance_rate: null },
  page: 1,
  page_size: 5,
  total: 0,
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async () => {
    throw new Error("Unexpected request");
  };
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

after(() => {
  dom.window.close();
  globalThis.window = originalWindow;
  globalThis.localStorage = originalStorage;
});

test("attendance uses one authenticated GET with period and page only", async () => {
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const url = new URL(input);
    assert.equal(url.pathname, "/api/v1/student/attendance");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      academic_session_id: "session",
      term_id: "term",
      page: "1",
    });
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    assert.equal(init.signal, controller.signal);
    assert.equal(init.cache, "no-store");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer student-token");
    return json(emptyPage);
  };
  assert.deepEqual(
    await getStudentAttendancePage(period, 1, controller.signal),
    emptyPage,
  );
  assert.equal(calls, 1);
});

test("term options reuse the existing enrolled result-options endpoint", async () => {
  const options = {
    sessions: [{ id: "session", name: "2026/2027" }],
    terms: [{ id: "term", name: "FIRST_TERM", academic_session_id: "session" }],
  };
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const url = new URL(input);
    assert.equal(url.pathname, "/api/v1/student/result-options");
    assert.equal(url.search, "");
    assert.equal(init.method, "GET");
    return json(options);
  };
  assert.deepEqual(
    await getStudentAttendanceOptions(new AbortController().signal),
    options,
  );
  assert.equal(calls, 1);
});

test("missing authentication fails before making a request", async () => {
  localStorage.clear();
  await assert.rejects(
    getStudentAttendancePage(period, 1, new AbortController().signal),
    /Please sign in again/,
  );
});

test("request cancellation is propagated", async () => {
  const controller = new AbortController();
  controller.abort();
  globalThis.fetch = async (_input, init) => {
    init.signal.throwIfAborted();
    throw new Error("Aborted request continued");
  };
  await assert.rejects(
    getStudentAttendancePage(period, 1, controller.signal),
    { name: "AbortError" },
  );
});

test("forbidden attendance preserves the session and reports the safe error", async () => {
  globalThis.fetch = async () =>
    json({ error: "Access to this resource is forbidden" }, 403);
  await assert.rejects(
    getStudentAttendancePage(period, 1, new AbortController().signal),
    /Access to this resource is forbidden/,
  );
  assert.equal(localStorage.getItem("token"), "student-token");
});

test("server diagnostics are hidden", async () => {
  globalThis.fetch = async () =>
    json({ error: "pq: private database diagnostics" }, 500);
  await assert.rejects(
    getStudentAttendancePage(period, 1, new AbortController().signal),
    { message: "Server error. Please try again later." },
  );
});

test("malformed successful responses produce a readable error", async () => {
  globalThis.fetch = async () => new Response("<html>Invalid response</html>");
  await assert.rejects(
    getStudentAttendancePage(period, 1, new AbortController().signal),
    /Invalid response from server/,
  );
});
