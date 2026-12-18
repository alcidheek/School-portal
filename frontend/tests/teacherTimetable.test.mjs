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
          try {
            return next(specifier + extension, context);
          } catch { /* Try next extension. */ }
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
const { default: TeacherTimetable } = await import(
  "../src/pages/teacher/TeacherTimetable.tsx"
);
const { lagosToday, teachingLoad, conflictingLessonIds } = await import(
  "../src/pages/teacher/teacherTimetableUtils.ts"
);

const originalFetch = globalThis.fetch;
let root;
let requests;
let records;
let responseStatus;
const period = {
  academic_session_id: "session",
  term_id: "term",
  academic_session_name: "2026/2027",
  term_name: "SECOND_TERM",
};

function lesson(overrides = {}) {
  return {
    id: "lesson-a",
    academic_session_id: "session",
    term_id: "term",
    teacher_id: "teacher",
    class_id: "class-a",
    class_name: "JSS 1A",
    subject_id: "math",
    subject_name: "Mathematics",
    day_of_week: 1,
    start_time: "08:00:00",
    end_time: "08:45:00",
    ...overrides,
  };
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function button(label) {
  const found = [...document.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === label);
  assert.ok(found, `Missing button: ${label}`);
  return found;
}

async function click(element) {
  await act(async () => element.click());
}

async function mount(options = {}) {
  records = options.lessons ?? [
    lesson(),
    lesson({
      id: "lesson-b",
      subject_id: "science",
      subject_name: "Basic Science",
      class_id: "class-b",
      class_name: "JSS 2B",
      day_of_week: 2,
      start_time: "08:30:00",
      end_time: "09:20:00",
    }),
    lesson({ id: "lesson-c", day_of_week: 3 }),
  ];
  requests = [];
  responseStatus = options.status ?? 200;
  localStorage.setItem("token", "teacher-token");

  globalThis.fetch = async (url, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"),
      "Bearer teacher-token");
    assert.equal(init.method ?? "GET", "GET");
    const request = new URL(url);
    requests.push(request.pathname);
    if (request.pathname.endsWith("/academic-period")) {
      return options.noPeriod
        ? json({ error: "No active academic period" }, 404)
        : json(period);
    }
    assert.equal(request.pathname, "/api/v1/teacher/timetable");
    assert.equal(request.search, "");
    return responseStatus === 200
      ? json({ timetable: records })
      : json({ error: "Timetable unavailable" }, responseStatus);
  };

  document.body.innerHTML = "<div id='root'></div>";
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(TeacherTimetable)));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

test("loads active period, weekly lessons and actual teaching load", async () => {
  await mount();
  assert.deepEqual(requests, [
    "/api/v1/teacher/academic-period",
    "/api/v1/teacher/timetable",
  ]);
  assert.match(document.body.textContent, /2026\/2027/);
  assert.match(document.body.textContent, /Second Term/);
  const grid = document.querySelector('[aria-label="Weekly teaching timetable"]');
  assert.ok(grid);
  assert.equal(grid.querySelectorAll(".teacher-timetable__lesson").length, 3);
  assert.match(grid.textContent, /JSS 1A/);
  assert.match(grid.textContent, /JSS 2B/);
  assert.ok([...grid.querySelectorAll("[rowspan]")]
    .some((cell) => cell.rowSpan > 1));
  const load = document.querySelector('[aria-label="Weekly teaching load"]');
  assert.match(load.tFoot.textContent, /Total3/);
  assert.deepEqual(teachingLoad(records).map((row) => row.count), [1, 2]);
});

test("list view preserves lessons without another request", async () => {
  await mount();
  await click(button("List View"));
  assert.equal(requests.length, 2);
  assert.equal(document.querySelectorAll(
    ".teacher-timetable__list-day .teacher-timetable__lesson",
  ).length, 3);
  assert.match(document.body.textContent, /Monday/);
  await click(button("Weekly View"));
  assert.equal(requests.length, 2);
});

test("refresh reflects Administrator changes", async () => {
  await mount();
  records = [lesson({ subject_name: "Updated Subject" })];
  await click(button("Refresh"));
  assert.equal(requests.length, 4);
  assert.match(document.body.textContent, /Updated Subject/);
  const grid = document.querySelector('[aria-label="Weekly teaching timetable"]');
  assert.doesNotMatch(grid.textContent, /Basic Science/);
});

test("empty schedule displays an honest empty state", async () => {
  await mount({ lessons: [] });
  assert.match(document.body.textContent, /No lessons are scheduled for you/);
  assert.equal(document.querySelector('[aria-label="Weekly teaching timetable"]'), null);
});

test("missing active period prevents a timetable request", async () => {
  await mount({ noPeriod: true });
  assert.equal(requests.length, 1);
  assert.ok(document.querySelector('[role="alert"]'));
});

for (const status of [401, 500]) {
  test(`HTTP ${status} does not display a successful timetable`, async () => {
    await mount({ status });
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(document.querySelector('[aria-label="Weekly teaching timetable"]'), null);
    assert.equal(document.querySelector('[aria-label="Weekly teaching load"]'), null);
  });
}

test("period mismatches fail visibly", async () => {
  await mount({ lessons: [lesson({ term_id: "old-term" })] });
  assert.match(document.querySelector('[role="alert"]').textContent,
    /active academic period changed/i);
});

test("overlapping lessons remain visible", async () => {
  await mount({
    lessons: [
      lesson(),
      lesson({
        id: "overlap",
        subject_id: "english",
        subject_name: "English",
        start_time: "08:20:00",
        end_time: "09:10:00",
      }),
    ],
  });
  const grid = document.querySelector('[aria-label="Weekly teaching timetable"]');
  assert.equal(grid.querySelectorAll(".teacher-timetable__lesson").length, 2);
  assert.match(document.body.textContent, /Some lessons overlap/);
  assert.equal(conflictingLessonIds(records).size, 2);
});

test("Lagos date boundaries and weekends are correct", () => {
  assert.equal(lagosToday(new Date("2026-11-27T23:30:00Z")).weekday, undefined);
  assert.equal(lagosToday(new Date("2026-11-29T23:30:00Z")).weekday, 1);
  assert.match(lagosToday(new Date("2026-11-29T23:30:00Z")).label, /Monday/);
});

test("five subjects have distinct colors consistent across views and legend", async () => {
  await mount({
    lessons: Array.from({ length: 5 }, (_, index) => lesson({
      id: `lesson-${index}`,
      subject_id: `subject-${index}`,
      subject_name: `Subject ${index}`,
      day_of_week: index + 1,
    })),
  });

  const legend = new Map(
    [...document.querySelectorAll(".teacher-timetable__legend > span")]
      .map((item) => [
        item.textContent,
        item.style.getPropertyValue("--lesson-bg"),
      ]),
  );
  assert.equal(legend.size, 5);
  assert.equal(new Set(legend.values()).size, 5);

  function checkColors(selector) {
    for (const card of document.querySelectorAll(selector)) {
      assert.equal(
        card.style.getPropertyValue("--lesson-bg"),
        legend.get(card.querySelector("strong").textContent),
      );
    }
  }

  checkColors(".teacher-timetable__grid .teacher-timetable__lesson");
  await click(button("List View"));
  checkColors(".teacher-timetable__list-day .teacher-timetable__lesson");
});
