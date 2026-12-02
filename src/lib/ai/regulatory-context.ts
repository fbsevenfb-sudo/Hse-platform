export type HSERegulatoryProfile = {
  country?: string;
  sector?: string;
  regulator?: string;
  companyRequirements?: string;
  riskMatrix?: string;
  standards?: string[];
};

const MAX_CONTEXT_LENGTH = 1200;

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, MAX_CONTEXT_LENGTH) : "";
}

export function buildRegulatoryContext(profile?: HSERegulatoryProfile): string {
  const country = clean(profile?.country) || "المملكة العربية السعودية";
  const sector = clean(profile?.sector);
  const regulator = clean(profile?.regulator);
  const companyRequirements = clean(profile?.companyRequirements);
  const riskMatrix = clean(profile?.riskMatrix);
  const standards = Array.isArray(profile?.standards)
    ? profile.standards.filter((item): item is string => typeof item === "string").slice(0, 12).map((item) => item.trim()).filter(Boolean)
    : [];

  const isSaudi = /السعودية|saudi|ksa/i.test(country);
  const lines = [
    "السياق التنظيمي للمحادثة:",
    "- الدولة الافتراضية: " + country + ".",
    "- لا تعتبر الدولة أو القطاع أو الجهة التنظيمية المحددة دليلاً كافياً وحده على انطباق مادة قانونية بعينها.",
    "- تحقّق من نطاق التطبيق، آخر إصدار ساري، والجهة المختصة قبل وصف أي متطلب بأنه إلزامي.",
    "- ميّز دائماً بين التشريع/اللائحة الملزمة، والمعيار الفني، والإرشاد، ومتطلبات العميل أو المنشأة.",
    "- OSHA مرجع أمريكي، وISO معايير دولية؛ لا تعرضهما تلقائياً كتشريعات سعودية ملزمة. استخدمهما كمعايير أو أطر مرجعية عندما ينطبق نطاقهما أو تتبناهما المنشأة/العقد.",
    "- عند غياب نص موثوق أو تعذر التحقق من حداثته، صرّح بذلك ولا تخترع رقم مادة أو بند أو حد تعرض.",
    "- إذا تعارضت متطلبات، لا تفترض أن معياراً اختيارياً يلغي تشريعاً ملزماً؛ اطلب مراجعة مسؤول الامتثال/السلامة والجهة المخولة.",
    ...(isSaudi ? [
      "- للسعودية: ابدأ بتحديد النظام واللائحة والجهة السعودية المختصة بحسب النشاط والقطاع والموقع، ولا تفترض أن جهة واحدة تغطي جميع المنشآت.",
      "- لا تنسب اشتراطاً إلى وزارة أو هيئة سعودية دون مصدر رسمي محدد وساري.",
    ] : []),
    sector ? "- القطاع: " + sector : "- القطاع: غير محدد؛ اسأل عنه إذا كان يغيّر المتطلبات.",
    regulator ? "- الجهة التنظيمية التي حددها المستخدم: " + regulator : "- الجهة التنظيمية: غير محددة؛ لا تخمّنها.",
    standards.length ? "- المعايير التي حددها المستخدم: " + standards.join("، ") : "- المعايير المرجعية: OSHA وISO والمعايير الدولية عند الحاجة، مع توضيح طبيعتها ونطاقها.",
    companyRequirements ? "- متطلبات المنشأة/العميل التي زوّد بها المستخدم: " + companyRequirements : "- لم تُزوّد متطلبات خاصة بالمنشأة؛ لا تفترض وجودها.",
    riskMatrix ? "- مصفوفة المخاطر المعتمدة: " + riskMatrix : "- لم تُزوّد مصفوفة مخاطر؛ لا تخترع درجات أو حدود قبول، واستخدم وصفاً نوعياً مؤقتاً.",
    "- هذا السياق افتراضي قابل للتعديل لكل منشأة/مشروع، ولا يحل محل مراجعة مسؤول HSE أو الشؤون القانونية أو الجهة المختصة.",
  ];
  return lines.join("\n");
}
