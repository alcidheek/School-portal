import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";

export type Grade = "A" | "B" | "C" | "D" | "E" | "F";
type EntityReference = { id: string; name: string };

export type ClassResultStudentData = {
  student: EntityReference;
  admission_number: string;
  total_score: number;
  average_score: number;
  class_position: number;
  class_teacher_remark: string;
  administrator_remark: string;
  attendance_present: number | null;
  attendance_recorded_count: number | null;
  attendance_expected: number | null;
};

export type ReportCardSubject = {
  subject: EntityReference;
  ca_score: number;
  exam_score: number;
  total_score: number;
  grade: Grade;
};

export type ResultVersionData = {
  id: string;
  version_number: number;
  status: string;
  compiled_by?: string;
  compiled_at?: string;
  class_teacher_signed_by: string | null;
  class_teacher_signed_at: string | null;
  class_teacher_signer_name?: string;
  admin_approved_by: string | null;
  admin_approved_at: string | null;
  administrator_signer_name?: string;
};

export type ClassResultReviewData = {
  version: ResultVersionData;
  students: ClassResultStudentData[];
  subjects: (ReportCardSubject & { student: EntityReference })[];
  events: {
    action: string;
    actor_id: string;
    occurred_at: string;
    reason: string | null;
  }[];
};

export type PublishedClassReportCardData = {
  version: ResultVersionData;
  publication: {
    published_by: string;
    published_at: string;
    result_version_id: string | null;
  };
  student: ClassResultStudentData;
  class_teacher_signer_name: string;
  administrator_signer_name: string;
  class: EntityReference;
  academic_session: EntityReference;
  term: EntityReference;
  subjects: ReportCardSubject[];
};

export type SchoolBranding = {
  name: string;
  motto: string;
  address: string;
  phone: string;
  email: string;
  website: string;
};

export type ResultSignatureImages = {
  versionId: string;
  classTeacher?: string | null;
  administrator?: string | null;
};

export type ReportCardPdfProps =
  | {
      source: "review";
      signatureImages?: ResultSignatureImages;
      review: ClassResultReviewData;
      studentId: string;
      school: SchoolBranding;
      logoSrc: string | null;
      period: {
        className: string;
        sessionName: string;
        termName: string;
      };
      signerNames?: {
        classTeacher?: string;
        administrator?: string;
      };
      draft: boolean;
    }
  | {
      source: "published";
      signatureImages?: ResultSignatureImages;
      reportCard: PublishedClassReportCardData;
      school: SchoolBranding;
      logoSrc: string | null;
      draft?: false;
    };

const styles = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingBottom: 34,
    paddingHorizontal: 34,
    fontSize: 9,
    color: "#17243a",
    fontFamily: "Helvetica",
  },
  draft: {
    position: "absolute",
    top: "43%",
    left: 90,
    fontSize: 56,
    color: "#b42318",
    opacity: 0.13,
    transform: "rotate(-28deg)",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 2,
    borderBottomColor: "#143b68",
    paddingBottom: 12,
    marginBottom: 14,
  },
  logo: { width: 58, height: 58, objectFit: "contain", marginRight: 14 },
  school: { flexGrow: 1, textAlign: "center" },
  schoolName: { fontSize: 17, fontWeight: 700, color: "#143b68" },
  motto: { marginTop: 3, fontSize: 9, color: "#52657e" },
  contact: { marginTop: 4, fontSize: 7, color: "#52657e" },
  title: {
    marginBottom: 12,
    textAlign: "center",
    fontSize: 13,
    fontWeight: 700,
    color: "#143b68",
  },
  details: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderWidth: 1,
    borderColor: "#d5deea",
    marginBottom: 13,
  },
  detail: {
    width: "50%",
    padding: 7,
    borderBottomWidth: 1,
    borderColor: "#e7edf4",
  },
  label: { color: "#52657e", fontSize: 7 },
  value: { marginTop: 3, fontWeight: 700 },
  table: { marginBottom: 12 },
  row: { flexDirection: "row", borderBottomWidth: 1, borderColor: "#e7edf4" },
  head: { backgroundColor: "#143b68", color: "#ffffff", fontWeight: 700 },
  cell: { paddingVertical: 6, paddingHorizontal: 5 },
  subject: { width: "37%" },
  score: { width: "15%", textAlign: "right" },
  grade: { width: "18%", textAlign: "center" },
  summary: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: "#eef3f8",
    padding: 9,
    marginBottom: 12,
  },
  summaryItem: { textAlign: "center" },
  sectionTitle: { marginBottom: 4, fontSize: 9, fontWeight: 700, color: "#143b68" },
  remark: {
    minHeight: 38,
    padding: 7,
    borderWidth: 1,
    borderColor: "#d5deea",
    marginBottom: 9,
  },
  signatures: { flexDirection: "row", marginTop: 8 },
  signature: { width: "50%", paddingRight: 18 },
  signatureImage: {
    width: 120,
    height: 38,
    objectFit: "contain",
    marginTop: 6,
  },
  signatureLine: {
    borderTopWidth: 1,
    borderColor: "#52657e",
    marginTop: 22,
    paddingTop: 5,
  },
  footer: {
    position: "absolute",
    bottom: 16,
    left: 34,
    right: 34,
    textAlign: "center",
    color: "#718096",
    fontSize: 7,
  },
});

function displayDate(value: string | null | undefined) {
  if (!value) return "Not signed";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function ReportCardPdf(props: ReportCardPdfProps) {
  let version: ResultVersionData;
  let student: ClassResultStudentData | undefined;
  let subjects: ReportCardSubject[];
  let className: string;
  let sessionName: string;
  let termName: string;
  let classTeacherName: string | undefined;
  let administratorName: string | undefined;
  let publishedAt: string | undefined;

  if (props.source === "published") {
    const card = props.reportCard;
    version = card.version;
    student = card.student;
    subjects = card.subjects;
    className = card.class.name;
    sessionName = card.academic_session.name;
    termName = card.term.name;
    classTeacherName = card.class_teacher_signer_name;
    administratorName = card.administrator_signer_name;
    publishedAt = card.publication.published_at;
  } else {
    const review = props.review;
    version = review.version;
    student = review.students.find((item) => item.student.id === props.studentId);
    subjects = review.subjects
      .filter((item) => item.student.id === props.studentId)
      .map((item) => ({
        subject: item.subject,
        ca_score: item.ca_score,
        exam_score: item.exam_score,
        total_score: item.total_score,
        grade: item.grade,
      }));
    className = props.period.className;
    sessionName = props.period.sessionName;
    termName = props.period.termName;
    classTeacherName = review.version.class_teacher_signer_name || props.signerNames?.classTeacher;
    administratorName = review.version.administrator_signer_name || props.signerNames?.administrator;
  }

  if (!student) {
    throw new Error("The selected student is not in this compiled result version.");
  }

  return (
    <Document
      title={`${student.student.name} ${termName} report card`}
      author={props.school.name}
    >
      <Page size="A4" style={styles.page}>
        {props.source === "review" && props.draft && (
          <Text style={styles.draft}>DRAFT</Text>
        )}

        <View style={styles.header}>
          {props.logoSrc && <Image src={props.logoSrc} style={styles.logo} />}
          <View style={styles.school}>
            <Text style={styles.schoolName}>{props.school.name}</Text>
            {!!props.school.motto && <Text style={styles.motto}>{props.school.motto}</Text>}
            <Text style={styles.contact}>
              {[
                props.school.address,
                props.school.phone,
                props.school.email,
                props.school.website,
              ]
                .filter(Boolean)
                .join("  •  ")}
            </Text>
          </View>
        </View>

        <Text style={styles.title}>STUDENT REPORT CARD</Text>

        <View style={styles.details}>
          <View style={styles.detail}>
            <Text style={styles.label}>STUDENT</Text>
            <Text style={styles.value}>{student.student.name}</Text>
          </View>
          <View style={styles.detail}>
            <Text style={styles.label}>ADMISSION NUMBER</Text>
            <Text style={styles.value}>{student.admission_number || "—"}</Text>
          </View>
          <View style={styles.detail}>
            <Text style={styles.label}>CLASS</Text>
            <Text style={styles.value}>{className}</Text>
          </View>
          <View style={styles.detail}>
            <Text style={styles.label}>ACADEMIC PERIOD</Text>
            <Text style={styles.value}>{sessionName} · {termName}</Text>
          </View>
          <View style={styles.detail}>
            <Text style={styles.label}>RESULT VERSION</Text>
            <Text style={styles.value}>
              {version.version_number} · {version.status.replaceAll("_", " ")}
            </Text>
          </View>
          {publishedAt && (
            <View style={styles.detail}>
              <Text style={styles.label}>PUBLISHED</Text>
              <Text style={styles.value}>{displayDate(publishedAt)}</Text>
            </View>
          )}
        </View>

        <View style={styles.table}>
          <View style={[styles.row, styles.head]}>
            <Text style={[styles.cell, styles.subject]}>Subject</Text>
            <Text style={[styles.cell, styles.score]}>CA</Text>
            <Text style={[styles.cell, styles.score]}>Exam</Text>
            <Text style={[styles.cell, styles.score]}>Total</Text>
            <Text style={[styles.cell, styles.grade]}>Grade</Text>
          </View>
          {subjects.map((subject) => (
            <View key={subject.subject.id} style={styles.row} wrap={false}>
              <Text style={[styles.cell, styles.subject]}>{subject.subject.name}</Text>
              <Text style={[styles.cell, styles.score]}>{subject.ca_score.toFixed(2)}</Text>
              <Text style={[styles.cell, styles.score]}>{subject.exam_score.toFixed(2)}</Text>
              <Text style={[styles.cell, styles.score]}>{subject.total_score.toFixed(2)}</Text>
              <Text style={[styles.cell, styles.grade]}>{subject.grade}</Text>
            </View>
          ))}
        </View>

        <View style={styles.summary}>
          <Text style={styles.summaryItem}>
            Overall total{"\n"}{student.total_score.toFixed(2)}
          </Text>
          <Text style={styles.summaryItem}>
            Average{"\n"}{student.average_score.toFixed(2)}
          </Text>
          <Text style={styles.summaryItem}>
            Class position{"\n"}{student.class_position}
          </Text>
          <Text style={styles.summaryItem}>
            Attendance{"\n"}
            {student.attendance_recorded_count == null
              ? "No records"
              : `${student.attendance_present ?? 0} / ${student.attendance_recorded_count} recorded`}
          </Text>
        </View>

        <Text style={styles.sectionTitle}>Class Teacher’s remark</Text>
        <Text style={styles.remark}>{student.class_teacher_remark || "—"}</Text>
        <Text style={styles.sectionTitle}>Administrator’s remark</Text>
        <Text style={styles.remark}>{student.administrator_remark || "—"}</Text>

        <View style={styles.signatures}>
          <View style={styles.signature}>
            <Text>Class Teacher</Text>
            {props.signatureImages?.versionId === version.id &&
              version.class_teacher_signed_by &&
              version.class_teacher_signed_at &&
              props.signatureImages.classTeacher && (
                <Image
                  src={props.signatureImages.classTeacher}
                  style={styles.signatureImage}
                />
              )}
            <Text style={styles.signatureLine}>
              {classTeacherName || "Authorized Class Teacher"}
              {"\n"}{displayDate(version.class_teacher_signed_at)}
            </Text>
          </View>
          <View style={styles.signature}>
            <Text>Administrator</Text>
            {props.signatureImages?.versionId === version.id &&
              version.admin_approved_by &&
              version.admin_approved_at &&
              props.signatureImages.administrator && (
                <Image
                  src={props.signatureImages.administrator}
                  style={styles.signatureImage}
                />
              )}
            <Text style={styles.signatureLine}>
              {administratorName || "Authorized Administrator"}
              {"\n"}{displayDate(version.admin_approved_at)}
            </Text>
          </View>
        </View>

        {publishedAt && (
          <Text style={styles.footer}>
            Published {displayDate(publishedAt)} · Version {version.version_number}
          </Text>
        )}
      </Page>
    </Document>
  );
}
