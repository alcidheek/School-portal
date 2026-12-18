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

const original = {
  fetch: globalThis.fetch,
  window: globalThis.window,
  localStorage: globalThis.localStorage,
  CustomEvent: globalThis.CustomEvent,
};
const dom = new JSDOM("", { url: "http://localhost:5173" });
globalThis.window = dom.window;
globalThis.localStorage = dom.window.localStorage;
globalThis.CustomEvent = dom.window.CustomEvent;

const {
  getStudentAnnouncementPage,
  markStudentAnnouncementRead,
  publishStudentAnnouncementCount,
  STUDENT_ANNOUNCEMENT_COUNT_CHANGED,
} = await import("../src/services/studentAnnouncementService.ts");

const emptyPage = {
  announcements: [],
  counts: { all: 0, unread: 0, read: 0 },
  total: 0,
  page: 1,
  page_size: 5,
};
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async () => {
    throw new Error("Unexpected request");
  };
});

afterEach(() => { globalThis.fetch = original.fetch; });
after(() => {
  dom.window.close();
  Object.assign(globalThis, original);
});

test("combines filters in one authenticated recipient-scoped GET", async () => {
  const controller = new AbortController();
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const url = new URL(input);
    assert.equal(url.pathname, "/api/v1/student/announcements");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      status: "unread", search: "School fees", page: "2", page_size: "5",
    });
    assert.equal(init.method, "GET");
    assert.equal(init.body, undefined);
    assert.equal(init.signal, controller.signal);
    assert.equal(new Headers(init.headers).get("Authorization"),
      "Bearer student-token");
    return json({ ...emptyPage, page: 2 });
  };
  await getStudentAnnouncementPage(
    "unread", " School fees ", 2, controller.signal,
  );
  assert.equal(calls, 1);
});

test("marks only the selected notification through the existing PATCH API", async () => {
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    assert.equal(new URL(input).pathname,
      "/api/v1/student/notifications/notification-id/read");
    assert.equal(init.method, "PATCH");
    assert.equal(init.body, undefined);
    assert.equal(new Headers(init.headers).get("Authorization"),
      "Bearer student-token");
    return new Response(null, { status: 204 });
  };
  await markStudentAnnouncementRead("notification-id");
  assert.equal(calls, 1);
});

test("publishes the announcement-specific count event", () => {
  let count;
  const listener = (event) => { count = event.detail.unreadCount; };
  window.addEventListener(STUDENT_ANNOUNCEMENT_COUNT_CHANGED, listener);
  publishStudentAnnouncementCount(3);
  window.removeEventListener(STUDENT_ANNOUNCEMENT_COUNT_CHANGED, listener);
  assert.equal(count, 3);
});

test("rejects inconsistent counts and missing notification identity", async () => {
  for (const body of [
    { ...emptyPage, counts: { all: 2, unread: 1, read: 0 } },
    { ...emptyPage, total: -1 },
    { ...emptyPage, announcements: [{
      id: "announcement", title: "Notice", message: "Full message",
      published_at: "2026-12-04T10:00:00Z",
    }] },
  ]) {
    globalThis.fetch = async () => json(body);
    await assert.rejects(getStudentAnnouncementPage(),
      /response could not be read/);
  }
});

test("failed mark-read requests remain failures", async () => {
  globalThis.fetch = async () => json({ error: "Unavailable" }, 500);
  await assert.rejects(markStudentAnnouncementRead("notification-id"),
    /Server error/);
});

test("missing authentication prevents network requests", async () => {
  localStorage.clear();
  await assert.rejects(getStudentAnnouncementPage(), /sign in again/);
});
