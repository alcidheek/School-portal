
import { useEffect, useState } from "react";
import {
  BookOpen,
  GraduationCap,
  Search,
  UserRoundCheck,
  UsersRound,
} from "lucide-react";

import {
  getUsers,
  getClasses,
  getAcademicSessions,
  getActiveTerm,
  type AdminUser,
  type SchoolClass,
  type AcademicSession,
} from "../../services/adminService";

import {
  resultRequest,
  periodQuery,
  type Options,
  type Review,
} from "../../services/resultService";

import "./TeacherAssignment.css";

type Reference = {
  id: string;
  name: string;
};

type SubjectTeacher = {
  subject_id: string;
  teacher: Reference;
};

type TermConfiguration = {
  locked: boolean;
  subjects: Reference[];
  class_teacher: Reference | null;
  subject_teachers: SubjectTeacher[];
};

type LatestClassResult = {
  version: { status: string };
};

type AssignmentRow = {
  id: string;
  teacherName: string;
  teacherID: string;
  role: string;
  subject: string;
  className: string;
  category: "class_teachers" | "subject_teachers";
  subjectID?: string;
};

export default function TeacherAssignment() {
  const [teachers, setTeachers] = useState<AdminUser[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [terms, setTerms] = useState<Options["terms"]>([]);

  const [sessionID, setSessionID] = useState("");
  const [termID, setTermID] = useState("");
  const [classID, setClassID] = useState("");
  const [activeTermID, setActiveTermID] = useState("");

  const [configuration, setConfiguration] =
    useState<TermConfiguration | null>(null);
  const [assignmentWorkflowReady, setAssignmentWorkflowReady] = useState(false);
  const [assignmentWorkflowProtected, setAssignmentWorkflowProtected] =
    useState(true);

  const [loadedPeriod, setLoadedPeriod] = useState("");
  const [loading, setLoading] = useState(true);
  const [configurationLoading, setConfigurationLoading] =
    useState(false);
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);

  const [assignmentType, setAssignmentType] = useState<
    "CLASS" | "SUBJECT"
  >("CLASS");

  const [teacherID, setTeacherID] = useState("");
  const [subjectID, setSubjectID] = useState("");
  const [reassignmentTarget, setReassignmentTarget] =
    useState<AssignmentRow | null>(null);
  const [reasonCode, setReasonCode] = useState("");
  const [customReason, setCustomReason] = useState("");

  const activeSession = sessions.find(
    (session) => session.is_active
  );

  const selectedClass = classes.find(
    (schoolClass) => schoolClass.id === classID
  );

  const periodKey = `${sessionID}:${termID}:${classID}`;

  const configurationReady =
    !!configuration &&
    loadedPeriod === periodKey &&
    !configurationLoading;

  const isActivePeriod =
    !!sessionID &&
    sessionID === activeSession?.id &&
    !!termID &&
    termID === activeTermID;

  const canAssign =
    configurationReady &&
    assignmentWorkflowReady &&
    !assignmentWorkflowProtected &&
    isActivePeriod &&
    !saving;

  const canReassign =
    configurationReady &&
    assignmentWorkflowReady &&
    !assignmentWorkflowProtected &&
    isActivePeriod &&
    !saving;

  // Load page options.
  useEffect(() => {
    let active = true;

    async function loadOptions() {
      try {
        const [
          users,
          schoolClasses,
          academicSessions,
          resultOptions,
        ] = await Promise.all([
          getUsers(),
          getClasses(),
          getAcademicSessions(),
          resultRequest<Options>("admin/result-options"),
        ]);

        if (!active) return;

        setTeachers(
          users.filter((user) => user.role === "TEACHER")
        );
        setClasses(schoolClasses);
        setSessions(academicSessions);
        setTerms(resultOptions.terms);

        const current = academicSessions.find(
          (session) => session.is_active
        );

        setSessionID(current?.id ?? "");
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load teacher assignment options."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadOptions();

    return () => {
      active = false;
    };
  }, []);

  // Select the active term by default.
  useEffect(() => {
    let active = true;
    setActiveTermID("");

    if (!sessionID || sessionID !== activeSession?.id) {
      return;
    }

    async function loadActiveTerm() {
      try {
        const term = await getActiveTerm(sessionID);

        if (active) {
          setActiveTermID(term.id);
          setTermID((previous) => previous || term.id);
        }
      } catch {
        if (active) setActiveTermID("");
      }
    }

    void loadActiveTerm();

    return () => {
      active = false;
    };
  }, [sessionID, activeSession?.id]);

  // Load term-specific assignments.
  useEffect(() => {
    let active = true;

    setConfiguration(null);
    setLoadedPeriod("");
    setAssignmentWorkflowReady(false);
    setAssignmentWorkflowProtected(true);
    setError("");
    setMessage("");

    if (!sessionID || !termID || !classID) {
      setConfigurationLoading(false);
      return;
    }

    async function loadConfiguration() {
      setConfigurationLoading(true);

      try {
        const query = periodQuery({
          class_id: classID,
          academic_session_id: sessionID,
          term_id: termID,
        });

        const latestResultRequest = resultRequest<LatestClassResult>(
          `admin/class-results/latest?${query}`,
        ).then((result) => result.version.status).catch((err: unknown) => {
          // A class may have submissions but no compiled version yet.
          if (err instanceof Error && err.message === "Resource not found") {
            return null;
          }
          throw err;
        });

        const [response, resultReview, latestStatus] = await Promise.all([
          resultRequest<TermConfiguration>(
            `admin/classes/${classID}/term-configuration?${query}`,
          ),
          resultRequest<Review>(`admin/result-batches?${query}`),
          latestResultRequest,
        ]);

        if (!active) return;

        setConfiguration(response);
        setAssignmentWorkflowProtected(
          !!resultReview.publication ||
            latestStatus === "class_teacher_signed" ||
            latestStatus === "admin_approved",
        );
        setAssignmentWorkflowReady(true);
        setLoadedPeriod(`${sessionID}:${termID}:${classID}`);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load teacher assignments."
          );
        }
      } finally {
        if (active) setConfigurationLoading(false);
      }
    }

    void loadConfiguration();

    return () => {
      active = false;
    };
  }, [sessionID, termID, classID]);

  function resetForm() {
    setShowForm(false);
    setAssignmentType("CLASS");
    setTeacherID("");
    setSubjectID("");
    setReassignmentTarget(null);
    setReasonCode("");
    setCustomReason("");
  }

  function resetFeedback() {
    setError("");
    setMessage("");
  }

  function beginReassignment(assignment: AssignmentRow) {
    if (!canReassign) return;
    resetFeedback();
    setReassignmentTarget(assignment);
    setAssignmentType(
      assignment.category === "class_teachers" ? "CLASS" : "SUBJECT",
    );
    setTeacherID("");
    setSubjectID(assignment.subjectID ?? "");
    setReasonCode("");
    setCustomReason("");
    setShowForm(true);
  }

  async function saveAssignment() {
    const isReassignment = reassignmentTarget !== null;
    if ((isReassignment ? !canReassign : !canAssign) || !teacherID || !classID) return;

    if (!isReassignment && assignmentType === "SUBJECT" && !subjectID) {
      setError("Please select a subject.");
      return;
    }

    if (isReassignment) {
      if (teacherID === reassignmentTarget.teacherID) {
        setError("Select a different teacher to reassign this role.");
        return;
      }
      if (!reasonCode) {
        setError("Select a reason for the teacher reassignment.");
        return;
      }
      if (reasonCode === "Other" && !customReason.trim()) {
        setError("Enter an explanation when the reason is Other.");
        return;
      }
    } else {
      const existingTeacher =
        assignmentType === "CLASS"
          ? configuration?.class_teacher
          : configuration?.subject_teachers.find(
              (assignment) => assignment.subject_id === subjectID
            )?.teacher;

      if (existingTeacher && existingTeacher.id !== teacherID) {
        setError("Use Change Teacher beside the current assignment to replace a teacher.");
        return;
      }
    }

    setSaving(true);
    resetFeedback();

    try {
      if (reassignmentTarget) {
        await resultRequest(
          `admin/classes/${classID}/teacher-reassignments`,
          "POST",
          {
            academic_session_id: sessionID,
            term_id: termID,
            ...(reassignmentTarget.subjectID
              ? { subject_id: reassignmentTarget.subjectID }
              : {}),
            category: reassignmentTarget.category,
            teacher_id: teacherID,
            reason_code: reasonCode,
            custom_reason: reasonCode === "Other" ? customReason.trim() : "",
          },
        );
      } else {
        const endpoint =
          assignmentType === "CLASS"
            ? "admin/class-teacher-assignments"
            : "admin/teacher-subject-assignments";

        const body = {
          teacher_id: teacherID,
          class_id: classID,
          academic_session_id: sessionID,
          term_id: termID,
          ...(assignmentType === "SUBJECT"
            ? { subject_id: subjectID }
            : {}),
        };

        await resultRequest(endpoint, "POST", body);
      }

      const query = periodQuery({
        class_id: classID,
        academic_session_id: sessionID,
        term_id: termID,
      });

      const updated = await resultRequest<TermConfiguration>(
        `admin/classes/${classID}/term-configuration?${query}`
      );

      setConfiguration(updated);
      setMessage(
        isReassignment
          ? "Teacher reassigned successfully. The change was recorded in the audit history."
          : "Teacher assignment saved successfully.",
      );
      resetForm();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save teacher assignment."
      );
    } finally {
      setSaving(false);
    }
  }

  const assignments: AssignmentRow[] = [];

  if (configurationReady && selectedClass) {
    if (configuration.class_teacher) {
      assignments.push({
        id: `class-${configuration.class_teacher.id}`,
        teacherName: configuration.class_teacher.name,
        teacherID: configuration.class_teacher.id,
        role: "Class Teacher",
        subject: "—",
        className: selectedClass.name,
        category: "class_teachers",
      });
    }

    for (const assignment of configuration.subject_teachers) {
      const subject = configuration.subjects.find(
        (item) => item.id === assignment.subject_id
      );

      assignments.push({
        id: `subject-${assignment.subject_id}`,
        teacherName: assignment.teacher.name,
        teacherID: assignment.teacher.id,
        role: "Subject Teacher",
        subject: subject?.name ?? "Unknown Subject",
        className: selectedClass.name,
        category: "subject_teachers",
        subjectID: assignment.subject_id,
      });
    }
  }

  const filteredAssignments = assignments.filter((item) =>
    [
      item.teacherName,
      item.role,
      item.subject,
      item.className,
    ].some((value) =>
      value.toLowerCase().includes(search.toLowerCase().trim())
    )
  );

  const subjectAssignmentCount =
    configurationReady
      ? configuration.subject_teachers.length
      : "—";

  const stats = [
    {
      title: "Total Teachers",
      value: loading ? "—" : teachers.length,
      icon: UsersRound,
      color: "blue",
    },
    {
      title: "Class Teacher",
      value: configurationReady
        ? configuration.class_teacher
          ? "1"
          : "0"
        : "—",
      icon: UserRoundCheck,
      color: "green",
    },
    {
      title: "Subject Assignments",
      value: subjectAssignmentCount,
      icon: BookOpen,
      color: "orange",
    },
    {
      title: "Assigned This Class",
      value: configurationReady
        ? new Set(
            assignments.map((item) => item.teacherName)
          ).size
        : "—",
      icon: GraduationCap,
      color: "purple",
    },
  ];

  return (
    <main className="teacher-assignment-page">
      <header className="teacher-assignment-banner">
        <div>
          <h1>Teacher Assignment</h1>
          <p>
            Manage class teachers and subject teachers
            for each academic term.
          </p>
        </div>

        <GraduationCap
          size={100}
          className="teacher-assignment-banner-icon"
          aria-hidden="true"
        />
      </header>

      <section className="teacher-assignment-stats">
        {stats.map(({ title, value, icon: Icon, color }) => (
          <div className="teacher-assignment-stat" key={title}>
            <div className={`teacher-assignment-stat-icon ${color}`}>
              <Icon size={24} />
            </div>
            <div>
              <span>{title}</span>
              <strong>{value}</strong>
            </div>
          </div>
        ))}
      </section>

      <section className="teacher-assignment-panel">
        <div className="teacher-assignment-heading">
          <div>
            <h2>Assignment Management</h2>
            <p>
              Select an academic period and class to manage
              its assigned teachers.
            </p>
          </div>
        </div>

        <div className="teacher-assignment-filters">
          <label>
            Academic Session
            <select
              value={sessionID}
              disabled={saving}
              onChange={(event) => {
                setSessionID(event.target.value);
                setTermID("");
                setClassID("");
                resetForm();
              }}
            >
              <option value="">Select Session</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.name}
                  {session.is_active ? " (Active)" : ""}
                </option>
              ))}
            </select>
          </label>

          <label>
            Term
            <select
              value={termID}
              disabled={!sessionID || saving}
              onChange={(event) => {
                setTermID(event.target.value);
                resetForm();
              }}
            >
              <option value="">Select Term</option>
              {terms
                .filter(
                  (term) =>
                    term.academic_session_id === sessionID
                )
                .map((term) => (
                  <option key={term.id} value={term.id}>
                    {term.name.replaceAll("_", " ")}
                    {term.id === activeTermID &&
                    sessionID === activeSession?.id
                      ? " (Active)"
                      : ""}
                  </option>
                ))}
            </select>
          </label>

          <label>
            Class
            <select
              value={classID}
              disabled={!termID || saving}
              onChange={(event) => {
                setClassID(event.target.value);
                resetForm();
              }}
            >
              <option value="">Select Class</option>
              {classes.map((schoolClass) => (
                <option key={schoolClass.id} value={schoolClass.id}>
                  {schoolClass.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="teacher-assignment-actions">
          <div className="teacher-assignment-search">
            <Search size={18} />
            <input
              type="search"
              placeholder="Search assigned teachers or subjects..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>

          <button
            type="button"
            className="teacher-assignment-primary"
            disabled={showForm ? saving : !canAssign || teachers.length === 0}
            onClick={() => {
              setShowForm((previous) => !previous);
              setReassignmentTarget(null);
              setReasonCode("");
              setCustomReason("");
              resetFeedback();
            }}
          >
            {showForm ? "Close Form" : "+ Assign Teacher"}
          </button>
        </div>

        {configurationReady && !isActivePeriod && (
          <p className="teacher-assignment-notice">
            This is a historical academic period.
            Assignments are available for viewing only.
          </p>
        )}

        {configurationReady && configuration.locked && (
          <p className="teacher-assignment-notice">
            Result submission locks enrollment and subject offerings. First-time
            teacher assignments remain available in the active period until the
            Class Teacher signs the compiled result. Replacing an assigned
            teacher requires an audited reason. Signing, Administrator approval,
            or publication locks teacher assignments.
          </p>
        )}

        {error && (
          <p className="teacher-assignment-error" role="alert">
            {error}
          </p>
        )}

        {message && (
          <p className="teacher-assignment-success" role="status">
            {message}
          </p>
        )}

        {showForm && (reassignmentTarget ? canReassign : canAssign) && (
          <div className="teacher-assignment-form">
            <h3>{reassignmentTarget ? "Change Teacher" : "Assign Teacher"}</h3>
            {reassignmentTarget ? (
              <p>
                Replacing <strong>{reassignmentTarget.teacherName}</strong> for
                the {reassignmentTarget.role.toLowerCase()}
                {reassignmentTarget.subjectID
                  ? ` in ${reassignmentTarget.subject}`
                  : ""}.
              </p>
            ) : (
              <p>
                Assigning to <strong>{selectedClass?.name}</strong>
              </p>
            )}

            <div className="teacher-assignment-form-grid">
              {!reassignmentTarget && (
                <label>
                  Assignment Type
                  <select
                    value={assignmentType}
                    onChange={(event) => {
                      setAssignmentType(
                        event.target.value as "CLASS" | "SUBJECT"
                      );
                      setSubjectID("");
                    }}
                  >
                    <option value="CLASS">Class Teacher</option>
                    <option value="SUBJECT">Subject Teacher</option>
                  </select>
                </label>
              )}

              <label>
                Teacher
                <select
                  value={teacherID}
                  onChange={(event) =>
                    setTeacherID(event.target.value)
                  }
                >
                  <option value="">Select Teacher</option>
                  {teachers
                    .filter((teacher) => teacher.is_active)
                    .map((teacher) => (
                      <option key={teacher.id} value={teacher.id}>
                        {teacher.full_name}
                      </option>
                    ))}
                </select>
              </label>

              {reassignmentTarget && (
                <label>
                  Reason for Change
                  <select
                    value={reasonCode}
                    onChange={(event) => {
                      setReasonCode(event.target.value);
                      setCustomReason("");
                    }}
                  >
                    <option value="">Select reason</option>
                    <option value="Staff Transfer">Staff Transfer</option>
                    <option value="Staff Resignation">Staff Resignation</option>
                    <option value="Assignment Correction">Assignment Correction</option>
                    <option value="Other">Other</option>
                  </select>
                </label>
              )}

              {!reassignmentTarget && assignmentType === "SUBJECT" && (
                <label>
                  Subject
                  <select
                    value={subjectID}
                    onChange={(event) =>
                      setSubjectID(event.target.value)
                    }
                  >
                    <option value="">Select Subject</option>
                    {configuration?.subjects.map((subject) => (
                      <option key={subject.id} value={subject.id}>
                        {subject.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {reassignmentTarget && reasonCode === "Other" && (
              <label
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  marginBottom: 18,
                  color: "#b9cce4",
                  fontSize: 12,
                  fontWeight: 500,
                }}
              >
                Explanation (required)
                <textarea
                  value={customReason}
                  onChange={(event) => setCustomReason(event.target.value)}
                  maxLength={2000}
                  rows={3}
                  required
                  style={{
                    width: "100%",
                    padding: "10px 12px",
                    border: "1px solid #245078",
                    borderRadius: 7,
                    background: "#0a2a4b",
                    color: "#e8f1ff",
                    font: "inherit",
                    resize: "vertical",
                  }}
                />
              </label>
            )}

            <button
              type="button"
              className="teacher-assignment-primary"
              disabled={
                saving ||
                !teacherID ||
                (reassignmentTarget
                  ? teacherID === reassignmentTarget.teacherID ||
                    !reasonCode ||
                    (reasonCode === "Other" && !customReason.trim())
                  : assignmentType === "SUBJECT" && !subjectID)
              }
              onClick={() => void saveAssignment()}
            >
              {saving
                ? "Saving..."
                : reassignmentTarget
                  ? "Confirm Teacher Change"
                  : "Confirm Assignment"}
            </button>
          </div>
        )}

        <div className="teacher-assignment-table-wrapper">
          <table className="teacher-assignment-table">
            <thead>
              <tr>
                <th>Teacher</th>
                <th>Role</th>
                <th>Subject</th>
                <th>Class</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>

            <tbody>
              {!configurationReady ||
              filteredAssignments.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="teacher-assignment-empty"
                  >
                    {loading || configurationLoading
                      ? "Loading teacher assignments..."
                      : !classID || !termID
                        ? "Select a term and class to view assignments."
                        : !configurationReady
                          ? "Unable to display assignments."
                          : "No teacher assignments found."}
                  </td>
                </tr>
              ) : (
                filteredAssignments.map((assignment) => (
                  <tr key={assignment.id}>
                    <td>
                      <strong>{assignment.teacherName}</strong>
                    </td>

                    <td>
                      <span className="teacher-assignment-role">
                        {assignment.role}
                      </span>
                    </td>

                    <td>{assignment.subject}</td>
                    <td>{assignment.className}</td>

                    <td>
                      <span className="teacher-assignment-status">
                        Assigned
                      </span>
                    </td>

                    <td>
                      {isActivePeriod ? (
                        <button
                          type="button"
                          className="teacher-assignment-primary"
                          style={{ minHeight: 34, padding: "0 10px" }}
                          disabled={!canReassign}
                          onClick={() => beginReassignment(assignment)}
                        >
                          Change Teacher
                        </button>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
