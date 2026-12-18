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
        for (const ext of [".ts", ".tsx"]) {
          try { return next(specifier + ext, context); } catch { /* Try next extension. */ }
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
const { default: ClassResultReview } = await import("../src/pages/results/ClassResultReview.tsx");
const { returnClassResult } = await import("../src/services/classResultReviewService.ts");
const originalFetch = globalThis.fetch;
let root;
let requests;
let failure;
let versionStatus;
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const names = ["Agric", "Mathematics", "English", "Basic Science", "Basic Technology"];
function button(text) {
  return [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === text);
}
async function click(element) {
  assert.ok(element, "Expected control to exist");
  await act(async () => element.click());
}
async function mount(status = "compiled", published = false) {
  versionStatus = status;
  requests = [];
  failure = false;
  localStorage.setItem("token", "admin-token");
  globalThis.fetch = async (url, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"), "Bearer admin-token");
    const path = new URL(url).pathname;
    if (path.endsWith("/result-options")) return json({ sessions: [{ id: "session", name: "2026/2027" }], terms: [{ id: "term", academic_session_id: "session", name: "FIRST_TERM" }], class_assignments: [] });
    if (path.endsWith("/classes")) return json([{ id: "class", name: "JSS 1A" }]);
    if (path.endsWith("/school-profile")) return json({ name: "Test School" });
    if (path.endsWith("/logo")) return json({ error: "Not found" }, 404);
    if (path.endsWith("/result-batches")) return json({
      batches: names.map((subject_name, index) => ({ subject_id: `subject-${index}`, subject_name, status: "submitted" })),
      publication: published ? { published_by: "admin", published_at: "2026-11-26T00:00:00Z" } : null,
    });
    if (path.endsWith("/class-results/latest")) return json({
      version: { id: "version-3", version_number: 3, status: versionStatus, class_teacher_signed_by: null, class_teacher_signed_at: null, admin_approved_by: null, admin_approved_at: null },
      students: [], subjects: [], events: [],
    });
    if (path.endsWith("/class-results/return")) {
      requests.push(JSON.parse(init.body));
      if (failure) return json({ error: "Version changed; reload" }, 409);
      versionStatus = "returned";
      return json({ id: "version-3", status: "returned" });
    }
    throw new Error(`Unexpected request: ${path}`);
  };
  document.body.innerHTML = "<div id='root'></div>";
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(h(ClassResultReview, { role: "admin" })));
  const select = document.getElementById("class-result-period");
  await act(async () => {
    select.value = "0";
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await click(button("Load compiled result"));
}
async function reason(value) {
  await act(async () => {
    const field = document.getElementById("class-result-return-reason");
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

for (const status of ["compiled", "class_teacher_signed"]) {
  test(`selective correction dialog sends only selected subjects from ${status}`, async () => {
    await mount(status);
    await click(button("Return for correction"));
    const dialog = document.querySelector('[role="dialog"]');
    assert.match(dialog.textContent, /JSS 1A/);
    assert.match(dialog.textContent, /2026\/2027/);
    assert.equal(dialog.querySelectorAll('input[type="checkbox"]').length, 5);
    assert.equal(button("Confirm Return").disabled, true);
    await reason("Incorrect examination score");
    assert.equal(button("Confirm Return").disabled, true);
    await click(dialog.querySelector('input[type="checkbox"]'));
    assert.equal(button("Confirm Return").disabled, false);
    await click(button("Confirm Return"));
    assert.deepEqual(requests, [{ version_id: "version-3", reason: "Incorrect examination score", subject_ids: ["subject-0"] }]);
    assert.equal(document.querySelector('[role="dialog"]'), null);
  });
}
test("multiple selections, cancellation and failed returns preserve an actionable dialog", async () => {
  await mount();
  await click(button("Return for correction"));
  await click(button("Cancel"));
  assert.equal(requests.length, 0);
  await click(button("Return for correction"));
  const boxes = document.querySelectorAll('input[type="checkbox"]');
  await click(boxes[0]);
  await click(boxes[2]);
  await reason("Review both subjects");
  failure = true;
  await click(button("Confirm Return"));
  assert.deepEqual(requests[0].subject_ids, ["subject-0", "subject-2"]);
  assert.match(document.querySelector('[role="dialog"]').textContent, /Version changed; reload/);
  assert.equal(boxes[0].checked, true);
  assert.equal(boxes[2].checked, true);
});
for (const status of ["admin_approved", "returned", "superseded"]) {
  test(`correction action is absent for ${status}`, async () => {
    await mount(status);
    assert.equal(button("Return for correction"), undefined);
  });
}
test("published results cannot open the correction dialog", async () => {
  await mount("compiled", true);
  assert.equal(button("Return for correction").disabled, true);
});
test("service rejects empty and duplicate selections without sending requests", async () => {
  globalThis.fetch = () => { throw new Error("Unexpected request"); };
  assert.throws(() => returnClassResult("v", "Reason", []), /Select at least one/);
  assert.throws(() => returnClassResult("v", "Reason", ["a", "a"]), /Duplicate/);
});
