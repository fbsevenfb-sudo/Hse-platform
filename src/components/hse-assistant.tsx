"use client";

import { FormEvent, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type ChatMessage = { role: "user" | "assistant"; content: string };

export default function HSEAssistant() {
  const supabase = useMemo(() => createClient(), []);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: "assistant", content: "مرحباً! أنا مساعد HSE. أستطيع مساعدتك في فهم المخاطر، صياغة الملاحظات، وتجهيز مسودات التقارير. ما الذي تعمل عليه اليوم؟" },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = input.trim();
    if (!text || busy) return;
    setNotice("");
    setInput("");
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setBusy(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("انتهت جلستك. سجّل الدخول مجدداً.");
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ messages: next.slice(-12) }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "تعذر الاتصال بالمساعد.");
      setMessages((current) => [...current, { role: "assistant", content: result.message }]);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "حدث خطأ غير متوقع.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="assistant-workspace" aria-label="مساعد HSE">
      <div className="assistant-head">
        <div className="assistant-title"><span className="ai-orb">✳</span><div><span className="eyebrow green">HSE AI COPILOT</span><h2>مساعدك الذكي</h2><small>محادثة مهنية لمهام الصحة والسلامة والبيئة</small></div></div>
        <span className="soft-pill">نسخة أولية</span>
      </div>
      <div className="assistant-messages" aria-live="polite">
        {messages.map((message, index) => (
          <article className={`chat-message ${message.role}`} key={index}>
            <span>{message.role === "assistant" ? "HSE AI" : "أنت"}</span>
            <p>{message.content}</p>
          </article>
        ))}
        {busy && <div className="assistant-thinking">المساعد يراجع طلبك...</div>}
      </div>
      {notice && <p className="assistant-notice" role="alert">{notice}</p>}
      <form className="assistant-composer" onSubmit={sendMessage}>
        <textarea value={input} onChange={(event) => setInput(event.target.value)} placeholder="اكتب سؤالك أو صف ملاحظة السلامة..." rows={2} maxLength={4000} disabled={busy} />
        <button className="primary-btn" type="submit" disabled={busy || !input.trim()}>{busy ? "..." : "إرسال"}</button>
      </form>
      <p className="assistant-disclaimer">المخرجات إرشادية ومسودات للمراجعة؛ لا تعتمد عليها وحدها لاتخاذ قرارات السلامة الحرجة.</p>
    </section>
  );
}
