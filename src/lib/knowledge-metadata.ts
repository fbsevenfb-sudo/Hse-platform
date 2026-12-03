export type AutoReferenceMetadata = {
  title?: string;
  publisher?: string;
  reference_code?: string;
  edition?: string;
  source_url?: string;
  jurisdiction?: string;
  reference_type: "تشريع" | "معيار" | "دليل إرشادي" | "منهج تدريبي" | "غير محدد";
  verification_status: "needs_verification";
  confidence: "high" | "medium" | "low";
  extracted_from: "document_text";
};

export function extractReferenceMetadata(text: string, filename: string): AutoReferenceMetadata {
  const sample = text.slice(0, 24000);
  const normalized = sample.replace(/\\s+/g, " ");
  const lower = normalized.toLowerCase();
  const result: AutoReferenceMetadata = {
    reference_type: "غير محدد",
    verification_status: "needs_verification",
    confidence: "low",
    extracted_from: "document_text",
  };

  const publishers: Array<[RegExp, string, string]> = [
    [/\boccupational safety and health administration\b|\bOSHA\b/i, "OSHA", "الولايات المتحدة"],
    [/\bnational institute for occupational safety and health\b|\bNIOSH\b/i, "NIOSH / CDC", "الولايات المتحدة"],
    [/\bhealth and safety executive\b|\bUK HSE\b/i, "UK HSE", "المملكة المتحدة"],
    [/\binternational labour organization\b|\binternational labour organisation\b|\bILO\b/i, "منظمة العمل الدولية (ILO)", "دولي"],
    [/\benvironmental protection agency\b|\b\bEPA\b/i, "US EPA", "الولايات المتحدة"],
    [/\bnational center for environmental compliance\b|\bNCEC\b/i, "المركز الوطني للرقابة على الالتزام البيئي", "المملكة العربية السعودية"],
    [/\bministry of human resources and social development\b|\bHRSD\b|وزارة الموارد البشرية والتنمية الاجتماعية/i, "وزارة الموارد البشرية والتنمية الاجتماعية", "المملكة العربية السعودية"],
    [/\bsaudi civil defense\b|\bcivil defense\b|الدفاع المدني/i, "الدفاع المدني السعودي", "المملكة العربية السعودية"],
    [/\bsaudi aramco\b/i, "Saudi Aramco", "المملكة العربية السعودية"],
    [/\binternational organization for standardization\b|\bISO\s*\d{4,5}/i, "ISO", "دولي"],
    [/\bnational fire protection association\b|\bNFPA\b/i, "NFPA", "الولايات المتحدة"],
    [/\bamerican petroleum institute\b|\bAPI\s*(?:RP|STD|MPMS)?\s*\d/i, "API", "الولايات المتحدة"],
    [/\bamerican society of mechanical engineers\b|\bASME\b/i, "ASME", "الولايات المتحدة"],
  ];
  for (const [pattern, publisher, jurisdiction] of publishers) {
    if (pattern.test(normalized)) {
      result.publisher = publisher;
      result.jurisdiction = jurisdiction;
      result.confidence = "medium";
      break;
    }
  }

  const codePatterns = [
    /\b(OSHA\s*[- ]?\d{3,5})\b/i,
    /\b(HSG\s*\d{1,4}|INDG\s*\d{1,4}|L\s*\d{1,4})\b/i,
    /\b(ISO\s*\d{4,5}(?:[-:]\d{4})?)\b/i,
    /\b(NFPA\s*\d{1,3})\b/i,
    /\b(API\s*(?:RP|STD)?\s*\d{1,4})\b/i,
    /\b(ILO-OSH\s*\d{4})\b/i,
    /\b(NIOSH\s*(?:Publication\s*)?(?:No\.?\s*)?\d{4}-\d{2,3})\b/i,
  ];
  for (const pattern of codePatterns) {
    const match = normalized.match(pattern);
    if (match) { result.reference_code = match[1].replace(/\\s+/g, " ").trim(); break; }
  }

  const yearMatch = normalized.match(/\b(19[89]\d|20[0-3]\d)\b/);
  if (yearMatch) result.edition = yearMatch[1];

  const urlMatch = normalized.match(/https?:\/\/[^\s<>\])}]+/i);
  if (urlMatch) result.source_url = urlMatch[0].replace(/[.,;]+$/, "");

  if (/\b(standard|international standard|requirements)\b|معيار|مواصفة قياسية/i.test(lower)) result.reference_type = "معيار";
  else if (/\b(regulation|regulations|law|executive regulation|legislation)\b|لائحة تنفيذية|نظام|قرار وزاري/i.test(lower)) result.reference_type = "تشريع";
  else if (/\b(syllabus|qualification|course|training curriculum|learning outcomes)\b|منهج تدريبي|مخرجات التعلم/i.test(lower)) result.reference_type = "منهج تدريبي";
  else if (/\b(guidance|guide|guideline|recommended practices|handbook|code of practice)\b|دليل إرشادي|إرشادات/i.test(lower)) result.reference_type = "دليل إرشادي";

  const cleanName = filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const firstLines = sample.split(/[\\r\\n]+/).map((line) => line.trim()).filter((line) => line.length > 8 && line.length < 180);
  const candidate = firstLines.find((line) => !/^(page|copyright|www\\.|http)/i.test(line) && !/^\d+$/.test(line));
  if (candidate && candidate.length > 12) {
    result.title = candidate.replace(/\\s{2,}/g, " ").slice(0, 250);
    result.confidence = "medium";
  } else if (cleanName) {
    result.title = cleanName.slice(0, 250);
  }
  if (result.publisher && result.reference_code && result.edition) result.confidence = "high";
  return result;
}
