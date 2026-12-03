import { NextRequest, NextResponse } from "next/server";
import { DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import mammoth from "mammoth";
import { extractReferenceMetadata } from "@/lib/knowledge-metadata";

export const runtime = "nodejs";
export const maxDuration = 60;

type ExtractedUnit = { text: string; page?: number; section?: string; clause?: string; location?: string; metadata?: Record<string, unknown> };
type ChunkInsert = {
  source_id: string; owner_id: string; organization_id: null; chunk_index: number;
  content: string; page_start: number | null; page_end: number | null;
  section_title: string | null; clause_number: string | null; location_label: string | null;
  metadata: Record<string, unknown>;
};

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const ALLOWED = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
]);

function cleanText(value: string) {
  return value.replace(/\u0000/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function splitUnits(units: ExtractedUnit[], sourceId: string, ownerId: string): ChunkInsert[] {
  const result: ChunkInsert[] = [];
  const maxChars = 1500;
  const overlap = 180;
  for (const unit of units) {
    const text = cleanText(unit.text);
    if (!text) continue;
    let start = 0;
    while (start < text.length) {
      let end = Math.min(start + maxChars, text.length);
      if (end < text.length) {
        const boundary = text.lastIndexOf(" ", end);
        if (boundary > start + 900) end = boundary;
      }
      const content = text.slice(start, end).trim();
      if (content.length >= 35) {
        result.push({
          source_id: sourceId,
          owner_id: ownerId,
          organization_id: null,
          chunk_index: result.length,
          content,
          page_start: unit.page ?? null,
          page_end: unit.page ?? null,
          section_title: unit.section ?? null,
          clause_number: unit.clause ?? (/(?:^|\n)\s*(\d+(?:\.\d+){1,5})\s*(?=[A-Za-z\u0600-\u06FF])/m.exec(content)?.[1] ?? null),
          location_label: unit.location ?? (unit.page ? "صفحة " + unit.page : null),
          metadata: { ...(unit.metadata ?? {}), extraction: "text" },
        });
      }
      if (end >= text.length) break;
      start = Math.max(end - overlap, start + 1);
    }
  }
  return result;
}

async function extractPdf(buffer: ArrayBuffer): Promise<ExtractedUnit[]> {
  // PDF.js v5 evaluates DOMMatrix at module load; provide Node-compatible canvas globals first.
  const globals = globalThis as any;
  globals.DOMMatrix ??= DOMMatrix;
  globals.ImageData ??= ImageData;
  globals.Path2D ??= Path2D;
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const document = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true }).promise;
  const units: ExtractedUnit[] = [];
  for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber++) {
    const page = await document.getPage(pageNumber);
    const content = await page.getTextContent();
    const lines: Array<{ y: number; parts: string[] }> = [];
    for (const raw of content.items as Array<{ str?: string; transform?: number[] }>) {
      const str = raw.str?.trim();
      if (!str) continue;
      const y = Math.round(raw.transform?.[5] ?? 0);
      let line = lines.find((item) => Math.abs(item.y - y) <= 2);
      if (!line) { line = { y, parts: [] }; lines.push(line); }
      line.parts.push(str);
    }
    const text = lines.sort((a,b) => b.y-a.y).map((line) => line.parts.join(" ")).join("\n");
    units.push({ text, page: pageNumber, location: "صفحة " + pageNumber });
  }
  await document.destroy();
  return units;
}

function htmlToUnits(html: string): ExtractedUnit[] {
  const blocks = html
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, "\n\n@@HEADING@@$2\n")
    .replace(/<tr[^>]*>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|table|h[1-6])>/gi, "\n")
    .replace(/<\/(?:td|th)>/gi, " | ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .split(/\n+/);
  const units: ExtractedUnit[] = [];
  let section = "محتوى المستند";
  let buffer: string[] = [];
  const flush = () => {
    const text = buffer.join("\n").trim();
    if (text) units.push({ text, section });
    buffer = [];
  };
  for (const line of blocks) {
    const value = line.trim();
    if (!value) continue;
    if (value.startsWith("@@HEADING@@")) {
      flush();
      section = value.replace("@@HEADING@@", "").trim();
    } else buffer.push(value);
  }
  flush();
  return units;
}

async function extractDocx(buffer: ArrayBuffer): Promise<ExtractedUnit[]> {
  const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
  return htmlToUnits(result.value);
}

function extractWorkbook(buffer: ArrayBuffer): ExtractedUnit[] {
  const workbook = XLSX.read(buffer, { type: "array", cellDates: true });
  const units: ExtractedUnit[] = [];
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "" });
    for (let offset = 0; offset < rows.length; offset += 30) {
      const batch = rows.slice(offset, offset + 30);
      const lines = batch.map((row, rowIndex) => {
        const values = (row as unknown[]).map((cell, colIndex) => {
          const label = XLSX.utils.encode_col(colIndex);
          return label + ": " + String(cell ?? "");
        }).filter((cell) => !cell.endsWith(": "));
        return "صف " + (offset + rowIndex + 1) + " | " + values.join(" | ");
      }).filter((line) => !line.endsWith("| "));
      if (lines.length) units.push({
        text: lines.join("\n"),
        section: "ورقة العمل: " + sheetName,
        location: "ورقة " + sheetName + "، الصفوف " + (offset + 1) + "–" + Math.min(offset + 30, rows.length),
        metadata: { sheet: sheetName, row_start: offset + 1, row_end: Math.min(offset + 30, rows.length) },
      });
    }
  }
  return units;
}

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return NextResponse.json({ error: "يلزم تسجيل الدخول لرفع المراجع." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.json({ error: "إعداد Supabase غير مكتمل." }, { status: 503 });

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: "Bearer " + token } },
  });
  const { data: auth, error: authError } = await supabase.auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: "جلسة الدخول غير صالحة." }, { status: 401 });

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "اختر ملفاً أولاً." }, { status: 400 });
  if (file.size === 0 || file.size > MAX_FILE_BYTES) return NextResponse.json({ error: "حجم الملف يجب أن يكون أقل من 25 MB." }, { status: 400 });

  const extension = file.name.toLowerCase().split(".").pop() || "";
  const supported = (extension === "pdf" && file.type === "application/pdf") ||
    (extension === "docx" && file.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") ||
    ((extension === "xlsx" || extension === "xls") && (file.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" || file.type === "application/vnd.ms-excel"));
  if (!supported || !ALLOWED.has(file.type)) {
    return NextResponse.json({ error: "الصيغ المدعومة حالياً: PDF وDOCX وXLSX وXLS. ملفات Word القديمة DOC وملفات PDF المصورة تحتاج معالجة OCR أو تحويل." }, { status: 400 });
  }

  const buffer = await file.arrayBuffer();
  const title = String(form.get("title") || file.name).trim().slice(0, 250);
  const publisher = String(form.get("publisher") || "").trim().slice(0, 180) || null;
  const referenceCode = String(form.get("reference_code") || "").trim().slice(0, 100) || null;
  const edition = String(form.get("edition") || "").trim().slice(0, 100) || null;
  const sourceUrl = String(form.get("source_url") || "").trim().slice(0, 1000) || null;
  const jurisdiction = String(form.get("jurisdiction") || "غير محدد").trim().slice(0, 180) || "غير محدد";
  const scopeNote = String(form.get("scope_note") || "").trim().slice(0, 2000) || null;
  if (sourceUrl && !/^https:\/\//i.test(sourceUrl)) return NextResponse.json({ error: "رابط المصدر يجب أن يبدأ بـ https://" }, { status: 400 });
  const sourceId = crypto.randomUUID();
  const safeFileName = "document." + extension;
  const storagePath = auth.user.id + "/" + sourceId + "/" + safeFileName;

  const { error: uploadError } = await supabase.storage.from("hse-knowledge").upload(storagePath, buffer, {
    contentType: file.type, upsert: false,
  });
  if (uploadError) return NextResponse.json({ error: "تعذر حفظ الملف: " + uploadError.message }, { status: 400 });

  const { error: sourceError } = await supabase.from("knowledge_sources").insert({
    id: sourceId, owner_id: auth.user.id, organization_id: null, title, publisher,
    reference_code: referenceCode, edition, source_type: "document",
    source_url: sourceUrl, jurisdiction, scope_note: scopeNote, verification_status: "needs_verification",
    storage_path: storagePath, mime_type: file.type, file_size_bytes: file.size,
    processing_status: "processing",
  });
  if (sourceError) {
    await supabase.storage.from("hse-knowledge").remove([storagePath]);
    return NextResponse.json({ error: "تعذر تسجيل المرجع: " + sourceError.message }, { status: 400 });
  }

  try {
    let units: ExtractedUnit[];
    if (extension === "pdf") units = await extractPdf(buffer);
    else if (extension === "docx") units = await extractDocx(buffer);
    else units = extractWorkbook(buffer);

    const chunks = splitUnits(units, sourceId, auth.user.id);
    if (chunks.length === 0) {
      await supabase.from("knowledge_sources").update({
        processing_status: "failed",
        processing_error: "لم يتم العثور على نص قابل للاستخراج. قد يكون الملف مصوراً أو فارغاً.",
      }).eq("id", sourceId);
      return NextResponse.json({
        error: "تم حفظ الملف، لكن لم يُستخرج منه نص. قد يكون PDF مصوراً ويحتاج OCR، أو أن المستند فارغ.",
        source_id: sourceId,
      }, { status: 422 });
    }

    for (let offset = 0; offset < chunks.length; offset += 100) {
      const { error } = await supabase.from("knowledge_chunks").insert(chunks.slice(offset, offset + 100));
      if (error) throw new Error(error.message);
    }

    const pageNumbers = units.map((unit) => unit.page).filter((page): page is number => typeof page === "number");
    const extracted = extractReferenceMetadata(units.slice(0, 5).map((unit) => unit.text).join("\n"), file.name);
    const autoMetadata = { ...extracted, extracted_at: new Date().toISOString() };
    const { error: finishError } = await supabase.from("knowledge_sources").update({
      title: extracted.title || title,
      publisher: publisher || extracted.publisher,
      reference_code: referenceCode || extracted.reference_code,
      edition: edition || extracted.edition,
      source_url: sourceUrl || extracted.source_url,
      jurisdiction: extracted.jurisdiction || jurisdiction,
      processing_status: "indexed",
      processed_at: new Date().toISOString(),
      processing_error: null,
      page_metadata: {
        extracted_units: units.length,
        indexed_chunks: chunks.length,
        page_count: pageNumbers.length ? Math.max(...pageNumbers) : null,
        extraction_type: extension,
        auto_metadata: autoMetadata,
      },
    }).eq("id", sourceId);
    if (finishError) throw new Error(finishError.message);

    return NextResponse.json({
      success: true,
      source: { id: sourceId, title, file_name: file.name, processing_status: "indexed" },
      extracted_units: units.length,
      indexed_chunks: chunks.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 400) : "تعذر استخراج المستند.";
    await supabase.from("knowledge_chunks").delete().eq("source_id", sourceId);
    await supabase.from("knowledge_sources").update({ processing_status: "failed", processing_error: message }).eq("id", sourceId);
    return NextResponse.json({ error: "حُفظ الملف لكن تعذرت فهرسته: " + message, source_id: sourceId }, { status: 500 });
  }
}
