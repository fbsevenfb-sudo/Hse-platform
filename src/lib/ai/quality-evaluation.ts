export type HSEQualityCitation = {
  excerpt: string;
  page_start: number | null;
  clause_number: string | null;
};

export type HSEQualityReport = {
  version: "1.0";
  evaluated: boolean;
  evidenceChunks: number;
  citedPages: number[];
  evidenceClauses: string[];
  coveredClauses: string[];
  missingClauses: string[];
  clauseCoveragePercent: number | null;
  criticalValuesFound: string[];
  criticalValuesMissing: string[];
  evidenceStatus: "matched" | "not_found" | "empty" | "unavailable";
  warnings: string[];
  limitations: string;
};

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function extractClauses(text: string): string[] {
  return text.match(/\b\d{1,2}\.\d{1,2}(?:\.\d{1,2})?\b/g) ?? [];
}

// Capture numeric limits only when they carry a recognizable HSE unit/context.
// This intentionally avoids treating page numbers and ordinary prose numbers as limits.
function extractCriticalValues(text: string): string[] {
  const patterns = [
    /\b\d+(?:\.\d+)?\s*%\s*(?:of\s+the\s+)?(?:LEL|lower\s+explosive\s+limit|oxygen|O2)?/gi,
    /\b\d+(?:\.\d+)?\s*ppm\b/gi,
    /\b\d+(?:\.\d+)?\s*(?:mg\/m3|mg\/m³|µg\/m3|µg\/m³)\b/gi,
    /\b\d+(?:\.\d+)?\s*(?:°C|degrees?\s+C(?:elsius)?)\b/gi,
    /\b\d+(?:\.\d+)?\s*(?:minutes?|hours?|days?)\b/gi,
  ];
  return unique(patterns.flatMap((pattern) => text.match(pattern) ?? [])
    .map((value) => value.replace(/\s+/g, " ").trim().toLowerCase()));
}

export function evaluateHSEAnswerQuality(
  answer: string,
  citations: HSEQualityCitation[],
  evidenceStatus: HSEQualityReport["evidenceStatus"],
): HSEQualityReport {
  const evidenceText = citations.map((item) => item.excerpt).join("\n");
  const evidenceClauses = unique([
    ...citations.flatMap((item) => item.clause_number ? [item.clause_number] : []),
    ...extractClauses(evidenceText),
  ]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const answerClauses = new Set(extractClauses(answer));
  const coveredClauses = evidenceClauses.filter((clause) => answerClauses.has(clause));
  const missingClauses = evidenceClauses.filter((clause) => !answerClauses.has(clause));
  const criticalValuesFound = extractCriticalValues(evidenceText);
  const normalizedAnswer = answer.toLowerCase().replace(/\s+/g, " ");
  const criticalValuesMissing = criticalValuesFound.filter((value) =>
    !normalizedAnswer.includes(value.replace(/\s+/g, " ")),
  );
  const warnings: string[] = [];

  if (evidenceStatus !== "matched") warnings.push("لم تتوفر أدلة مسترجعة كافية؛ لا يمكن قياس تغطية المرجع.");
  if (missingClauses.length) warnings.push("توجد أرقام بنود في الأدلة لم تظهر في الإجابة؛ راجع اكتمال التغطية.");
  if (criticalValuesMissing.length) warnings.push("توجد حدود رقمية أو وحدات في الأدلة لم تُكتشف في الإجابة؛ يلزم تدقيقها يدوياً.");
  if (!citations.length) warnings.push("لا توجد استشهادات قابلة للفحص في هذا الرد.");

  return {
    version: "1.0",
    evaluated: evidenceStatus === "matched" && citations.length > 0,
    evidenceChunks: citations.length,
    citedPages: unique(citations.flatMap((item) => item.page_start === null ? [] : [String(item.page_start)]))
      .map(Number).sort((a, b) => a - b),
    evidenceClauses,
    coveredClauses,
    missingClauses,
    clauseCoveragePercent: evidenceClauses.length
      ? Math.round((coveredClauses.length / evidenceClauses.length) * 100)
      : null,
    criticalValuesFound,
    criticalValuesMissing,
    evidenceStatus,
    warnings,
    limitations: "هذا فحص آلي شكلي للتغطية والأرقام الظاهرة، وليس حكماً على صحة المعنى أو ملاءمة الإجراء أو اكتمال الاسترجاع. يجب مراجعة المصدر الأصلي بشرياً قبل اعتماد أي قرار HSE.",
  };
}
