import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { afterEach, test } from "node:test";
import ts from "typescript";
import { JSDOM } from "jsdom";

registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (error) {
      if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier)) {
        for (const extension of [".ts", ".tsx"]) {
          try { return next(specifier + extension, context); } catch { /* Try another extension. */ }
        }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
    if (url.endsWith(".png")) return { format: "module", source: 'export default "banner.png"', shortCircuit: true };
    if (url.endsWith(".tsx")) return {
      format: "module", shortCircuit: true,
      source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
      }).outputText,
    };
    return next(url, context);
  },
});

const dom = new JSDOM("<html><body></body></html>", { url: "http://localhost:5173" });
for (const key of ["window", "document", "localStorage", "HTMLElement"]) globalThis[key] = dom.window[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Routes, Route, Outlet } = await import("react-router-dom");
const { default: StudentDashboard } = await import("../src/pages/student/StudentDashboard.tsx");
const originalFetch = globalThis.fetch;
let root;
const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { "Content-Type": "application/json" },
});

async function mount(teacher) {
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async (url, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer student-token");
    switch (new URL(url).pathname) {
      case "/api/v1/student/academic-period": return json({ academic_session_id: "session", term_id: "term" });
      case "/api/v1/student/current-class": return json({ term_id: "term", academic_session: { id: "session", name: "Session" }, class: { id: "class", name: "JSS 1A" }, class_teacher: teacher });
      case "/api/v1/student/attendance": return json({ attendance: [] });
      case "/api/v1/student/report-card": return json({ error: "Not found" }, 404);
      case "/api/v1/student/timetable/today": return json({ timetable: [] });
      case "/api/v1/student/announcements": return json({ announcements: [] });
      default: throw new Error(`Unexpected request: ${url}`);
    }
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  function Layout() { return h(Outlet, { context: { name: "Student", studentId: "student", profileError: "" } }); }
  await act(async () => root.render(h(MemoryRouter, { initialEntries: ["/student/dashboard"] },
    h(Routes, null, h(Route, { element: h(Layout) }, h(Route, { path: "/student/dashboard", element: h(StudentDashboard) }))),
  )));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

function card() {
  return [...document.querySelectorAll(".student-dashboard__card")]
    .find((element) => element.textContent.includes("Class Teacher"));
}

test("shows the assigned class teacher's name and phone", async () => {
  await mount({ id: "teacher", name: "Ada Teacher", phone: "+2348012345678" });
  assert.match(card().textContent, /Ada Teacher/);
  assert.match(card().textContent, /\+2348012345678/);
});

test("shows Not available when the assigned teacher has no phone", async () => {
  await mount({ id: "teacher", name: "Ada Teacher", phone: null });
  assert.match(card().textContent, /Ada Teacher/);
  assert.match(card().textContent, /Not available/);
});

test("shows Not assigned when the class has no teacher", async () => {
  await mount(null);
  assert.match(card().textContent, /Not assigned/);
  assert.doesNotMatch(card().textContent, /Not available/);
});
