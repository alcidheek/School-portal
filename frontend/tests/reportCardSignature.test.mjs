import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import ts from "typescript";
import { Image, Text } from "@react-pdf/renderer";

registerHooks({
  load(url, context, next) {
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

const { default: ReportCardPdf } = await import(
  "../src/components/results/ReportCardPdf.tsx"
);

function report(versionOverrides = {}, imageOverrides = {}) {
  return ReportCardPdf({
    source: "review",
    draft: true,
    studentId: "student",
    school: { name: "Test School" },
    logoSrc: null,
    period: {
      className: "JSS 1A",
      sessionName: "2026/2027",
      termName: "FIRST_TERM",
    },
    signatureImages: {
      versionId: "version-2",
      classTeacher: "teacher-image",
      administrator: "admin-image",
      ...imageOverrides,
    },
    review: {
      version: {
        id: "version-2",
        version_number: 2,
        status: "compiled",
        class_teacher_signed_by: null,
        class_teacher_signed_at: null,
        admin_approved_by: null,
        admin_approved_at: null,
        ...versionOverrides,
      },
      students: [{
        student: { id: "student", name: "Test Student" },
        admission_number: "ST-1",
        total_score: 80,
        average_score: 80,
        class_position: 1,
        class_teacher_remark: "",
        administrator_remark: "",
        attendance_recorded_count: null,
        attendance_present: null,
        attendance_expected: null,
      }],
      subjects: [],
      events: [],
    },
  });
}

function nodes(element, type) {
  if (!element || typeof element !== "object") return [];
  const children = [element.props?.children].flat(Infinity);
  return [
    ...(element.type === type ? [element] : []),
    ...children.flatMap((child) => nodes(child, type)),
  ];
}

const teacherSigned = {
  status: "class_teacher_signed",
  class_teacher_signed_by: "teacher",
  class_teacher_signed_at: "2026-11-23T10:00:00Z",
};

test("fresh corrected version displays no signatures", () => {
  assert.equal(nodes(report(), Image).length, 0);
});

test("teacher signing does not display Administrator signature", () => {
  const images = nodes(report(teacherSigned), Image);
  assert.deepEqual(images.map((item) => item.props.src), ["teacher-image"]);
});

test("approval displays both signatures for the same version", () => {
  const images = nodes(report({
    ...teacherSigned,
    status: "admin_approved",
    admin_approved_by: "admin",
    admin_approved_at: "2026-11-23T11:00:00Z",
  }), Image);
  assert.deepEqual(images.map((item) => item.props.src), [
    "teacher-image", "admin-image",
  ]);
});

test("previous-version images are excluded and DRAFT remains", () => {
  const document = report(teacherSigned, { versionId: "version-1" });
  assert.equal(nodes(document, Image).length, 0);
  assert.ok(nodes(document, Text).some(
    (item) => item.props.children === "DRAFT",
  ));
});
