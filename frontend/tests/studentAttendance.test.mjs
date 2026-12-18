import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
        for (const extension of [".ts", ".tsx"]) {
          try { return next(specifier + extension, context); }
          catch { /* Try the next extension. */ }
        }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith(".css")) {
      return { format: "module", source: "", shortCircuit: true };
    }
    if (url.endsWith(".tsx")) {
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
          },
        }).outputText,
      };
    }
    return next(url, context);
  },
});

const dom = new JSDOM("<html><body></body></html>", {
  url: "http://localhost:5173",
});
for (const key of ["window", "document", "localStorage", "HTMLElement"]) {
  globalThis[key] = dom.window[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: StudentAttendance } =
  await import("../src/pages/student/StudentAttendance.tsx");
const { attendancePageNumbers, attendanceWeekday, formatAttendanceDate } =
  await import("../src/pages/student/studentAttendanceUtils.ts");

const originalFetch = globalThis.fetch;
let root;
let requests;
let state;

const active = {
  academic_session_id: "current-session",
  academic_session_name: "2026/2027",
  term_id: "current-term",
  term_name: "FIRST_TERM",
  term_start_date: "2026-01-01",
  term_end_date: "2026-04-01",
};
const options = {
  sessions: [
    { id: "current-session", name: "2026/2027" },
    { id: "old-session", name: "2025/2026" },
  ],
  terms: [
    { id: "old-term", name: "THIRD_TERM", academic_session_id: "old-session" },
    { id: "current-term", name: "FIRST_TERM", academic_session_id: "current-session" },
  ],
};
const records = [
  "2026-02-09", "2026-02-06", "2026-02-05",
  "2026-02-04", "2026-02-03", "2026-02-02",
].map((date, index) => ({
  id: `record-${index}`,
  student_id: "authenticated-student",
  academic_session_id: "current-session",
  term_id: "current-term",
  class_id: "class",
  date,
  status: index < 2 ? "ABSENT" : "PRESENT",
}));

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function pageResponse(url) {
  const page = Number(url.searchParams.get("page"));
  const historical = url.searchParams.get("term_id") === "old-term";
  const dataset = state.empty ? [] : historical ? [records[0]] : records;
  return {
    attendance: dataset.slice((page - 1) * 5, page * 5),
    summary: state.empty
      ? { present_days: 0, absent_days: 0, attendance_rate: null }
      : historical
        ? { present_days: 0, absent_days: 1, attendance_rate: 0 }
        : { present_days: 4, absent_days: 2, attendance_rate: 100 * 4 / 6 },
    page,
    page_size: 5,
    total: dataset.length,
  };
}

async function mount(settings = {}) {
  requests = [];
  state = { ...settings };
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    requests.push(url);
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(init.body, undefined);
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer student-token");
    assert.equal(url.searchParams.has("student_id"), false);

    if (url.pathname.endsWith("/academic-period")) {
      return state.noPeriod
        ? json({ error: "active academic period not found" }, 404)
        : json(active);
    }
    if (url.pathname.endsWith("/result-options")) {
      return json(state.noEnrollment ? { sessions: [], terms: [] } : options);
    }
    if (url.pathname.endsWith("/attendance")) {
      if (state.wait) {
        return new Promise((resolve) => {
          state.resolve = () => resolve(json(pageResponse(url)));
        });
      }
      return state.error
        ? json({ error: "Access to this resource is forbidden" }, 403)
        : json(pageResponse(url));
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(StudentAttendance)));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

const rows = () => [...document.querySelectorAll("tbody tr")];
const summary = () => [...document.querySelectorAll(
  ".student-attendance__card strong",
)].map((element) => element.textContent);

async function click(text) {
  const button = [...document.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === text,
  );
  assert.ok(button, `Missing button: ${text}`);
  await act(async () => button.click());
}

test("defaults to the active enrolled term and displays backend totals", async () => {
  await mount();
  assert.equal(requests.length, 3);
  assert.equal(document.querySelector("select").value, "current-term");
  assert.deepEqual(summary(), ["4", "2", "66.7%"]);
  assert.equal(rows().length, 5);
  assert.deepEqual([...document.querySelectorAll("th")].map(
    (element) => element.textContent,
  ), ["S/N", "Date", "Day", "Status", "Remarks"]);
  assert.equal(rows()[0].children[1].textContent, "Mon, 09 Feb 2026");
  assert.equal(rows()[0].children[2].textContent, "Monday");
  assert.equal(rows()[0].children[3].textContent, "Absent");
  assert.equal(rows()[2].children[3].textContent, "Present");
  assert.equal(rows()[0].children[4].textContent, "—");
  assert.match(document.body.textContent, /Showing 1–5 of 6 records/);
});

test("paginates five records with continuous numbering and term-wide totals", async () => {
  await mount();
  const previous = [...document.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === "Previous",
  );
  assert.equal(previous.disabled, true);
  await click("Next");
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].children[0].textContent, "6");
  assert.deepEqual(summary(), ["4", "2", "66.7%"]);
  assert.match(document.body.textContent, /Showing 6–6 of 6 records/);
  const next = [...document.querySelectorAll("button")].find(
    (element) => element.textContent.trim() === "Next",
  );
  assert.equal(next.disabled, true);
  assert.equal(requests.at(-1).searchParams.get("page"), "2");
});

test("historical selection applies only on View and resets pagination", async () => {
  await mount();
  await click("Next");
  const before = requests.length;
  await act(async () => {
    const select = document.querySelector("select");
    select.value = "old-term";
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  assert.equal(requests.length, before);
  await click("View");
  assert.equal(requests.length, before + 1);
  assert.equal(requests.at(-1).searchParams.get("term_id"), "old-term");
  assert.equal(requests.at(-1).searchParams.get("academic_session_id"), "old-session");
  assert.equal(requests.at(-1).searchParams.get("page"), "1");
  assert.deepEqual(summary(), ["0", "1", "0.0%"]);
  assert.equal(rows()[0].children[0].textContent, "1");
  assert.match(document.body.textContent, /Third Term \(2025\/2026\)/);
  await click("View");
  assert.equal(requests.length, before + 1);
});

test("empty attendance shows zero recorded days and no misleading percentage", async () => {
  await mount({ empty: true });
  assert.deepEqual(summary(), ["0", "0", "—"]);
  assert.match(document.body.textContent,
    /No attendance records are available for the selected term/);
  assert.match(document.body.textContent, /Showing 0–0 of 0 records/);
  assert.equal(document.querySelector('nav[aria-label="Attendance pagination"]'), null);
});

test("missing active period still allows enrolled-term viewing", async () => {
  await mount({ noPeriod: true });
  assert.match(document.body.textContent, /No active academic period is configured/);
  assert.equal(rows().length, 5);
});

test("no enrollment makes no attendance request", async () => {
  await mount({ noEnrollment: true });
  assert.equal(requests.length, 2);
  assert.deepEqual(summary(), ["—", "—", "—"]);
  assert.match(document.body.textContent, /You are not enrolled in any academic terms/);
  assert.equal(document.querySelector('button[type="submit"]').disabled, true);
});

test("forbidden reads show an error, preserve the session and can be retried", async () => {
  await mount({ error: true });
  assert.match(document.querySelector('[role="alert"]').textContent,
    /Access to this resource is forbidden/);
  assert.equal(localStorage.getItem("token"), "student-token");
  assert.equal(document.querySelector(".student-attendance__badge"), null);
  state.error = false;
  await click("Try again");
  assert.equal(rows().length, 5);
  assert.equal(document.querySelector('[role="alert"]'), null);
});

test("pending requests show loading without fabricated attendance", async () => {
  await mount({ wait: true });
  assert.equal(document.querySelector("main").getAttribute("aria-busy"), "true");
  assert.match(document.querySelector('[role="status"]').textContent, /Loading attendance/);
  assert.deepEqual(summary(), ["—", "—", "—"]);
  await act(async () => state.resolve());
  assert.equal(rows().length, 5);
  assert.equal(document.querySelector("main").getAttribute("aria-busy"), "false");
});

test("date-only helpers and pagination handle edge cases", () => {
  assert.equal(attendanceWeekday("2025-10-14"), "Tuesday");
  assert.equal(attendanceWeekday("2024-02-29"), "Thursday");
  assert.equal(formatAttendanceDate("2025-02-29"), "—");
  assert.deepEqual(attendancePageNumbers(1, 9), [1, 2, 3, "ellipsis", 9]);
  assert.deepEqual(attendancePageNumbers(9, 9), [1, "ellipsis", 7, 8, 9]);
  assert.deepEqual(attendancePageNumbers(1, 0), []);
});
