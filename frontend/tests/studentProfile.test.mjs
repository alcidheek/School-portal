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
const { default: StudentProfile } = await import("../src/pages/student/StudentProfile.tsx");
const originalFetch = globalThis.fetch;
let root;
let requests;

const profile = {
  user_id: "student-a", full_name: "Ada Student", role: "STUDENT", email: "ada@example.com",
  phone: "08000000000", is_active: true, admission_number: "ADM-123",
  date_of_birth: "2012-04-12", gender: "FEMALE", home_address: "School Road",
  guardian_name: "Alex Guardian", guardian_phone: "08011111111", guardian_relationship: "GUARDIAN",
  guardian_email: null,
};

function json(value, status = 200) {
  return new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
}

async function mount(options = {}) {
  requests = [];
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname;
    requests.push({ path, init });
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer student-token");
    if (path.endsWith("/profile-picture")) {
      if (init.method === "PUT") return json({ url: "/picture" });
      return new Response(null, { status: 404 });
    }
    if (path.endsWith("/current-class")) return options.academicError ? json({ error: "failed" }, 500) : json({ class: { id: "class-a", name: "JSS 1A" }, academic_session: { id: "session", name: "2026/2027" } });
    if (path.endsWith("/academic-period")) return json({ academic_session_name: "2026/2027", term_name: "FIRST_TERM" });
    if (path.endsWith("/me/password")) return options.passwordError ? json({ error: "Current password is incorrect" }, 401) : json({ message: "Password changed. Please sign in again." });
    throw new Error(`Unexpected request: ${path}`);
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  const context = { profile: options.profile ?? profile, profileLoading: false, profileError: "", name: "Ada Student", studentId: "student-a" };
  function Layout() { return h(Outlet, { context }); }
  await act(async () => root.render(h(MemoryRouter, { initialEntries: ["/student/profile"] },
    h(Routes, null,
      h(Route, { element: h(Layout) }, h(Route, { path: "/student/profile", element: h(StudentProfile) })),
      h(Route, { path: "/", element: h("p", null, "Sign in") }),
    ),
  )));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  localStorage.clear();
  globalThis.fetch = originalFetch;
});

function button(text) { return [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === text); }
async function inputValue(input, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}

test("shows own personal, academic and guardian data as read-only", async () => {
  await mount();
  for (const text of ["Ada Student", "ADM-123", "JSS 1A", "2026/2027", "First term", "Alex Guardian", "Not recorded", "Unavailable"]) assert.match(document.body.textContent, new RegExp(text));
  assert.equal(document.querySelectorAll('input:not([type="file"])').length, 0);
  assert.ok(requests.every(({ path }) => !path.includes("student-a")));
});

test("reports academic errors without hiding personal details", async () => {
  await mount({ academicError: true });
  assert.match(document.body.textContent, /Academic information is unavailable/);
  assert.match(document.body.textContent, /Ada Student/);
});

test("rejects an invalid picture without uploading", async () => {
  await mount();
  const input = document.querySelector('input[type="file"]');
  const file = new dom.window.File(["bad"], "photo.txt", { type: "text/plain" });
  Object.defineProperty(input, "files", { configurable: true, value: [file] });
  await act(async () => input.dispatchEvent(new dom.window.Event("change", { bubbles: true })));
  assert.match(document.body.textContent, /Only PNG, JPEG and WebP/);
  assert.equal(requests.filter(({ init }) => init.method === "PUT").length, 0);
});

test("password change validates inputs and signs out on success", async () => {
  await mount();
  await act(async () => button("Change password").click());
  const inputs = document.querySelectorAll('input[type="password"]');
  await inputValue(inputs[0], "CurrentPassword1!");
  await inputValue(inputs[1], "StudentPassword2!");
  await inputValue(inputs[2], "StudentPassword2!");
  await act(async () => document.querySelector("form").dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
  const request = requests.find(({ path }) => path.endsWith("/me/password"));
  assert.deepEqual(JSON.parse(request.init.body), { current_password: "CurrentPassword1!", new_password: "StudentPassword2!", confirm_password: "StudentPassword2!" });
  assert.equal(localStorage.getItem("token"), null);
  assert.match(document.body.textContent, /Sign in/);
});

test("password rejection keeps the session and clears sensitive fields", async () => {
  await mount({ passwordError: true });
  await act(async () => button("Change password").click());
  const inputs = document.querySelectorAll('input[type="password"]');
  await inputValue(inputs[0], "WrongPassword1!");
  await inputValue(inputs[1], "StudentPassword2!");
  await inputValue(inputs[2], "StudentPassword2!");
  await act(async () => document.querySelector("form").dispatchEvent(new dom.window.Event("submit", { bubbles: true, cancelable: true })));
  assert.match(document.body.textContent, /Current password is incorrect/);
  assert.equal(localStorage.getItem("token"), "student-token");
  assert.ok([...inputs].every((input) => input.value === ""));
});
