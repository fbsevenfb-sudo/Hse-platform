import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildHSESystemPrompt, HSE_MODULES, type HSEModule } from "@/lib/ai/hse-core";

export const runtime = "nodejs";


type ChatMessage = { role: "user" | "assistant"; content: string };
type AttachedImage = { dataUrl: string; name?: string };

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return NextResponse.json({ error: "يلزم تسجيل الدخول لاستخدام المساعد." }, { status: 401 });

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) return NextResponse.json({ error: "إعداد الاتصال بقاعدة البيانات غير مكتمل." }, { status: 503 });

  const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: "Bearer " + token } } });
  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) return NextResponse.json({ error: "جلسة الدخول غير صالحة. سجّل الدخول مجدداً." }, { status: 401 });

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.HSE_AI_MODEL || "gemini-3.8-flash";
  if (!apiKey) {
    return NextResponse.json({ error: "المساعد جاهز برمجياً، لكنه ينتظر مفتاح Gemini المجاني من Google AI Studio. لم يتم ربط أي خدمة مدفوعة." }, { status: 503 });
  }

  let body: { messages?: ChatMessage[]; image?: AttachedImage | null; module?: HSEModule };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "صيغة الطلب غير صحيحة." }, { status: 400 }); }
  if (!Array.isArray(body.messages) || body.messages.length === 0 || body.messages.length > 12) {
    return NextResponse.json({ error: "أرسل من رسالة واحدة إلى 12 رسالة." }, { status: 400 });
  }
  const messages = body.messages.filter((item) =>
    item && (item.role === "user" || item.role === "assistant") &&
    typeof item.content === "string" && item.content.trim().length > 0 && item.content.length <= 4000
  );
  if (messages.length !== body.messages.length) return NextResponse.json({ error: "توجد رسالة غير صالحة أو أطول من الحد المسموح." }, { status: 400 });
  if (messages[messages.length - 1].role !== "user") return NextResponse.json({ error: "آخر رسالة يجب أن تكون من المستخدم." }, { status: 400 });

  let imagePart: { inlineData: { mimeType: string; data: string } } | null = null;
  if (body.image) {
    const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec((typeof body.image.dataUrl === "string" ? body.image.dataUrl : ""));
    if (!match || match[2].length > 4_200_000) {
      return NextResponse.json({ error: "الصورة غير صالحة أو أكبر من الحد المسموح (3 MB). استخدم JPG أو PNG أو WebP." }, { status: 400 });
    }
    imagePart = { inlineData: { mimeType: match[1], data: match[2] } };
  }

  const latestQuestion = messages[messages.length - 1].content;
  let knowledgeEvidence = "";
  let citations: Array<{
    source_id: string; title: string; reference_code: string | null; edition: string | null;
    page_start: number | null; page_end: number | null; section_title: string | null;
    clause_number: string | null; location_label: string | null; excerpt: string;
  }> = [];
  let knowledgeState: "matched" | "not_found" | "empty" | "unavailable" = "unavailable";
  try {
    const { data: availableSources, error: sourceListError } = await supabase
      .from("knowledge_sources").select("id").eq("processing_status", "indexed").limit(1);
    if (!sourceListError && availableSources && availableSources.length > 0) {
      const { data: matches, error: searchError } = await supabase.rpc("search_hse_knowledge", {
        query_text: latestQuestion,
        result_limit: 7,
      });
      if (!searchError && Array.isArray(matches)) {
        citations = matches.map((item: Record<string, unknown>) => ({
          source_id: String(item.source_id),
          title: String(item.source_title || "مرجع غير مسمى"),
          reference_code: typeof item.reference_code === "string" ? item.reference_code : null,
          edition: typeof item.edition === "string" ? item.edition : null,
          page_start: typeof item.page_start === "number" ? item.page_start : null,
          page_end: typeof item.page_end === "number" ? item.page_end : null,
          section_title: typeof item.section_title === "string" ? item.section_title : null,
          clause_number: typeof item.clause_number === "string" ? item.clause_number : null,
          location_label: typeof item.location_label === "string" ? item.location_label : null,
          excerpt: String(item.chunk_content || "").slice(0, 1800),
        }));
        knowledgeState = citations.length ? "matched" : "not_found";
        if (citations.length) {
          knowledgeEvidence = citations.map((item, index) =>
            "[دليل " + (index + 1) + "] المرجع: " + item.title +
            (item.reference_code ? " | الرمز: " + item.reference_code : "") +
            (item.edition ? " | الإصدار: " + item.edition : "") +
            (item.page_start ? " | الصفحة: " + item.page_start + (item.page_end && item.page_end !== item.page_start ? "-" + item.page_end : "") : "") +
            (item.clause_number ? " | البند: " + item.clause_number : "") +
            (item.section_title ? " | القسم: " + item.section_title : "") +
            "\\nالمقتطف:\\n" + item.excerpt
          ).join("\\n\\n");
        }
      }
    } else if (!sourceListError) {
      knowledgeState = "empty";
    }
  } catch {
    knowledgeState = "unavailable";
  }

  const knowledgeInstruction = knowledgeState === "matched"
    ? "تم تنفيذ بحث فعلي في مكتبة المعرفة. استخدم الأدلة التالية فقط لدعم أي ادعاء تنسبه إلى المراجع. لا تعمم ما لم يذكره المقتطف. إذا لم يكف الدليل، قل ذلك. لا تذكر رقم صفحة أو بند غير موجود في بيانات الدليل.\n\n" + knowledgeEvidence
    : knowledgeState === "not_found"
      ? "تم تنفيذ بحث فعلي في المراجع المفهرسة ولم تظهر مقاطع ذات صلة كافية. صرّح بوضوح أنك لم تجد المعلومة في المراجع المفهرسة. يمكنك تقديم شرح عام منفصل فقط إذا وصفته صراحة بأنه معرفة عامة غير مستندة إلى ملفات المستخدم، ولا تختلق أي استشهاد."
      : knowledgeState === "empty"
        ? "مكتبة المعرفة لا تحتوي حالياً على مراجع مفهرسة. لا تدّعِ البحث داخل ملفات. وضّح أن الإجابة التالية معرفة عامة وليست مستندة إلى مرجع مرفوع."
        : "تعذر التحقق من حالة مكتبة المعرفة في هذا الطلب. لا تدّعِ أنك بحثت في الملفات ولا تنشئ استشهادات. وضّح أن التحقق من المراجع لم يكتمل.";

  const contents = messages.map((message, index) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [
      { text: message.content },
      ...(index === messages.length - 1 && imagePart ? [imagePart] : []),
    ],
  }));

  try {
    // Retry temporary Gemini capacity failures with a second free-tier model.
    const modelCandidates = [...new Set([model, "gemini-3.5-flash-lite", "gemini-3.5-flash"])];
    let upstream: Response | null = null;
    let payload: any = null;
    for (const candidateModel of modelCandidates) {
      upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(candidateModel) + ":generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: buildHSESystemPrompt(body.module && (HSE_MODULES as readonly string[]).includes(body.module) ? body.module : "general") + "\\n\\nتعليمات حالة مكتبة المعرفة:\\n" + knowledgeInstruction }] },
          contents,
          generationConfig: { temperature: 0.2, maxOutputTokens: 1200 },
        }),
        signal: AbortSignal.timeout(45000),
      });
      payload = await upstream.json();
      if (upstream.ok || upstream.status !== 503) break;
      console.warn("Gemini model temporarily unavailable; trying fallback", { model: candidateModel, httpStatus: upstream.status });
      if (candidateModel !== modelCandidates[modelCandidates.length - 1]) await new Promise((resolve) => setTimeout(resolve, 900));
    }
    if (!upstream) return NextResponse.json({ error: "تعذر الاتصال بخدمة الذكاء الاصطناعي." }, { status: 502 });
    if (!upstream.ok) {
      if (upstream.status === 429 || payload.error?.status === "RESOURCE_EXHAUSTED") {
        return NextResponse.json({ error: "وصلنا إلى حد الاستخدام المجاني الحالي من Google. انتظر حتى تتجدد الحصة ثم حاول مجدداً؛ لن نحولك تلقائياً إلى خطة مدفوعة." }, { status: 429 });
      }
      const providerMessage = typeof payload.error?.message === "string" ? payload.error.message.slice(0, 500) : "Unknown Gemini API error";
      const providerStatus = typeof payload.error?.status === "string" ? payload.error.status : "UNKNOWN";
      console.error("Gemini API request failed", { httpStatus: upstream.status, providerStatus, providerMessage });
      return NextResponse.json({
        error: "رفضت خدمة Gemini الطلب.",
        details: providerMessage,
        providerStatus,
        httpStatus: upstream.status,
      }, { status: 502 });
    }
    const answer = payload.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("").trim();
    if (typeof answer !== "string" || !answer) return NextResponse.json({ error: "لم يرجع النموذج إجابة نصية." }, { status: 502 });
    return NextResponse.json({ message: answer, citations, knowledge: { status: knowledgeState, matched_chunks: citations.length } });
  } catch {
    return NextResponse.json({ error: "تعذر الوصول إلى خدمة الذكاء الاصطناعي حالياً. حاول مرة أخرى." }, { status: 502 });
  }
}
