import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { buildHSESystemPrompt, HSE_MODULES, type HSEModule } from "@/lib/ai/hse-core";
import { evaluateHSEAnswerQuality } from "@/lib/ai/quality-evaluation";
import { buildRegulatoryContext, type HSERegulatoryProfile } from "@/lib/ai/regulatory-context";

export const runtime = "nodejs";
export const maxDuration = 60;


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
  const model = process.env.HSE_AI_MODEL || "gemini-3.5-flash-lite";
  if (!apiKey) {
    return NextResponse.json({ error: "المساعد جاهز برمجياً، لكنه ينتظر مفتاح Gemini المجاني من Google AI Studio. لم يتم ربط أي خدمة مدفوعة." }, { status: 503 });
  }

  let body: { messages?: ChatMessage[]; image?: AttachedImage | null; module?: HSEModule; regulatoryProfile?: HSERegulatoryProfile };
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
      // Search both the user's natural-language question and a compact,
      // clause-oriented query. Long prompts often make table-of-contents
      // chunks outrank the actual requirements unless clauses are targeted.
      const sectionCode = latestQuestion.match(/\bCSM\s*I[- ]?(\d+)\b/i)?.[1];
      const clauseCodes = [...new Set(latestQuestion.match(/\b\d+\.\d+(?:\.\d+)?\b/g) || [])];
      const searchQueries = [latestQuestion];
      if (/work\s*permit|(?:تصريح(?:ات)?|تصاريح)\s*العمل/i.test(latestQuestion) || sectionCode === "4") {
        searchQueries.push(
          "Work Permit System 4.3.1 4.3.2 4.4.1 4.4.2 4.4.3 4.5.1 4.6.1 4.6.2 4.6.3 4.6.4 4.6.5 4.6.6 4.7.1 4.7.2 4.7.3 4.7.4 4.7.5 4.8.1 4.8.2 4.8.3 4.9.1 4.9.2 4.9.3"
        );
      } else if (clauseCodes.length) {
        searchQueries.push(clauseCodes.join(" "));
      }
      const searchResults = await Promise.all(searchQueries.map((query) =>
        supabase.rpc("search_hse_knowledge", { query_text: query, result_limit: 18 })
      ));
      const merged = new Map<string, Record<string, unknown>>();
      for (const result of searchResults) {
        if (!result.error && Array.isArray(result.data)) {
          for (const item of result.data as Record<string, unknown>[]) {
            const id = String(item.chunk_id || "");
            if (id && !merged.has(id)) merged.set(id, item);
          }
        }
      }
      let rankedMatches = [...merged.values()];
      // CSM I-4 uses numbered clauses 4.x. Prefer those actual clauses over
      // the WSSM table-of-contents chunk (which has no matching clause number).
      if (sectionCode === "4" || /work\s*permit|(?:تصريح(?:ات)?|تصاريح)\s*العمل/i.test(latestQuestion)) {
        // CSM I-4 spans PDF pages 81-86, including the final 4.9 clauses. Bypass FTS ranking for this known
        // section so a table-of-contents hit on page 56 cannot outrank the
        // actual clauses. RLS still scopes the source and chunks to this user.
        const { data: csmSources, error: csmSourceError } = await supabase
          .from("knowledge_sources")
          .select("id,title")
          .eq("processing_status", "indexed")
          .ilike("title", "%CSM_5thEdition%");
        if (!csmSourceError && csmSources?.length) {
          const sourceIds = csmSources.map((source) => source.id);
          const { data: csmChunks, error: csmChunkError } = await supabase
            .from("knowledge_chunks")
            .select("id,source_id,page_start,page_end,clause_number,section_title,content")
            .in("source_id", sourceIds)
            .gte("page_start", 81)
            .lte("page_start", 86)
            .order("page_start", { ascending: true })
            .order("chunk_index", { ascending: true });
          if (!csmChunkError && csmChunks?.length) {
            const sourceTitles = new Map(csmSources.map((source) => [source.id, source.title]));
            rankedMatches = csmChunks.map((chunk) => ({
              chunk_id: chunk.id,
              source_id: chunk.source_id,
              source_title: sourceTitles.get(chunk.source_id) || "CSM_5thEdition",
              page_start: chunk.page_start,
              page_end: chunk.page_end,
              clause_number: chunk.clause_number,
              section_title: chunk.section_title,
              chunk_content: chunk.content,
              relevance: 1,
            }));
          }
        }
      }
      rankedMatches.sort((a, b) => Number(b.relevance || 0) - Number(a.relevance || 0));
      const matches = rankedMatches.slice(0, 12);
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
          (item.page_start ? " | رقم صفحة PDF: " + item.page_start : "") +
          (item.clause_number ? " | البند: " + item.clause_number : "") +
          (item.section_title ? " | القسم: " + item.section_title : "") +
          "\nالمقتطف:\n" + item.excerpt
        ).join("\n\n");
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

  const regulatoryContext = buildRegulatoryContext(body.regulatoryProfile);

  const contents = messages.map((message, index) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [
      { text: message.content },
      ...(index === messages.length - 1 && imagePart ? [imagePart] : []),
    ],
  }));

  try {
    // Try the configured model, then lighter/current free-tier alternatives.
    // A timeout on one model must not prevent trying the next candidate.
    const modelCandidates = [...new Set([model, "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"])];
    let upstream: Response | null = null;
    let payload: any = null;
    let transportFailures = 0;

    for (const candidateModel of modelCandidates) {
      try {
        const candidateResponse = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(candidateModel) + ":generateContent", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: buildHSESystemPrompt(body.module && (HSE_MODULES as readonly string[]).includes(body.module) ? body.module : "general") + "\n\n" + regulatoryContext + "\n\nتعليمات حالة مكتبة المعرفة:\n" + knowledgeInstruction }] },
            contents,
            generationConfig: { temperature: 0.2, maxOutputTokens: 6000 },
          }),
          signal: AbortSignal.timeout(10000),
        });
        const candidatePayload = await candidateResponse.json().catch(() => ({}));
        upstream = candidateResponse;
        payload = candidatePayload;

        if (candidateResponse.ok) break;
        if (candidateResponse.status !== 503 && candidateResponse.status !== 429 && candidateResponse.status < 500) break;

        console.warn("Gemini model temporarily unavailable or quota-limited; trying fallback", {
          model: candidateModel,
          httpStatus: candidateResponse.status,
        });
      } catch (error) {
        transportFailures += 1;
        console.warn("Gemini model request failed before a response; trying fallback", {
          model: candidateModel,
          reason: error instanceof Error ? error.name + ": " + error.message : String(error),
        });
      }
    }

    // Optional no-cost backup provider. It is only used when a Groq key is explicitly
    // configured in the server environment; never upgrade the account or enable billing.
    // Groq's text endpoint cannot analyze the attached image, so image requests stay on Gemini.
    const groqApiKey = process.env.GROQ_API_KEY;
    if ((!upstream || !upstream.ok) && groqApiKey && !imagePart) {
      try {
        const groqResponse = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + groqApiKey,
          },
          body: JSON.stringify({
            model: process.env.HSE_GROQ_MODEL || "openai/gpt-oss-20b",
            messages: [
              {
                role: "system",
                content: buildHSESystemPrompt(body.module && (HSE_MODULES as readonly string[]).includes(body.module) ? body.module : "general") +
                  "\n\n" + regulatoryContext + "\n\nتعليمات حالة مكتبة المعرفة:\n" + knowledgeInstruction,
              },
              ...messages.map((message) => ({
                role: message.role === "assistant" ? "assistant" : "user",
                content: message.content,
              })),
            ],
            temperature: 0.2,
            max_completion_tokens: 6000,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const groqPayload = await groqResponse.json().catch(() => ({}));
        if (groqResponse.ok) {
          const groqAnswer = groqPayload.choices?.[0]?.message?.content;
          if (typeof groqAnswer === "string" && groqAnswer.trim()) {
            const answer = groqAnswer.trim();
            const quality = evaluateHSEAnswerQuality(answer, citations, knowledgeState);
            return NextResponse.json({
              message: answer,
              citations,
              knowledge: { status: knowledgeState, matched_chunks: citations.length },
              quality,
              provider: "groq",
            });
          }
          console.warn("Groq backup returned no text content");
        } else {
          console.warn("Groq backup provider request failed", {
            httpStatus: groqResponse.status,
            providerCode: typeof groqPayload.error?.code === "string" ? groqPayload.error.code : "UNKNOWN",
          });
        }
      } catch (error) {
        console.warn("Groq backup provider request failed before a response", {
          reason: error instanceof Error ? error.name + ": " + error.message : String(error),
        });
      }
    }

    if (!upstream) {
      console.error("All Gemini model attempts failed before receiving an HTTP response", { transportFailures });
      return NextResponse.json({
        error: "تعذر الاتصال بنماذج الذكاء الاصطناعي المجانية حالياً بعد تجربة البدائل. لم يتم تفعيل أي خدمة مدفوعة؛ حاول مجدداً بعد قليل.",
      }, { status: 503 });
    }
    if (!upstream.ok) {
      if (upstream.status === 429 || payload.error?.status === "RESOURCE_EXHAUSTED") {
        return NextResponse.json({ error: "تعذر إكمال الطلب: وصلت النماذج المجانية المتاحة إلى حدود الاستخدام أو أنها مشغولة حالياً. انتظر قليلاً ثم أعد المحاولة؛ لن نحولك تلقائياً إلى خطة مدفوعة." }, { status: 429 });
      }
      const providerMessage = typeof payload.error?.message === "string" ? payload.error.message.slice(0, 500) : "Unknown Gemini API error";
      const providerStatus = typeof payload.error?.status === "string" ? payload.error.status : "UNKNOWN";
      console.error("Gemini API request failed after model fallbacks", { httpStatus: upstream.status, providerStatus, providerMessage });
      if (upstream.status === 503) {
        return NextResponse.json({
          error: "نماذج Gemini المجانية مشغولة حالياً، ولم تتوفر استجابة من البدائل. انتظر دقيقة ثم أعد المحاولة.",
          providerStatus,
          httpStatus: upstream.status,
        }, { status: 503 });
      }
      return NextResponse.json({
        error: "تعذر على خدمة Gemini معالجة الطلب.",
        details: providerMessage,
        providerStatus,
        httpStatus: upstream.status,
      }, { status: 502 });
    }
    const answer = payload.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("").trim();
    if (typeof answer !== "string" || !answer) return NextResponse.json({ error: "لم يرجع النموذج إجابة نصية." }, { status: 502 });
    const quality = evaluateHSEAnswerQuality(answer, citations, knowledgeState);
    return NextResponse.json({ message: answer, citations, knowledge: { status: knowledgeState, matched_chunks: citations.length }, quality });
  } catch (error) {
    console.error("Unexpected HSE AI route failure", error instanceof Error ? { name: error.name, message: error.message } : String(error));
    return NextResponse.json({ error: "حدث خطأ مؤقت أثناء معالجة الطلب. حاول مرة أخرى بعد قليل." }, { status: 502 });
  }
}
