import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { extractReferenceMetadata } from "@/lib/knowledge-metadata";

export const runtime = "nodejs";
export const maxDuration = 30;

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
    const { data: sources, error } = await supabase.from("knowledge_sources")
      .select("id,title,publisher,reference_code,edition,source_url,jurisdiction,scope_note,page_metadata,storage_path")
      .eq("owner_id", auth.user.id)
      .eq("processing_status", "indexed")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw new Error(error.message);

    let updated = 0;
    let skipped = 0;
    for (const source of sources || []) {
      const { data: chunks, error: chunkError } = await supabase.from("knowledge_chunks")
        .select("content")
        .eq("source_id", source.id)
        .order("chunk_index", { ascending: true })
        .limit(12);
      if (chunkError) throw new Error(chunkError.message);
      const text = (chunks || []).map((row) => row.content || "").join("\n");
      if (!text.trim()) { skipped++; continue; }

      const extracted = extractReferenceMetadata(text, String(source.storage_path || source.title || "HSE reference"));
      const autoMetadata = { ...extracted, extracted_at: new Date().toISOString() };
      const oldMeta = (source.page_metadata || {}) as Record<string, unknown>;
      const update: Record<string, unknown> = {
        page_metadata: { ...oldMeta, auto_metadata: autoMetadata },
      };
      if (!source.publisher && extracted.publisher) update.publisher = extracted.publisher;
      if (!source.reference_code && extracted.reference_code) update.reference_code = extracted.reference_code;
      if (!source.edition && extracted.edition) update.edition = extracted.edition;
      if (!source.source_url && extracted.source_url) update.source_url = extracted.source_url;
      if (extracted.jurisdiction && (!source.jurisdiction || source.jurisdiction === "غير محدد" || source.jurisdiction === "المملكة العربية السعودية")) update.jurisdiction = extracted.jurisdiction;
      if (extracted.title && extracted.confidence !== "low" && (!source.title || source.title.toLowerCase().includes("pdf") || source.title.length < 8)) update.title = extracted.title;

      const { error: updateError } = await supabase.from("knowledge_sources").update(update)
        .eq("id", source.id).eq("owner_id", auth.user.id);
      if (updateError) throw new Error(updateError.message);
      updated++;
    }
    return NextResponse.json({ success: true, scanned: (sources || []).length, updated, skipped });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر استخراج بيانات المراجع." }, { status: 500 });
  }
}
