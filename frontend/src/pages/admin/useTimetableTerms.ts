import { useEffect, useState } from "react";
import { getAcademicTerms, type AcademicTerm } from "../../services/academicService";

// Keyed results prevent a previous session's terms from being used even during
// the render before effect cleanup. Readers do not activate historical terms.
export default function useTimetableTerms(sessionID: string, retry = 0) {
  const key = `${sessionID}:${retry}`;
  const [result, setResult] = useState<{ key: string; items: AcademicTerm[]; error: string }>({ key: "", items: [], error: "" });
  useEffect(() => {
    if (!sessionID) return;
    let current = true;
    getAcademicTerms(sessionID).then(items => {
      if (current) setResult({ key, items: items.filter(term => term.academic_session_id === sessionID), error: "" });
    }).catch(error => {
      if (current) setResult({ key, items: [], error: error instanceof Error ? error.message : "Unable to load terms." });
    });
    return () => { current = false; };
  }, [sessionID, key]);
  const terms = result.key === key ? result.items : [];
  const order = ["FIRST_TERM", "SECOND_TERM", "THIRD_TERM"];
  const fallback = terms.find(term => term.is_active) ?? [...terms].sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))[0];
  return { terms, defaultTermID: fallback?.id ?? "", loading: !!sessionID && result.key !== key, error: result.key === key ? result.error : "" };
}
