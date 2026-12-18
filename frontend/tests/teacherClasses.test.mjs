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
const { default: TeacherClasses } = await import("../src/pages/teacher/TeacherClasses.tsx");
const originalFetch = globalThis.fetch;
let root;

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

test("loads authorized classes and filters combined roles locally", async () => {
  const requests = [];
  const period = {
    academic_session_id: "session", term_id: "term",
    academic_session_name: "2026/2027", term_name: "FIRST_TERM",
  };
  const classes = [
    { id: "a", name: "JSS 1A", assignment_role: "CLASS_TEACHER", student_count: 5 },
    { id: "b", name: "SS 1C", assignment_role: "SUBJECT_TEACHER", student_count: 0 },
    { id: "c", name: "JSS 2B", assignment_role: "CLASS_TEACHER", student_count: 8 },
  ];
  const assignment = (id, name, item) => ({
    term_id: "term", academic_session: { id: "session", name: "2026/2027" },
    subject: { id, name }, class: { id: item.id, name: item.name },
  });
  const math = assignment("math", "Mathematics", classes[0]);
  const assignments = [math, math, assignment("eng", "English", classes[1])];
  localStorage.setItem("token", "teacher-token");
  globalThis.fetch = async (url, init = {}) => {
    const request = new URL(url);
    requests.push(request);
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer teacher-token");
    let body;
    if (request.pathname.endsWith("/academic-period")) {
      body = period;
    } else {
      assert.equal(request.searchParams.get("academic_session_id"), "session");
      assert.equal(request.searchParams.get("term_id"), "term");
      body = request.pathname.endsWith("/subject-assignments")
        ? assignments
        : { ...period, classes };
    }
    return new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json" },
    });
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(MemoryRouter, null, h(TeacherClasses))));

  assert.equal(requests.length, 3);
  assert.match(document.body.textContent, /2026\/2027 • First Term/);
  assert.match(document.body.textContent, /My Class Assignments \(3\)/);
  let rows = [...document.querySelectorAll("tbody tr")];
  assert.equal(rows.length, 3);
  assert.match(rows[0].textContent, /Class Teacher/);
  assert.match(rows[0].textContent, /Subject Teacher/);
  assert.equal(rows[0].children[2].textContent, "Mathematics");
  assert.equal(rows[1].children[3].textContent, "0");
  assert.match(rows[2].textContent, /None assigned/);
  assert.equal(rows[0].querySelector("a").getAttribute("href"), "/teacher/students?class_id=a");

  const select = document.querySelector("select");
  await act(async () => {
    select.value = "both";
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  rows = [...document.querySelectorAll("tbody tr")];
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /JSS 1A/);

  const input = document.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")
      .set.call(input, "jss 1a");
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  assert.equal(document.querySelectorAll("tbody tr").length, 1);
  assert.equal(requests.length, 3);
});

test("resets pagination when search or role changes", async () => {
  const period = {
    academic_session_id: "session", term_id: "term",
    academic_session_name: "2026/2027", term_name: "FIRST_TERM",
  };
  const classes = Array.from({ length: 12 }, (_, index) => ({
    id: String(index), name: `Class ${String(index).padStart(2, "0")}`,
    assignment_role: "CLASS_TEACHER", student_count: index,
  }));
  let requests = 0;
  localStorage.setItem("token", "teacher-token");
  globalThis.fetch = async (url) => {
    requests++;
    const path = new URL(url).pathname;
    const body = path.endsWith("/academic-period")
      ? period
      : path.endsWith("/subject-assignments")
        ? []
        : { ...period, classes };
    return new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json" },
    });
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(MemoryRouter, null, h(TeacherClasses))));

  const click = async (text) => {
    const button = [...document.querySelectorAll("button")]
      .find((item) => item.textContent.trim() === text);
    assert.ok(button);
    await act(async () => button.click());
  };
  await click("Next");
  assert.match(document.body.textContent, /Showing 11–12 of 12 classes/);
  const input = document.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")
      .set.call(input, "class 0");
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  assert.match(document.body.textContent, /Showing 1–10 of 10 classes/);
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")
      .set.call(input, "");
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await click("Next");
  const select = document.querySelector("select");
  await act(async () => {
    select.value = "class";
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  assert.match(document.body.textContent, /Showing 1–10 of 12 classes/);
  assert.equal(requests, 3);
});

test("stops when no active academic period is available", async () => {
  let requests = 0;
  localStorage.setItem("token", "teacher-token");
  globalThis.fetch = async () => {
    requests++;
    return new Response(JSON.stringify({ error: "No active academic period" }), {
      status: 404, headers: { "Content-Type": "application/json" },
    });
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(MemoryRouter, null, h(TeacherClasses))));

  assert.equal(requests, 1);
  assert.ok(document.querySelector('[role="alert"]'));
  assert.match(document.body.textContent, /Academic period unavailable/);
  assert.equal(document.querySelector("tbody"), null);
});

test("shows an empty state when no classes are assigned", async () => {
  const period = {
    academic_session_id: "session", term_id: "term",
    academic_session_name: "2026/2027", term_name: "FIRST_TERM",
  };
  localStorage.setItem("token", "teacher-token");
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    const body = path.endsWith("/academic-period")
      ? period
      : path.endsWith("/subject-assignments")
        ? []
        : { ...period, classes: [] };
    return new Response(JSON.stringify(body), {
      headers: { "Content-Type": "application/json" },
    });
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(MemoryRouter, null, h(TeacherClasses))));

  assert.match(document.body.textContent, /My Class Assignments \(0\)/);
  assert.match(document.body.textContent, /You have no assigned classes/);
  assert.equal(document.querySelector("tbody"), null);
});

test("does not display assignments when access is denied", async () => {
  const period = {
    academic_session_id: "session", term_id: "term",
    academic_session_name: "2026/2027", term_name: "FIRST_TERM",
  };
  localStorage.setItem("token", "teacher-token");
  globalThis.fetch = async (url) => {
    const isPeriod = new URL(url).pathname.endsWith("/academic-period");
    return new Response(JSON.stringify(isPeriod ? period : { error: "Forbidden" }), {
      status: isPeriod ? 200 : 403,
      headers: { "Content-Type": "application/json" },
    });
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(MemoryRouter, null, h(TeacherClasses))));

  assert.ok(document.querySelector('[role="alert"]'));
  assert.equal(document.querySelector("tbody"), null);
});
