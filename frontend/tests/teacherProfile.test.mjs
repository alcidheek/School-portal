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
          } catch { /* Try the next extension. */ }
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
        source: ts.transpileModule(
          readFileSync(new URL(url), "utf8"),
          {
            compilerOptions: {
              jsx: ts.JsxEmit.ReactJSX,
              module: ts.ModuleKind.ESNext,
            },
          },
        ).outputText,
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
const { default: TeacherProfile } = await import(
  "../src/pages/teacher/TeacherProfile.tsx"
);

const originalFetch = globalThis.fetch;
let root;
let profile;
let updates;

function json(value) {
  return new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });
}

async function mount() {
  profile = {
    user_id: "teacher-id",
    full_name: "Test Teacher",
    email: "teacher@example.com",
    phone: "+2348012345678",
    role: "TEACHER",
    employee_number: "STAFF-42",
    is_active: true,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  updates = [];
  localStorage.setItem("token", "teacher-token");

  globalThis.fetch = async (url, init) => {
    assert.equal(
      new Headers(init.headers).get("Authorization"),
      "Bearer teacher-token",
    );
    const path = new URL(url).pathname;
    if (path === "/api/v1/me") return json(profile);
    if (path === "/api/v1/school-profile") {
      return json({ name: "Test School" });
    }
    if (path === "/api/v1/teacher/profile") {
      const update = JSON.parse(init.body);
      updates.push(update);
      profile = { ...profile, ...update };
      return new Response(null, { status: 204 });
    }
    if (path.endsWith("/profile-picture") || path.endsWith("/signature")) {
      return new Response(null, { status: 404 });
    }
    throw new Error(`Unexpected request: ${path}`);
  };

  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById("root"));
  await act(async () => {
    root.render(h(MemoryRouter, null, h(TeacherProfile)));
  });
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  localStorage.clear();
  globalThis.fetch = originalFetch;
});

function button(text) {
  return [...document.querySelectorAll("button")]
    .find((item) => item.textContent.trim() === text);
}

test("profile displays backend details and calculated completion", async () => {
  await mount();
  assert.match(document.body.textContent, /Test Teacher/);
  assert.match(document.body.textContent, /teacher@example.com/);
  assert.match(document.body.textContent, /Test School/);
  assert.match(document.body.textContent, /STAFF-42/);
  assert.equal(
    document.querySelector('[role="progressbar"]').getAttribute("aria-valuenow"),
    "50",
  );
  assert.match(document.body.textContent, /Not recorded/);
});

test("profile editing sends only permitted fields and refreshes displayed data", async () => {
  await mount();
  await act(async () => button("Edit Profile").click());

  const inputs = [...document.querySelectorAll("input:not([type=file])")];
  assert.equal(inputs.length, 2);
  assert.equal(document.querySelector('input[type="email"]'), null);

  await act(async () => {
    const name = document.querySelector('input[autocomplete="name"]');
    Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype, "value",
    ).set.call(name, "Updated Teacher");
    name.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await act(async () => button("Save Changes").click());

  assert.deepEqual(updates, [{
    full_name: "Updated Teacher",
    phone: "+2348012345678",
  }]);
  assert.match(document.body.textContent, /Updated Teacher/);
  assert.match(document.body.textContent, /Personal information saved/);
});

test("signature and security tabs expose the intended controls", async () => {
  await mount();
  await act(async () => button("Signature").click());
  assert.ok(button("Upload Signature"));
  assert.match(document.body.textContent, /PNG only/);

  await act(async () => button("Security").click());
  assert.equal(document.querySelectorAll('input[type="password"]').length, 3);
  assert.ok(button("Update Password"));
});
