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
  page_metadata: { indexed_chunks?: number; page_count?: number | null; progress_pages?: number } | null;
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

  async function getToken() {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new Error("انتهت جلستك. سجّل الدخول مجدداً.");
    return token;
  }

  async function uploadLargePdf(token: string) {
    if (!file) return;
    const prepResponse = await fetch("/api/knowledge/prepare", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({
        file_name: file.name, file_size: file.size, title: title.trim() || file.name,
        publisher, reference_code: referenceCode, edition,
      }),
    });
    const prepared = await prepResponse.json();
    if (!prepResponse.ok) throw new Error(prepared.error || "تعذر تجهيز رفع الملف.");

    const { error: uploadError } = await supabase.storage.from("hse-knowledge")
      .uploadToSignedUrl(prepared.storage_path, prepared.upload_token, file, { contentType: "application/pdf", upsert: false });
    if (uploadError) throw new Error("تعذر رفع الملف إلى التخزين: " + uploadError.message);

    setNotice("تم رفع الملف بأمان. جارٍ قراءة صفحات PDF على دفعات...");
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/legacy/build/pdf.worker.mjs`;
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), useSystemFonts: true }).promise;
    const totalPages = pdf.numPages;
    const batchSize = 12;
    let indexedChunks = 0;

    for (let start = 1; start <= totalPages; start += batchSize) {
      const end = Math.min(start + batchSize - 1, totalPages);
      const units: Array<{ page: number; text: string }> = [];
      for (let pageNumber = start; pageNumber <= end; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        const lines: Array<{ y: number; parts: string[] }> = [];
        for (const raw of content.items as Array<{ str?: string; transform?: number[] }>) {
          const value = raw.str?.trim();
          if (!value) continue;
          const y = Math.round(raw.transform?.[5] ?? 0);
          let line = lines.find((item) => Math.abs(item.y - y) <= 2);
          if (!line) { line = { y, parts: [] }; lines.push(line); }
          line.parts.push(value);
        }
        units.push({ page: pageNumber, text: lines.sort((a, b) => b.y - a.y).map((line) => line.parts.join(" ")).join("\n") });
      }

      const response = await fetch("/api/knowledge/index", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ source_id: prepared.source_id, total_pages: totalPages, page_start: start, page_end: end, units }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error("فشلت فهرسة الصفحات " + start + "–" + end + ": " + (result.error || "خطأ غير معروف"));
      indexedChunks += Number(result.inserted_chunks || 0);
      setNotice("جارٍ فهرسة المرجع: " + end + " من " + totalPages + " صفحة (" + Math.round(end / totalPages * 100) + "%)");
    }

    await pdf.destroy();
    const finishResponse = await fetch("/api/knowledge/index", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ source_id: prepared.source_id, total_pages: totalPages, complete: true }),
    });
    const finish = await finishResponse.json();
    if (!finishResponse.ok || !finish.success) throw new Error(finish.error || "لم يعثر النظام على نص قابل للفهرسة. قد يكون الملف مصوراً ويحتاج OCR.");
    setNotice("اكتملت الفهرسة بنجاح: " + totalPages + " صفحة، " + finish.indexed_chunks + " مقطع قابل للبحث.");
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    setBusy(true);
    setNotice("جارٍ تجهيز المرجع...");
    try {
      const token = await getToken();
      if (file.type === "application/pdf") {
        await uploadLargePdf(token);
      } else {
        const form = new FormData();
        form.append("file", file);
        form.append("title", title.trim() || file.name);
        form.append("publisher", publisher);
        form.append("reference_code", referenceCode);
        form.append("edition", edition);
        const response = await fetch("/api/knowledge/upload", { method: "POST", headers: { Authorization: "Bearer " + token }, body: form });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "تعذر فهرسة المستند.");
        setNotice("تمت الفهرسة بنجاح. المقاطع المفهرسة: " + result.indexed_chunks);
      }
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
        <div className="knowledge-upload-title"><b>إضافة مرجع جديد</b><small>PDF حتى 100 MB — تتم معالجته على دفعات · DOCX وXLSX وXLS حتى 25 MB</small></div>
        <label className="knowledge-file"> <span>{file ? file.name : "اختر ملف PDF أو Word أو Excel"}</span>
          <input type="file" accept=".pdf,.docx,.xlsx,.xls,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel" onChange={chooseFile} />
        </label>
        <div className="knowledge-fields">
          <label>اسم المرجع<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="مثال: Construction Safety Manual" /></label>
          <label>الجهة الناشرة<input value={publisher} onChange={(e) => setPublisher(e.target.value)} placeholder="مثال: Saudi Aramco" /></label>
          <label>رقم المرجع<input value={referenceCode} onChange={(e) => setReferenceCode(e.target.value)} placeholder="مثال: CSM" /></label>
          <label>الإصدار<input value={edition} onChange={(e) => setEdition(e.target.value)} placeholder="مثال: 5th Edition" /></label>
        </div>
        <button className="primary-btn" type="submit" disabled={!file || busy}>{busy ? "جارٍ رفع وفهرسة المرجع..." : "رفع وفهرسة المرجع"}</button>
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
              {source.processing_status === "processing" && source.page_metadata?.page_count ? <small>التقدم: {source.page_metadata.progress_pages ?? 0} / {source.page_metadata.page_count} صفحة</small> : null}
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
