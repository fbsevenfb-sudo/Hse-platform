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

  const supabase = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) return NextResponse.json({ error: "جلسة الدخول غير صالحة. سجّل الدخول مجدداً." }, { status: 401 });

  const apiKey = process.env.GEMINI_API_KEY;
  const model = process.env.HSE_AI_MODEL || "gemini-3.5-flash-lite";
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

  const contents = messages.map((message, index) => ({
    role: message.role === "assistant" ? "model" : "user",
    parts: [
      { text: message.content },
      ...(index === messages.length - 1 && imagePart ? [imagePart] : []),
    ],
  }));

  try {
    const upstream = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildHSESystemPrompt(body.module && (HSE_MODULES as readonly string[]).includes(body.module) ? body.module : "general") }] },
        contents,
        generationConfig: { temperature: 0.2, maxOutputTokens: 1200 },
      }),
      signal: AbortSignal.timeout(45000),
    });
    const payload = await upstream.json();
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
    return NextResponse.json({ message: answer });
  } catch {
    return NextResponse.json({ error: "تعذر الوصول إلى خدمة الذكاء الاصطناعي حالياً. حاول مرة أخرى." }, { status: 502 });
  }
}
