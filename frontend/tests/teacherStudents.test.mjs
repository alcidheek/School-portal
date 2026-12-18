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
const { MemoryRouter } = await import("react-router-dom");
const { default: TeacherStudents } = await import("../src/pages/teacher/TeacherStudents.tsx");
const originalFetch = globalThis.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const originalAnchorClick = dom.window.HTMLAnchorElement.prototype.click;
let root;
let requests;
let exportedBlobs;
let rosterFailure;
const period = {
  academic_session_id: "session",
  term_id: "term",
  academic_session_name: "2026/2027",
  term_name: "SECOND_TERM",
};
const classes = [
  {
    id: "a", name: "JSS 1A",
    assignment_role: "CLASS_TEACHER", student_count: 12,
  },
  {
    id: "b", name: "JSS 2B",
    assignment_role: "SUBJECT_TEACHER", student_count: 2,
  },
];

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function button(text) {
  const found = [...document.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === text);
  assert.ok(found, `Missing button: ${text}`);
  return found;
}

async function click(element) {
  await act(async () => element.click());
}

async function search(value) {
  await act(async () => {
    const input = document.querySelector('input[type="search"]');
    Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype, "value",
    ).set.call(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}

async function mount(options = {}) {
  requests = [];
  exportedBlobs = [];
  rosterFailure = false;
  localStorage.setItem("token", "teacher-token");
  URL.createObjectURL = (blob) => {
    exportedBlobs.push(blob);
    return "blob:student-export";
  };
  URL.revokeObjectURL = () => {};
  dom.window.HTMLAnchorElement.prototype.click = function () {};

  globalThis.fetch = async (url, init = {}) => {
    const request = new URL(url);
    assert.equal(new Headers(init.headers).get("Authorization"),
      "Bearer teacher-token");
    assert.equal(init.method ?? "GET", "GET");
    requests.push(request);

    if (request.pathname.endsWith("/academic-period")) {
      return options.noPeriod
        ? json({ error: "No active academic period" }, 404)
        : json(period);
    }
    assert.equal(request.searchParams.get("academic_session_id"), "session");
    assert.equal(request.searchParams.get("term_id"), "term");

    if (request.pathname.endsWith("/my-students/classes")) {
      return json({ ...period, classes: options.noClasses ? [] : classes });
    }
    if (request.pathname.endsWith("/students/export")) {
      return new Response("Student Name,Admission No.,Account Status\nStudent,BP1,Active\n", {
        headers: { "Content-Type": "text/csv; charset=utf-8" },
      });
    }
    if (rosterFailure) return json({ error: "Roster unavailable" }, 500);

    const selected = request.pathname.includes("/classes/b/") ? classes[1] : classes[0];
    let students = Array.from({ length: selected.student_count }, (_, index) => ({
      id: `${selected.id}-${index}`,
      name: `${selected.id === "a" ? "Alpha" : "Beta"} Student ${index + 1}`,
      admission_number: `BP${selected.id}${index + 1}`,
      is_active: index % 2 === 0,
      ...(selected.assignment_role === "CLASS_TEACHER" ? {
        phone: index === 0 ? "+2348011111111" : "",
        guardian_phone: index === 0 ? "+2348022222222" : "",
      } : {}),
    }));
    const query = request.searchParams.get("search")?.toLowerCase() ?? "";
    students = students.filter((student) =>
      student.name.toLowerCase().includes(query) ||
      student.admission_number.toLowerCase().includes(query),
    );
    const status = request.searchParams.get("status");
    if (status === "active") students = students.filter((student) => student.is_active);
    if (status === "inactive") students = students.filter((student) => !student.is_active);
    const total = students.length;
    const pageSize = 10;
    const page = Math.min(
      Number(request.searchParams.get("page") || 1),
      Math.max(1, Math.ceil(total / pageSize)),
    );
    return json({
      ...period, class: selected,
      students: students.slice((page - 1) * pageSize, page * pageSize),
      total, page, page_size: pageSize,
    });
  };

  document.body.innerHTML = "<div id='root'></div>";
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(
    h(MemoryRouter, {
      initialEntries: [options.path ?? "/teacher/students"],
    }, h(TeacherStudents)),
  ));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
  dom.window.HTMLAnchorElement.prototype.click = originalAnchorClick;
  localStorage.clear();
});

test("loads active period, class counts and both Class Teacher phone columns", async () => {
  await mount();
  assert.match(document.body.textContent, /2026\/2027/);
  assert.match(document.body.textContent, /Second Term/);
  assert.equal(document.querySelectorAll(".teacher-students__class").length, 2);
  assert.match(document.querySelector("table").textContent, /Student Phone/);
  assert.match(document.querySelector("table").textContent, /Guardian Phone/);
  assert.match(document.body.textContent, /\+2348011111111/);
  assert.match(document.body.textContent, /\+2348022222222/);
  assert.match(document.body.textContent, /Not recorded\./);
  assert.match(document.body.textContent, /Showing 1/);
});

test("details contain authorized phones and close with Escape", async () => {
  await mount();
  await click(document.querySelector('[aria-label="View Alpha Student 1"]'));
  const dialog = document.querySelector('[role="dialog"]');
  assert.match(dialog.textContent, /\+2348011111111/);
  assert.match(dialog.textContent, /\+2348022222222/);
  await act(async () => document.dispatchEvent(
    new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  ));
  assert.equal(document.querySelector('[role="dialog"]'), null);
});

test("class switching removes both phone columns and details fields", async () => {
  await mount();
  await click(document.querySelectorAll(".teacher-students__class")[1]);
  assert.doesNotMatch(document.querySelector("table").textContent, /Phone/);
  assert.doesNotMatch(document.body.textContent, /\+2348011111111|\+2348022222222/);
  await click(document.querySelector('[aria-label="View Beta Student 1"]'));
  assert.doesNotMatch(document.querySelector('[role="dialog"]').textContent, /Phone/);
});

test("pagination retains the selected class and search resets the page", async () => {
  await mount();
  await click(button("Next"));
  assert.match(document.body.textContent, /Showing 11/);
  await search("BPa1");
  assert.equal(requests.at(-1).searchParams.get("page"), "1");
  assert.ok(requests.at(-1).pathname.includes("/classes/a/"));
  assert.match(document.querySelector("table").textContent, /BPa1/);
});

test("account-status filtering is sent to the backend", async () => {
  await mount();
  await act(async () => {
    const select = document.querySelector('select[aria-label="Account status"]');
    select.value = "inactive";
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  assert.equal(requests.at(-1).searchParams.get("status"), "inactive");
  for (const badge of document.querySelectorAll(".teacher-students__badge")) {
    assert.equal(badge.textContent, "Inactive");
  }
});

test("export uses the backend CSV endpoint and current filters", async () => {
  await mount();
  await search("Alpha");
  await click(button("Export List"));
  const request = requests.find((item) => item.pathname.endsWith("/students/export"));
  assert.ok(request);
  assert.equal(request.searchParams.get("search"), "Alpha");
  assert.equal(request.searchParams.has("page"), false);
  assert.equal(exportedBlobs.length, 1);
});

test("refresh failure clears the previous roster", async () => {
  await mount();
  rosterFailure = true;
  await click(button("Refresh"));
  assert.ok(document.querySelector('[role="alert"]'));
  assert.equal(document.querySelector("table"), null);
});

test("missing active period prevents roster requests", async () => {
  await mount({ noPeriod: true });
  assert.equal(requests.length, 1);
  assert.ok(document.querySelector('[role="alert"]'));
});

test("teachers without assignments receive an empty state", async () => {
  await mount({ noClasses: true });
  assert.match(document.body.textContent, /no assigned classes/);
  assert.equal(document.querySelector("table"), null);
});

test("navigation selects the requested authorized subject class", async () => {
  await mount({ path: "/teacher/students?class_id=b" });
  assert.ok(requests.at(-1).pathname.includes("/classes/b/students"));
  assert.equal(
    document.querySelectorAll(".teacher-students__class")[1]
      .getAttribute("aria-pressed"),
    "true",
  );
  assert.match(document.querySelector("table").textContent, /Beta Student/);
  assert.doesNotMatch(document.querySelector("table").textContent, /Phone/);
});

test("an unauthorized navigation class falls back to an authorized class", async () => {
  await mount({ path: "/teacher/students?class_id=unrelated" });
  assert.ok(requests.at(-1).pathname.includes("/classes/a/students"));
  assert.equal(
    requests.some((request) => request.pathname.includes("/classes/unrelated/")),
    false,
  );
});
