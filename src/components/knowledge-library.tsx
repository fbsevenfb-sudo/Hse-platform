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
  page_metadata: { indexed_chunks?: number; page_count?: number | null; progress_pages?: number; auto_metadata?: { reference_type?: string; confidence?: string; verification_status?: string } } | null;
  created_at: string;
  source_url: string | null;
  jurisdiction: string | null;
  scope_note: string | null;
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
  const [sourceUrl, setSourceUrl] = useState("");
  const [jurisdiction, setJurisdiction] = useState("المملكة العربية السعودية");
  const [scopeNote, setScopeNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function loadSources() {
    const { data, error } = await supabase.from("knowledge_sources")
      .select("id,title,publisher,reference_code,edition,processing_status,processing_error,page_metadata,created_at,source_url,jurisdiction,scope_note")
      .order("created_at", { ascending: false });
    if (error) setNotice("تعذر تحميل المراجع: " + error.message);
    else setSources((data ?? []) as KnowledgeSource[]);
  }

  useEffect(() => { void loadSources(); }, []);

  async function extractExistingMetadata() {
    if (busy) return;
    setBusy(true);
    setNotice("جارٍ استخراج بيانات المراجع الموجودة في المكتبة...");
    try {
      const token = await getToken();
      const response = await fetch("/api/knowledge/metadata", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "تعذر استخراج البيانات.");
      setNotice("اكتمل الفحص: تمت معالجة " + result.updated + " مرجع، وتم تجاوز " + result.skipped + " مرجع لعدم توفر نص كافٍ.");
      await loadSources();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "تعذر استخراج بيانات المراجع.");
    } finally {
      setBusy(false);
    }
  }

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
        publisher, reference_code: referenceCode, edition, source_url: sourceUrl, jurisdiction, scope_note: scopeNote,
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
    const batchSize = 8;
    let indexedChunks = 0;
    let ocrWorker: { recognize: (image: HTMLCanvasElement) => Promise<{ data: { text: string } }>; terminate: () => Promise<unknown> } | null = null;
    let ocrPages = 0;

    try {
      for (let start = 1; start <= totalPages; start += batchSize) {
        const end = Math.min(start + batchSize - 1, totalPages);
        const units: Array<{ page: number; text: string; ocr?: boolean }> = [];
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
          let text = lines.sort((a, b) => b.y - a.y).map((line) => line.parts.join(" ")).join("\n").trim();
          let usedOcr = false;

          // Scanned/image-only pages usually have no selectable text. OCR only those pages.
          if (text.replace(/\s/g, "").length < 25) {
            if (!ocrWorker) {
              setNotice("اكتشف النظام صفحات مصوّرة. جارٍ تحميل محرك OCR المجاني للغة العربية والإنجليزية...");
              const { createWorker } = await import("tesseract.js");
              ocrWorker = await createWorker("ara+eng", 1);
            }
            const viewport = page.getViewport({ scale: 1.65 });
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            const context = canvas.getContext("2d", { alpha: false });
            if (!context) throw new Error("تعذر تجهيز صورة الصفحة لمعالج OCR.");
            await page.render({ canvas, canvasContext: context, viewport }).promise;
            const recognized = await ocrWorker.recognize(canvas);
            text = recognized.data.text.trim();
            canvas.width = 0;
            canvas.height = 0;
            usedOcr = true;
            if (text.replace(/\s/g, "").length >= 10) ocrPages++;
          }
          units.push({ page: pageNumber, text, ocr: usedOcr });
          setNotice(usedOcr
            ? "جارٍ التعرف الضوئي على الصفحة " + pageNumber + " من " + totalPages + "..."
            : "جارٍ قراءة صفحات المرجع: " + pageNumber + " من " + totalPages + "...");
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
    } finally {
      if (ocrWorker) await ocrWorker.terminate();
      await pdf.destroy();
    }
    const finishResponse = await fetch("/api/knowledge/index", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ source_id: prepared.source_id, total_pages: totalPages, complete: true }),
    });
    const finish = await finishResponse.json();
    if (!finishResponse.ok || !finish.success) throw new Error(finish.error || "لم يعثر النظام على نص قابل للفهرسة. قد يكون الملف مصوراً ويحتاج OCR.");
    setNotice("اكتملت الفهرسة بنجاح: " + totalPages + " صفحة، " + finish.indexed_chunks + " مقطع قابل للبحث." + (ocrPages ? " · تمت معالجة " + ocrPages + " صفحة بتقنية OCR." : ""));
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
        form.append("source_url", sourceUrl);
        form.append("jurisdiction", jurisdiction);
        form.append("scope_note", scopeNote);
        const response = await fetch("/api/knowledge/upload", { method: "POST", headers: { Authorization: "Bearer " + token }, body: form });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "تعذر فهرسة المستند.");
        setNotice("تمت الفهرسة بنجاح. المقاطع المفهرسة: " + result.indexed_chunks);
      }
      setFile(null); setTitle(""); setPublisher(""); setReferenceCode(""); setEdition(""); setSourceUrl(""); setJurisdiction("المملكة العربية السعودية"); setScopeNote("");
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
        <div className="knowledge-auto-metadata">
          <b>التصنيف التلقائي مفعّل</b>
          <p>ستستخرج المنصة اسم المرجع والجهة ورقم المرجع والسنة والنطاق ونوع الوثيقة من محتوى الملف قدر الإمكان. لن تحتاج إلى تعبئة هذه الحقول يدوياً.</p>
        </div>
        <button className="primary-btn" type="submit" disabled={!file || busy}>{busy ? "جارٍ رفع وفهرسة المرجع..." : "رفع وفهرسة المرجع"}</button>
      </form>
      {notice && <p className="knowledge-notice" role="status">{notice}</p>}

      <div className="knowledge-catalog">
        <div className="knowledge-list-head"><b>مراجع مجانية موثوقة للبدء</b><span>روابط من الجهات الناشرة مباشرة</span></div>
        <p className="knowledge-catalog-note">افتح المرجع الرسمي واحفظ ملف PDF، ثم ارفعه فقط. تتولى المنصة استخراج بياناته تلقائياً. توفر الملف لا يعني أنه تشريع سعودي أو أنه أحدث إصدار.</p>
        <div className="knowledge-catalog-grid">
          <article className="knowledge-catalog-item"><b>لائحة إدارة السلامة والصحة المهنية</b><small>وزارة الموارد البشرية والتنمية الاجتماعية · النسخة المنشورة على موقع الوزارة</small><small>المملكة العربية السعودية</small><p>مرجع تنظيمي سعودي لإدارة السلامة والصحة المهنية على مستوى المنشأة.</p><a href="https://www.hrsd.gov.sa/sites/default/files/2023-02/161238_0.pdf" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
          <article className="knowledge-catalog-item"><b>السياسة الوطنية للسلامة والصحة المهنية</b><small>وزارة الموارد البشرية والتنمية الاجتماعية · 1442هـ</small><small>المملكة العربية السعودية</small><p>السياسة الوطنية وأهدافها ومبادئها؛ لا تغني عن اللوائح والقرارات التنفيذية السارية.</p><a href="https://www.hrsd.gov.sa/sites/default/files/2023-02/E01042021.pdf" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
          <article className="knowledge-catalog-item"><b>إرشادات الوقاية من التعرض للشمس والإجهاد الحراري</b><small>وزارة الموارد البشرية والتنمية الاجتماعية · 2021</small><small>المملكة العربية السعودية</small><p>إرشادات الوقاية من العمل في الأجواء الحارة؛ تحقق من التحديثات والقرارات السارية.</p><a href="https://www.hrsd.gov.sa/sites/default/files/2023-06/Procedural%20Guidelines%20for%20Occupational%20Safety%20and%20Health%20For%20preventing%20the%20Effects%20of%20Exposure%20to%20Direct%20Sun%20and%20Heat%20Stress%202021.pdf" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
          <article className="knowledge-catalog-item"><b>Recommended Practices for Safety and Health Programs</b><small>OSHA · 2016</small><small>الولايات المتحدة — إرشادات فنية</small><p>إطار لبناء برامج إدارة السلامة والصحة؛ ليس تشريعاً سعودياً.</p><a href="https://www.osha.gov/sites/default/files/publications/OSHA3885.pdf" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
          <article className="knowledge-catalog-item"><b>Small Business Safety and Health Handbook</b><small>OSHA · 2015</small><small>الولايات المتحدة — دليل إرشادي</small><p>قوائم تحقق وأمثلة للتفتيش وتحديد المخاطر؛ يلزم تكييفه مع الأنظمة المحلية.</p><a href="https://www.osha.gov/sites/default/files/publications/SMALL-BUSINESS.pdf" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
          <article className="knowledge-catalog-item"><b>ILO-OSH 2001 — Guidelines on OSH Management Systems</b><small>منظمة العمل الدولية ILO · 2001</small><small>إرشادات دولية</small><p>إطار إرشادي لنظم إدارة السلامة والصحة المهنية؛ ليس معيار ISO أو تشريعاً بذاته.</p><a href="https://www.ilo.org/media/268821/download" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
          <article className="knowledge-catalog-item"><b>Best Practices: Engineering Controls, Work Practices and Administrative Controls</b><small>NIOSH / CDC · 2015</small><small>الولايات المتحدة — إرشادات فنية</small><p>مبادئ اختيار الضوابط الهندسية ووسائل التحكم في التعرض؛ ليس تشريعاً سعودياً.</p><a href="https://www.cdc.gov/niosh/docs/2015-197/pdfs/2015-197.pdf" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
          <article className="knowledge-catalog-item"><b>Investigating Accidents and Incidents — HSG245</b><small>UK HSE · 2004</small><small>المملكة المتحدة — دليل إرشادي</small><p>منهجية جمع المعلومات وتحليل الحوادث وتحديد إجراءات التحكم؛ تحقق من حداثة الملاءمة.</p><a href="https://www.hse.gov.uk/Pubns/hsg245.pdf" target="_blank" rel="noopener noreferrer">فتح / تحميل PDF الرسمي ↗</a></article>
        </div>
      </div>
      <div className="knowledge-source-list">
        <div className="knowledge-list-head"><b>المراجع المسجلة</b><div><button type="button" onClick={() => void extractExistingMetadata()} disabled={busy}>{busy ? "جارٍ الاستخراج..." : "استخراج بيانات الملفات الموجودة ✨"}</button><button type="button" onClick={() => void loadSources()}>تحديث القائمة ↻</button></div></div>
        {sources.length === 0 ? <div className="knowledge-empty">لم تضف أي مرجع بعد. ابدأ برفع دليل HSE موثوق.</div> :
          sources.map((source) => <article className="knowledge-source" key={source.id}>
            <div className="knowledge-doc-icon">PDF</div>
            <div className="knowledge-source-main"><b>{source.title}</b>
              <small>{[source.publisher, source.reference_code, source.edition, source.jurisdiction].filter(Boolean).join(" · ") || "بيانات مرجع غير مكتملة"}</small>
              {source.scope_note && <small>{source.scope_note}</small>}
              {source.page_metadata?.auto_metadata && <small>النوع: {source.page_metadata.auto_metadata.reference_type || "غير محدد"} · ثقة الاستخراج: {source.page_metadata.auto_metadata.confidence === "high" ? "عالية" : source.page_metadata.auto_metadata.confidence === "medium" ? "متوسطة" : "منخفضة"} · الحالة: يحتاج التحقق من التحديث</small>}
              {source.source_url && <a className="knowledge-source-link" href={source.source_url} target="_blank" rel="noopener noreferrer">المصدر الأصلي ↗</a>}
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
