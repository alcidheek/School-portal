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
const { MemoryRouter, Routes, Route } = await import("react-router-dom");
const { default: StudentLayout } = await import("../src/components/student/StudentLayout.tsx");
const originalFetch = globalThis.fetch;
const originalCreate = URL.createObjectURL;
const originalRevoke = URL.revokeObjectURL;
let root;
let pictureAvailable;
let created;
let revoked;

const json = (body) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });

async function mount(available) {
  pictureAvailable = available;
  created = [];
  revoked = [];
  URL.createObjectURL = () => { const url = `blob:picture-${created.length + 1}`; created.push(url); return url; };
  URL.revokeObjectURL = (url) => revoked.push(url);
  localStorage.setItem("token", "student-token");
  globalThis.fetch = async (input, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer student-token");
    switch (new URL(input).pathname) {
      case "/api/v1/me": return json({ user_id: "student", full_name: "Ada Student", role: "STUDENT" });
      case "/api/v1/users/me/profile-picture": return pictureAvailable
        ? new Response(new Blob(["image"], { type: "image/png" })) : new Response(null, { status: 404 });
      case "/api/v1/student/announcements": return json({ announcements: [], counts: { all: 0, unread: 0, read: 0 }, total: 0, page: 1, page_size: 5 });
      default: throw new Error(`Unexpected request: ${input}`);
    }
  };
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(MemoryRouter, { initialEntries: ["/student/profile"] },
    h(Routes, null, h(Route, { path: "/student", element: h(StudentLayout) },
      h(Route, { path: "profile", element: h("p", null, "Profile") }))),
  )));
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  URL.createObjectURL = originalCreate;
  URL.revokeObjectURL = originalRevoke;
  localStorage.clear();
});

test("shows the uploaded profile picture", async () => {
  await mount(true);
  assert.equal(document.querySelector(".student-topbar__avatar img")?.getAttribute("src"), "blob:picture-1");
});

test("falls back to initials when no picture exists", async () => {
  await mount(false);
  assert.equal(document.querySelector(".student-topbar__avatar").textContent, "AS");
  assert.equal(document.querySelector(".student-topbar__avatar img"), null);
});

test("refreshes the picture on update and releases old image URLs", async () => {
  await mount(true);
  await act(async () => window.dispatchEvent(new window.Event("blueprint:profile-picture-updated")));
  assert.equal(document.querySelector(".student-topbar__avatar img")?.getAttribute("src"), "blob:picture-2");
  assert.deepEqual(revoked, ["blob:picture-1"]);
  await act(async () => root.unmount());
  root = undefined;
  assert.deepEqual(revoked, ["blob:picture-1", "blob:picture-2"]);
});
