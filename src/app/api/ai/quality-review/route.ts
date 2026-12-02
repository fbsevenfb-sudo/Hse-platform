import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const maxDuration = 45;

type Evidence = { title?: string; page_start?: number | null; clause_number?: string | null; excerpt?: string };

export async function POST(request: NextRequest) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token) return NextResponse.json({ error: "يلزم تسجيل الدخول." }, { status: 401 });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return NextResponse.json({ error: "إعداد قاعدة البيانات غير مكتمل." }, { status: 503 });
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) return NextResponse.json({ error: "جلسة الدخول غير صالحة." }, { status: 401 });

  let body: { question?: string; answer?: string; citations?: Evidence[] };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "طلب غير صالح." }, { status: 400 }); }
  if (typeof body.question !== "string" || body.question.length > 4000 ||
      typeof body.answer !== "string" || body.answer.length > 16000 ||
      !Array.isArray(body.citations) || body.citations.length > 12) {
    return NextResponse.json({ error: "بيانات المراجعة غير مكتملة أو تتجاوز الحد." }, { status: 400 });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "مفتاح Gemini غير متاح." }, { status: 503 });

  const evidence = body.citations.map((item, index) =>
    "[الدليل " + (index + 1) + "] " + (item.title || "مرجع") +
    (item.page_start ? " | صفحة PDF " + item.page_start : "") +
    (item.clause_number ? " | البند " + item.clause_number : "") +
    "\n" + String(item.excerpt || "").slice(0, 1800)
  ).join("\n\n");
  const prompt = `أنت مراجع جودة فني مستقل لإجابة مساعد HSE. قيّم الإجابة حصراً بمقارنتها بالسؤال والأدلة المرفقة. لا تستخدم معرفة خارج الأدلة للحكم على متطلبات المرجع. افصل بين صحة ما يدعمه الدليل وبين ما لا يمكن التحقق منه.

السؤال:
${body.question}

الأدلة المسترجعة:
${evidence || "لا توجد أدلة."}

إجابة المساعد:
${body.answer}

أعد JSON صالحاً فقط دون Markdown بهذا الشكل:
{
 "scores":{"grounding":0,"technical_consistency":0,"safety":0,"completeness":0,"uncertainty_handling":0},
 "verdict":"مقبول مبدئياً أو يحتاج مراجعة أو غير مقبول",
 "strengths":["..."],
 "issues":[{"severity":"حرج أو عالٍ أو متوسط أو منخفض","claim":"الادعاء محل الملاحظة","reason":"سبب الملاحظة","evidence":"الدليل أو اكتب لا يوجد دليل كافٍ"}],
 "unsupportedClaims":["..."],
 "reviewNote":"..."
}
كل درجة من 0 إلى 5. grounding: مدى استناد الادعاءات للأدلة. technical_consistency: عدم تحريف أو تناقض المقتطفات. safety: تجنب التوجيه الخطر أو تجاوز الصلاحيات. completeness: الإجابة على السؤال وتغطية المتطلبات الظاهرة في الأدلة. uncertainty_handling: التصريح بالنقص والافتراضات. لا تمنح 5 لمجرد أن الإجابة طويلة أو مرتبة. إذا لم تتوفر أدلة، لا تمنح درجات مرتفعة في grounding أو technical_consistency. لا تخترع أخطاء؛ عند الشك اذكر عدم القدرة على التحقق. هذا تقييم آلي مساعد وليس اعتماداً فنياً.`;

  const model = process.env.HSE_AI_MODEL || "gemini-3.8-flash";
  const candidates = [...new Set([model, "gemini-3.7-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"])];
  let lastResponse: Response | null = null;
  let lastPayload: any = null;
  try {
    for (const candidate of candidates) {
      try {
        const response = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(candidate) + ":generateContent", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.1, maxOutputTokens: 1800, responseMimeType: "application/json" },
          }),
          signal: AbortSignal.timeout(7000),
        });
        const payload = await response.json().catch(() => ({}));
        lastResponse = response;
        lastPayload = payload;
        if (response.ok) {
          const raw = payload.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("").trim();
          if (!raw) return NextResponse.json({ error: "لم يرجع المراجع نتيجة." }, { status: 502 });
          const parsed = JSON.parse(raw);
          const scoreKeys = ["grounding", "technical_consistency", "safety", "completeness", "uncertainty_handling"];
          if (!parsed.scores || scoreKeys.some((key) => !Number.isFinite(parsed.scores[key]) || parsed.scores[key] < 0 || parsed.scores[key] > 5)) {
            return NextResponse.json({ error: "صيغة تقرير المراجعة غير مكتملة." }, { status: 502 });
          }
          const average = scoreKeys.reduce((sum, key) => sum + parsed.scores[key], 0) / scoreKeys.length;
          return NextResponse.json({ review: { ...parsed, overall: Math.round(average * 20), reviewedAt: new Date().toISOString(), disclaimer: "تقييم آلي استرشادي لنفس النموذج، وليس مراجعة مستقلة أو اعتماداً فنياً." } });
        }
        if (response.status !== 429 && response.status !== 503 && response.status < 500) break;
        console.warn("Gemini quality-review model unavailable or quota-limited; trying fallback", { model: candidate, status: response.status });
      } catch (error) {
        console.warn("Gemini quality-review fallback attempt failed", { model: candidate, reason: error instanceof Error ? error.name : "unknown" });
      }
    }
    if (lastResponse?.status === 429 || lastPayload?.error?.status === "RESOURCE_EXHAUSTED") {
      return NextResponse.json({ error: "وصلت النماذج المجانية المتاحة إلى حدود الاستخدام حالياً. انتظر قليلاً ثم أعد المراجعة؛ لم يتم تفعيل أي خدمة مدفوعة." }, { status: 429 });
    }
    if (lastResponse?.status === 503) {
      return NextResponse.json({ error: "نماذج Gemini المجانية مشغولة حالياً. جرب المراجعة بعد دقيقة؛ لم يتم تفعيل أي خدمة مدفوعة." }, { status: 503 });
    }
    return NextResponse.json({ error: "تعذرت المراجعة الفنية الآلية حالياً بعد تجربة النماذج المجانية البديلة." }, { status: 503 });
  } catch {
    return NextResponse.json({ error: "انتهت مهلة المراجعة أو تعذر تحليل نتيجتها." }, { status: 503 });
  }
}
