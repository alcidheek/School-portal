import { PDFDownloadLink, PDFViewer } from '@react-pdf/renderer';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import ReportCardPdf, { type PublishedClassReportCardData, type ResultSignatureImages, type SchoolBranding } from '../../components/results/ReportCardPdf.tsx';
import { getSchoolBranding, getSchoolLogoObjectUrl } from '../../services/classResultReviewService.ts';
import { getPublishedResultSignatureDataUrl } from '../../services/resultSignatureService.ts';
import { resultRequest, type Options } from '../../services/resultService.ts';
import './Results.css';

type ReportPreview = {
  report: PublishedClassReportCardData;
  school: SchoolBranding;
  logo: string | null;
  signatures: ResultSignatureImages;
};
type StudentResultOptions = Options & {
  class_assignments: { class_id: string; class_name: string; academic_session_id: string; term_id: string }[];
};

export default function PublishedResults() {
  const [options, setOptions] = useState<StudentResultOptions>({ sessions: [], terms: [], assignments: [], class_assignments: [] });
  const [classId, setClassId] = useState('');
  const [session, setSession] = useState('');
  const [term, setTerm] = useState('');
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const logoRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  function clearPreview() {
    setPreview(null);
    if (logoRef.current) URL.revokeObjectURL(logoRef.current);
    logoRef.current = null;
  }

  useEffect(() => {
    let active = true;
    resultRequest<StudentResultOptions>('student/result-options').then(o => { if (active) setOptions(o); }).catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'Unable to load periods.'); });
    return () => {
      active = false;
      abortRef.current?.abort();
      if (logoRef.current) URL.revokeObjectURL(logoRef.current);
    };
  }, []);

  async function load() {
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError('');
    clearPreview();
    const period = { class_id: classId, academic_session_id: session, term_id: term };
    const query = new URLSearchParams(period);
    try {
      const response = await resultRequest<{ report_card: PublishedClassReportCardData }>(`student/report-card?${query}`);
      if (response.report_card.class.id !== classId || response.report_card.academic_session.id !== session || response.report_card.term.id !== term) {
        throw new Error('The report card does not match the selected class and term.');
      }
      const [school, classTeacher, administrator] = await Promise.all([
        getSchoolBranding(),
        getPublishedResultSignatureDataUrl(period, 'class-teacher', controller.signal),
        getPublishedResultSignatureDataUrl(period, 'administrator', controller.signal),
      ]);
      const logo = await getSchoolLogoObjectUrl(controller.signal);
      if (controller.signal.aborted) {
        if (logo) URL.revokeObjectURL(logo);
        return;
      }
      logoRef.current = logo;
      setPreview({ report: response.report_card, school, logo, signatures: { versionId: response.report_card.version.id, classTeacher, administrator } });
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Unable to load the report card.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  const document = preview && <ReportCardPdf source="published" reportCard={preview.report} school={preview.school} logoSrc={preview.logo} signatureImages={preview.signatures} />;
  const enrollments = options.class_assignments ?? [];
  const classes = Array.from(new Map(enrollments.map(item => [item.class_id, item.class_name])).entries());

  return <main className="result-workspace"><h1>My published report card</h1><Link to="/student/dashboard">Student dashboard</Link>
    {error && <p role="alert">{error}</p>}
    <fieldset disabled={busy} className="result-card result-filters"><label>Class<select value={classId} onChange={e => { setClassId(e.target.value); setSession(''); setTerm(''); clearPreview(); setError(''); }}><option value="">Select class</option>{classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>Academic session<select value={session} disabled={!classId} onChange={e => { setSession(e.target.value); setTerm(''); clearPreview(); setError(''); }}><option value="">Select session</option>{options.sessions.filter(s => enrollments.some(e => e.class_id === classId && e.academic_session_id === s.id)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
      <label>Term<select value={term} disabled={!session} onChange={e => { setTerm(e.target.value); clearPreview(); setError(''); }}><option value="">Select term</option>{options.terms.filter(t => t.academic_session_id === session && enrollments.some(e => e.class_id === classId && e.academic_session_id === session && e.term_id === t.id)).map(t => <option key={t.id} value={t.id}>{t.name.replaceAll('_', ' ')}</option>)}</select></label><button disabled={!classId || !session || !term} onClick={() => void load()}>{busy ? 'Loading report card…' : 'View report card'}</button></fieldset>
    {document && <section className="result-card"><h2>Published report card</h2>
      <PDFDownloadLink document={document} fileName="report-card.pdf">{({ loading }) => loading ? 'Preparing download…' : 'Download report card PDF'}</PDFDownloadLink>
      <PDFViewer aria-label="Published report card PDF preview" showToolbar style={{ width: '100%', height: '75vh', minHeight: 500, marginTop: 16 }}>{document}</PDFViewer>
    </section>}
  </main>;
}
