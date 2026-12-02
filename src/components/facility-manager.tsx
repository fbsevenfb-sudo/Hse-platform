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

const defaultCountry = "المملكة العربية السعودية";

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
  const [sector, setSector] = useState("");
  const [country, setCountry] = useState(defaultCountry);
  const [siteName, setSiteName] = useState("");
  const [department, setDepartment] = useState("");
  const [locationDescription, setLocationDescription] = useState("");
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
      onContextChange(undefined, "السياق الافتراضي للحساب");
      return;
    }
    const overrides = selectedSite?.regulatory_overrides ?? {};
    const profile: HSERegulatoryProfile = {
      country: typeof overrides.country === "string" ? overrides.country : selectedFacility.country,
      sector: typeof overrides.sector === "string" ? overrides.sector : selectedFacility.sector,
      regulator: typeof overrides.regulator === "string" ? overrides.regulator : selectedFacility.regulator,
      companyRequirements: [
        selectedFacility.company_requirements,
        selectedSite ? "الموقع المحدد: " + selectedSite.name : "",
        selectedSite?.department ? "القسم: " + selectedSite.department : "",
        selectedSite?.location_description ? "وصف الموقع: " + selectedSite.location_description : "",
        typeof overrides.companyRequirements === "string" ? overrides.companyRequirements : "",
      ].filter(Boolean).join("\n"),
      riskMatrix: typeof overrides.riskMatrix === "string" ? overrides.riskMatrix : selectedFacility.risk_matrix,
      standards: Array.isArray(overrides.standards)
        ? overrides.standards.filter((item): item is string => typeof item === "string")
        : selectedFacility.standards,
    };
    onContextChange(profile, selectedFacility.name + (selectedSite ? " / " + selectedSite.name : ""));
  }, [selectedFacility, selectedSite, onContextChange]);

  async function addFacility(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!facilityName.trim()) return;
    setSaving(true); setNotice("");
    const { data, error } = await supabase.from("hse_facilities").insert({
      owner_id: userId, name: facilityName.trim(), country: country.trim() || defaultCountry,
      sector: sector.trim(), standards: ["OSHA", "ISO"],
    }).select("id,name,country,sector,regulator,company_requirements,risk_matrix,standards").single();
    if (error) setNotice("تعذر إنشاء المنشأة: " + error.message);
    else {
      const row = data as Facility;
      setFacilities((current) => [...current, row]);
      setFacilityId(row.id); setSiteId(""); setFacilityName(""); setSector("");
      setNotice("تم إنشاء المنشأة. أضف مواقع العمل التابعة لها.");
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
      setNotice("تمت إضافة موقع العمل وربطه بالمنشأة.");
    }
    setSaving(false);
  }

  async function removeSite() {
    if (!selectedSite || !window.confirm("هل تريد حذف موقع العمل المحدد؟")) return;
    const { error } = await supabase.from("hse_sites").delete().eq("id", selectedSite.id);
    if (error) setNotice("تعذر حذف الموقع: " + error.message);
    else { setSites((current) => current.filter((item) => item.id !== selectedSite.id)); setSiteId(""); setNotice("تم حذف الموقع."); }
  }

  async function removeFacility() {
    if (!selectedFacility || !window.confirm("سيتم حذف المنشأة ومواقعها التابعة. هل تريد المتابعة؟")) return;
    const { error } = await supabase.from("hse_facilities").delete().eq("id", selectedFacility.id);
    if (error) setNotice("تعذر حذف المنشأة: " + error.message);
    else {
      const remaining = facilities.filter((item) => item.id !== selectedFacility.id);
      setFacilities(remaining); setFacilityId(remaining[0]?.id ?? ""); setSiteId("");
      setNotice("تم حذف المنشأة ومواقعها التابعة.");
    }
  }

  const fieldStyle = { width: "100%", background: "#0d1310", color: "#edf2ee", border: "1px solid #344238", borderRadius: 8, padding: "10px 12px", font: "inherit", fontSize: 13 } as const;

  return (
    <section className="work-panel facility-panel" id="facilities">
      <div className="panel-heading"><div><span className="eyebrow">FACILITIES & SITES</span><h2>المنشآت ومواقع العمل</h2></div><span className="soft-pill">سياق مستقل لكل منشأة</span></div>
      <p className="regulatory-intro">أنشئ منشآتك ومواقعها. اختيار منشأة أو موقع يوجّه سياق مساعد HSE في المحادثة التالية. الحساب الحالي يدير منشآته الخاصة فقط.</p>
      {loading ? <p className="regulatory-status">جارٍ تحميل المنشآت...</p> : (
        <>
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
              <h3>+ إنشاء منشأة</h3>
              <label className="regulatory-field">اسم المنشأة<input style={fieldStyle} required minLength={2} maxLength={120} value={facilityName} onChange={(e) => setFacilityName(e.target.value)} placeholder="مثال: مصنع الإنتاج الرئيسي" /></label>
              <label className="regulatory-field">الدولة<input style={fieldStyle} value={country} onChange={(e) => setCountry(e.target.value)} /></label>
              <label className="regulatory-field">القطاع<input style={fieldStyle} value={sector} onChange={(e) => setSector(e.target.value)} placeholder="صناعي، إنشاءات، مختبرات..." /></label>
              <button className="primary-btn" type="submit" disabled={saving}>{saving ? "جارٍ الحفظ..." : "حفظ المنشأة"}</button>
            </form>
            <form className="facility-form" onSubmit={addSite}>
              <h3>+ إضافة موقع عمل</h3>
              <label className="regulatory-field">اسم الموقع<input style={fieldStyle} required minLength={2} maxLength={120} value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="مثال: ورشة الصيانة" /></label>
              <label className="regulatory-field">القسم<input style={fieldStyle} value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="الصيانة، الإنتاج، التخزين..." /></label>
              <label className="regulatory-field">وصف الموقع<input style={fieldStyle} value={locationDescription} onChange={(e) => setLocationDescription(e.target.value)} placeholder="مبنى أو منطقة العمل (اختياري)" /></label>
              <button className="primary-btn" type="submit" disabled={saving || !facilityId}>{saving ? "جارٍ الحفظ..." : "إضافة الموقع"}</button>
            </form>
          </div>
          {(selectedFacility || selectedSite) && <div className="facility-danger"><button type="button" onClick={removeSite} disabled={!selectedSite}>حذف الموقع المحدد</button><button type="button" onClick={removeFacility} disabled={!selectedFacility}>حذف المنشأة ومواقعها</button></div>}
        </>
      )}
      {notice && <p className="regulatory-status" role="status">{notice}</p>}
      <p className="regulatory-footnote">لا تضف بيانات سرية أو تفاصيل أمنية حساسة. حذف المنشأة يحذف مواقعها التابعة. مشاركة المنشآت مع أعضاء آخرين ستُضاف في مرحلة صلاحيات الشركات.</p>
    </section>
  );
}
