"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { HSERegulatoryProfile } from "@/lib/ai/regulatory-context";

type Facility = {
  id: string; name: string; country: string; sector: string; regulator: string;
  company_requirements: string; risk_matrix: string; standards: string[];
};
type Site = {
  id: string; facility_id: string; name: string; department: string;
  location_description: string; regulatory_overrides: Record<string, unknown>;
};
type ProfileForm = {
  country: string; sector: string; regulator: string;
  companyRequirements: string; riskMatrix: string; standards: string;
};
const emptyForm: ProfileForm = {
  country: "المملكة العربية السعودية", sector: "", regulator: "",
  companyRequirements: "", riskMatrix: "", standards: "OSHA, ISO",
};
const asText = (value: unknown) => typeof value === "string" ? value : "";

export default function FacilityManager({
  userId,
  onContextChange,
}: {
  userId: string;
  onContextChange: (profile: HSERegulatoryProfile | undefined, label: string) => void;
}) {
  const supabase = useMemo(() => createClient(), []);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [facilityId, setFacilityId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [facilityName, setFacilityName] = useState("");
  const [siteName, setSiteName] = useState("");
  const [department, setDepartment] = useState("");
  const [locationDescription, setLocationDescription] = useState("");
  const [facilityForm, setFacilityForm] = useState<ProfileForm>(emptyForm);
  const [newFacilityForm, setNewFacilityForm] = useState<ProfileForm>(emptyForm);
  const [siteForm, setSiteForm] = useState<ProfileForm>({ ...emptyForm, country: "", standards: "" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    supabase.from("hse_facilities")
      .select("id,name,country,sector,regulator,company_requirements,risk_matrix,standards")
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setNotice("تعذر تحميل المنشآت: " + error.message);
        const rows = (data ?? []) as Facility[];
        setFacilities(rows);
        setFacilityId(rows[0]?.id ?? "");
        setLoading(false);
      });
    return () => { active = false; };
  }, [supabase, userId]);

  useEffect(() => {
    let active = true;
    if (!facilityId) { setSites([]); setSiteId(""); return; }
    supabase.from("hse_sites")
      .select("id,facility_id,name,department,location_description,regulatory_overrides")
      .eq("facility_id", facilityId)
      .order("created_at", { ascending: true })
      .then(({ data, error }) => {
        if (!active) return;
        if (error) setNotice("تعذر تحميل المواقع: " + error.message);
        const rows = (data ?? []) as Site[];
        setSites(rows);
        setSiteId((current) => rows.some((row) => row.id === current) ? current : "");
      });
    return () => { active = false; };
  }, [supabase, facilityId]);

  const selectedFacility = facilities.find((item) => item.id === facilityId);
  const selectedSite = sites.find((item) => item.id === siteId);

  useEffect(() => {
    if (!selectedFacility) {
      setFacilityForm(emptyForm);
      setSiteForm({ ...emptyForm, country: "", standards: "" });
      onContextChange(undefined, "السياق الافتراضي للحساب");
      return;
    }
    setFacilityForm({
      country: selectedFacility.country,
      sector: selectedFacility.sector,
      regulator: selectedFacility.regulator,
      companyRequirements: selectedFacility.company_requirements,
      riskMatrix: selectedFacility.risk_matrix,
      standards: (selectedFacility.standards ?? []).join(", "),
    });
  }, [selectedFacility]);

  useEffect(() => {
    if (!selectedSite) {
      setSiteForm({ ...emptyForm, country: "", standards: "" });
      return;
    }
    const o = selectedSite.regulatory_overrides ?? {};
    setSiteForm({
      country: asText(o.country), sector: asText(o.sector), regulator: asText(o.regulator),
      companyRequirements: asText(o.companyRequirements), riskMatrix: asText(o.riskMatrix),
      standards: Array.isArray(o.standards) ? o.standards.filter((v): v is string => typeof v === "string").join(", ") : "",
    });
  }, [selectedSite]);

  useEffect(() => {
    if (!selectedFacility) return;
    const o = selectedSite?.regulatory_overrides ?? {};
    const profile: HSERegulatoryProfile = {
      country: asText(o.country) || selectedFacility.country,
      sector: asText(o.sector) || selectedFacility.sector,
      regulator: asText(o.regulator) || selectedFacility.regulator,
      companyRequirements: [
        selectedFacility.company_requirements,
        selectedSite ? "الموقع المحدد: " + selectedSite.name : "",
        selectedSite?.department ? "القسم: " + selectedSite.department : "",
        selectedSite?.location_description ? "وصف الموقع: " + selectedSite.location_description : "",
        asText(o.companyRequirements),
      ].filter(Boolean).join("\n"),
      riskMatrix: asText(o.riskMatrix) || selectedFacility.risk_matrix,
      standards: Array.isArray(o.standards) && o.standards.length
        ? o.standards.filter((v): v is string => typeof v === "string")
        : selectedFacility.standards,
    };
    onContextChange(profile, selectedFacility.name + (selectedSite ? " / " + selectedSite.name : ""));
  }, [selectedFacility, selectedSite, onContextChange]);

  function updateFacilityForm(key: keyof ProfileForm, value: string) {
    setFacilityForm((current) => ({ ...current, [key]: value }));
  }
  function updateNewFacilityForm(key: keyof ProfileForm, value: string) {
    setNewFacilityForm((current) => ({ ...current, [key]: value }));
  }
  function updateSiteForm(key: keyof ProfileForm, value: string) {
    setSiteForm((current) => ({ ...current, [key]: value }));
  }
  function parseStandards(value: string) {
    return value.split(/[,،\n]/).map((v) => v.trim()).filter(Boolean).slice(0, 20);
  }
  async function addFacility(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!facilityName.trim()) return;
    setSaving(true); setNotice("");
    const { data, error } = await supabase.from("hse_facilities").insert({
      owner_id: userId, name: facilityName.trim(), country: newFacilityForm.country.trim() || "المملكة العربية السعودية",
      sector: newFacilityForm.sector.trim(), regulator: newFacilityForm.regulator.trim(),
      company_requirements: newFacilityForm.companyRequirements.trim(), risk_matrix: newFacilityForm.riskMatrix.trim(),
      standards: parseStandards(newFacilityForm.standards),
    }).select("id,name,country,sector,regulator,company_requirements,risk_matrix,standards").single();
    if (error) setNotice("تعذر إنشاء المنشأة: " + error.message);
    else {
      const row = data as Facility;
      setFacilities((current) => [...current, row]);
      setFacilityId(row.id); setSiteId(""); setFacilityName("");
      setNotice("تم إنشاء المنشأة وحفظ ملفها التنظيمي.");
    }
    setSaving(false);
  }
  async function saveFacility(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedFacility) return;
    setSaving(true); setNotice("");
    const patch = {
      country: facilityForm.country.trim() || "المملكة العربية السعودية",
      sector: facilityForm.sector.trim(), regulator: facilityForm.regulator.trim(),
      company_requirements: facilityForm.companyRequirements.trim(),
      risk_matrix: facilityForm.riskMatrix.trim(), standards: parseStandards(facilityForm.standards),
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from("hse_facilities").update(patch).eq("id", selectedFacility.id);
    if (error) setNotice("تعذر حفظ ملف المنشأة: " + error.message);
    else {
      setFacilities((rows) => rows.map((row) => row.id === selectedFacility.id ? { ...row, ...patch } : row));
      setNotice("تم حفظ الملف التنظيمي للمنشأة.");
    }
    setSaving(false);
  }
  async function addSite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!facilityId || !siteName.trim()) return;
    setSaving(true); setNotice("");
    const { data, error } = await supabase.from("hse_sites").insert({
      owner_id: userId, facility_id: facilityId, name: siteName.trim(),
      department: department.trim(), location_description: locationDescription.trim(),
    }).select("id,facility_id,name,department,location_description,regulatory_overrides").single();
    if (error) setNotice("تعذر إضافة الموقع: " + error.message);
    else {
      const row = data as Site;
      setSites((current) => [...current, row]); setSiteId(row.id);
      setSiteName(""); setDepartment(""); setLocationDescription("");
      setNotice("تمت إضافة الموقع. يمكنك الآن تخصيص متطلباته أدناه.");
    }
    setSaving(false);
  }
  async function saveSite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedSite) return;
    setSaving(true); setNotice("");
    const overrides = {
      country: siteForm.country.trim(), sector: siteForm.sector.trim(), regulator: siteForm.regulator.trim(),
      companyRequirements: siteForm.companyRequirements.trim(), riskMatrix: siteForm.riskMatrix.trim(),
      standards: parseStandards(siteForm.standards),
    };
    const { error } = await supabase.from("hse_sites").update({
      regulatory_overrides: overrides, updated_at: new Date().toISOString(),
    }).eq("id", selectedSite.id);
    if (error) setNotice("تعذر حفظ إعدادات الموقع: " + error.message);
    else {
      setSites((rows) => rows.map((row) => row.id === selectedSite.id ? { ...row, regulatory_overrides: overrides } : row));
      setNotice("تم حفظ المتطلبات الخاصة بالموقع. الحقول الفارغة ترث إعدادات المنشأة.");
    }
    setSaving(false);
  }
  async function removeSite() {
    if (!selectedSite || !window.confirm("هل تريد حذف موقع العمل المحدد؟")) return;
    const { error } = await supabase.from("hse_sites").delete().eq("id", selectedSite.id);
    if (error) setNotice("تعذر حذف الموقع: " + error.message);
    else { setSites((rows) => rows.filter((row) => row.id !== selectedSite.id)); setSiteId(""); setNotice("تم حذف الموقع."); }
  }
  async function removeFacility() {
    if (!selectedFacility || !window.confirm("سيتم حذف المنشأة ومواقعها التابعة. هل تريد المتابعة؟")) return;
    const { error } = await supabase.from("hse_facilities").delete().eq("id", selectedFacility.id);
    if (error) setNotice("تعذر حذف المنشأة: " + error.message);
    else {
      const remaining = facilities.filter((row) => row.id !== selectedFacility.id);
      setFacilities(remaining); setFacilityId(remaining[0]?.id ?? ""); setSiteId("");
      setNotice("تم حذف المنشأة ومواقعها التابعة.");
    }
  }

  const fieldStyle = { width: "100%", background: "#0d1310", color: "#edf2ee", border: "1px solid #344238", borderRadius: 8, padding: "10px 12px", font: "inherit", fontSize: 13 } as const;
  function profileFields(form: ProfileForm, update: (key: keyof ProfileForm, value: string) => void, site = false) {
    return <>
      <label className="regulatory-field">الدولة<input style={fieldStyle} value={form.country} onChange={(e) => update("country", e.target.value)} placeholder={site ? "فارغ = يرث من المنشأة" : "المملكة العربية السعودية"} /></label>
      <label className="regulatory-field">القطاع<input style={fieldStyle} value={form.sector} onChange={(e) => update("sector", e.target.value)} placeholder={site ? "فارغ = يرث من المنشأة" : "صناعي، إنشاءات، مختبرات..."} /></label>
      <label className="regulatory-field">الجهة التنظيمية<input style={fieldStyle} value={form.regulator} onChange={(e) => update("regulator", e.target.value)} placeholder={site ? "فارغ = يرث من المنشأة" : "تحدد بعد معرفة النشاط"} /></label>
      <label className="regulatory-field">المعايير (افصل بينها بفاصلة)<input style={fieldStyle} value={form.standards} onChange={(e) => update("standards", e.target.value)} placeholder={site ? "فارغ = يرث من المنشأة" : "OSHA, ISO 45001"} /></label>
      <label className="regulatory-field">متطلبات الشركة / العميل<textarea style={fieldStyle} rows={3} value={form.companyRequirements} onChange={(e) => update("companyRequirements", e.target.value)} placeholder={site ? "متطلبات خاصة بهذا الموقع؛ اتركها فارغة للوراثة" : "أدخل المتطلبات المعتمدة ومراجعها"} /></label>
      <label className="regulatory-field">مصفوفة تقييم المخاطر<textarea style={fieldStyle} rows={3} value={form.riskMatrix} onChange={(e) => update("riskMatrix", e.target.value)} placeholder={site ? "أدخل مصفوفة الموقع أو اتركها فارغة للوراثة" : "أدخل درجات الاحتمالية والشدة وحدود التصنيف"} /></label>
    </>;
  }

  return (
    <section className="work-panel facility-panel" id="facilities">
      <div className="panel-heading"><div><span className="eyebrow">FACILITIES & SITES</span><h2>المنشآت ومواقع العمل</h2></div><span className="soft-pill">ملف تنظيمي مستقل</span></div>
      <p className="regulatory-intro">أدخل المتطلبات المعتمدة لكل منشأة. ويمكن للموقع أن يرث إعدادات المنشأة أو يضع استثناءات خاصة به. اختيار السياق يوجّه مساعد HSE.</p>
      {loading ? <p className="regulatory-status">جارٍ تحميل المنشآت...</p> : <>
        <div className="facility-select-grid">
          <label className="regulatory-field">المنشأة المحددة
            <select style={fieldStyle} value={facilityId} onChange={(e) => { setFacilityId(e.target.value); setSiteId(""); }}>
              <option value="">استخدم إعدادات الحساب الافتراضية</option>
              {facilities.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="regulatory-field">موقع العمل / القسم
            <select style={fieldStyle} value={siteId} onChange={(e) => setSiteId(e.target.value)} disabled={!facilityId}>
              <option value="">كل المنشأة</option>
              {sites.map((item) => <option key={item.id} value={item.id}>{item.name}{item.department ? " — " + item.department : ""}</option>)}
            </select>
          </label>
        </div>
        {selectedFacility && <div className="facility-active"><span>السياق النشط للمساعد</span><b>{selectedFacility.name}{selectedSite ? " / " + selectedSite.name : ""}</b><small>{selectedFacility.country} · {selectedFacility.sector || "القطاع غير محدد"}</small></div>}
        <div className="facility-forms">
          <form className="facility-form" onSubmit={addFacility}>
            <h3>+ إنشاء منشأة جديدة</h3>
            <label className="regulatory-field">اسم المنشأة<input style={fieldStyle} required minLength={2} maxLength={120} value={facilityName} onChange={(e) => setFacilityName(e.target.value)} placeholder="مثال: مصنع الإنتاج الرئيسي" /></label>
            {profileFields(facilityForm, updateFacilityForm)}
            <button className="primary-btn" type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : "إنشاء المنشأة وحفظ ملفها"}</button>
          </form>
          <form className="facility-form" onSubmit={addSite}>
            <h3>+ إضافة موقع عمل</h3>
            <label className="regulatory-field">اسم الموقع<input style={fieldStyle} required minLength={2} maxLength={120} value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="مثال: ورشة الصيانة" /></label>
            <label className="regulatory-field">القسم<input style={fieldStyle} value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="الصيانة، الإنتاج، التخزين..." /></label>
            <label className="regulatory-field">وصف الموقع<input style={fieldStyle} value={locationDescription} onChange={(e) => setLocationDescription(e.target.value)} placeholder="مبنى أو منطقة العمل (اختياري)" /></label>
            <button className="primary-btn" type="submit" disabled={saving || !facilityId}>{saving ? "جارٍ الحفظ..." : "إضافة الموقع"}</button>
          </form>
        </div>
        {selectedFacility && <form className="facility-form facility-profile-editor" onSubmit={saveFacility}>
          <h3>الملف التنظيمي للمنشأة: {selectedFacility.name}</h3>
          {profileFields(facilityForm, updateFacilityForm)}
          <button className="primary-btn" type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : "حفظ ملف المنشأة"}</button>
        </form>}
        {selectedSite && <form className="facility-form facility-profile-editor" onSubmit={saveSite}>
          <h3>استثناءات الموقع: {selectedSite.name}</h3>
          <p className="regulatory-footnote">أي حقل تتركه فارغاً يرث قيمة المنشأة. املأ فقط ما يختلف على مستوى هذا الموقع.</p>
          {profileFields(siteForm, updateSiteForm, true)}
          <button className="primary-btn" type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : "حفظ إعدادات الموقع"}</button>
        </form>}
        {(selectedFacility || selectedSite) && <div className="facility-danger"><button type="button" onClick={removeSite} disabled={!selectedSite}>حذف الموقع المحدد</button><button type="button" onClick={removeFacility} disabled={!selectedFacility}>حذف المنشأة ومواقعها</button></div>}
      </>}
      {notice && <p className="regulatory-status" role="status">{notice}</p>}
      <p className="regulatory-footnote">لا تُدخل بيانات سرية. لا تعتبر OSHA تشريعاً سعودياً، ولا ISO إلزامياً تلقائياً. أدخل مصفوفة المخاطر المعتمدة كما هي؛ عند غيابها لا ينشئ المساعد درجات من تلقاء نفسه.</p>
    </section>
  );
}
