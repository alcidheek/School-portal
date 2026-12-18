import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";

registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); }
    catch (error) {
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
        format: "module", shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
        }).outputText,
      };
    }
    return next(url, context);
  },
});

const dom = new JSDOM("<html><body></body></html>", { url: "http://localhost:5173" });
for (const key of ["window", "document", "localStorage", "HTMLElement"]) {
  globalThis[key] = dom.window[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter } = await import("react-router-dom");
const { default: TeacherSubjects } = await import("../src/pages/teacher/TeacherSubjects.tsx");
const originalFetch = globalThis.fetch;
let root;
let requests;
let state;
const period = {
  academic_session_id: "session", term_id: "term",
  academic_session_name: "2026/2027", term_name: "SECOND_TERM",
};
const classes = [
  { id: "a", name: "JSS 1A", assignment_role: "SUBJECT_TEACHER", student_count: 12 },
  { id: "b", name: "JSS 2B", assignment_role: "CLASS_TEACHER", student_count: 5 },
  { id: "c", name: "JSS 3C", assignment_role: "CLASS_TEACHER", student_count: 99 },
];
function assignment(id, name, schoolClass = classes[0]) {
  return {
    term_id: "term", academic_session: { id: "session", name: "2026/2027" },
    subject: { id, name }, class: { id: schoolClass.id, name: schoolClass.name },
  };
}
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status, headers: { "Content-Type": "application/json" },
  });
}
async function mount(options = {}) {
  requests = [];
  state = {
    assignments: [assignment("math", "Mathematics"), assignment("eng", "English"),
      assignment("math", "Mathematics", classes[1])],
    classes, ...options,
  };
  localStorage.setItem("token", "teacher-token");
  globalThis.fetch = async (url, init = {}) => {
    const request = new URL(url);
    requests.push(request);
    assert.equal(init.method ?? "GET", "GET");
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer teacher-token");
    if (request.pathname.endsWith("/academic-period")) {
      return state.noPeriod ? json({ error: "No active academic period" }, 404) : json(period);
    }
    assert.equal(request.searchParams.get("academic_session_id"), "session");
    assert.equal(request.searchParams.get("term_id"), "term");
    assert.deepEqual([...request.searchParams.keys()].sort(), ["academic_session_id", "term_id"]);
    if (request.pathname.endsWith("/subject-assignments")) {
      return state.failure ? json({ error: "Assignments unavailable" }, 403) : json(state.assignments);
    }
    assert.ok(request.pathname.endsWith("/my-students/classes"), request.pathname);
    return json({ ...period, ...state.classPeriod, classes: state.classes });
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(MemoryRouter, null, h(TeacherSubjects))));
}
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});
function rows() { return [...document.querySelectorAll("tbody tr")]; }
function summary() {
  return [...document.querySelectorAll(".teacher-subjects__card strong")].map((item) => Number(item.textContent));
}
async function click(text) {
  const button = [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === text);
  assert.ok(button, `Missing button: ${text}`);
  await act(async () => button.click());
}
async function search(value) {
  await act(async () => {
    const input = document.querySelector('input[type="search"]');
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}

test("uses authenticated active-period reads and counts each subject and class once", async () => {
  await mount();
  assert.equal(requests.length, 3);
  assert.match(document.body.textContent, /2026\/2027/);
  assert.match(document.body.textContent, /Second Term/);
  assert.deepEqual(summary(), [2, 3, 17]);
  assert.equal(rows().length, 3);
  assert.doesNotMatch(document.querySelector("table").textContent, /JSS 3C/);
  assert.equal(document.querySelector('nav[aria-label="Assignment pages"]'), null);
  assert.deepEqual(rows().map((row) => row.children[3].textContent), ["12", "12", "5"]);
});

test("deduplicates repeated assignments without losing the same subject in another class", async () => {
  const item = assignment("math", "Mathematics");
  await mount({ assignments: [item, item, assignment("math", "Mathematics", classes[1])] });
  assert.deepEqual(summary(), [1, 2, 17]);
  assert.equal(rows().length, 2);
});

test("searches subject and class names locally, ignores case and preserves summaries", async () => {
  await mount();
  await search("  mAtHeMaTiCs  ");
  assert.equal(rows().length, 2);
  await search("jss 2b");
  assert.equal(rows().length, 1);
  assert.match(rows()[0].textContent, /Mathematics/);
  assert.deepEqual(summary(), [2, 3, 17]);
  await search("missing");
  assert.match(document.body.textContent, /No assignments match your search/);
  assert.equal(requests.length, 3);
});

test("paginates ten rows, numbers subsequent rows and resets pagination on search", async () => {
  await mount({ assignments: Array.from({ length: 12 }, (_, i) => assignment(`s${i}`, `Subject ${String(i).padStart(2, "0")}`)) });
  assert.equal(rows().length, 10);
  await click("Next");
  assert.equal(rows().length, 2);
  assert.equal(rows()[0].children[0].textContent, "11");
  assert.equal(document.querySelector('[aria-current="page"]').textContent, "2");
  await search("Subject 00");
  assert.equal(rows()[0].children[0].textContent, "1");
  assert.equal(document.querySelector('nav[aria-label="Assignment pages"]'), null);
});

test("links each assignment to its corresponding authorized student class", async () => {
  await mount();
  const links = [...document.querySelectorAll("tbody a")];
  assert.deepEqual(links.map((link) => link.getAttribute("href")), [
    "/teacher/students?class_id=a", "/teacher/students?class_id=a", "/teacher/students?class_id=b",
  ]);
  assert.equal(links[2].getAttribute("aria-label"), "View students in JSS 2B for Mathematics");
});

test("shows empty assignments even when the teacher has Class Teacher classes", async () => {
  await mount({ assignments: [] });
  assert.deepEqual(summary(), [0, 0, 0]);
  assert.match(document.body.textContent, /no Subject Teacher assignments/);
  assert.equal(document.querySelector("table"), null);
});

test("accepts a valid assigned class with no enrolled students", async () => {
  await mount({ classes: [{ ...classes[0], student_count: 0 }], assignments: [assignment("math", "Mathematics")] });
  assert.deepEqual(summary(), [1, 1, 0]);
  assert.equal(rows()[0].children[3].textContent, "0");
});

test("stops before requesting assignments when there is no active period", async () => {
  await mount({ noPeriod: true });
  assert.equal(requests.length, 1);
  assert.match(document.querySelector('[role="alert"]').textContent, /No active academic period/);
  assert.equal(document.querySelector("table"), null);
});

test("reports authorization failure without rendering assignments", async () => {
  await mount({ failure: true });
  assert.match(document.querySelector('[role="alert"]').textContent, /Assignments unavailable/);
  assert.equal(document.querySelector("table"), null);
});

test("fails closed when the class response belongs to another academic period", async () => {
  await mount({ classPeriod: { term_id: "old-term" } });
  assert.match(document.querySelector('[role="alert"]').textContent, /academic period changed/);
  assert.equal(document.querySelector("table"), null);
});

test("fails closed when a subject assignment belongs to another academic period", async () => {
  await mount({ assignments: [{ ...assignment("math", "Mathematics"), term_id: "old-term" }] });
  assert.match(document.querySelector('[role="alert"]').textContent, /different academic period/);
  assert.equal(document.querySelector("table"), null);
});

test("rejects removed classes and invalid student counts", async () => {
  await mount({ classes: [] });
  assert.match(document.querySelector('[role="alert"]').textContent, /Class assignments changed/);
  state.classes = [{ ...classes[0], student_count: -1 }];
  await click("Refresh");
  assert.match(document.querySelector('[role="alert"]').textContent, /Class assignments changed/);
  assert.equal(document.querySelector("table"), null);
});

test("refresh replaces previous assignments and removes stale data on failure", async () => {
  await mount();
  state.assignments = [assignment("sci", "Basic Science", classes[1])];
  await click("Refresh");
  assert.deepEqual(summary(), [1, 1, 5]);
  assert.match(document.querySelector("table").textContent, /Basic Science/);
  assert.doesNotMatch(document.querySelector("table").textContent, /Mathematics|English/);
  state.failure = true;
  await click("Refresh");
  assert.equal(document.querySelector("table"), null);
  assert.equal(document.querySelector(".teacher-subjects__summary"), null);
  assert.match(document.querySelector('[role="alert"]').textContent, /Assignments unavailable/);
});
