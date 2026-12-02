"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";

type Quality = {
  evaluated: boolean; evidenceChunks: number; citedPages: number[];
  evidenceClauses: string[]; coveredClauses: string[]; missingClauses: string[];
  clauseCoveragePercent: number | null; criticalValuesFound: string[];
  criticalValuesMissing: string[]; evidenceStatus: string; warnings: string[];
  limitations: string;
};
type Citation = { title: string; page_start: number | null; clause_number: string | null; excerpt: string };
type SemanticReview = { scores: { grounding: number; technical_consistency: number; safety: number; completeness: number; uncertainty_handling: number }; verdict: string; strengths: string[]; issues: { severity: string; claim: string; reason: string; evidence: string }[]; unsupportedClaims: string[]; reviewNote: string; overall: number; reviewedAt: string; disclaimer: string };
type Run = { id: string; question: string; date: string; quality: Quality; answer: string; citations: Citation[]; semanticReview?: SemanticReview };
const tests = [
  { title: "تصاريح العمل – CSM I-4", module: "knowledge", question: "اشرح نظام تصاريح العمل في دليل أرامكو CSM I-4، مع تغطية البنود 4.3 إلى 4.9 وجميع البنود الفرعية المتاحة، واذكر أرقام البنود وصفحات PDF والحدود الرقمية كما وردت." },
  { title: "الأماكن المحصورة", module: "risk_assessment", question: "ما متطلبات السلامة الأساسية لدخول الأماكن المحصورة؟ ميّز بين ما تدعمه المراجع الموجودة وما يحتاج إلى إجراء المنشأة أو تحقق إضافي." },
  { title: "تحليل ملاحظة تفتيش", module: "inspection", question: "لاحظت وجود عبوة مادة كيميائية بلا ملصق تعريف بجانب منطقة العمل. حلل الملاحظة وحدد الخطر والإجراء الفوري والتصحيحي، ووضح ما المعلومات التي تحتاجها قبل اعتماد التقييم." },
];
const STORE = "hse-quality-lab-history-v1";

export default function QualityLabPage() {
  const supabase = useMemo(() => { try { return createClient(); } catch { return null; } }, []);
  const [token, setToken] = useState("");
  const [authReady, setAuthReady] = useState(false);
  const [question, setQuestion] = useState(tests[0].question);
  const [module, setModule] = useState(tests[0].module);
  const [runs, setRuns] = useState<Run[]>([]);
  const [active, setActive] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);\n  const [reviewBusy, setReviewBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!supabase) { setAuthReady(true); return; }
    supabase.auth.getSession().then(({ data }) => { setToken(data.session?.access_token || ""); setAuthReady(true); });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setToken(session?.access_token || ""));
    try { const saved = localStorage.getItem(STORE); if (saved) setRuns(JSON.parse(saved) as Run[]); } catch {}
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  function save(next: Run[]) {
    setRuns(next);
    try { localStorage.setItem(STORE, JSON.stringify(next.slice(0, 30))); } catch {}
  }

  async function runTest() {
    if (!token) { setNotice("سجّل الدخول أولاً من الصفحة الرئيسية."); return; }
    if (!question.trim() || busy) return;
    setBusy(true); setNotice("جارٍ تشغيل الاختبار وتحليل النتيجة...");
    try {
      const response = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ messages: [{ role: "user", content: question.trim() }], module }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "تعذر تشغيل الاختبار.");
      const run: Run = { id: crypto.randomUUID(), question: question.trim(), date: new Date().toISOString(), quality: payload.quality, answer: payload.message, citations: payload.citations || [] };
      const next = [run, ...runs].slice(0, 30);
      save(next); setActive(run); setNotice("اكتمل الاختبار وحُفظت نتيجته في هذا المتصفح.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "حدث خطأ غير متوقع.");
    } finally { setBusy(false); }
  }

  async function reviewActiveAnswer() {
    if (!active || !token || reviewBusy) return;
    setReviewBusy(true); setNotice("جارٍ فحص المعنى الفني ومطابقة الادعاءات بالأدلة...");
    try {
      const response = await fetch("/api/ai/quality-review", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ question: active.question, answer: active.answer, citations: active.citations }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "تعذرت المراجعة الفنية.");
      const updated = { ...active, semanticReview: payload.review };
      setActive(updated);
      save(runs.map(item => item.id === updated.id ? updated : item));
      setNotice("اكتملت المراجعة الفنية الاسترشادية وحُفظت مع نتيجة الاختبار.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "تعذرت المراجعة الفنية.");
    } finally { setReviewBusy(false); }
  }

  function exportHistory() {
    const rows = [["التاريخ","السؤال","نسبة تغطية البنود","بنود ناقصة","قيم رقمية ناقصة","عدد الأدلة"], ...runs.map(r => [r.date, r.question, r.quality.clauseCoveragePercent == null ? "غير قابل للقياس" : String(r.quality.clauseCoveragePercent) + "%", r.quality.missingClauses.join(" "), r.quality.criticalValuesMissing.join(" "), String(r.quality.evidenceChunks)])];
    const csv = "\uFEFF" + rows.map(row => row.map(v => '"' + String(v).replace(/"/g, '""') + '"').join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "hse-quality-lab-results.csv"; a.click(); URL.revokeObjectURL(url);
  }

  if (!authReady) return <main className="auth-screen"><div className="auth-card">جارٍ التحقق من الجلسة...</div></main>;

  return <main className="quality-page" dir="rtl">
    <header className="quality-topbar"><Link href="/" className="quality-back">← العودة لمساحة العمل</Link><span className="eyebrow">HSE WORKSTATION / QUALITY ENGINE</span></header>
    <section className="quality-hero">
      <span className="eyebrow green">QUALITY ASSURANCE LAB</span>
      <h1>مختبر جودة <em>HSE AI</em></h1>
      <p>اختبر إجابات المساعد مقابل الأدلة المسترجعة، راقب تغطية البنود والقيم الرقمية، واحتفظ بسجل للمقارنة بين المحاولات.</p>
      <div className="quality-hero-note">التقييم آلي أولي؛ لا يثبت صحة المعنى الفني أو اكتمال المرجع. راجع المصدر الأصلي قبل اعتماد قرارات السلامة.</div>
    </section>

    {!token && <div className="quality-notice">يلزم تسجيل الدخول لاستخدام المختبر. <Link href="/">انتقل لتسجيل الدخول</Link></div>}
    <section className="quality-grid">
      <div className="quality-panel">
        <div className="panel-heading"><div><span className="eyebrow">TEST CONFIGURATION</span><h2>إعداد الاختبار</h2></div><span className="soft-pill">Gemini عبر HSE AI</span></div>
        <label className="quality-label">اختبار جاهز</label>
        <div className="quality-presets">{tests.map((test) => <button key={test.title} className="quality-preset" onClick={() => { setQuestion(test.question); setModule(test.module); }}>{test.title}</button>)}</div>
        <label className="quality-label" htmlFor="quality-question">سؤال الاختبار</label>
        <textarea id="quality-question" className="quality-textarea" rows={8} value={question} onChange={e => setQuestion(e.target.value)} />
        <label className="quality-label" htmlFor="quality-module">قسم المساعد</label>
        <select id="quality-module" className="quality-select" value={module} onChange={e => setModule(e.target.value)}>
          <option value="general">عام</option><option value="knowledge">المعرفة والمراجع</option><option value="inspection">التفتيش</option><option value="risk_assessment">تقييم المخاطر</option><option value="incident">الحوادث</option><option value="reporting">التقارير</option><option value="learning">التعلم</option>
        </select>
        <button className="primary-btn quality-run" disabled={!token || busy || !question.trim()} onClick={runTest}>{busy ? "جارٍ الاختبار..." : "▶ تشغيل الاختبار"}</button>
        {notice && <p className="quality-notice" role="status">{notice}</p>}
      </div>
      <div className="quality-panel quality-history">
        <div className="panel-heading"><div><span className="eyebrow">TEST HISTORY</span><h2>سجل الاختبارات</h2></div><span className="soft-pill">{runs.length} نتيجة</span></div>
        <div className="quality-history-actions"><button onClick={exportHistory} disabled={!runs.length}>تصدير CSV</button><button onClick={() => { if (confirm("مسح سجل الاختبارات المحفوظ في هذا المتصفح؟")) { save([]); setActive(null); } }} disabled={!runs.length}>مسح السجل</button></div>
        {runs.length === 0 ? <div className="quality-empty">لا توجد اختبارات بعد. شغّل أول اختبار لعرض النتائج هنا.</div> : runs.map(run => <button key={run.id} className={"quality-run-row " + (active?.id === run.id ? "active" : "")} onClick={() => setActive(run)}>
          <span><b>{run.question.slice(0, 74)}{run.question.length > 74 ? "…" : ""}</b><small>{new Date(run.date).toLocaleString("ar-SA")}</small></span>
          <strong>{run.quality.clauseCoveragePercent == null ? "—" : run.quality.clauseCoveragePercent + "%"}</strong>
        </button>)}
      </div>
    </section>

    {active && <section className="quality-panel quality-results">
      <div className="panel-heading"><div><span className="eyebrow">EVALUATION REPORT</span><h2>نتيجة التقييم</h2></div><span className={"quality-state " + (active.quality.evaluated ? "ok" : "warn")}>{active.quality.evaluated ? "تم التقييم" : "أدلة غير كافية"}</span></div>
      <div className="quality-metrics">
        <article><small>تغطية البنود المستخرجة</small><strong>{active.quality.clauseCoveragePercent == null ? "—" : active.quality.clauseCoveragePercent + "%"}</strong></article>
        <article><small>المقاطع المسترجعة</small><strong>{active.quality.evidenceChunks}</strong></article>
        <article><small>بنود لم تظهر في الإجابة</small><strong>{active.quality.missingClauses.length}</strong></article>
        <article><small>قيم رقمية لم تُكتشف</small><strong>{active.quality.criticalValuesMissing.length}</strong></article>
      </div>
      <div className="quality-detail-grid">
        <div><h3>البنود المسترجعة</h3><p>{active.quality.evidenceClauses.join("، ") || "لا توجد أرقام بنود قابلة للاستخراج."}</p></div>
        <div><h3>البنود المغطاة</h3><p>{active.quality.coveredClauses.join("، ") || "لا يوجد."}</p></div>
        <div><h3>بنود تحتاج مراجعة</h3><p className="quality-danger">{active.quality.missingClauses.join("، ") || "لم يرصد المحرك بنوداً ناقصة."}</p></div>
        <div><h3>قيم رقمية في الأدلة</h3><p>{active.quality.criticalValuesFound.join("، ") || "لم تُكتشف قيم قابلة للفحص."}</p><h3>قيم لم تُكتشف في الإجابة</h3><p className="quality-danger">{active.quality.criticalValuesMissing.join("، ") || "لا توجد قيم ناقصة بحسب الفحص الشكلي."}</p></div>
      </div>
      <div className="quality-pages"><b>صفحات PDF المسترجعة:</b> {active.quality.citedPages.join("، ") || "غير متاحة"}</div>
      <div className="quality-panel">
        <div className="panel-heading"><div><span className="eyebrow">SEMANTIC & SAFETY REVIEW</span><h2>المراجعة الفنية للمعنى</h2></div>
          {active.semanticReview && <strong>{active.semanticReview.overall}/100</strong>}
        </div>
        <p>تفحص مدى استناد الادعاءات إلى الأدلة، الاتساق الفني، السلامة، الاكتمال، والتعامل مع المعلومات غير المؤكدة. هذه المراجعة تستخدم Gemini مرة إضافية عند طلبها.</p>
        {!active.semanticReview && <button className="primary-btn" onClick={reviewActiveAnswer} disabled={reviewBusy || !token}>{reviewBusy ? "جارٍ فحص الإجابة..." : "تشغيل المراجعة الفنية"}</button>}
        {active.semanticReview && <>
          <p><b>الحكم:</b> {active.semanticReview.verdict}</p>
          <div className="quality-metrics">
            <article><small>الاستناد للأدلة</small><strong>{active.semanticReview.scores.grounding}/5</strong></article>
            <article><small>الاتساق الفني</small><strong>{active.semanticReview.scores.technical_consistency}/5</strong></article>
            <article><small>السلامة</small><strong>{active.semanticReview.scores.safety}/5</strong></article>
            <article><small>الاكتمال</small><strong>{active.semanticReview.scores.completeness}/5</strong></article>
            <article><small>إدارة عدم اليقين</small><strong>{active.semanticReview.scores.uncertainty_handling}/5</strong></article>
          </div>
          <h3>نقاط القوة</h3><ul>{active.semanticReview.strengths.map((item,i)=><li key={i}>{item}</li>)}</ul>
          <h3>الملاحظات والمخاطر</h3>{active.semanticReview.issues.length ? active.semanticReview.issues.map((item,i)=><div className="quality-warning" key={i}><b>{item.severity}:</b> {item.claim}<p>{item.reason}</p><small>الدليل: {item.evidence}</small></div>) : <p>لم يرصد المراجع ملاحظات محددة.</p>}
          {active.semanticReview.unsupportedClaims.length>0 && <><h3>ادعاءات تحتاج سنداً</h3><ul>{active.semanticReview.unsupportedClaims.map((item,i)=><li key={i}>{item}</li>)}</ul></>}
          <p className="quality-limit">{active.semanticReview.reviewNote}</p>
          <p className="quality-limit">{active.semanticReview.disclaimer}</p>
          <button className="quality-preset" onClick={reviewActiveAnswer} disabled={reviewBusy}>{reviewBusy ? "جارٍ الفحص..." : "إعادة المراجعة"}</button>
        </>}
      </div>
      {active.quality.warnings.map((warning, i) => <p className="quality-warning" key={i}>⚠ {warning}</p>)}
      <p className="quality-limit">{active.quality.limitations}</p>
      <details className="quality-answer"><summary>عرض إجابة HSE AI كاملة</summary><div>{active.answer}</div></details>
    </section>}
    <footer className="app-footer">HSE WORKSTATION <span>QUALITY LAB · التقييم والتحسين المستمر</span></footer>
  </main>;
}
