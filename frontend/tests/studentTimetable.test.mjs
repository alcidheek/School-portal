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
          try { return next(specifier + extension, context); } catch {}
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
const { default: StudentTimetable } = await import(
  "../src/pages/student/StudentTimetable.tsx"
);
const originalFetch = globalThis.fetch;
let root;
let requests;

const period = {
  academic_session_id: "session",
  academic_session_name: "2026/2027",
  term_id: "term",
  term_name: "FIRST_TERM",
  term_start_date: "2026-01-05",
  term_end_date: "2027-12-31",
};
const enrollment = {
  term_id: "term",
  academic_session: { id: "session", name: "2026/2027" },
  class: { id: "class", name: "JSS 2A" },
  class_teacher: { id: "teacher", name: "Hidden Teacher" },
};
const lesson = (overrides = {}) => ({
  id: "math-monday",
  academic_session_id: "session",
  term_id: "term",
  class_id: "class",
  teacher_id: "teacher",
  subject_id: "math",
  subject_name: "Mathematics",
  day_of_week: 1,
  start_time: "08:00:00",
  end_time: "08:45:00",
  ...overrides,
});
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { "Content-Type": "application/json" },
});

async function mount(options = {}) {
  requests = [];
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async (url, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"),
      "Bearer student-token");
    assert.equal(init.method ?? "GET", "GET");
    const request = new URL(url);
    assert.equal(request.search, "");
    requests.push(request.pathname);
    switch (request.pathname) {
      case "/api/v1/student/academic-period":
        return options.noPeriod ? json({ error: "Unavailable" }, 404)
          : json(period);
      case "/api/v1/student/current-class":
        return options.noEnrollment ? json({ error: "Unavailable" }, 404)
          : json(enrollment);
      case "/api/v1/student/timetable":
        return options.status
          ? json({ error: "Timetable unavailable" }, options.status)
          : json({ timetable: options.lessons ?? [lesson()] });
      default:
        throw new Error(`Unexpected request: ${url}`);
    }
  };
  document.body.innerHTML = "<div id='root'></div>";
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(StudentTimetable)));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

test("shows enrollment, term, five weekdays and actual lesson periods", async () => {
  await mount({ lessons: [
    lesson(),
    lesson({
      id: "science-tuesday", subject_id: "science",
      subject_name: "Basic Science", day_of_week: 2,
      start_time: "09:10:00", end_time: "10:05:00",
    }),
    lesson({ id: "math-friday", day_of_week: 5 }),
  ] });
  assert.match(document.body.textContent, /JSS 2A/);
  assert.match(document.body.textContent, /First Term \(2026\/2027\)/);
  assert.deepEqual(
    [...document.querySelectorAll("thead th")].map((item) => item.textContent),
    ["Time", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
  );
  const rows = document.querySelectorAll("tbody tr");
  assert.match(rows[0].textContent, /8:00 AM – 8:45 AM/);
  assert.match(rows[1].textContent, /8:45 AM – 9:10 AM/);
  assert.equal(rows[1].querySelectorAll(".student-timetable__lesson").length, 0);
  assert.match(rows[2].textContent, /9:10 AM – 10:05 AM/);
  assert.match(rows[2].children[2].textContent, /Basic Science/);
  assert.doesNotMatch(document.body.textContent, /Hidden Teacher/);
  const math = [...document.querySelectorAll(".student-timetable__lesson")]
    .filter((item) => item.textContent === "Mathematics");
  assert.equal(math.length, 2);
  assert.equal(math[0].className, math[1].className);
});

test("shows a permanent timetable with read-only class and term", async () => {
  await mount();
  const information = document.querySelector(
    '[aria-label="Class and academic term"]',
  );
  assert.match(information.textContent, /JSS 2A/);
  assert.match(information.textContent, /First Term \(2026\/2027\)/);
  assert.equal(information.querySelector("input, select, button"), null);
  assert.equal(document.querySelector("select"), null);
  assert.doesNotMatch(document.body.textContent,
    /Previous week|Next week|This Week|Week \d+/);
  assert.ok(document.querySelector("table"));
  assert.equal(document.querySelector(".student-timetable__lesson svg"), null);
  assert.deepEqual(requests, [
    "/api/v1/student/academic-period",
    "/api/v1/student/current-class",
    "/api/v1/student/timetable",
  ]);
});

test("missing academic period prevents enrollment and timetable requests", async () => {
  await mount({ noPeriod: true });
  assert.match(document.body.textContent, /No active academic period/);
  assert.equal(requests.length, 1);
});

test("missing enrollment prevents timetable requests", async () => {
  await mount({ noEnrollment: true });
  assert.match(document.body.textContent, /do not have an enrollment/);
  assert.equal(requests.length, 2);
});

test("empty timetable shows the required message without example lessons", async () => {
  await mount({ lessons: [] });
  assert.match(document.body.textContent,
    /No timetable has been configured for your class\./);
  assert.equal(document.querySelector("table"), null);
});

for (const status of [401, 403, 500]) {
  test(`HTTP ${status} does not display a timetable`, async () => {
    await mount({ status });
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(document.querySelector("table"), null);
  });
}

test("another class's lessons fail visibly", async () => {
  await mount({ lessons: [lesson({ class_id: "other-class" })] });
  assert.match(document.querySelector('[role="alert"]').textContent,
    /does not match your current enrollment/);
  assert.equal(document.querySelector("table"), null);
});

test("identical duplicate records render once", async () => {
  await mount({ lessons: [lesson(), lesson()] });
  assert.equal(document.querySelectorAll(".student-timetable__lesson").length, 1);
});

test("overlapping lessons remain visible with a warning", async () => {
  await mount({ lessons: [
    lesson(),
    lesson({
      id: "conflict", subject_id: "science", subject_name: "Basic Science",
      start_time: "08:20:00", end_time: "09:00:00",
    }),
  ] });
  assert.match(document.querySelector('[role="alert"]').textContent,
    /Some lessons overlap/);
  assert.equal(document.querySelectorAll(".student-timetable__lesson").length, 2);
});

test("invalid lesson times fail visibly", async () => {
  await mount({ lessons: [lesson({ end_time: "07:00:00" })] });
  assert.ok(document.querySelector('[role="alert"]'));
  assert.equal(document.querySelector("table"), null);
});
