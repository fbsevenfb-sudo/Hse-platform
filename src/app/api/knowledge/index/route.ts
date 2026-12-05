import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { extractReferenceMetadata } from "@/lib/knowledge-metadata";

export const runtime = "nodejs";
export const maxDuration = 30;

type PageUnit = { page: number; text: string; ocr?: boolean };

function splitPage(unit: PageUnit, sourceId: string, ownerId: string) {
  const text = unit.text.replace(/\u0000/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const rows = [];
  const maxChars = 1500;
  const overlap = 180;
  let start = 0;
  let localIndex = 0;
  while (start < text.length) {
    let end = Math.min(start + maxChars, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf(" ", end);
      if (boundary > start + 900) end = boundary;
    }
    const content = text.slice(start, end).trim();
    if (content.length >= 35) {
      rows.push({
        source_id: sourceId,
        owner_id: ownerId,
        organization_id: null,
        chunk_index: unit.page * 1000 + localIndex++,
        content,
        page_start: unit.page,
        page_end: unit.page,
        section_title: null,
        clause_number: /(?:^|\n)\s*(\d+(?:\.\d+){1,5})\s*(?=[A-Za-z\u0600-\u06FF])/m.exec(content)?.[1] ?? null,
        location_label: "صفحة " + unit.page,
        metadata: { extraction: unit.ocr ? "browser_ocr_tesseract" : "browser_pdf_text" },
      });
    }
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return rows;
}

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return NextResponse.json({ error: "يلزم تسجيل الدخول." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.json({ error: "إعداد Supabase غير مكتمل." }, { status: 503 });

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: "Bearer " + token } },
  });
  const { data: auth, error: authError } = await supabase.auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: "جلسة الدخول غير صالحة." }, { status: 401 });

  try {
    const body = await request.json();
    const sourceId = String(body.source_id || "");
    const totalPages = Number(body.total_pages);
    const pageStart = Number(body.page_start || 0);
    const pageEnd = Number(body.page_end || 0);
    const complete = body.complete === true;

    const { data: source, error: sourceError } = await supabase.from("knowledge_sources")
      .select("id,owner_id,title,publisher,reference_code,edition,source_url,jurisdiction,scope_note,processing_status,page_metadata,storage_path")
      .eq("id", sourceId).eq("owner_id", auth.user.id).maybeSingle();
    if (sourceError || !source) return NextResponse.json({ error: "المرجع غير موجود أو لا تملك صلاحية الوصول إليه." }, { status: 404 });
    if (source.processing_status === "indexed") return NextResponse.json({ success: true, already_indexed: true });

    let inserted = 0;
    if (Array.isArray(body.units) && body.units.length) {
      if (body.units.length > 15 || !Number.isInteger(pageStart) || !Number.isInteger(pageEnd) || pageStart < 1 || pageEnd < pageStart) {
        return NextResponse.json({ error: "دفعة الصفحات غير صالحة." }, { status: 400 });
      }
      const units = body.units as PageUnit[];
      if (units.some((unit) => !Number.isInteger(unit.page) || unit.page < pageStart || unit.page > pageEnd || typeof unit.text !== "string" || unit.text.length > 200000)) {
        return NextResponse.json({ error: "محتوى الصفحات غير صالح." }, { status: 400 });
      }

      const { error: clearError } = await supabase.from("knowledge_chunks").delete()
        .eq("source_id", sourceId)
        .gte("chunk_index", pageStart * 1000)
        .lt("chunk_index", (pageEnd + 1) * 1000);
      if (clearError) throw new Error(clearError.message);

      const rows = units.flatMap((unit) => splitPage(unit, sourceId, auth.user.id));
      for (let offset = 0; offset < rows.length; offset += 100) {
        const { error } = await supabase.from("knowledge_chunks").insert(rows.slice(offset, offset + 100));
        if (error) throw new Error(error.message);
      }
      inserted = rows.length;

      const oldMeta = (source.page_metadata || {}) as Record<string, unknown>;
      const priorPages = Number(oldMeta.progress_pages || 0);
      const processedPages = Math.min(totalPages, Math.max(priorPages, pageEnd));
      const update: Record<string, unknown> = {
        page_metadata: { ...oldMeta, page_count: totalPages, progress_pages: processedPages, indexed_chunks: Number(oldMeta.indexed_chunks || 0) + inserted, ocr_pages: Number(oldMeta.ocr_pages || 0) + units.filter((unit) => unit.ocr).length, extraction_type: Number(oldMeta.ocr_pages || 0) + units.filter((unit) => unit.ocr).length > 0 ? "pdf_with_ocr" : "pdf" },
      };
      if (pageStart === 1) {
        const firstPages = units.slice(0, 3).map((unit) => unit.text).join("\n");
        const extracted = extractReferenceMetadata(firstPages, String(source.storage_path || source.title || "HSE reference"));
        const autoMetadata = { ...extracted, extracted_at: new Date().toISOString() };
        update.page_metadata = { ...(update.page_metadata as Record<string, unknown>), auto_metadata: autoMetadata };
        if (!source.publisher && extracted.publisher) update.publisher = extracted.publisher;
        if (!source.reference_code && extracted.reference_code) update.reference_code = extracted.reference_code;
        if (!source.edition && extracted.edition) update.edition = extracted.edition;
        if (!source.source_url && extracted.source_url) update.source_url = extracted.source_url;
        if (extracted.jurisdiction && (!source.jurisdiction || source.jurisdiction === "غير محدد" || source.jurisdiction === "المملكة العربية السعودية")) update.jurisdiction = extracted.jurisdiction;
        if (extracted.title && extracted.confidence !== "low") update.title = extracted.title;
      }
      const { error: progressError } = await supabase.from("knowledge_sources").update(update)
        .eq("id", sourceId).eq("owner_id", auth.user.id);
      if (progressError) throw new Error(progressError.message);
    }

    if (complete) {
      const { data: finalSource, error: finalReadError } = await supabase.from("knowledge_sources")
        .select("page_metadata").eq("id", sourceId).eq("owner_id", auth.user.id).single();
      if (finalReadError) throw new Error(finalReadError.message);
      const meta = (finalSource.page_metadata || {}) as Record<string, unknown>;
      const count = Number(meta.indexed_chunks || 0);
      const status = count > 0 ? "indexed" : "failed";
      const { error } = await supabase.from("knowledge_sources").update({
        processing_status: status,
        processed_at: new Date().toISOString(),
        processing_error: count > 0 ? null : "لم يتم العثور على نص قابل للاستخراج. قد يكون PDF مصوراً ويحتاج OCR.",
        page_metadata: { ...meta, progress_pages: totalPages, page_count: totalPages, indexed_chunks: count, extraction_type: "pdf" },
      }).eq("id", sourceId).eq("owner_id", auth.user.id);
      if (error) throw new Error(error.message);
      return NextResponse.json({ success: count > 0, indexed_chunks: count, page_count: totalPages, processing_status: status });
    }

    return NextResponse.json({ success: true, inserted_chunks: inserted });
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 400) : "تعذرت فهرسة الدفعة.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
