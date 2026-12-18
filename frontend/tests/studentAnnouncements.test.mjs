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
          try { return next(specifier + extension, context); } catch {}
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
for (const key of [
  "window", "document", "localStorage", "HTMLElement", "CustomEvent",
]) {
  globalThis[key] = dom.window[key];
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// JSDOM does not implement native dialog presentation.
dom.window.HTMLDialogElement.prototype.showModal = function () {
  this.setAttribute("open", "");
};
dom.window.HTMLDialogElement.prototype.close = function () {
  if (!this.hasAttribute("open")) return;
  this.removeAttribute("open");
  this.dispatchEvent(new window.Event("close"));
};

const { createElement: h, act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MemoryRouter, Routes, Route } = await import("react-router-dom");
const { default: StudentLayout } = await import(
  "../src/components/student/StudentLayout.tsx"
);
const { default: StudentAnnouncements } = await import(
  "../src/pages/student/StudentAnnouncements.tsx"
);

const originalFetch = globalThis.fetch;
let root;
let records;
let requests;
let patches;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json" },
});

async function mount(options = {}) {
  records = options.records ?? Array.from({ length: 7 }, (_, index) => ({
    id: `announcement-${index + 1}`,
    notification_id: `notification-${index + 1}`,
    title: `Notice ${index + 1}`,
    message: `Full school message ${index + 1}. ${"Details ".repeat(30)}End of notice.`,
    published_at: `2026-12-${String(10 - index).padStart(2, "0")}T10:00:00Z`,
    read_at: index >= 5 ? "2026-12-04T12:00:00Z" : null,
  }));
  requests = [];
  patches = [];
  localStorage.setItem("token", "student-token");

  globalThis.fetch = async (input, init = {}) => {
    assert.equal(new Headers(init.headers).get("Authorization"),
      "Bearer student-token");
    const url = new URL(input);
    if (url.pathname === "/api/v1/me") {
      return json({ user_id: "student", full_name: "Student Example", role: "STUDENT" });
    }
    if (init.method === "PATCH") {
      patches.push(url.pathname);
      assert.equal(init.body, undefined);
      if (options.failReads) {
        options.failReads--;
        return json({ error: "Read update failed" }, 500);
      }
      const item = records.find((record) =>
        url.pathname === `/api/v1/student/notifications/${record.notification_id}/read`
      );
      assert.ok(item, "Only a delivered notification may be marked read");
      item.read_at = "2026-12-04T13:00:00Z";
      return new Response(null, { status: 204 });
    }
    assert.equal(url.pathname, "/api/v1/student/announcements");
    assert.equal(init.method, "GET");
    const query = Object.fromEntries(url.searchParams);
    assert.deepEqual(Object.keys(query).sort(),
      ["page", "page_size", "search", "status"]);
    requests.push(query);
    if (options.feedStatus) {
      return json({ error: "Feed unavailable" }, options.feedStatus);
    }
    const unread = records.filter((item) => !item.read_at).length;
    const search = query.search.toLowerCase();
    const filtered = records.filter((item) =>
      (query.status === "all" ||
        (query.status === "unread" ? !item.read_at : Boolean(item.read_at))) &&
      (item.title.toLowerCase().includes(search) ||
        item.message.toLowerCase().includes(search))
    );
    const page = Number(query.page);
    return json({
      announcements: filtered.slice((page - 1) * 5, page * 5),
      counts: { all: records.length, unread, read: records.length - unread },
      total: filtered.length,
      page,
      page_size: 5,
    });
  };

  document.body.innerHTML = "<div id='root'></div>";
  root = createRoot(document.getElementById("root"));
  await act(async () => root.render(
    h(MemoryRouter, { initialEntries: ["/student/announcements"] },
      h(Routes, null,
        h(Route, { path: "/student", element: h(StudentLayout) },
          h(Route, { path: "announcements", element: h(StudentAnnouncements) }),
        ),
      ),
    ),
  ));
  assert.ok(document.querySelector('.student-page-loader[role="status"]'));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 1050)));
  assert.equal(document.querySelector(".student-page-loader"), null);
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
async function search(value) {
  const input = document.querySelector('input[type="search"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")
      .set.call(input, value);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 350));
  });
}

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = undefined;
  globalThis.fetch = originalFetch;
  localStorage.clear();
});

test("loads five cards, real counts and synchronized badges with one feed request", async () => {
  await mount();
  assert.equal(document.querySelectorAll(".student-announcements__card").length, 5);
  assert.ok(button("All (7)"));
  assert.ok(button("Unread (5)"));
  assert.ok(button("Read (2)"));
  assert.match(document.body.textContent, /Showing 1–5 of 7 announcements/);
  assert.equal(requests.length, 1);
  assert.deepEqual(
    [...document.querySelectorAll(".student-announcement-badge")]
      .map((item) => item.textContent),
    ["5", "5"],
  );
  assert.equal(button("Previous").disabled, true);
});

test("pagination and status filters use backend metadata and reset to page one", async () => {
  await mount();
  await click(button("Next"));
  assert.match(document.body.textContent, /Showing 6–7 of 7 announcements/);
  assert.equal(button("Next").disabled, true);
  await click(button("Unread (5)"));
  assert.equal(requests.at(-1).status, "unread");
  assert.equal(requests.at(-1).page, "1");
  assert.equal(document.querySelectorAll(".student-announcements__card").length, 5);
  await click(button("Read (2)"));
  assert.equal(document.querySelectorAll(".student-announcements__card").length, 2);
});

test("search combines with read status and resets pagination", async () => {
  await mount();
  await click(button("Next"));
  await search("FULL SCHOOL MESSAGE 1");
  assert.equal(requests.at(-1).page, "1");
  assert.equal(document.querySelectorAll(".student-announcements__card").length, 1);
  await click(button("Unread (5)"));
  assert.equal(requests.at(-1).search, "FULL SCHOOL MESSAGE 1");
  assert.equal(requests.at(-1).status, "unread");
  await search("no matching content");
  assert.match(document.body.textContent, /No announcements match your search/);
});

test("opening an unread card shows its complete message and updates backend state and badges", async () => {
  await mount();
  const fullMessage = records[0].message;
  await click(document.querySelector(".student-announcements__card"));
  assert.equal(document.querySelector("dialog .student-announcements__message")
    .textContent, fullMessage);
  assert.deepEqual(patches, ["/api/v1/student/notifications/notification-1/read"]);
  assert.ok(records[0].read_at);
  assert.ok(button("Unread (4)"));
  assert.ok(button("Read (3)"));
  assert.deepEqual(
    [...document.querySelectorAll(".student-announcement-badge")]
      .map((item) => item.textContent),
    ["4", "4"],
  );
  await click(button("Close"));
  assert.equal(document.querySelector("dialog"), null);
});

test("opening an already-read card makes no read mutation", async () => {
  await mount();
  await click(button("Read (2)"));
  await click(document.querySelector(".student-announcements__card"));
  assert.ok(document.querySelector("dialog[open]"));
  assert.equal(patches.length, 0);
});

test("failed mark-read leaves content readable and supports retry", async () => {
  await mount({ failReads: 1 });
  await click(document.querySelector(".student-announcements__card"));
  assert.ok(document.querySelector("dialog .student-announcements__message"));
  assert.ok(document.querySelector('dialog [role="alert"]'));
  assert.equal(records[0].read_at, null);
  assert.ok(button("Unread (5)"));
  await click(button("Retry marking as read"));
  assert.ok(records[0].read_at);
  assert.ok(button("Unread (4)"));
});

test("empty feeds provide distinct all, unread and read messages", async () => {
  await mount({ records: [] });
  assert.match(document.body.textContent, /No announcements available yet/);
  await click(button("Unread (0)"));
  assert.match(document.body.textContent, /No unread announcements/);
  await click(button("Read (0)"));
  assert.match(document.body.textContent, /haven't read any announcements yet/);
});

for (const status of [401, 403, 500]) {
  test(`HTTP ${status} displays an error without announcement cards`, async () => {
    await mount({ feedStatus: status });
    assert.ok(document.querySelector('[role="alert"]'));
    assert.equal(document.querySelector(".student-announcements__card"), null);
  });
}
