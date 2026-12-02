import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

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
    const fileName = String(body.file_name || "document.pdf");
    const fileSize = Number(body.file_size);
    if (!fileName.toLowerCase().endsWith(".pdf") || !Number.isFinite(fileSize) || fileSize <= 0 || fileSize > 100 * 1024 * 1024) {
      return NextResponse.json({ error: "ملف PDF غير صالح أو يتجاوز الحد الأقصى البالغ 100 MB." }, { status: 400 });
    }

    const sourceUrl = String(body.source_url || "").trim().slice(0, 1000) || null;\n    const jurisdiction = String(body.jurisdiction || "غير محدد").trim().slice(0, 180) || "غير محدد";\n    const scopeNote = String(body.scope_note || "").trim().slice(0, 2000) || null;\n    if (sourceUrl && !/^https:\/\//i.test(sourceUrl)) return NextResponse.json({ error: "رابط المصدر يجب أن يبدأ بـ https://" }, { status: 400 });\n\n    const sourceId = crypto.randomUUID();
    const storagePath = auth.user.id + "/" + sourceId + "/document.pdf";
    const { data: signed, error: signedError } = await supabase.storage.from("hse-knowledge").createSignedUploadUrl(storagePath);
    if (signedError || !signed) throw new Error(signedError?.message || "تعذر إنشاء رابط الرفع الآمن.");

    const { error: sourceError } = await supabase.from("knowledge_sources").insert({
      id: sourceId,
      owner_id: auth.user.id,
      organization_id: null,
      title: String(body.title || fileName).trim().slice(0, 250),
      publisher: String(body.publisher || "").trim().slice(0, 180) || null,
      reference_code: String(body.reference_code || "").trim().slice(0, 100) || null,
      edition: String(body.edition || "").trim().slice(0, 100) || null,
      source_type: "document",
      source_url: sourceUrl,\n      jurisdiction,\n      scope_note: scopeNote,
      verification_status: "needs_verification",
      storage_path: storagePath,
      mime_type: "application/pdf",
      file_size_bytes: fileSize,
      processing_status: "processing",
      page_metadata: { upload_method: "signed_direct", progress_pages: 0 },
    });
    if (sourceError) throw new Error(sourceError.message);

    return NextResponse.json({
      source_id: sourceId,
      storage_path: storagePath,
      upload_token: signed.token,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "تعذر تجهيز الرفع." }, { status: 500 });
  }
}
