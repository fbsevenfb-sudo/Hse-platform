"use client";

import { ChangeEvent, FormEvent, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { HSERegulatoryProfile } from "@/lib/ai/regulatory-context";

type Citation = { title: string; reference_code: string | null; edition: string | null; page_start: number | null; page_end: number | null; section_title: string | null; clause_number: string | null; location_label: string | null; excerpt: string };
type ChatMessage = { role: "user" | "assistant"; content: string; citations?: Citation[] };
type AttachedImage = { dataUrl: string; name: string };
type HSEModule = "general" | "inspection" | "risk_assessment" | "incident" | "corrective_action" | "reporting" | "learning" | "knowledge";

export default function HSEAssistant({ regulatoryProfile: activeProfile, facilityLabel }: { regulatoryProfile?: HSERegulatoryProfile; facilityLabel?: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: "assistant", content: "مرحباً! أنا مساعد HSE. أستطيع مساعدتك في فهم المخاطر، صياغة الملاحظات، وتجهيز مسودات التقارير. اكتب سؤالك أو أرفق صورة لملاحظة تريد مناقشتها." },
  ]);
  const [input, setInput] = useState("");
  const [image, setImage] = useState<AttachedImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [module, setModule] = useState<HSEModule>("general");

  function handleImage(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setNotice("ارفق صورة بصيغة JPG أو PNG أو WebP.");
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setNotice("حجم الصورة يجب ألا يتجاوز 3 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImage({ dataUrl: reader.result, name: file.name });
        setNotice("");
      }
    };
    reader.onerror = () => setNotice("تعذر قراءة الصورة. حاول اختيارها مرة أخرى.");
    reader.readAsDataURL(file);
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim() || (image ? "حلّل الصورة المرفقة كملاحظة HSE، واذكر ما يمكن ملاحظته وحدود التحليل." : "");
    if (!text || busy) return;
    setNotice("");
    setInput("");
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const session = data.session;
      const token = session?.access_token;
      if (!session || !token) throw new Error("انتهت جلستك. سجّل الدخول مجدداً.");
      const { data: profileRow } = await supabase.from("profiles").select("hse_regulatory_profile").eq("id", session.user.id).maybeSingle();
      const regulatoryProfile = activeProfile ?? (profileRow?.hse_regulatory_profile as HSERegulatoryProfile | undefined);
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ messages: next.slice(-12), image, module, regulatoryProfile }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "تعذر الاتصال بالمساعد.");
      setMessages((current) => [...current, { role: "assistant", content: result.message, citations: Array.isArray(result.citations) ? result.citations : [] }]);
      setImage(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "حدث خطأ غير متوقع.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="assistant-workspace" aria-label="مساعد HSE">
      <div className="assistant-head">
        <div className="assistant-title"><span className="ai-orb">✳</span><div><span className="eyebrow green">HSE AI COPILOT</span><h2>مساعدك الذكي</h2><small>محادثة مهنية وتحليل صور مبدئي لملاحظات السلامة</small>{facilityLabel && <small className="assistant-facility-context">السياق النشط: {facilityLabel}</small>}</div></div>
        <label className="soft-pill">سياق المساعدة <select value={module} onChange={(event) => setModule(event.target.value as HSEModule)} disabled={busy}><option value="general">عام</option><option value="inspection">التفتيش</option><option value="risk_assessment">تقييم المخاطر</option><option value="incident">الحوادث والتحقيق</option><option value="corrective_action">الإجراءات التصحيحية</option><option value="reporting">التقارير</option><option value="learning">التعلم والتطوير</option><option value="knowledge">مكتبة المعرفة</option></select></label>
      </div>
      <div className="assistant-messages" aria-live="polite">
        {messages.map((message, index) => (
          <article className={"chat-message " + message.role} key={index}>
            <span>{message.role === "assistant" ? "HSE AI" : "أنت"}</span>
            <p>{message.content}</p>
            {message.role === "assistant" && message.citations && message.citations.length > 0 && (
              <div className="chat-citations">
                <b>المراجع التي استندت إليها الإجابة</b>
                {message.citations.map((citation, citationIndex) => (
                  <details key={citationIndex}>
                    <summary>{citation.title}{citation.reference_code ? " · " + citation.reference_code : ""}{citation.edition ? " · " + citation.edition : ""}</summary>
                    <small>{[citation.page_start ? "صفحة " + citation.page_start + (citation.page_end && citation.page_end !== citation.page_start ? "–" + citation.page_end : "") : null, citation.clause_number ? "البند " + citation.clause_number : null, citation.section_title, citation.location_label].filter(Boolean).join(" · ")}</small>
                    <blockquote>{citation.excerpt}</blockquote>
                  </details>
                ))}
              </div>
            )}
          </article>
        ))}
        {busy && <div className="assistant-thinking">المساعد يراجع طلبك...</div>}
      </div>
      {notice && <p className="assistant-notice" role="alert">{notice}</p>}
      {image && <div className="assistant-image-preview"><span>الصورة المرفقة: {image.name}</span><button type="button" onClick={() => setImage(null)} disabled={busy}>إزالة</button></div>}
      <form className="assistant-composer" onSubmit={sendMessage}>
        <textarea value={input} onChange={(event) => setInput(event.target.value)} placeholder="اكتب سؤالك أو صف ملاحظة السلامة..." rows={2} maxLength={4000} disabled={busy} />
        <label className="assistant-attach">إرفاق صورة<input type="file" accept="image/jpeg,image/png,image/webp" onChange={handleImage} disabled={busy} /></label>
        <button className="primary-btn" type="submit" disabled={busy || (!input.trim() && !image)}>{busy ? "..." : "إرسال"}</button>
      </form>
      <p className="assistant-disclaimer">الخطة المجانية قد تستخدم الطلبات لتحسين الخدمة: لا ترفع معلومات سرية أو صوراً تكشف هوية أشخاص أو مواقع عمل. التحليل البصري مبدئي ولا يغني عن الفحص الميداني أو القياسات المعتمدة. المخرجات مسودات للمراجعة البشرية.</p>
    </section>
  );
}
