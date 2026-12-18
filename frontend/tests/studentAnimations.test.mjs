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
          try { return next(specifier + extension, context); } catch { /* Try the next extension. */ }
        }
      }
      throw error;
    }
  },
  load(url, context, next) {
    if (url.endsWith(".css")) return { format: "module", source: "", shortCircuit: true };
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
const { MemoryRouter, Routes, Route, useNavigate } = await import("react-router-dom");
const { default: StudentLayout } = await import("../src/components/student/StudentLayout.tsx");
const { useScrollReveal } = await import("../src/hooks/useScrollReveal.ts");
const originalFetch = globalThis.fetch;
let root;

async function mount() {
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async (input) => {
    const path = new URL(input).pathname;
    if (path.endsWith("/profile-picture")) return new Response(null, { status: 404 });
    const data = path === "/api/v1/me"
      ? { user_id: "student", full_name: "Ada Student", role: "STUDENT" }
      : { announcements: [], counts: { all: 0, unread: 0, read: 0 }, total: 0, page: 1, page_size: 5 };
    return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } });
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  function Dashboard() {
    const navigate = useNavigate();
    return h("button", { onClick: () => navigate("/student/profile") }, "Open profile");
  }
  await act(async () => root.render(h(MemoryRouter, { initialEntries: ["/student/dashboard"] },
    h(Routes, null, h(Route, { path: "/student", element: h(StudentLayout) },
      h(Route, { path: "dashboard", element: h(Dashboard) }),
      h(Route, { path: "profile", element: h("p", null, "Profile content") }),
    )),
  )));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  delete window.matchMedia;
  localStorage.clear();
});

test("navigation preserves the sidebar and top bar while loading the next page", async () => {
  await mount();
  const sidebar = document.querySelector(".student-sidebar");
  const topbar = document.querySelector(".student-topbar");
  assert.ok(sidebar.classList.contains("student-sidebar--dashboard"));
  await act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Open profile").click());
  assert.equal(document.querySelector(".student-sidebar"), sidebar);
  assert.equal(document.querySelector(".student-topbar"), topbar);
  assert.ok(document.querySelector('.student-page-loader[role="status"]'));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 1050)));
  assert.equal(document.querySelector(".student-page-loader"), null);
  assert.match(document.querySelector(".student-page-enter").textContent, /Profile content/);
});

test("scroll-reveal content is visible immediately for reduced motion", async () => {
  window.matchMedia = () => ({ matches: true });
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  function Content() {
    useScrollReveal(".student-dashboard");
    return h("main", { className: "student-dashboard" }, h("section", { className: "scroll-reveal" }, "Details"));
  }
  await act(async () => root.render(h(Content)));
  assert.ok(document.querySelector(".scroll-reveal").classList.contains("is-visible"));
});

test("scroll-reveal content remains visible without browser observation APIs", async () => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  function Content() {
    useScrollReveal(".student-dashboard");
    return h("main", { className: "student-dashboard" }, h("section", { className: "scroll-reveal" }, "Details"));
  }
  await act(async () => root.render(h(Content)));
  assert.ok(document.querySelector(".scroll-reveal").classList.contains("is-visible"));
});
