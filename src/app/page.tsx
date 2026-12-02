"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import HSEAssistant from "@/components/hse-assistant";
import KnowledgeLibrary from "@/components/knowledge-library";
import RegulatorySettings from "@/components/regulatory-settings";
import FacilityManager from "@/components/facility-manager";
import type { HSERegulatoryProfile } from "@/lib/ai/regulatory-context";

type Task = {
  id: string;
  title: string;
  category: string;
  priority: string;
  status: string;
  due_date: string | null;
};

const categories = [
  ["daily", "عمل يومي"], ["inspection", "تفتيش"], ["risk", "تقييم مخاطر"],
  ["reporting", "تقارير"], ["learning", "تطوير مهني"], ["follow_up", "متابعة"],
  ["other", "أخرى"],
];

export default function Home() {
  const supabase = useMemo(() => {
    try { return createClient(); } catch { return null; }
  }, []);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [message, setMessage] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskCategory, setTaskCategory] = useState("daily");
  const [taskPriority, setTaskPriority] = useState("medium");
  const [taskDate, setTaskDate] = useState("");
  const [activeRegulatoryProfile, setActiveRegulatoryProfile] = useState<HSERegulatoryProfile | undefined>(undefined);
  const [activeFacilityLabel, setActiveFacilityLabel] = useState("السياق الافتراضي للحساب");
  const handleFacilityContext = useCallback((profile: HSERegulatoryProfile | undefined, label: string) => {
    setActiveRegulatoryProfile(profile);
    setActiveFacilityLabel(label);
  }, []);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    supabase.auth.getUser().then(({ data }) => {
      setUser(data.user);
      setLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => listener.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (!supabase || !user) { setTasks([]); return; }
    let active = true;
    supabase.from("personal_tasks").select("id,title,category,priority,status,due_date")
      .order("created_at", { ascending: false })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setMessage(error.message);
        else setTasks((data ?? []) as Task[]);
      });
    return () => { active = false; };
  }, [supabase, user]);

  async function handleAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setMessage("جارٍ تنفيذ الطلب...");
    if (mode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email, password, options: { data: { full_name: fullName } },
      });
      if (error) setMessage(error.message);
      else if (!data.session) setMessage("تم إنشاء الحساب. تحقق من بريدك الإلكتروني لتأكيده ثم سجّل الدخول.");
      else setMessage("أهلاً بك! تم إنشاء حسابك.");
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      setMessage(error ? error.message : "تم تسجيل الدخول بنجاح.");
    }
  }

  async function addTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !user || !taskTitle.trim()) return;
    const { data, error } = await supabase.from("personal_tasks").insert({
      user_id: user.id, title: taskTitle.trim(), category: taskCategory,
      priority: taskPriority, due_date: taskDate || null,
    }).select("id,title,category,priority,status,due_date").single();
    if (error) { setMessage(error.message); return; }
    setTasks((current) => [data as Task, ...current]);
    setTaskTitle(""); setTaskDate(""); setMessage("تمت إضافة المهمة.");
  }

  async function toggleTask(task: Task) {
    if (!supabase) return;
    const status = task.status === "completed" ? "open" : "completed";
    const { error } = await supabase.from("personal_tasks").update({ status }).eq("id", task.id);
    if (error) { setMessage(error.message); return; }
    setTasks((current) => current.map((item) => item.id === task.id ? { ...item, status } : item));
  }

  async function signOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setMessage("تم تسجيل الخروج.");
  }

  if (loading) return <main className="auth-screen"><div className="auth-card">جارٍ تجهيز مساحة العمل...</div></main>;

  if (!supabase) return (
    <main className="auth-screen"><section className="auth-card">
      <div className="brand-mark">H</div><p className="eyebrow green">HSE WORKSTATION</p>
      <h1>نحتاج إعداد الاتصال</h1>
      <p>أضف متغيرات Supabase في إعدادات Vercel ثم أعد النشر.</p>
      <code>NEXT_PUBLIC_SUPABASE_URL</code>
      <code>NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code>
    </section></main>
  );

  if (!user) return (
    <main className="auth-screen"><section className="auth-card">
      <div className="auth-brand"><span className="brand-mark">H</span><span>HSE / WORKSTATION</span></div>
      <p className="eyebrow green">مساحة عملك المهنية</p>
      <h1>{mode === "signin" ? "مرحباً بعودتك" : "أنشئ حسابك"}</h1>
      <p className="auth-intro">مكان واحد لتنظيم مهام السلامة وتطوير خبرتك المهنية.</p>
      <form className="auth-form" onSubmit={handleAuth}>
        {mode === "signup" && <label>الاسم الكامل<input required value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="اسمك" /></label>}
        <label>البريد الإلكتروني<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></label>
        <label>كلمة المرور<input required minLength={8} type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="8 أحرف على الأقل" /></label>
        <button className="primary-btn full" type="submit">{mode === "signin" ? "تسجيل الدخول" : "إنشاء الحساب"}</button>
      </form>
      <button className="text-btn" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setMessage(""); }}>
        {mode === "signin" ? "ليس لديك حساب؟ أنشئ حساباً" : "لديك حساب؟ سجّل الدخول"}
      </button>
      {message && <p className="notice">{message}</p>}
      <p className="auth-foot">بياناتك محفوظة في مساحة خاصة بحسابك.</p>
    </section></main>
  );

  const openCount = tasks.filter((task) => task.status !== "completed").length;
  const doneCount = tasks.length - openCount;

  return (
    <main className="app-shell" dir="rtl">
      <aside className="app-sidebar">
        <div className="auth-brand"><span className="brand-mark">H</span><span>HSE <small>/ WORKSTATION</small></span></div>
        <p className="side-caption">مساحة العمل الشخصية</p>
        <nav className="app-nav">
          <a className="selected" href="#overview">▦　نظرة عامة</a>
          <a href="#facilities">⌂　المنشآت ومواقع العمل</a>\n          <a href="#regulatory-settings">⚙　إعدادات الدولة والمنشأة</a>
          <a href="#tasks">☷　مهامي اليومية</a>
          <a href="#modules">⌕　التفتيش الميداني</a>
          <a href="#modules">◈　إدارة المخاطر</a>
          <a href="#modules">▤　التقارير والحوادث</a>
          <a href="#modules">⌂　التطوير المهني</a>
          <a href="#knowledge">▧　مكتبة المعرفة</a>
          <a href="/quality-lab">◉　مختبر جودة HSE AI</a>
        </nav>
        <div className="sidebar-user"><span className="avatar">{(user.email ?? "H").slice(0,1).toUpperCase()}</span><div><b>{user.user_metadata.full_name || "مساحة عملي"}</b><small>{user.email}</small></div></div>
      </aside>
      <section className="app-content" id="overview">
        <header className="app-topbar"><div><span className="eyebrow">HSE PERSONAL COMMAND CENTER</span><h2>مساحة عملك</h2></div><button className="logout-btn" onClick={signOut}>تسجيل الخروج ↗</button></header>
        <section className="welcome-banner">
          <div><span className="eyebrow green">خطوة يومية نحو بيئة عمل أكثر أماناً</span><h1>خلّ السلامة <em>أسلوب عمل.</em></h1>
          <p>نظّم مهامك، تابع ملاحظاتك، وطوّر خبرتك في الصحة والسلامة والبيئة من مكان واحد.</p></div>
          <div className="welcome-symbol" aria-hidden="true">✓</div>
        </section>
        <FacilityManager userId={user.id} onContextChange={handleFacilityContext} />\n        <RegulatorySettings userId={user.id} />
        <section className="stats-grid">
          <article><span>إجمالي المهام</span><strong>{tasks.length}</strong><small>المهام المسجلة</small></article>
          <article><span>مهام مفتوحة</span><strong>{openCount}</strong><small>تحتاج إلى متابعة</small></article>
          <article><span>مهام مكتملة</span><strong>{doneCount}</strong><small>إنجازاتك المسجلة</small></article>
        </section>
        <section className="task-layout" id="tasks">
          <div className="work-panel">
            <div className="panel-heading"><div><span className="eyebrow">DAILY EXECUTION</span><h2>مهامي اليومية</h2></div><span className="soft-pill">قائمة شخصية</span></div>
            <form className="task-form" onSubmit={addTask}>
              <label className="wide">عنوان المهمة<input required value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="مثال: تنفيذ جولة تفتيش في منطقة العمل" /></label>
              <label>التصنيف<select value={taskCategory} onChange={(e) => setTaskCategory(e.target.value)}>{categories.map(([v,l]) => <option value={v} key={v}>{l}</option>)}</select></label>
              <label>الأولوية<select value={taskPriority} onChange={(e) => setTaskPriority(e.target.value)}><option value="low">منخفضة</option><option value="medium">متوسطة</option><option value="high">عالية</option><option value="urgent">عاجلة</option></select></label>
              <label>تاريخ الاستحقاق<input type="date" value={taskDate} onChange={(e) => setTaskDate(e.target.value)} /></label>
              <button className="primary-btn task-submit" type="submit">+ إضافة المهمة</button>
            </form>
            <div className="task-list">
              {tasks.length === 0 ? <div className="empty-state"><span>☷</span><b>مساحة المهام جاهزة</b><p>أضف أول مهمة HSE لتبدأ بتنظيم يومك.</p></div> :
                tasks.map((task) => <article className={`task-row ${task.status === "completed" ? "is-done" : ""}`} key={task.id}>
                  <button className="check-task" onClick={() => toggleTask(task)} aria-label="تغيير حالة المهمة">{task.status === "completed" ? "✓" : ""}</button>
                  <div className="task-main"><b>{task.title}</b><small>{categories.find(([v]) => v === task.category)?.[1] ?? "أخرى"} {task.due_date ? ` · ${task.due_date}` : ""}</small></div>
                  <span className={`priority priority-${task.priority}`}>{({low:"منخفضة",medium:"متوسطة",high:"عالية",urgent:"عاجلة"} as Record<string,string>)[task.priority]}</span>
                </article>)
              }
            </div>
          </div>
          <HSEAssistant regulatoryProfile={activeRegulatoryProfile} facilityLabel={activeFacilityLabel} />
        </section>
        <section className="modules-section" id="modules"><span className="eyebrow">YOUR HSE TOOLKIT</span><h2>أقسام مساحة العمل</h2><div className="mini-modules">
          <article><b>01 / التفتيش</b><h3>التفتيش الميداني</h3><p>قوائم تحقق وملاحظات ومتابعة الإغلاق.</p></article>
          <article><b>02 / المخاطر</b><h3>تقييم المخاطر</h3><p>تحديد الأخطار وتخطيط وسائل التحكم.</p></article>
          <article><b>03 / الأداء</b><h3>الحوادث والتقارير</h3><p>تسجيل الوقائع والتحقيق والإجراءات.</p></article>
          <article><b>04 / النمو</b><h3>التطوير المهني</h3><p>أهداف تعلم وبناء كفاءات HSE.</p></article>
          <article><b>05 / جودة الذكاء الاصطناعي</b><h3>مختبر جودة HSE AI</h3><p>اختبر الإجابات، راقب التغطية، وراجع القيم الرقمية.</p><a href="/quality-lab">فتح المختبر ←</a></article>
        </div></section>
        <KnowledgeLibrary />
        <footer className="app-footer">HSE WORKSTATION <span>التعلم · الوقاية · التحسين المستمر</span></footer>
        {message && <div className="toast" role="status">{message}</div>}
      </section>
    </main>
  );
}
