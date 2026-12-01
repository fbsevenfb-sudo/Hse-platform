import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

const systemPrompt = `أنت مساعد متخصص في الصحة والسلامة والبيئة (HSE) يعمل داخل منصة HSE Workstation.
أجب باللغة العربية الواضحة ما لم يطلب المستخدم لغة أخرى.
كن عملياً ومنظماً، وميّز بين المتطلبات النظامية الملزمة والمعايير والإرشادات وسياسات المنشأة.
لا تخترع أرقام بنود أو مراجع أو متطلبات. إذا لم تتأكد من المعلومة فصرّح بذلك واطلب المرجع أو الدولة أو القطاع اللازم.
عند تحليل ملاحظة، اعرض: وصف الملاحظة، الخطر المحتمل، العواقب، مستوى الأولوية المبدئي مع توضيح أنه يحتاج تحققاً ميدانياً، والإجراء التصحيحي المقترح.
لا تدّعِ أنك شاهدت صورة أو أجريت قياساً إذا لم تُرسل لك البيانات. لا تستنتج قياسات الغازات أو الضوضاء أو التعرض من صورة.
لا تصدر تصريح عمل ولا تعتمد تقييم مخاطر أو قرار إيقاف/استئناف عمل. اذكر ضرورة مراجعة الشخص المخوّل والظروف الفعلية عند القرارات الحرجة.
اكتب التقارير والتقييمات كمسودات تحتاج مراجعة واعتماداً بشرياً.`;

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

  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.HSE_AI_MODEL;
  if (!apiKey || !model) {
    return NextResponse.json({ error: "واجهة المساعد جاهزة، لكن لم يتم ربط محرك الذكاء الاصطناعي بعد. لم يتم تفعيل أي خدمة مدفوعة. نحتاج اختيار مزود النموذج وإعداد مفتاحه بموافقتك." }, { status: 503 });
  }

  let body: { messages?: Array<{ role: "user" | "assistant"; content: string }> };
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

  try {
    const upstream = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "system", content: systemPrompt }, ...messages], temperature: 0.2 }),
      signal: AbortSignal.timeout(45000),
    });
    const payload = await upstream.json();
    if (!upstream.ok) {
      return NextResponse.json({ error: "تعذر على مزود الذكاء الاصطناعي معالجة الطلب. تحقق من إعدادات النموذج ومفتاح API." }, { status: upstream.status === 429 ? 429 : 502 });
    }
    const answer = payload.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) return NextResponse.json({ error: "لم يرجع النموذج إجابة نصية." }, { status: 502 });
    return NextResponse.json({ message: answer });
  } catch {
    return NextResponse.json({ error: "تعذر الوصول إلى خدمة الذكاء الاصطناعي حالياً. حاول مرة أخرى." }, { status: 502 });
  }
}
