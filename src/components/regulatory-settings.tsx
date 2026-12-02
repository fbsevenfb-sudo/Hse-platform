"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type RegulatoryProfile = {
  country: string;
  sector: string;
  regulator: string;
  companyRequirements: string;
  riskMatrix: string;
  standards: string[];
};

const defaults: RegulatoryProfile = {
  country: "المملكة العربية السعودية",
  sector: "",
  regulator: "",
  companyRequirements: "",
  riskMatrix: "",
  standards: ["OSHA", "ISO"],
};

export default function RegulatorySettings({ userId }: { userId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [profile, setProfile] = useState<RegulatoryProfile>(defaults);
  const [standardsText, setStandardsText] = useState("OSHA\nISO");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    supabase.from("profiles").select("hse_regulatory_profile").eq("id", userId).maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setNotice("تعذر تحميل إعدادات المنشأة: " + error.message);
        const saved = data?.hse_regulatory_profile as Partial<RegulatoryProfile> | null;
        if (saved) {
          const next = { ...defaults, ...saved, standards: Array.isArray(saved.standards) ? saved.standards : defaults.standards };
          setProfile(next);
          setStandardsText(next.standards.join("\n"));
        }
        setLoading(false);
      });
    return () => { active = false; };
  }, [supabase, userId]);

  function update<K extends keyof RegulatoryProfile>(key: K, value: RegulatoryProfile[K]) {
    setProfile((current) => ({ ...current, [key]: value }));
  }

  async function save() {
    setSaving(true);
    setNotice("");
    const payload = {
      ...profile,
      country: profile.country.trim() || defaults.country,
      standards: standardsText.split(/[\n,،;]+/).map((item) => item.trim()).filter(Boolean).slice(0, 12),
    };
    const { error } = await supabase.from("profiles").upsert({
      id: userId,
      hse_regulatory_profile: payload,
      updated_at: new Date().toISOString(),
    }, { onConflict: "id" });
    if (error) setNotice("تعذر حفظ الإعدادات: " + error.message);
    else {
      setProfile(payload);
      setStandardsText(payload.standards.join("\n"));
      setNotice("تم حفظ الإعدادات. سيستخدمها مساعد HSE في المحادثات الجديدة.");
    }
    setSaving(false);
  }

  const fieldStyle = {
    width: "100%", background: "#0d1310", color: "#edf2ee",
    border: "1px solid #344238", borderRadius: 8, padding: "11px 12px",
    font: "inherit", fontSize: 13, outline: "none",
  } as const;

  return (
    <section className="work-panel regulatory-panel" id="regulatory-settings">
      <div className="panel-heading">
        <div><span className="eyebrow">WORKSPACE CONTEXT</span><h2>إعدادات الدولة والمنشأة</h2></div>
        <span className="soft-pill">تُطبّق على مساعد HSE</span>
      </div>
      <p className="regulatory-intro">اضبط السياق مرة واحدة. سيستخدمه المساعد في المحادثات الجديدة، مع التمييز بين الأنظمة الملزمة والمعايير والإرشادات ومتطلبات المنشأة.</p>
      {loading ? <p className="regulatory-status">جارٍ تحميل الإعدادات...</p> : (
        <>
          <div className="regulatory-grid">
            <label className="regulatory-field">الدولة الافتراضية
              <input style={fieldStyle} value={profile.country} onChange={(e) => update("country", e.target.value)} placeholder="المملكة العربية السعودية" />
            </label>
            <label className="regulatory-field">القطاع / نوع النشاط
              <input style={fieldStyle} value={profile.sector} onChange={(e) => update("sector", e.target.value)} placeholder="مثال: صناعي، إنشاءات، نفط وغاز، مختبرات" />
            </label>
            <label className="regulatory-field">الجهة التنظيمية المعروفة (اختياري)
              <input style={fieldStyle} value={profile.regulator} onChange={(e) => update("regulator", e.target.value)} placeholder="اتركه فارغاً إذا لم تكن متأكداً" />
            </label>
            <label className="regulatory-field">المعايير المرجعية
              <textarea style={fieldStyle} rows={3} value={standardsText} onChange={(e) => setStandardsText(e.target.value)} placeholder={"اكتب معياراً في كل سطر، مثل:\nOSHA\nISO 45001"} />
            </label>
            <label className="regulatory-field regulatory-wide">متطلبات المنشأة أو العميل
              <textarea style={fieldStyle} rows={3} value={profile.companyRequirements} onChange={(e) => update("companyRequirements", e.target.value)} placeholder="أدخل المتطلبات الداخلية المعتمدة أو شروط العقد. لا تضع معلومات سرية." />
            </label>
            <label className="regulatory-field regulatory-wide">مصفوفة تقييم المخاطر المعتمدة
              <textarea style={fieldStyle} rows={3} value={profile.riskMatrix} onChange={(e) => update("riskMatrix", e.target.value)} placeholder="اختياري: اشرح درجات الاحتمالية والشدة ومستويات القبول. إذا تركته فارغاً فلن يخترع المساعد درجات." />
            </label>
          </div>
          <div className="regulatory-actions">
            <span className="regulatory-status">{notice || "السعودية هي الدولة الافتراضية. يمكنك تعديلها متى تغيّر موقع العمل."}</span>
            <button className="primary-btn" type="button" onClick={save} disabled={saving}>{saving ? "جارٍ الحفظ..." : "حفظ إعدادات السياق"}</button>
          </div>
        </>
      )}
      <p className="regulatory-footnote">لا تُدخل أسراراً أو بيانات تشغيلية حساسة. هذه الإعدادات توجّه المساعد ولا تثبت وحدها انطباق تشريع أو معيار؛ يجب التحقق من المصدر والنطاق والإصدار.</p>
    </section>
  );
}
