import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, CalendarDays, Home, LineChart, Mic, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import {
  Advice,
  Transaction,
  TransactionInput,
  TransactionType,
  getAdvice,
  getMonthlySummary,
  getTransactions,
  getWeeklySummary,
  removeTransaction,
  saveTransaction
} from "@/lib/finance-api";

declare global {
  interface Window {
    Chart?: new (ctx: CanvasRenderingContext2D, config: Record<string, unknown>) => { destroy: () => void };
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    SpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

type Tab = "home" | "transactions" | "analysis" | "add";
type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<{ 0: { transcript: string } }> }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
};

const expenseCategories = ["إيجار", "طعام", "مواصلات", "فواتير", "ترفيه", "تعليم", "صحة", "أخرى"];
const incomeCategories = ["راتب", "عمل حر", "استثمار", "أخرى"];
const savingCategories = ["ادخار", "أخرى"];
const typeLabels: Record<TransactionType, string> = { income: "دخل", expense: "مصروف", saving: "ادخار" };
const typeTone: Record<TransactionType, string> = { income: "text-emerald-700 bg-emerald-50", expense: "text-rose-700 bg-rose-50", saving: "text-blue-700 bg-blue-50" };
// لون موحّد لكل نوع معاملة، يُستخدم في كل الرسومات البيانية بالتطبيق حتى لا يختلط الدخل بالمصروف بصريًا
const TYPE_COLORS: Record<TransactionType, string> = { income: "#1a7a5e", expense: "#ef4444", saving: "#2563eb" };
// ألوان الفئات داخل رسم "توزيع المصروفات" فقط (لا تشمل لون الدخل الأخضر ولا لون المصروف الأحمر حتى لا تتشابه مع لوني الدخل/المصروف)
const CATEGORY_PALETTE = ["#f59e0b", "#8b5cf6", "#06b6d4", "#84cc16", "#ea580c", "#0ea5e9", "#d946ef", "#64748b"];

const emptyForm: TransactionInput = {
  amount: 0,
  type: "expense",
  category: "طعام",
  description: "",
  date: new Date().toISOString().slice(0, 10)
};

function money(value = 0) {
  return new Intl.NumberFormat("ar-SA", { style: "currency", currency: "SAR", maximumFractionDigits: 0 }).format(value);
}

function categoryOptions(type: TransactionType) {
  if (type === "income") return incomeCategories;
  if (type === "saving") return savingCategories;
  return expenseCategories;
}

function parseArabicNumberWords(text: string) {
  const normalized = text.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[،,]/g, " ");
  const direct = normalized.match(/\d+(?:\.\d+)?/);
  if (direct) return Number(direct[0]);
  const words: Record<string, number> = {
    واحد: 1, واحدة: 1, اثنين: 2, اتنين: 2, ثلاثة: 3, ثلاثه: 3, أربعة: 4, اربعة: 4, خمسة: 5, خمسه: 5,
    عشرة: 10, عشره: 10, عشرين: 20, ثلاثين: 30, اربعين: 40, أربعين: 40, خمسين: 50, ستين: 60, سبعين: 70,
    ثمانين: 80, تسعين: 90, مية: 100, مئه: 100, مئة: 100, ميتين: 200, ألف: 1000, الف: 1000
  };
  for (const [word, value] of Object.entries(words)) if (normalized.includes(word)) return value;
  return 0;
}

function parseVoice(text: string, current: TransactionInput): TransactionInput {
  const normalized = text.trim();
  const type: TransactionType = /دخل|راتب|استلم|قبض/.test(normalized) ? "income" : /ادخار|وفر|توفير/.test(normalized) ? "saving" : "expense";
  const categories = categoryOptions(type);
  const category = categories.find((cat) => normalized.includes(cat)) ?? (type === "income" ? "راتب" : type === "saving" ? "ادخار" : "أخرى");
  return {
    ...current,
    type,
    category,
    amount: parseArabicNumberWords(normalized) || current.amount,
    description: normalized,
    date: new Date().toISOString().slice(0, 10)
  };
}

function StatCard({ title, value, hint, tone }: { title: string; value: string; hint: string; tone: string }) {
  return <div className={`rounded-3xl p-4 shadow-sm border bg-white/85 ${tone} animate-soft-rise`}>
    <p className="text-sm opacity-80">{title}</p>
    <p className="mt-2 text-2xl font-extrabold tracking-tight">{value}</p>
    <p className="mt-1 text-xs opacity-70">{hint}</p>
  </div>;
}

function ChartCanvas({ type, labels, datasets }: { type: "doughnut" | "bar" | "line"; labels: string[]; datasets: Array<Record<string, unknown>> }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!ref.current || !window.Chart) return undefined;
    const chart = new window.Chart(ref.current.getContext("2d")!, {
      type,
      data: { labels, datasets },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom", labels: { font: { family: "Tajawal" } } } }, scales: type === "doughnut" ? undefined : { y: { beginAtZero: true } } }
    });
    return () => chart.destroy();
  }, [type, labels.join("|"), JSON.stringify(datasets)]);
  return <canvas ref={ref} aria-label="رسم بياني" />;
}

function AdviceCard({ item }: { item: Advice }) {
  const cls = item.type === "success" ? "border-emerald-200 bg-emerald-50" : item.type === "warning" ? "border-amber-200 bg-amber-50" : "border-blue-200 bg-blue-50";
  return <div className={`rounded-2xl border p-4 ${cls}`}><p className="font-bold">{item.title}</p><p className="mt-1 text-sm text-slate-700">{item.text}</p></div>;
}

export default function Index() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>("home");
  const [analysisTab, setAnalysisTab] = useState<"weekly" | "monthly">("weekly");
  const [filters, setFilters] = useState({ type: "all", from: "", to: "" });
  const [form, setForm] = useState<TransactionInput>(emptyForm);
  const [editingId, setEditingId] = useState<number | undefined>();
  const [recognized, setRecognized] = useState("");
  const [listening, setListening] = useState(false);

  const transactions = useQuery({ queryKey: ["transactions", filters], queryFn: () => getTransactions(filters) });
  const monthly = useQuery({ queryKey: ["monthly"], queryFn: getMonthlySummary });
  const weekly = useQuery({ queryKey: ["weekly"], queryFn: getWeeklySummary });
  const advice = useQuery({ queryKey: ["advice"], queryFn: getAdvice });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["transactions"] });
    queryClient.invalidateQueries({ queryKey: ["monthly"] });
    queryClient.invalidateQueries({ queryKey: ["weekly"] });
    queryClient.invalidateQueries({ queryKey: ["advice"] });
  };
  const saveMutation = useMutation({ mutationFn: () => saveTransaction(form, editingId), onSuccess: () => { setForm(emptyForm); setEditingId(undefined); setTab("transactions"); refreshAll(); } });
  const deleteMutation = useMutation({ mutationFn: (id: number) => removeTransaction(id), onSuccess: refreshAll });

  const current = monthly.data?.current ?? { income: 0, expense: 0, saving: 0, net: 0, savingRate: 0 };
  const healthText = current.income ? `${current.savingRate.toFixed(1)}%` : "0%";
  const expenseChart = monthly.data?.expenseByCategory ?? [];
  const nav = [
    { id: "home" as Tab, label: "الرئيسية", icon: Home }, { id: "transactions" as Tab, label: "المعاملات", icon: Wallet },
    { id: "analysis" as Tab, label: "التحليل", icon: BarChart3 }, { id: "add" as Tab, label: "إضافة", icon: Plus }
  ];

  const speechErrorMessages: Record<string, string> = {
    "not-allowed": "المتصفح رفض إذن الميكروفون لهذا الموقع تحديدًا. افتح إعدادات الموقع (أيقونة القفل بجانب الرابط) وفعّل الميكروفون من هناك، فتفعيل الإذن من إعدادات التطبيق/النظام وحده لا يكفي إذا كان إذن الموقع نفسه داخل المتصفح مرفوضًا.",
    "service-not-allowed": "خدمة التعرف على الصوت من جوجل غير متاحة هنا (شائع داخل تطبيقات WebView أو نسخة PWA مثبّتة لا تدعم Web Speech API). جرّب فتح نفس الرابط داخل متصفح Chrome مباشرة بدل التطبيق المثبّت.",
    "audio-capture": "لم يتم العثور على ميكروفون فعلي، أو أن تطبيقًا آخر يستخدمه حاليًا.",
    "network": "تعذّر الاتصال بخدمة التعرف على الصوت (تحتاج إنترنت فعّال أثناء الاستماع).",
    "no-speech": "لم يتم رصد أي كلام، حاول التحدث بعد الضغط مباشرة."
  };

  async function startVoice() {
    if (location.protocol !== "https:" && location.hostname !== "localhost") {
      setRecognized("الميكروفون يعمل فقط عبر رابط https أو على localhost.");
      return;
    }
    const Speech = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Speech) { setRecognized("هذا المتصفح/التطبيق لا يدعم Web Speech API. جرّب فتح الرابط في Chrome مباشرة."); return; }

    // نطلب إذن الميكروفون صراحة أولاً؛ هذا يكشف سبب الفشل الحقيقي بدل فشل صامت من SpeechRecognition
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
    } catch (err) {
      const name = (err as { name?: string })?.name ?? "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setRecognized("تم رفض إذن الميكروفون من المتصفح لهذا الموقع. افتح إعدادات الموقع من شريط العنوان وفعّل الميكروفون يدويًا (إذن نظام التشغيل وحده لا يكفي).");
      } else if (name === "NotFoundError") {
        setRecognized("لا يوجد ميكروفون متاح على الجهاز.");
      } else {
        setRecognized(`تعذر الوصول للميكروفون: ${name || "خطأ غير معروف"}`);
      }
      return;
    }

    const recognition = new Speech();
    recognition.lang = "ar-SA";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => setRecognized("");
    recognition.onresult = (event) => {
      const text = event.results[0][0].transcript;
      setRecognized(text);
      setForm((old) => parseVoice(text, old));
    };
    recognition.onend = () => setListening(false);
    recognition.onerror = (event) => {
      setListening(false);
      const code = event.error ?? "";
      setRecognized(speechErrorMessages[code] ?? `تعذر التعرف على الصوت (${code || "خطأ غير معروف"}), حاول مرة أخرى.`);
    };
    setListening(true);
    recognition.start();
  }

  function editTransaction(tx: Transaction) {
    setEditingId(tx.id);
    setForm({ amount: tx.amount, type: tx.type, category: tx.category, description: tx.description, date: tx.date });
    setTab("add");
  }

  const monthlyDatasets = useMemo(() => ([
    { label: "الدخل", data: monthly.data?.months.map((m) => m.income) ?? [], backgroundColor: TYPE_COLORS.income },
    { label: "المصروف", data: monthly.data?.months.map((m) => m.expense) ?? [], backgroundColor: TYPE_COLORS.expense },
    { label: "الادخار", data: monthly.data?.months.map((m) => m.saving) ?? [], backgroundColor: TYPE_COLORS.saving }
  ]), [monthly.data]);

  return <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,#d9f7e8,transparent_34%),linear-gradient(180deg,#f0faf5,#ffffff)] pb-24 text-slate-900" dir="rtl">
    <header className="sticky top-0 z-20 border-b border-emerald-100 bg-white/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
        <div><p className="text-sm text-emerald-700">مدبّر البيت</p><h1 className="text-xl font-extrabold">إدارة ماليات المنزل</h1></div>
        <button onClick={() => setTab("add")} className="rounded-full bg-primary px-4 py-2 text-sm font-bold text-primary-foreground shadow-lg shadow-emerald-900/10">+ معاملة</button>
      </div>
    </header>

    <section className="mx-auto max-w-6xl px-4 py-5">
      {tab === "home" && <div className="space-y-5">
        <div className="rounded-[2rem] bg-gradient-to-br from-[#1a7a5e] to-[#2563eb] p-5 text-white shadow-xl shadow-emerald-900/15 animate-soft-rise">
          <p className="text-white/75">ملخص الشهر الحالي</p><h2 className="mt-2 text-3xl font-extrabold">صافيك: {money(current.net)}</h2>
          <div className="mt-4 h-3 overflow-hidden rounded-full bg-white/20"><div className="h-full rounded-full bg-white" style={{ width: `${Math.min(100, Math.max(3, current.savingRate))}%` }} /></div>
          <p className="mt-2 text-sm text-white/85">مؤشر الصحة المالية: نسبة الادخار {healthText}</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3"><StatCard title="إجمالي الدخل" value={money(current.income)} hint="خلال الشهر" tone="text-emerald-800" /><StatCard title="إجمالي المصروفات" value={money(current.expense)} hint="كل الفئات" tone="text-rose-800" /><StatCard title="صافي الادخار" value={money(current.saving)} hint="المسجل كادخار" tone="text-blue-800" /></div>
        <div className="grid gap-4 lg:grid-cols-[0.85fr_1.15fr]">
          <div className="rounded-3xl border bg-white p-4 shadow-sm"><h3 className="font-extrabold">توزيع المصروفات</h3><div className="mt-3 h-72">{expenseChart.length ? <ChartCanvas type="doughnut" labels={expenseChart.map((x) => x.category)} datasets={[{ data: expenseChart.map((x) => x.total), backgroundColor: CATEGORY_PALETTE }]} /> : <p className="pt-20 text-center text-muted-foreground">لا توجد مصروفات بعد</p>}</div></div>
          <div className="rounded-3xl border bg-white p-4 shadow-sm"><h3 className="font-extrabold">مقارنة آخر 6 أشهر</h3><div className="mt-3 h-72"><ChartCanvas type="bar" labels={monthly.data?.months.map((m) => m.month) ?? []} datasets={monthlyDatasets} /></div></div>
        </div>
        <div className="grid gap-3 md:grid-cols-3">{(advice.data?.advice ?? []).map((item) => <AdviceCard key={item.title} item={item} />)}</div>
      </div>}

      {tab === "transactions" && <div className="space-y-4">
        <div className="rounded-3xl border bg-white p-4 shadow-sm"><h2 className="text-2xl font-extrabold">المعاملات</h2><div className="mt-4 grid gap-3 sm:grid-cols-3"><select className="rounded-2xl border p-3" value={filters.type} onChange={(e) => setFilters((f) => ({ ...f, type: e.target.value }))}><option value="all">كل الأنواع</option><option value="income">دخل</option><option value="expense">مصروف</option><option value="saving">ادخار</option></select><input className="rounded-2xl border p-3" type="date" value={filters.from} onChange={(e) => setFilters((f) => ({ ...f, from: e.target.value }))} /><input className="rounded-2xl border p-3" type="date" value={filters.to} onChange={(e) => setFilters((f) => ({ ...f, to: e.target.value }))} /></div></div>
        <div className="space-y-3">{transactions.data?.transactions.map((tx) => <article key={tx.id} className="flex items-center justify-between gap-3 rounded-3xl border bg-white p-4 shadow-sm"><div><span className={`rounded-full px-3 py-1 text-xs font-bold ${typeTone[tx.type]}`}>{typeLabels[tx.type]}</span><h3 className="mt-2 font-extrabold">{tx.category} — {money(tx.amount)}</h3><p className="text-sm text-muted-foreground">{tx.description || "بدون وصف"} · {tx.date}</p></div><div className="flex gap-2"><button className="rounded-2xl border p-2" onClick={() => editTransaction(tx)}><Pencil size={18} /></button><button className="rounded-2xl border border-rose-200 p-2 text-rose-600" onClick={() => deleteMutation.mutate(tx.id)}><Trash2 size={18} /></button></div></article>)}{!transactions.data?.transactions.length && <div className="rounded-3xl border border-dashed bg-white p-8 text-center text-muted-foreground">لا توجد معاملات مطابقة. أضف أول معاملة الآن.</div>}</div>
      </div>}

      {tab === "analysis" && <div className="space-y-4">
        <div className="flex rounded-2xl bg-emerald-50 p-1"><button onClick={() => setAnalysisTab("weekly")} className={`flex-1 rounded-xl p-3 font-bold ${analysisTab === "weekly" ? "bg-white shadow" : ""}`}>أسبوعي</button><button onClick={() => setAnalysisTab("monthly")} className={`flex-1 rounded-xl p-3 font-bold ${analysisTab === "monthly" ? "bg-white shadow" : ""}`}>شهري</button></div>
        {analysisTab === "weekly" ? <div className="space-y-4"><div className="grid gap-3 md:grid-cols-2"><StatCard title="مصروف الأسبوع الحالي" value={money(weekly.data?.currentWeek.expense ?? 0)} hint="مقارنة بالأسبوع الماضي" tone="text-rose-800" /><StatCard title="مصروف الأسبوع الماضي" value={money(weekly.data?.previousWeek.expense ?? 0)} hint="مرجع المقارنة" tone="text-slate-800" /></div><div className="rounded-3xl border bg-white p-4"><h3 className="font-extrabold">أعلى 3 فئات إنفاقًا</h3><div className="mt-3 grid gap-2">{(weekly.data?.topCategories ?? []).map((x) => <div key={x.category} className="flex justify-between rounded-2xl bg-emerald-50 p-3"><span>{x.category}</span><b>{money(x.total)}</b></div>)}</div></div><div className="rounded-3xl border bg-white p-4"><h3 className="font-extrabold">الإنفاق اليومي</h3><div className="mt-3 h-72"><ChartCanvas type="line" labels={weekly.data?.daily.map((d) => d.date.slice(5)) ?? []} datasets={[{ label: "مصروف", data: weekly.data?.daily.map((d) => d.expense) ?? [], borderColor: TYPE_COLORS.expense, backgroundColor: "rgba(239,68,68,.12)", tension: 0.35, fill: true }]} /></div></div></div> : <div className="space-y-4"><div className="grid gap-3 md:grid-cols-2"><StatCard title="أفضل شهر" value={monthly.data?.bestMonth?.month ?? "—"} hint={money(monthly.data?.bestMonth?.net ?? 0)} tone="text-emerald-800" /><StatCard title="أصعب شهر" value={monthly.data?.worstMonth?.month ?? "—"} hint={money(monthly.data?.worstMonth?.net ?? 0)} tone="text-amber-800" /></div><div className="rounded-3xl border bg-white p-4"><h3 className="font-extrabold">ملخص كل شهر</h3><div className="mt-3 h-80"><ChartCanvas type="bar" labels={monthly.data?.months.map((m) => m.month) ?? []} datasets={monthlyDatasets} /></div></div></div>}
      </div>}

      {tab === "add" && <form className="mx-auto max-w-2xl space-y-4 rounded-[2rem] border bg-white p-5 shadow-sm" onSubmit={(e) => { e.preventDefault(); saveMutation.mutate(); }}>
        <h2 className="text-2xl font-extrabold">{editingId ? "تعديل معاملة" : "إضافة معاملة"}</h2>
        <button type="button" onClick={startVoice} className={`flex w-full items-center justify-center gap-3 rounded-3xl p-5 text-lg font-extrabold text-white shadow-lg ${listening ? "bg-rose-500" : "bg-gradient-to-l from-[#1a7a5e] to-[#2563eb]"}`}><Mic /> {listening ? "أستمع الآن..." : "إدخال بالصوت"}</button>
        <div className="rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-900">النص المُعرَّف: {recognized || "مثال: أضف مصروف مية ريال طعام"}</div>
        <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-2"><span>النوع</span><select className="w-full rounded-2xl border p-3" value={form.type} onChange={(e) => { const type = e.target.value as TransactionType; setForm((f) => ({ ...f, type, category: categoryOptions(type)[0] })); }}><option value="expense">مصروف</option><option value="income">دخل</option><option value="saving">ادخار</option></select></label><label className="space-y-2"><span>المبلغ</span><input className="w-full rounded-2xl border p-3" type="number" min="1" value={form.amount || ""} onChange={(e) => setForm((f) => ({ ...f, amount: Number(e.target.value) }))} required /></label><label className="space-y-2"><span>الفئة</span><select className="w-full rounded-2xl border p-3" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>{categoryOptions(form.type).map((cat) => <option key={cat}>{cat}</option>)}</select></label><label className="space-y-2"><span>التاريخ</span><input className="w-full rounded-2xl border p-3" type="date" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} required /></label></div>
        <label className="space-y-2 block"><span>الوصف</span><textarea className="min-h-24 w-full rounded-2xl border p-3" value={form.description} onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))} placeholder="ملاحظة قصيرة عن المعاملة" /></label>
        <button className="w-full rounded-2xl bg-primary p-4 font-extrabold text-primary-foreground disabled:opacity-60" disabled={saveMutation.isPending}>{saveMutation.isPending ? "جارٍ الحفظ..." : editingId ? "حفظ التعديل" : "إضافة المعاملة"}</button>
      </form>}
    </section>

    <nav className="fixed inset-x-0 bottom-0 z-30 border-t bg-white/95 backdrop-blur-xl"><div className="mx-auto grid max-w-md grid-cols-4 gap-1 px-2 py-2">{nav.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => setTab(id)} className={`rounded-2xl px-2 py-2 text-xs font-bold transition ${tab === id ? "bg-primary text-primary-foreground shadow" : "text-slate-500"}`}><Icon className="mx-auto mb-1" size={20} />{label}</button>)}</div></nav>
  </main>;
}
