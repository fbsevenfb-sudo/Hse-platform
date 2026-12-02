"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type KnowledgeSource = {
  id: string;
  title: string;
  publisher: string | null;
  reference_code: string | null;
  edition: string | null;
  processing_status: "pending" | "processing" | "indexed" | "failed";
  processing_error: string | null;
  page_metadata: { indexed_chunks?: number; page_count?: number | null } | null;
  created_at: string;
};

const statusLabels = {
  pending: "بانتظار المعالجة",
  processing: "جارٍ الاستخراج والفهرسة",
  indexed: "مفهرس وجاهز للبحث",
  failed: "تعذرت الفهرسة",
};

export default function KnowledgeLibrary() {
  const supabase = useMemo(() => createClient(), []);
  const [sources, setSources] = useState<KnowledgeSource[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [publisher, setPublisher] = useState("");
  const [referenceCode, setReferenceCode] = useState("");
  const [edition, setEdition] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function loadSources() {
    const { data, error } = await supabase.from("knowledge_sources")
      .select("id,title,publisher,reference_code,edition,processing_status,processing_error,page_metadata,created_at")
      .order("created_at", { ascending: false });
    if (error) setNotice("تعذر تحميل المراجع: " + error.message);
    else setSources((data ?? []) as KnowledgeSource[]);
  }

  useEffect(() => { void loadSources(); }, []);

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0] ?? null;
    setFile(chosen);
    if (chosen && !title.trim()) setTitle(chosen.name.replace(/\.[^.]+$/, ""));
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true);
    setNotice("جارٍ رفع المستند واستخراج محتواه وفهرسته...");
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("انتهت جلستك. سجّل الدخول مجدداً.");
      const form = new FormData();
      form.append("file", file);
      form.append("title", title.trim() || file.name);
      form.append("publisher", publisher);
      form.append("reference_code", referenceCode);
      form.append("edition", edition);
      const response = await fetch("/api/knowledge/upload", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
        body: form,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "تعذر فهرسة المستند.");
      setNotice("تمت الفهرسة بنجاح. المقاطع المفهرسة: " + result.indexed_chunks);
      setFile(null); setTitle(""); setPublisher(""); setReferenceCode(""); setEdition("");
      await loadSources();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "حدث خطأ غير متوقع.");
      await loadSources();
    } finally { setBusy(false); }
  }

  return (
    <section className="knowledge-library" id="knowledge">
      <div className="knowledge-heading">
        <div><span className="eyebrow green">HSE KNOWLEDGE INTELLIGENCE</span><h2>مكتبة المعرفة الذكية</h2>
          <p>ارفع مراجعك، استخرج محتواها، واجعل المساعد يبحث داخلها قبل الإجابة.</p></div>
        <div className="knowledge-count"><strong>{sources.filter((item) => item.processing_status === "indexed").length}</strong><span>مرجع مفهرس</span></div>
      </div>
      <form className="knowledge-upload" onSubmit={upload}>
        <div className="knowledge-upload-title"><b>إضافة مرجع جديد</b><small>PDF · DOCX · XLSX · XLS — حتى 25 MB للملف</small></div>
        <label className="knowledge-file"> <span>{file ? file.name : "اختر ملف PDF أو Word أو Excel"}</span>
          <input type="file" accept=".pdf,.docx,.xlsx,.xls,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={chooseFile} />
        </label>
        <div className="knowledge-fields">
          <label>اسم المرجع<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: Construction Safety Manual" /></label>
          <label>الجهة الناشرة<input value={publisher} onChange={(e) => setPublisher(e.target.value)} placeholder="مثال: Saudi Aramco" /></label>
          <label>رقم المرجع<input value={referenceCode} onChange={(e) => setReferenceCode(e.target.value)} placeholder="مثال: CSM" /></label>
          <label>الإصدار<input value={edition} onChange={(e) => setEdition(e.target.value)} placeholder="مثال: 5th Edition" /></label>
        </div>
        <button className="primary-btn" type="submit" disabled={!file || busy}>{busy ? "جارٍ تجهيز المرجع..." : "رفع وفهرسة المرجع"}</button>
      </form>
      {notice && <p className="knowledge-notice" role="status">{notice}</p>}
      <div className="knowledge-source-list">
        <div className="knowledge-list-head"><b>المراجع المسجلة</b><button type="button" onClick={() => void loadSources()}>تحديث القائمة ↻</button></div>
        {sources.length === 0 ? <div className="knowledge-empty">لم تضف أي مرجع بعد. ابدأ برفع دليل HSE موثوق.</div> :
          sources.map((source) => <article className="knowledge-source" key={source.id}>
            <div className="knowledge-doc-icon">PDF</div>
            <div className="knowledge-source-main"><b>{source.title}</b>
              <small>{[source.publisher, source.reference_code, source.edition].filter(Boolean).join(" · ") || "بيانات مرجع غير مكتملة"}</small>
              {source.processing_error && <small className="knowledge-error">{source.processing_error}</small>}
            </div>
            <div className={"knowledge-status " + source.processing_status}>{statusLabels[source.processing_status]}</div>
            {source.processing_status === "indexed" && <small className="knowledge-chunk-count">{source.page_metadata?.indexed_chunks ?? 0} مقطع</small>}
          </article>)
        }
      </div>
      <p className="knowledge-privacy">المراجع تحفظ في مساحة خاصة بحسابك. لا ترفع مستندات عمل سرية قبل اعتماد سياسة الخصوصية المناسبة؛ Gemini Free Tier قد يستخدم الطلبات لتحسين الخدمة. ملفات PDF المصورة وملفات Word القديمة DOC تحتاج OCR أو تحويل قبل فهرستها.</p>
    </section>
  );
}
