import { SettingsPanel, type ShoppingProfile, type NotificationPreference, type UserLLMConfig } from "./ShoppingSettings";
import { useShoppingAction } from "./useShoppingAction";
import { ArrowLeft, Bell, Camera, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, Compass, Crown, Clock3, FileText, Download, GripVertical, ImageDown, ListFilter, Printer, ExternalLink, MessageSquareWarning, Save, Settings, History, Heart, Link2, LifeBuoy, LogOut, Loader2, Plus, Receipt, Search, Share2, MessageSquare, ShieldCheck, ShoppingBag, Sparkles, Trash2, Upload, Users, UserRound } from "lucide-react";
import { CSSProperties, FormEvent, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { BrandMark } from "./BrandArt";
import { AccountHome, CommerceSearchResponse, ConsumerNotification, ConsumerProduct, ContentDetailPage, CopilotChatResponse, Dashboard, DiscoverPage, FloatingNotifications, MobileNav, SavedGroup, SavedItem, SharedDecisionPage } from "./ConsumerHub";
import { SavedPage, MessagesPage } from "./ShoppingLibrary";
import { ProductDetail } from "./ProductDetail";
import { ShoppingCopilotPage } from "./ShoppingCopilot";
import { MarkdownContent } from "./MarkdownContent";
import { date, money, request, RequestFailure } from "./shoppingClient";
import { PurchaseCenter, SavingsCenter, type Monitor, type Purchase } from "./ShoppingCenters";
import { apiUrl } from "./runtime";

type Product = ConsumerProduct;
type ParsedLink = {
  product: Product;
  message: string;
  fetch_status: string;
  fallback_actions: string[];
};
type LinkRecovery = ParsedLink & { submittedUrl: string };
type ProductLinkSource = {
  provider: string;
  kind: string;
  status: string;
  product_ref: string;
  product: Product;
  source_url: string;
  message: string;
};
type ProductLinkAggregate = {
  product_ref: string;
  detail_url: string;
  product: Product;
  sources: ProductLinkSource[];
  source_statuses: Array<{ provider: string; status: string; count?: number; error?: string; message?: string }>;
  message: string;
  fetch_status: string;
  fallback_actions: string[];
};
type ShoppingDraft = {
  version: 1;
  goal: string;
  budget: number;
  products: Product[];
  updated_at: string;
};
type Decision = {
  task_id: string;
  status: string;
  result: {
    best_index: number | null;
    recommendation: string;
    recommendation_reason: string;
    summary: string;
    comparison_rows: Array<{
      index: number;
      title: string;
      platform: string;
      model: string;
      same_item_relation: string;
      same_item_confidence: number;
      final_price: number;
      value_score: number;
      risk_level: string;
      suitable_for_user: boolean;
    }>;
    price_breakdowns: Array<{ final_price: number }>;
    risk_reports: Array<{ overall_risk: string; reasons: string[] }>;
    report_markdown: string;
    orchestration?: ShoppingOrchestration;
    follow_up_questions?: FollowUpQuestion[];
    tool_plan?: ToolPlanStep[];
  };
  events: Array<{
    node?: string;
    agent?: string;
    status?: string;
    content?: string;
    timestamp?: string;
  }>;
};
type FollowUpQuestion = {
  question_id: string;
  scope: string;
  product_index?: number | null;
  field: string;
  severity: string;
  question: string;
  suggested_tool: string;
};
type ToolPlanStep = {
  step_id: string;
  tool: string;
  status: string;
  purpose: string;
  input_schema?: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
};
type OrchestrationAction = {
  action_id: string;
  type: "complete_missing_info" | "create_price_monitor" | "open_purchase_record" | "save_comparison" | string;
  label: string;
  status: string;
  reason: string;
  product_index?: number | null;
  target_price?: number;
  monitor_days?: number;
  paid_price?: number;
  missing_fields?: FollowUpQuestion[];
};
type ShoppingOrchestration = {
  schema_version: string;
  status: string;
  mode: string;
  recommendation: string;
  best_index: number | null;
  missing_information: FollowUpQuestion[];
  follow_up_questions: FollowUpQuestion[];
  tool_plan: ToolPlanStep[];
  actions: OrchestrationAction[];
  progress: Array<{ step: string; status: string; detail: string }>;
  interface_contracts?: Record<string, unknown>;
};
type Capture = {
  capture_id: string;
  status: string;
  product: Product;
  source: string;
  captured_at: string;
};
type Notification = ConsumerNotification;
type SavedReport = {
  report_id: string;
  task_id: string;
  goal: string;
  products: Product[];
  result: Decision["result"];
  created_at: string;
};
type SavedComparison = {
  comparison_id: string;
  name: string;
  products: Product[];
  updated_at: string;
};
type View = "discover" | "copilot" | "analyze" | "monitors" | "purchases" | "saved" | "messages" | "account" | "profile" | "history" | "family" | "settings" | "security" | "membership";
type AnalyzeTab = "overview" | "products" | "compare" | "report" | "capture";
type ToastNotice = { id: string; text: string; tone: "success" | "error"; autoDismissMs?: number };

/* Demo candidates are intentionally disabled: consumer UI must never imply that example.com prices are real. */
const sample: Product[] = [
  {
    title: "AirPods Pro 2 USB-C 官方旗舰店",
    platform: "京东",
    url: "https://example.com/jd-airpods",
    brand: "Apple",
    model: "AirPods Pro 2",
    sku: "APP2-USBC",
    specs: { 接口: "USB-C", 代次: "第二代" },
    price: 1799,
    coupon: 140,
    platform_discount: 60,
    member_discount: 0,
    subsidy: 0,
    pay_discount: 20,
    shipping: 0,
    gift_value: 0,
    condition: "新品",
    official_store: true,
    return_days: 7,
    warranty_months: 12,
    notes: "官方店铺，适合 iPhone 用户。",
  },
  {
    title: "AirPods Pro 2 Lightning 现货",
    platform: "拼多多",
    url: "https://example.com/pdd-airpods",
    brand: "Apple",
    model: "AirPods Pro 2",
    sku: "APP2-LIGHT",
    specs: { 接口: "Lightning", 代次: "第二代" },
    price: 1488,
    coupon: 80,
    platform_discount: 30,
    member_discount: 0,
    subsidy: 0,
    pay_discount: 0,
    shipping: 0,
    gift_value: 0,
    condition: "新品",
    official_store: false,
    return_days: 7,
    warranty_months: 12,
    notes: "价格更低，但接口和店铺资质需要确认。",
  },
];
const blank = (): Product => ({
  title: "新商品候选",
  platform: "",
  url: "",
  brand: "",
  model: "",
  sku: "",
  specs: {},
  price: 0,
  coupon: 0,
  platform_discount: 0,
  member_discount: 0,
  subsidy: 0,
  pay_discount: 0,
  shipping: 0,
  gift_value: 0,
  condition: "新品",
  official_store: false,
  return_days: 7,
  warranty_months: 12,
  notes: "",
});

function parseSharedProductInput(value: string): { url: string; title: string } {
  const trimmed = value.trim();
  const match = trimmed.match(/https?:\/\/[^\s]+/i);
  const url = String(match?.[0] || trimmed).replace(/[\])}>，。；;！!]+$/, "");
  const quotedTitle = trimmed.match(/[「“\"]([^」”\"]{2,160})[」”\"]/)?.[1] || "";
  return { url, title: quotedTitle.trim() };
}

function hasRecognizedProduct(product: Product): boolean {
  const title = product.title.trim();
  const normalizedTitle = title.toLowerCase().replace(/[\s|·_\-:：]+/g, "");
  const genericTitles = new Set(["pind", "pdd", "pinduoduo", "goods", "item", "jd", "jd.com", "商品详情", "商品页面"]);
  const meaningfulTitle = Boolean(title) && !/^来自\s.+的商品（待确认）$/.test(title) && !genericTitles.has(normalizedTitle);
  const meaningfulSpecs = Object.keys(product.specs || {}).some((key) => key !== "商品ID");
  return meaningfulTitle && (product.price > 0 || Boolean(product.brand || product.model || product.sku || meaningfulSpecs));
}

const riskLabel: Record<string, string> = {
  low: "低风险",
  medium: "中风险",
  high: "高风险",
};
const analyticsSession = sessionStorage.getItem("valuesee-analytics-session") || crypto.randomUUID();
sessionStorage.setItem("valuesee-analytics-session", analyticsSession);

function currentDraftOwner() {
  const token = localStorage.getItem("valuesee-token");
  if (!token) return "guest";
  try {
    const payload = token.split(".")[1];
    const decoded = JSON.parse(decodeURIComponent(Array.from(atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="))).map((character) => `%${character.charCodeAt(0).toString(16).padStart(2, "0")}`).join(""))) as { sub?: string };
    return decoded.sub ? `user:${decoded.sub}` : "guest";
  } catch {
    return "guest";
  }
}

function draftStorageKey(owner: string) {
  return `valuesee-shopping-draft:${owner}`;
}

function readShoppingDraft(owner: string): ShoppingDraft | null {
  try {
    const saved = localStorage.getItem(draftStorageKey(owner));
    if (!saved) return null;
    const draft = JSON.parse(saved) as Partial<ShoppingDraft>;
    if (draft.version !== 1 || !Array.isArray(draft.products)) throw new Error("invalid draft");
    return {
      version: 1,
      goal: typeof draft.goal === "string" ? draft.goal : "",
      budget: Number.isFinite(Number(draft.budget)) ? Math.max(0, Number(draft.budget)) : 0,
      products: draft.products.filter((product): product is Product => Boolean(product && typeof product === "object")).slice(0, 50),
      updated_at: typeof draft.updated_at === "string" ? draft.updated_at : new Date().toISOString(),
    };
  } catch {
    localStorage.removeItem(draftStorageKey(owner));
    return null;
  }
}

function isSameCandidate(left: Product, right: Product) {
  const leftUrl = (left.url || "").trim().toLowerCase();
  const rightUrl = (right.url || "").trim().toLowerCase();
  const leftVariant = (left.sku || left.selected_variant || "").trim().toLowerCase();
  const rightVariant = (right.sku || right.selected_variant || "").trim().toLowerCase();
  if (leftUrl && rightUrl && leftUrl !== rightUrl) return false;
  if (leftVariant || rightVariant) return Boolean(leftVariant && rightVariant && leftUrl === rightUrl && leftVariant === rightVariant);
  return Boolean(leftUrl && rightUrl && leftUrl === rightUrl);
}

function savedKey(product: Product, ref: string) {
  const variant = [product.brand, product.model, product.sku].map(value => value || "").join(":");
  return product.url || (variant !== "::" ? variant : ref || JSON.stringify([product.title, product.platform]));
}

function locationView(): View {
  const supported: View[] = ["discover", "copilot", "analyze", "monitors", "purchases", "saved", "messages", "account", "profile", "history", "family", "settings", "security", "membership"];
  const value = new URLSearchParams(window.location.search).get("view") || window.history.state?.productOrigin;
  return supported.includes(value as View) ? value as View : "discover";
}
function locationSupport() {
  const params = new URLSearchParams(window.location.search);
  return params.get("view") === "purchases" && params.get("section") === "support" ? params.get("ticket") || "" : null;
}

export function App() {
  const [draftOwner, setDraftOwner] = useState(currentDraftOwner);
  const initialDraft = useRef(readShoppingDraft(draftOwner));
  const loadedDraftOwner = useRef(draftOwner);
  const skipDraftSave = useRef(true);
  const [view, setView] = useState<View>(locationView);
  const [supportTarget, setSupportTarget] = useState<string | null>(locationSupport);
  const [previewMessage, setPreviewMessage] = useState("");
  const guideEntry = useRef("");
  const [entryFrom, setEntryFrom] = useState<"monitors" | "purchases" | null>(null);
  useEffect(() => {
    if (view !== "analyze") setEntryFrom(null);
  }, [view]);
  const [analyzeTab, setAnalyzeTab] = useState<AnalyzeTab>(() => { const tab = new URLSearchParams(location.search).get("tab"); return tab === "capture" || tab === "products" ? tab : "overview"; });
  const [goal, setGoal] = useState(initialDraft.current?.goal || "想买一副适合 iPhone 的降噪耳机，预算 1800 元以内");
  const [budget, setBudget] = useState(initialDraft.current?.budget ?? 1800);
  const [products, setProducts] = useState<Product[]>(initialDraft.current?.products || []);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [savedItems, setSavedItems] = useState<SavedItem[]>([]);
  const [savedGroups, setSavedGroups] = useState<SavedGroup[]>([]);
  const [dashboard, setDashboard] = useState<Dashboard>({});
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  const [detailRef, setDetailRef] = useState(() => window.location.pathname.match(/^\/product\/(prd_[a-f0-9]+)$/)?.[1] || "");
  const [contentId, setContentId] = useState(() => window.location.pathname.match(/^\/content\/(content_[a-f0-9]+)$/)?.[1] || "");
  const [publicShare, setPublicShare] = useState<
    | {
        title: string;
        share_type: string;
        payload: Record<string, unknown>;
        expires_at: string;
      }
    | null
    | undefined
  >(undefined);
  const [reports, setReports] = useState<SavedReport[]>([]);
  const [comparisons, setComparisons] = useState<SavedComparison[]>([]);
  const [profile, setProfile] = useState<ShoppingProfile>({
    budget: 1800,
    devices: [],
    brand_preferences: [],
    sensitivities: ["售后", "兼容性"],
    acceptable_risk: "medium",
  });
  const [notificationPreference, setNotificationPreference] = useState<NotificationPreference>({
    email_enabled: true,
    in_app_enabled: true,
    quiet_start: null,
    quiet_end: null,
  });
  const [llmConfig, setLlmConfig] = useState<UserLLMConfig>({ configured: false, enabled: false, base_url: "", model: "gpt-5.6-sol", vision_model: "gpt-5.6-sol", wire_api: "responses" });
  const [url, setUrl] = useState("");
  const linkRequestInFlight = useRef(false);
  const [linkLoading, setLinkLoading] = useState(false);
  const [linkRecovery, setLinkRecovery] = useState<LinkRecovery | null>(null);
  const [linkAggregate, setLinkAggregate] = useState<ProductLinkAggregate | null>(null);
  const [loading, setLoading] = useState(false);
  const [toastNotices, setToastNotices] = useState<ToastNotice[]>([]);
  const message = "";
  const error = "";
  const setMessage = (text: string) => {
    if (!text) {
      setToastNotices((items) => items.filter((item) => item.tone !== "success"));
      return;
    }
    const isOcrNotice = (value: string) =>
      value.startsWith("正在加载本地 OCR") ||
      value.startsWith("正在识别截图") ||
      value.startsWith("本地 OCR") ||
      value.startsWith("截图文字已在") ||
      value.startsWith("截图识别完成");
    setToastNotices((items) => {
      const progress = text.startsWith("正在识别截图");
      const existing = isOcrNotice(text)
        ? items.find((item) => item.tone === "success" && isOcrNotice(item.text))
        : progress
          ? items.find((item) => item.tone === "success" && item.text.startsWith("正在识别截图"))
          : undefined;
      if (existing) return items.map((item) => item.id === existing.id ? { ...item, text, autoDismissMs: isOcrNotice(text) ? 120_000 : item.autoDismissMs } : item);
      if (items.some((item) => item.tone === "success" && item.text === text)) return items;
      return [{ id: crypto.randomUUID(), text, tone: "success" as const, autoDismissMs: isOcrNotice(text) ? 120_000 : undefined }, ...items].slice(0, 5);
    });
  };
  const setError = (text: string) => {
    if (!text) {
      setToastNotices((items) => items.filter((item) => item.tone !== "error"));
      return;
    }
    setToastNotices((items) => items.some((item) => item.tone === "error" && item.text === text) ? items : [{ id: crypto.randomUUID(), text, tone: "error" as const }, ...items].slice(0, 5));
  };
  useEffect(() => {
    if (!toastNotices.length) return;
    const timers = toastNotices.map((item) => window.setTimeout(() => setToastNotices((current) => current.filter((notice) => notice.id !== item.id)), item.autoDismissMs ?? (item.tone === "error" ? 9000 : 6500)));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [toastNotices]);
  const [monitorProduct, setMonitorProduct] = useState(0);
  const [targetPrice, setTargetPrice] = useState(1300);
  const [purchaseProduct, setPurchaseProduct] = useState(0);
  const [paidPrice, setPaidPrice] = useState<string | null>(null);
  const modelSettings = useRef(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [accountName, setAccountName] = useState(localStorage.getItem("valuesee-account-name") || "本地账户");
  const [navigationVariant, setNavigationVariant] = useState("control");
  const [navigationWidth, setNavigationWidth] = useState(() => {
    const stored = localStorage.getItem("valuesee-navigation-width");
    const saved = stored === null ? Number.NaN : Number(stored);
    return Number.isFinite(saved) ? Math.min(340, Math.max(188, saved)) : 236;
  });
  const [navigationCollapsed, setNavigationCollapsed] = useState(() => localStorage.getItem("valuesee-navigation-collapsed") === "true");
  const navigationDrag = useRef<{ startX: number; startWidth: number } | null>(null);
  const navigationDidDrag = useRef(false);

  useEffect(() => {
    localStorage.setItem("valuesee-navigation-width", String(navigationWidth));
    localStorage.setItem("valuesee-navigation-collapsed", String(navigationCollapsed));
  }, [navigationCollapsed, navigationWidth]);

  useEffect(() => {
    function handleNavigationPointerMove(event: globalThis.PointerEvent) {
      if (!navigationDrag.current) return;
      const delta = event.clientX - navigationDrag.current.startX;
      if (Math.abs(delta) > 2) navigationDidDrag.current = true;
      setNavigationWidth(Math.min(340, Math.max(188, navigationDrag.current.startWidth + delta)));
      setNavigationCollapsed(false);
    }
    function handleNavigationPointerUp() {
      navigationDrag.current = null;
      document.body.classList.remove("is-navigation-resizing");
    }
    window.addEventListener("pointermove", handleNavigationPointerMove);
    window.addEventListener("pointerup", handleNavigationPointerUp);
    return () => {
      window.removeEventListener("pointermove", handleNavigationPointerMove);
      window.removeEventListener("pointerup", handleNavigationPointerUp);
    };
  }, []);

  function beginNavigationResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (window.innerWidth <= 980) return;
    event.preventDefault();
    navigationDrag.current = { startX: event.clientX, startWidth: navigationWidth };
    navigationDidDrag.current = false;
    document.body.classList.add("is-navigation-resizing");
  }

  function toggleNavigation() {
    if (navigationDidDrag.current) {
      navigationDidDrag.current = false;
      return;
    }
    setNavigationCollapsed((value) => !value);
  }

  useEffect(() => { if (view !== "settings") modelSettings.current = false; }, [view]);
  const refreshSequence = useRef(0);
  const [recordsError, setRecordsError] = useState("");
  const [libraryStatus, setLibraryStatus] = useState<Record<string, "ready" | "login" | "error">>({});
  const refreshRecords = async () => {
    const sequence = ++refreshSequence.current;
    const owner = currentDraftOwner();
    const failures: string[] = [];
    const tracked = ["saved", "notifications", "profile", "notification-preferences", "llm-config"];
    async function load<T>(path: string, label: string, apply: (data: T) => void) {
      try {
        const options = { signal: AbortSignal.timeout(15000) };
        const url = "/api/v1/shopping/" + path;
        let data: T = await request<T>(url, options);
        const size = path === "saved" ? 200 : path === "notifications" ? 100 : 0;
        if (size && Array.isArray(data) && data.length === size) {
          const identity = (row: { saved_id?: string; notification_id?: string }) => row.saved_id ?? row.notification_id;
          const unique = new Map(data.map(row => [identity(row), row]));
          for (let offset = size; sequence === refreshSequence.current && owner === currentDraftOwner(); offset += size) {
            const next = await request<typeof data>(url + "?offset=" + offset, options);
            const previousSize = unique.size;
            for (const row of next) unique.set(identity(row), row);
            if (next.length < size || unique.size === previousSize) break;
          }
          data = Array.from(unique.values()) as T;
        }
        if (sequence === refreshSequence.current && owner === currentDraftOwner()) {
          apply(data);
          if (tracked.includes(path))
            setLibraryStatus(old => old[path] === "ready" ? old : { ...old, [path]: "ready" });
        }
      } catch (err) {
        failures.push(label);
        if (tracked.includes(path) && sequence === refreshSequence.current && owner === currentDraftOwner()) {
          const state = err instanceof RequestFailure && err.status === 401 ? "login" : "error";
          setLibraryStatus(old => old[path] === "ready" && state === "error" && ["profile", "notification-preferences", "llm-config"].includes(path)
            ? old : { ...old, [path]: state });
          if (state === "login") {
            if (path === "saved") { setSavedItems([]); setSavedGroups([]); } else if (path === "notifications") setNotifications([]);
          }
        }
      }
    }
    await Promise.all([
      load<Monitor[]>("monitors", "价格监控", setMonitors),
      load<Purchase[]>("purchases", "购买记录", setPurchases),
      load<Capture[]>("extension/captures", "采集", rows => setCaptures(rows.filter(item => item.status === "pending_confirmation"))),
      load<Notification[]>("notifications", "提醒", setNotifications),
      load<SavedReport[]>("reports", "报告", setReports),
      load<SavedComparison[]>("comparisons", "对比清单", setComparisons),
      load<{ profile: Partial<ShoppingProfile> }>("profile", "购物偏好", data => {
        if (data.profile) setProfile(current => ({ ...current, ...data.profile }));
      }),
      load<NotificationPreference>("notification-preferences", "提醒设置", setNotificationPreference),
      load<SavedItem[]>("saved", "收藏", setSavedItems),
      load<Dashboard>("dashboard", "购物记录", setDashboard),
      load<{ groups: SavedGroup[] }>("saved-groups", "收藏分组", data => setSavedGroups(data.groups)),
      load<UserLLMConfig>("llm-config", "模型配置", setLlmConfig),
    ]);
    if (sequence === refreshSequence.current && owner === currentDraftOwner())
      setRecordsError(failures.length && localStorage.getItem("valuesee-token") ? failures.join("、") + "暂未更新" : "");
  };
  useEffect(() => {
    void refreshRecords();
  }, []);
  useEffect(() => {
    if (loadedDraftOwner.current === draftOwner) return;
    loadedDraftOwner.current = draftOwner;
    setSavedItems([]); setSavedGroups([]); setNotifications([]); setLibraryStatus({});
    setPreviewMessage(""); setDetailProduct(null);
    const draft = readShoppingDraft(draftOwner);
    skipDraftSave.current = true;
    setGoal(draft?.goal || "想买一副适合 iPhone 的降噪耳机，预算 1800 元以内");
    setBudget(draft?.budget ?? 1800);
    setProducts(draft?.products || []);
  }, [draftOwner]);
  useEffect(() => {
    if (skipDraftSave.current) {
      skipDraftSave.current = false;
      return;
    }
    const draft: ShoppingDraft = { version: 1, goal, budget, products, updated_at: new Date().toISOString() };
    try {
      localStorage.setItem(draftStorageKey(draftOwner), JSON.stringify(draft));
    } catch {
      /* A full or disabled local store must not interrupt product editing. */
    }
  }, [budget, draftOwner, goal, products]);

  useEffect(() => {
    const timer = window.setInterval(() => void refreshRecords(), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (window.location.pathname !== "/") return;
    const params = new URLSearchParams(window.location.search);
    if (view === "discover") params.delete("view");
    else params.set("view", view);
    if (view !== "purchases" || supportTarget == null) {
      params.delete("section"); params.delete("ticket");
      if (supportTarget != null) setSupportTarget(null);
    } else {
      params.set("section", "support");
      if (supportTarget) params.set("ticket", supportTarget); else params.delete("ticket");
    }
    if (view !== "analyze" || params.has("tab") && params.get("tab") !== analyzeTab) params.delete("tab");
    if (view !== "messages") setPreviewMessage("");
    const query = params.toString();
    window.history.replaceState({}, "", query ? `/?${query}` : "/");
  }, [view, supportTarget, analyzeTab]);
  useEffect(() => {
    void request<{ variant: string }>("/api/v1/shopping/experiments/navigation-density")
      .then((item) => setNavigationVariant(item.variant))
      .catch(() => setNavigationVariant("control"));
  }, []);
  useEffect(() => {
    void request("/api/v1/shopping/events", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event_type: "page_view",
        reference_id: view,
        metadata: {
          view,
          experiment: "navigation-density",
          variant: navigationVariant,
        },
        idempotency_key: `page:${analyticsSession}:${view}`,
      }),
    }).catch(() => undefined);
  }, [view, navigationVariant]);
  useEffect(() => {
    const match = window.location.pathname.match(/^\/share\/([a-f0-9]+)$/);
    if (match)
      void request<typeof publicShare>(`/api/v1/public/shares/${match[1]}`)
        .then((data) => setPublicShare(data ?? null))
        .catch(() => setPublicShare(null));
  }, []);
  useEffect(() => {
    const syncRoute = () => {
      const nextDetailRef = window.location.pathname.match(/^\/product\/(prd_[a-f0-9]+)$/)?.[1] || "";
      const nextContentId = window.location.pathname.match(/^\/content\/(content_[a-f0-9]+)$/)?.[1] || "";
      detailRequest.current++;
      setDetailProduct(null);
      setDetailRef(nextDetailRef);
      setContentId(nextContentId);
      if (!nextDetailRef) setDetailProduct(null);
      if (window.location.pathname === "/") {
        setView(locationView());
        setSupportTarget(locationSupport());
      }
    };
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const verifyToken = params.get("verify_token");
    if (verifyToken) {
      void request("/api/v1/auth/email/verify/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: verifyToken }),
      })
        .then(() => setMessage("邮箱验证成功。"))
        .catch((err) => setError(err instanceof Error ? err.message : "邮箱验证失败"));
      window.history.replaceState({}, "", window.location.pathname);
    }
  }, []);

  const pendingKey = "valuesee-pending-analysis:" + draftOwner;
  const [pending, setPending] = useState(() => sessionStorage.getItem(pendingKey) || "");
  const [analysisProgress, setAnalysisProgress] = useState("");
  useEffect(() => {
    setPending(sessionStorage.getItem(pendingKey) || "");
    setAnalysisProgress("");
  }, [pendingKey]);
  useEffect(() => {
    if (!pending || sessionStorage.getItem(pendingKey) !== pending) return;
    let active = true;
    let timer = 0;
    const controller = new AbortController();
    async function poll() {
      try {
        const job = await request<{status: string; events: Decision["events"]; response?: Decision; error?: string}>(
          "/api/v1/shopping/analyses/" + encodeURIComponent(pending),
          { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) });
        if (!active || draftOwner !== currentDraftOwner()) return;
        if (job.status === "running") {
          setAnalysisProgress(job.events[job.events.length - 1]?.content || "正在准备分析");
          timer = window.setTimeout(poll, 1800);
          return;
        }
        if (job.response) {
          const matches = sessionStorage.getItem(pendingKey + ":input") === currentInput.current;
          if (matches) rememberReport(job.response, currentInput.current);
          setMessage(matches ? "分析完成，报告已保存到账户。" : "原候选的分析已完成，可在报告与清单中查看。");
          void refreshRecords();
        } else setError(job.error || "分析失败，请重新提交");
      } catch (error) {
        if (!active || draftOwner !== currentDraftOwner()) return;
        if (!(error instanceof RequestFailure && [401, 403, 404].includes(error.status))) {
          setAnalysisProgress("连接暂时中断，正在重新获取进度…");
          timer = window.setTimeout(poll, 5000);
          return;
        }
        setError(error.message);
      }
      sessionStorage.removeItem(pendingKey);
      sessionStorage.removeItem(pendingKey + ":input");
      setPending("");
      setAnalysisProgress("");
    }
    void poll();
    return () => { active = false; controller.abort(); window.clearTimeout(timer); };
  }, [pending, pendingKey]);
  const inputFingerprint = useMemo(() => JSON.stringify([goal, budget, products]), [goal, budget, products]);
  const currentInput = useRef(inputFingerprint);
  currentInput.current = inputFingerprint;
  const reportCacheKey = "valuesee-last-report:" + draftOwner;

  type CachedReport = { input: string; response: Decision };
  const [selectedReport, setSelectedReport] = useState<{owner: string; cache: CachedReport} | null>(null);
  const storedReport = useMemo<CachedReport | null>(() => {
    try { return JSON.parse(sessionStorage.getItem(reportCacheKey) || "null"); }
    catch { return null; }
  }, [reportCacheKey]);
  const cache = selectedReport?.owner === draftOwner ? selectedReport.cache : storedReport;
  const result = cache?.input === inputFingerprint ? cache.response : null;

  function rememberReport(response: Decision, input: string) {
    const cache = { input, response };
    setSelectedReport({ owner: draftOwner, cache });
    try { sessionStorage.setItem(reportCacheKey, JSON.stringify(cache)); }
    catch { /* The account already contains this report if browser storage is full. */ }
  }

  async function runDecision(event?: FormEvent) {
    event?.preventDefault();
    if (pending || loading) return;
    if (!localStorage.getItem("valuesee-token")) { openAccount(); return; }
    if (!llmConfig.configured || !llmConfig.enabled || llmConfig.last_test_status !== "ok") {
      modelSettings.current = true;
      setError("请先配置并测试个人 LLM 连接。");
      setView("settings");
      return;
    }
    if (!products.length) { setAnalyzeTab("products"); setMessage("先添加想比较的商品。"); return; }
    const fingerprint = currentInput.current;
    setLoading(true);
    try {
      const job = await request<{ task_id: string; response?: Decision }>("/api/v1/shopping/analyses", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ goal, products, profile: { ...profile, budget, use_case: goal }, require_human_review: false }),
      });
      if (job.response) {
        if (draftOwner === currentDraftOwner()) {
          if (fingerprint === currentInput.current) rememberReport(job.response, fingerprint);
          setMessage("分析完成，报告已保存到账户。");
          void refreshRecords();
        }
        return;
      }
      sessionStorage.setItem(pendingKey, job.task_id);
      sessionStorage.setItem(pendingKey + ":input", fingerprint);
      if (draftOwner === currentDraftOwner()) setPending(job.task_id);
    } catch (err) { setError(err instanceof Error ? err.message : "分析失败"); }
    finally { setLoading(false); }
  }
  async function addUrl(event: FormEvent) {
    event.preventDefault();
    if (!url.trim() || linkRequestInFlight.current) return;
    const submitted = parseSharedProductInput(url);
    setError("");
    linkRequestInFlight.current = true;
    setLinkLoading(true);
    try {
      const data = await request<ProductLinkAggregate>("/api/v1/shopping/product-link-aggregate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(submitted),
      });
      if (data.fetch_status !== "parsed" || !hasRecognizedProduct(data.product)) {
        setLinkRecovery({ product: data.product, message: data.message, fetch_status: data.fetch_status, fallback_actions: data.fallback_actions, submittedUrl: submitted.url });
        setLinkAggregate(null);
        setMessage("");
        return;
      }
      const duplicate = products.some((item) => isSameCandidate(item, data.product));
      setProducts((items) => items.some((item) => isSameCandidate(item, data.product)) ? items : [...items, data.product]);
      setLinkAggregate(data);
      setLinkRecovery(null);
      setUrl("");
      setMessage(duplicate ? "该商品已经在候选清单中，没有重复添加。" : data.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "链接读取失败");
    } finally {
      linkRequestInFlight.current = false;
      setLinkLoading(false);
    }
  }
  function addLinkManually() {
    if (!linkRecovery) return;
    setProducts((items) => items.some((item) => isSameCandidate(item, linkRecovery.product)) ? items : [...items, linkRecovery.product]);
    setLinkRecovery(null);
    setLinkAggregate(null);
    setUrl("");
    setMessage("已加入手动补充区，请填写商品标题、规格与当前价格。");
    window.setTimeout(() => document.getElementById("products")?.scrollIntoView({ behavior: "smooth" }), 0);
  }
  async function addImage(file: File) {
    const form = new FormData();
    form.append("file", file);
    setLoading(true);
    setError("");
    try {
      setMessage("正在加载本地 OCR 并识别截图...");
      let browserOcrText = "";
      try {
        const { recognizeProductScreenshot } = await import("./browserOcr");
        browserOcrText = await recognizeProductScreenshot(file, (progress) => {
          setMessage(`正在识别截图 ${Math.max(1, Math.round(progress * 100))}%`);
        });
        if (browserOcrText.trim()) {
          setMessage("截图文字已在你的浏览器中识别，正在提取商品信息...");
        }
      } catch {
        setMessage("本地 OCR 未完成，正在尝试在线图片识别...");
      }
      if (browserOcrText) form.append("ocr_text", browserOcrText.slice(0, 30_000));
      const data = await request<{
        product: Product;
        warning: string;
        ocr_provider: string;
        requires_confirmation: boolean;
        recognition_status: "recognized" | "partial" | "unavailable";
        confidence: number;
        missing_fields: string[];
      }>("/api/v1/shopping/parse-image", { method: "POST", body: form });
      if (data.recognition_status === "unavailable" || !hasRecognizedProduct(data.product)) {
        setError(data.warning || "图片中没有识别到商品信息，请上传包含商品标题、规格和价格的清晰截图。");
        return;
      }
      setProducts((items) => [...items, data.product]);
      const missing = data.missing_fields.length ? `仍需补充：${data.missing_fields.join("、")}。` : "";
      const ocrStatus = browserOcrText.trim()
        ? "截图文字已在你的浏览器中识别，商品信息已提取。"
        : `截图识别完成（${data.ocr_provider}）。`;
      setMessage(`${ocrStatus} ${data.warning || ""} ${missing}请确认后再分析。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "截图识别失败");
    } finally {
      setLoading(false);
    }
  }
  async function importCapture(capture: Capture) {
    try {
      const data = await request<Capture>(`/api/v1/shopping/extension/captures/${capture.capture_id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product: capture.product }),
      });
      setProducts((items) => [...items, data.product]);
      setCaptures((items) => items.filter((item) => item.capture_id !== capture.capture_id));
      setMessage("采集信息已确认并形成可追溯价格记录，商品已加入候选清单。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入采集商品失败");
    }
  }
  function updateCapture(captureId: string, patch: Partial<Product>) {
    setCaptures((items) => items.map((item) => item.capture_id === captureId ? { ...item, product: { ...item.product, ...patch } } : item));
  }
  const detailRequest = useRef(0);
  const [registerError, setRegisterError] = useState("");
  function showDetailRoute(ref: string) {
    if (window.location.pathname !== "/product/" + ref)
      window.history.pushState({ productOrigin: view }, "", "/product/" + ref);
    setDetailRef(ref);
  }
  async function openProduct(product: Product, knownRef?: string) {
    const sequence = ++detailRequest.current;
    setRegisterError("");
    setDetailProduct(product);
    setDetailRef("");
    if (knownRef) { showDetailRoute(knownRef); return; }
    try {
      const registered = await request<{ product_ref: string }>("/api/v1/shopping/products", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(product),
      });
      if (sequence === detailRequest.current) showDetailRoute(registered.product_ref);
    } catch (error) {
      if (sequence === detailRequest.current) setRegisterError(error instanceof Error ? error.message : "商品详情未能加载");
    }
  }
  async function recordViewedProduct(product: Product, ref: string) {
    setDetailProduct(product);
    await request("/api/v1/shopping/saved", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item_type: "recent", reference_key: savedKey(product, ref), label: product.title, product }),
    });
    await refreshRecords();
  }
  function closeProduct() {
    detailRequest.current++;
    setDetailProduct(null); setDetailRef("");
    if (window.location.pathname.startsWith("/product/")) {
      if (window.history.state?.productOrigin) window.history.back();
      else window.history.replaceState({}, "", view === "discover" ? "/" : "/?view=" + view);
    }
  }
  function addProduct(product: Product, register = true) {
    const normalized = { ...blank(), ...product };
    setProducts(items => items.some(item => isSameCandidate(item, normalized) || (!item.url && !normalized.url && savedKey(item, "") === savedKey(normalized, ""))) ? items : [...items, normalized]);
    if (register) {
      void request("/api/v1/shopping/products", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(product),
      }).catch(() => setError("商品已加入本机对比清单，账户商品记录暂未同步。"));
    }
  }
  async function searchCommerceProducts(query: string) {
    if (!localStorage.getItem("valuesee-token")) {
      openAccount();
      throw new Error("请先登录，再搜索授权平台商品。");
    }
    return request<CommerceSearchResponse>("/api/v1/shopping/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, provider: "", category: "", limit: 12 }),
    });
  }
  async function chatWithShoppingCopilot(
    message: string,
    mode: string,
    history: Array<{ role: "user" | "assistant"; content: string }>,
    signal?: AbortSignal,
  ) {
    if (!localStorage.getItem("valuesee-token")) {
      throw new RequestFailure(401, "请重新登录后继续提问。");
    }
    return request<CopilotChatResponse>("/api/v1/shopping/copilot/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, mode, history, product_limit: 8, web_limit: 6 }),
      signal,
    });
  }
  function matchingFavorite(product: Product) {
    const key = savedKey(product, detailRef);
    return savedItems.find(item => item.item_type === "favorite" && (item.reference_key === key || (detailRef && item.product_ref === detailRef)));
  }
  function matchingBrand(brand: string) {
    return savedItems.find(item => item.item_type === "brand" && item.label.trim().toLowerCase() === brand.trim().toLowerCase());
  }
  async function toggleSaved(product: Product, type: "favorite" | "brand") {
    const brand = (product.brand || "").trim();
    const existing = type === "favorite" ? matchingFavorite(product) : matchingBrand(brand);
    if (existing) return deleteSaved(existing.saved_id);
    await request("/api/v1/shopping/saved", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ item_type: type, reference_key: type === "brand" ? brand.toLowerCase() : savedKey(product, detailRef),
        label: type === "brand" ? brand : product.title, product: type === "brand" ? {} : product }),
    });
    await refreshRecords();
  }
  async function deleteSaved(id: string) {
    await request(`/api/v1/shopping/saved/${id}`, { method: "DELETE" });
    await refreshRecords();
  }
  async function readMessage(id: string) {
    await request(`/api/v1/shopping/notifications/${id}/read`, {
      method: "PATCH",
    });
    await refreshRecords();
  }
  async function readAllMessages() {
    await request("/api/v1/shopping/notifications/read-all", {
      method: "POST",
    });
    await refreshRecords();
  }
  async function deleteMessage(id: string) {
    await request(`/api/v1/shopping/notifications/${id}`, { method: "DELETE" });
    await refreshRecords();
  }
  async function retryMessage(id: string) {
    const delivery = await request<{status: string}>(`/api/v1/shopping/notifications/${id}/retry`, {
      method: "POST",
    });
    if (delivery.status === "delivered") setMessage("消息已重新投递。");
    else setError(delivery.status === "retrying" ? "投递仍在重试，请稍后查看。" : "此次投递失败，可检查通知设置后重试。");
    await refreshRecords();
  }
  async function bulkMessages(ids: string[], action: "read" | "delete") {
    await request("/api/v1/shopping/notifications/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notification_ids: ids, action }),
    });
    await refreshRecords();
  }
  async function createSavedGroup(name: string) {
    await request("/api/v1/shopping/saved-groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    await refreshRecords();
  }
  async function bulkSaved(ids: string[], action: "delete" | "move", groupId?: string) {
    await request("/api/v1/shopping/saved/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ saved_ids: ids, action, group_id: groupId }),
    });
    await refreshRecords();
  }
  function navigateTarget(target: string) {
    const url = new URL(target, window.location.origin);
    const next = url.searchParams.get("view");
    if (url.origin !== window.location.origin || !["messages", "purchases", "monitors", "analyze"].includes(next || "")) return;
    setSupportTarget(next === "purchases" && url.searchParams.get("section") === "support" ? url.searchParams.get("ticket") || "" : null);
    if (next === "analyze") setAnalyzeTab(url.searchParams.get("tab") === "capture" ? "capture" : "products");
    window.history.pushState({}, "", url.pathname + url.search);
    setView(next as View);
  }
  async function shareSnapshot(shareType: "comparison" | "report", title: string, payload: Record<string, unknown>) {
    try {
      const share = await request<{ share_url: string }>("/api/v1/shopping/shares", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          share_type: shareType,
          title,
          payload,
          expires_days: 30,
        }),
      });
      const url = new URL(share.share_url, window.location.origin).toString();
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url);
          copied = true;
        }
      } catch {
        /* Clipboard access may be denied outside a secure context. */
      }
      if (!copied) window.prompt("分享链接已生成，请复制：", url);
      setMessage(copied ? "分享链接已复制到剪贴板。" : `分享链接已生成：${url}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "生成分享链接失败");
    }
  }
  function updateProduct(index: number, patch: Partial<Product>) {
    setProducts((items) => items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }
  async function createMonitor(event: FormEvent) {
    event.preventDefault();
    const product = products[monitorProduct] ?? products[0];
    if (!product) return;
    try {
      await request<Monitor>("/api/v1/shopping/monitors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product,
          target_price: targetPrice,
          monitor_days: 30,
          notify_channel: "in_app",
        }),
      });
      setMessage("降价监控已创建，服务重启后仍会保留。");
      await refreshRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建监控失败");
    }
  }
  async function createSuggestedMonitor(productIndex: number, nextTargetPrice: number, monitorDays = 30) {
    const product = products[productIndex];
    if (!product) throw new Error("候选商品不存在，请先刷新候选清单。");
    await request<Monitor>("/api/v1/shopping/monitors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        product,
        target_price: nextTargetPrice,
        monitor_days: monitorDays,
        notify_channel: "in_app",
      }),
    });
    setMonitorProduct(productIndex);
    setTargetPrice(nextTargetPrice);
  }
  async function createPurchase(event: FormEvent) {
    event.preventDefault();
    const product = products[purchaseProduct] ?? products[0];
    if (!product) return;
    try {
      await request<Purchase>("/api/v1/shopping/purchases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          product,
          paid_price: paidPrice === null ? product.price : Number(paidPrice),
          platform: product.platform,
          store_name: product.official_store ? "官方/自营店" : "待确认",
          price_protection_days: 7,
          return_days: product.return_days,
          warranty_months: product.warranty_months,
          notes: "由 ValuSee 记录，提醒仅供参考。",
        }),
      });
      setMessage("购买记录已保存，保价和退货提醒已建立。");
      await refreshRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存购买记录失败");
    }
  }
  async function saveComparison() {
    if (!products.length) return;
    try {
      await request("/api/v1/shopping/comparisons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: goal.slice(0, 32) || "购物对比",
          products,
        }),
      });
      setMessage("对比清单已保存。");
      await refreshRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存清单失败");
    }
  }
  async function runOrchestrationAction(action: OrchestrationAction) {
    try {
      if (action.type === "complete_missing_info") {
        showProductEntry();
        setMessage("请在候选清单里补齐提示字段，也可以继续用链接、截图或浏览器扩展采集。");
        return;
      }
      if (action.type === "create_price_monitor") {
        const index = Number(action.product_index ?? result?.result.best_index ?? 0);
        await createSuggestedMonitor(index, Number(action.target_price || targetPrice || products[index]?.price || 1), Number(action.monitor_days || 30));
        setMessage("已按 Agent 建议创建降价监控，后台 Worker 会持续恢复和检查。");
        await refreshRecords();
        return;
      }
      if (action.type === "open_purchase_record") {
        const index = Number(action.product_index ?? result?.result.best_index ?? 0);
        setPurchaseProduct(index);
        setPaidPrice(action.paid_price == null ? null : String(action.paid_price));
        setView("purchases");
        setMessage("已带入推荐候选，确认实际支付价后保存购买记录。");
        return;
      }
      if (action.type === "save_comparison") {
        await saveComparison();
        return;
      }
      setError(`暂不支持执行动作：${action.type}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "执行自治动作失败");
    }
  }
  async function removeComparison(id: string) {
    try {
      await request(`/api/v1/shopping/comparisons/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      await refreshRecords();
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除清单失败");
    }
  }
  async function updateMonitor(monitor: Monitor, action: "toggle" | "price" | "delete", price?: number) {
    if (action === "delete")
      await request(`/api/v1/shopping/monitors/${monitor.monitor_id}`, {
        method: "DELETE",
      });
    else {
      const nextPrice = action === "price" ? price : monitor.target_price;
      if (nextPrice == null || !Number.isFinite(nextPrice) || nextPrice < 0) return;
      await request(`/api/v1/shopping/monitors/${monitor.monitor_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target_price: nextPrice,
          status: action === "toggle" ? (monitor.status === "paused" ? "watching" : "paused") : undefined,
        }),
      });
    }
    await refreshRecords();
  }
  async function sendFeedback(type: string, targetId: string) {
    const content = window.prompt("请说明哪里不准确，我们会保留证据并改进结果。");
    if (!content?.trim()) return;
    try {
      await request("/api/v1/shopping/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          feedback_type: type,
          target_type: "report",
          target_id: targetId,
          content,
          evidence: { goal, products },
        }),
      });
      setMessage("反馈已提交，感谢你帮助修正结果。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "反馈提交失败");
    }
  }
  async function acceptRecommendation(targetId: string) {
    try {
      await request("/api/v1/shopping/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event_type: "recommendation_accepted",
          reference_id: targetId,
          idempotency_key: `accept:${targetId}`,
        }),
      });
      setMessage("已记录你的选择，后续推荐会更贴合你。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "记录选择失败");
    }
  }
  function openAccount() {
    if (localStorage.getItem("valuesee-token")) setAccountOpen(true);
    else loginForCurrentPage();
  }
  function logout() {
    localStorage.removeItem("valuesee-token");
    localStorage.removeItem("valuesee-account-name");
    window.location.assign("/");
  }

  const draftFollowUps = useMemo(() => buildDraftFollowUps(goal, budget, products), [budget, goal, products]);
  const best = useMemo(() => (result?.result.best_index == null ? null : result.result.comparison_rows[result.result.best_index]), [result]);
  function addFromService(origin: "monitors" | "purchases") {
    setEntryFrom(origin);
    showProductEntry();
  }
  function showProductEntry() {
    setView("analyze");
    setAnalyzeTab("products");
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(".url-form input:not([type=file])")?.focus());
  }
  function focusDraftFollowUp(item: FollowUpQuestion) {
    if (item.field === "goal" || item.field === "budget") {
      setAnalyzeTab("overview");
      requestAnimationFrame(() => document.querySelector<HTMLElement>(item.field === "goal" ? ".decision-box textarea" : ".decision-controls input")?.focus());
    } else {
      showProductEntry();
    }
  }
  const libraryKey = view === "saved" ? "saved" : "notifications";
  const libraryReady = libraryStatus[libraryKey] === "ready";
  function loginForCurrentPage() {
    window.location.assign("/login?redirect=" + encodeURIComponent(window.location.pathname + window.location.search));
  }
  if (window.location.pathname.startsWith("/share/")) return <SharedDecisionPage share={publicShare} />;
  if (contentId)
    return (
      <ContentDetailPage
        contentId={contentId}
        onBack={() => {
          setContentId("");
          window.history.pushState({}, "", "/");
        }}
        onOpenContent={(id) => {
          setContentId(id);
          window.history.pushState({}, "", `/content/${id}`);
        }}
      />
    );
  const nav: Array<[View, string, typeof Search]> = [
    ["discover", "发现", Compass],
    ["copilot", "导购", Sparkles],
    ["analyze", "智能对比", Search],
    ["monitors", "省钱中心", Bell],
    ["purchases", "订单售后", Receipt],
    ["saved", "收藏足迹", Heart],
    ["messages", "消息", MessageSquare],
    ["account", "我的", UserRound],
  ];
  return (
    <main className={`valuesee-app view-${view} ${view === "copilot" ? "guide-workspace" : "shopping-shell"} experiment-${navigationVariant}${navigationCollapsed ? " is-navigation-collapsed" : ""}`} style={{ "--app-nav-width": `${navigationCollapsed ? 0 : navigationWidth}px` } as CSSProperties} id="main-content">
      <a className="skip-link" href="#primary-view">
        跳到主要内容
      </a>
      <header className={`app-header${navigationCollapsed ? " is-navigation-collapsed" : ""}`}>
        <div className="brand-lockup">
          <BrandMark />
          <div>
            <strong>ValuSee</strong>
            <span>买之前，先看清价值</span>
          </div>
        </div>
        <nav>
          {nav.map(([key, label, Icon]) => (
            <button className={view === key ? "active" : ""} key={key} onClick={() => setView(key)}>
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
        <button className="profile-button" onClick={openAccount}>
          {accountName}
        </button>
      </header>
      <div className="app-nav-edge-control" onPointerDown={beginNavigationResize}>
        <button type="button" aria-label={navigationCollapsed ? "展开功能导航" : "隐藏功能导航"} title={navigationCollapsed ? "展开功能导航" : "隐藏功能导航"} onClick={toggleNavigation}>
          {navigationCollapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>
      {accountOpen && <AccountMenu name={accountName} onSwitch={loginForCurrentPage} onClose={() => setAccountOpen(false)} onSettings={() => { setAccountOpen(false); setView("settings"); }} onLogout={async () => {
        try {
          const sessions = await request<AccountSession[]>("/api/v1/auth/sessions");
          const current = sessions.find(session => session.current);
          if (current) await request("/api/v1/auth/sessions/" + encodeURIComponent(current.session_id), { method: "DELETE" });
        } catch (cause) { if (!(cause instanceof RequestFailure && cause.status === 401)) throw cause; }
        logout();
      }}/>}
      <ToastStack notices={toastNotices} onDismiss={(id) => setToastNotices((items) => items.filter((item) => item.id !== id))} />
      {message && (
        <div className="toast">
          <CheckCircle2 size={16} />
          {message}
          <button onClick={() => setMessage("")}>关闭</button>
        </div>
      )}
      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {recordsError && <div className="records-warning" role="status">{recordsError} <button onClick={() => void refreshRecords()}>重新加载</button></div>}
      <div id="primary-view" tabIndex={-1}></div>
      {(["monitors", "purchases", "saved", "profile", "history", "family", "settings", "security", "membership"] as View[]).includes(view) && (
        <button className="subpage-back" onClick={() => setView("account")}>
          <ArrowLeft size={16} />
          返回我的
        </button>
      )}
      {view === "discover" && (
        <DiscoverPage
          dashboard={dashboard}
          recent={savedItems.filter((item) => item.item_type === "recent")}
          onAsk={question => { guideEntry.current = question; setView("copilot"); }}
          onCompare={() => { setAnalyzeTab("compare"); setView("analyze"); }}
          onSearch={searchCommerceProducts}
          onAdd={(product) => {
            void addProduct(product);
            setMessage("商品已加入候选清单，可前往“对比”继续核对规格并生成决策报告。");
          }}
          onOpen={(product) => void openProduct(product)}
          onOpenContent={(id) => {
            setContentId(id);
            window.history.pushState({}, "", `/content/${id}`);
          }}
        />
      )}
      {view === "copilot" && (
        <ShoppingCopilotPage key={draftOwner}
          initialQuestion={guideEntry.current}
          onEnter={() => { guideEntry.current = ""; }}
          draftOwner={draftOwner}
          candidateCount={products.length}
          signedIn={Boolean(localStorage.getItem("valuesee-token"))}
          onChat={chatWithShoppingCopilot}
          onAddCandidate={(product) => {
            void addProduct(product);
            setMessage("已加入候选，继续追问或去对比工作台看结果。");
          }}
          onOpenProduct={(product) => void openProduct(product)}
          onOpenAnalyze={() => setView("analyze")}
        />
      )}
      {(view === "saved" || view === "messages") && !libraryReady && <section className="service-page">
        <header className="service-heading"><h1>{view === "saved" ? "收藏与足迹" : "消息"}</h1></header>
        <div className="service-sheet" role="status">
          {libraryStatus[libraryKey] === "login" ? <><p>登录后即可查看这个账户的记录。</p><button className="service-primary" onClick={loginForCurrentPage}>登录后继续</button></> :
            libraryStatus[libraryKey] === "error" ? <><p>记录暂未加载成功。</p><button className="service-outline" onClick={() => void refreshRecords()}>重新读取</button></> : "正在读取账户记录…"}
        </div>
      </section>}
      {view === "saved" && libraryReady && <SavedPage key={draftOwner} items={savedItems} groups={savedGroups} onOpen={openProduct} onBrowse={() => setView("discover")} onDelete={deleteSaved} onCreateGroup={createSavedGroup} onBulk={bulkSaved} />}
      {view === "messages" && libraryReady && <MessagesPage key={draftOwner} notifications={notifications} previewId={previewMessage} onPreview={setPreviewMessage} onRead={readMessage} onReadAll={readAllMessages} onDelete={deleteMessage} onRetry={retryMessage} onBulk={bulkMessages} onNavigate={navigateTarget} />}
      {view === "account" && <AccountHome name={accountName} dashboard={dashboard} onNavigate={(next) => setView(next as View)} onLogin={openAccount} />}
      {(view === "profile" || view === "security") && !localStorage.getItem("valuesee-token") && <section className="service-page"><header className="service-heading"><h1>{view === "profile" ? "个人资料" : "账户与数据安全"}</h1></header><div className="service-sheet"><button className="service-primary" onClick={loginForCurrentPage}>登录后继续</button></div></section>}
      {view === "profile" && localStorage.getItem("valuesee-token") && (
        <AccountProfilePanel
          onName={(name) => {
            setAccountName(name);
            localStorage.setItem("valuesee-account-name", name);
          }}
        />
      )}
      {view === "analyze" && (
        <>
          <section className="analyze-page-head">
            <div>
              <h1>智能对比</h1>
              <p>比较同款的规格、优惠与到手价。</p>
            </div>
            <div className="analyze-page-tabs" role="tablist" aria-label="智能对比功能页">
              {([
                ["overview", "需求概览", Sparkles],
                ["products", "商品录入", Link2],
                ["compare", "对比表", ListFilter],
                ["report", "分析报告", FileText],
                ["capture", `采集确认${captures.length ? ` ${captures.length}` : ""}`, Camera],
              ] as const).map(([key, label, Icon]) => (
                <button key={key} className={analyzeTab === key ? "active" : ""} role="tab" aria-selected={analyzeTab === key} onClick={() => setAnalyzeTab(key)}>
                  <Icon size={16} />
                  {label}
                </button>
              ))}
            </div>
          </section>
          <section className={`hero analyze-pane ${analyzeTab === "overview" ? "active" : "hidden"}`}>
            <div className="hero-copy">
              <h2>这次想买什么？</h2>
              <p>写下用途和预算，再添加你想比较的商品。</p>
              <form className="decision-box" onSubmit={runDecision}>
                <textarea aria-label="购物需求" placeholder="例如：适合通勤的降噪耳机" value={goal} onChange={(e) => setGoal(e.target.value)} />
                <div className="decision-controls">
                  <label>
                    预算 <input type="number" min={0} value={budget} onChange={(e) => setBudget(Number(e.target.value))} /> 元
                  </label>
                  <button type="submit" disabled={loading || Boolean(pending)}>
                    {loading ? <Loader2 className="spin" size={18} /> : llmConfig.last_test_status === "ok" && llmConfig.configured && llmConfig.enabled ? <Search size={18} /> : <Settings size={18} />}
                    {llmConfig.last_test_status === "ok" && llmConfig.configured && llmConfig.enabled ? "立即分析" : "配置个人 Key"}
                  </button>
                </div>
              </form>
              {pending && <p role="status">{analysisProgress || "分析已提交，正在读取进度…"}</p>}
              {(!llmConfig.configured || !llmConfig.enabled || llmConfig.last_test_status !== "ok") && <div className="decision-key-notice"><ShieldCheck size={16} /><span>智能对比只使用你的个人 LLM Key，不会调用平台模型。配置并测试成功后即可分析。</span></div>}
            </div>
            <aside className="candidate-preview">
              <img className="candidate-photo" src="/brand/market/desk.webp" alt="" />
              <h3>候选清单 <small>{products.length} 件</small></h3>
              {products.length ? <ol>{products.slice(0, 3).map((product, index) => <li key={index}><span>{product.title || "待补充商品名称"}</span><strong>{product.price ? money(product.price) : "待核价"}</strong></li>)}</ol> : <p>还没有候选商品。可以粘贴商品链接，或上传商品截图。</p>}
              <button onClick={() => setAnalyzeTab("products")}><Plus size={16} />添加商品</button>
            </aside>
          </section>
          <section className={`quick-strip analyze-pane ${analyzeTab === "overview" ? "active" : "hidden"}`}>
            <button onClick={() => { guideEntry.current = goal; setView("copilot"); }}>
              <Search size={20} />
              <strong>帮我选</strong>
              <span>带上当前需求，咨询小值导购</span>
              <ChevronRight size={17} />
            </button>
            <button onClick={() => setAnalyzeTab("products")}>
              <Link2 size={20} />
              <strong>帮我比</strong>
              <span>添加链接，识别是否同款</span>
              <ChevronRight size={17} />
            </button>
            <button onClick={() => setView("monitors")}>
              <Clock3 size={20} />
              <strong>等等再买</strong>
              <span>到目标价再提醒我</span>
              <ChevronRight size={17} />
            </button>
          </section>
          {entryFrom && analyzeTab === "products" && (
            <div className="entry-return">
              <span>候选清单 · {products.length} 件</span>
              <button onClick={() => setView(entryFrom)}><ArrowLeft size={15} />{entryFrom === "monitors" ? "返回价格监控" : "返回购买记录"}</button>
            </div>
          )}
          {analyzeTab === "products" && (
            <CapturePathPanel
              onFocusLink={showProductEntry}
              onUploadScreenshot={() => document.querySelector<HTMLInputElement>(".upload-button input[type=file]")?.click()}
            />
          )}
          {analyzeTab === "products" && <ProactiveFollowUpPanel questions={draftFollowUps} onSelect={focusDraftFollowUp} onUploadScreenshot={() => document.querySelector<HTMLInputElement>(".upload-button input[type=file]")?.click()} />}
          {analyzeTab === "compare" && products.length > 0 && (
            <div className="comparison-savebar">
              <div>
                <strong>{products.length} 个候选商品</strong>
                <span>保存后可在“报告与清单”继续比较</span>
              </div>
              <button className="soft-button" onClick={() => void saveComparison()}>
                <Save size={17} />
                保存当前清单
              </button>
            </div>
          )}
          {analyzeTab === "compare" && products.length > 0 && <ComparisonWorkbench products={products} onChange={setProducts} onShare={() => void shareSnapshot("comparison", goal.slice(0, 60) || "购物对比", { products })} />}
          {analyzeTab === "compare" && products.length === 0 && (
            <section className="panel empty-result">
              <TagIcon />
              <h3>还没有候选商品</h3>
              <p>先进入“商品录入”添加链接、截图或手动候选，再查看规格和价格差异。</p>
              <button className="soft-button" onClick={() => setAnalyzeTab("products")}>去录入商品</button>
            </section>
          )}
          {analyzeTab === "report" && result && (
            <>
              <OrchestrationPanel orchestration={result.result.orchestration} onAction={(action) => void runOrchestrationAction(action)} onFocusLink={showProductEntry} />
              <DecisionEvidence events={result.events} />
              <div className="feedback-bar">
                <MessageSquareWarning size={18} />
                <span>这份建议对你有帮助吗？</span>
                <button onClick={() => void acceptRecommendation(result.task_id)}>有帮助</button>
                <span>发现问题：</span>
                <button onClick={() => void sendFeedback("wrong_sku", result.task_id)}>规格有误</button>
                <button onClick={() => void sendFeedback("wrong_price", result.task_id)}>价格有误</button>
                <button onClick={() => void sendFeedback("wrong_recommendation", result.task_id)}>建议不合适</button>
              </div>
            </>
          )}
          {analyzeTab === "capture" && captures.length > 0 && (
            <section className="capture-inbox">
              <div>
                <strong>浏览器采集收件箱</strong>
                <span>这些商品来自你正在浏览的页面，确认后才会加入分析。</span>
              </div>
              <div className="capture-items">
                {captures.map((capture) => (
                  <article key={capture.capture_id} className="capture-review-card">
                    <label>商品标题<input value={capture.product.title} onChange={(event) => updateCapture(capture.capture_id, { title: event.target.value })} /></label>
                    <div className="capture-review-grid">
                      <label>当前价格<input type="number" min={0} value={capture.product.price} onChange={(event) => updateCapture(capture.capture_id, { price: Number(event.target.value) })} /></label>
                      <label>SKU<input value={capture.product.sku} onChange={(event) => updateCapture(capture.capture_id, { sku: event.target.value })} /></label>
                      <label>已选规格<input value={capture.product.selected_variant || ""} onChange={(event) => updateCapture(capture.capture_id, { selected_variant: event.target.value })} /></label>
                      <label>地区<input value={capture.product.region || "unknown"} onChange={(event) => updateCapture(capture.capture_id, { region: event.target.value })} /></label>
                      <label>会员条件<input value={capture.product.membership || "unknown"} onChange={(event) => updateCapture(capture.capture_id, { membership: event.target.value })} /></label>
                    </div>
                    <small>{capture.product.platform} · 采集于 {date(capture.captured_at)} · 确认后才写入价格历史</small>
                    <button onClick={() => void importCapture(capture)}>确认并加入候选</button>
                  </article>
                ))}
              </div>
            </section>
          )}
          {analyzeTab === "capture" && captures.length === 0 && (
            <section className="panel empty-result">
              <TagIcon />
              <h3>暂无待确认采集</h3>
              <p>浏览器扩展采集到商品后会出现在这里；也可以回到“商品录入”上传截图或粘贴链接。</p>
            </section>
          )}
          <section className={`workspace-grid analyze-workspace analyze-pane ${analyzeTab === "products" || analyzeTab === "report" ? "active" : "hidden"} workspace-${analyzeTab}`} id="products">
            <div className="panel">
              <div className="section-heading">
                <div>

                  <h2>添加要比较的商品</h2>
                </div>
                <button className="soft-button" onClick={() => setProducts((items) => [...items, blank()])}>
                  <Plus size={17} />
                  手动添加
                </button>
              </div>
              <form className="url-form" onSubmit={addUrl}>
                <Link2 size={18} />
                <input placeholder="粘贴淘宝、京东、拼多多商品链接" value={url} onChange={(e) => { setUrl(e.target.value); setLinkRecovery(null); setLinkAggregate(null); }} />
                <button disabled={linkLoading}>{linkLoading ? <><Loader2 className="spin" size={15} />读取中</> : "读取链接"}</button>
                <label className="upload-button">
                  <Upload size={16} />
                  识别截图
                  <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => e.target.files?.[0] && void addImage(e.target.files[0])} />
                </label>
              </form>
              {linkRecovery && (
                <div className="link-recovery" role="status">
                  <MessageSquareWarning size={20} />
                  <div>
                    <strong>{linkRecovery.product.platform || "电商平台"}公开页面没有返回可确认的商品信息</strong>
                    <p>该页面可能要求登录、验证码或由浏览器动态加载。ValuSee 没有把空数据当成识别结果。</p>
                    <span>{linkRecovery.submittedUrl}</span>
                    <div className="link-recovery-actions">
                      <a href={apiUrl("/api/v1/downloads/browser-extension")}><Download size={15} />安装扩展采集</a>
                      <button type="button" onClick={() => document.querySelector<HTMLInputElement>(".upload-button input[type=file]")?.click()}><Camera size={15} />上传截图</button>
                      <button type="button" onClick={addLinkManually}><Plus size={15} />手动补充</button>
                    </div>
                  </div>
                </div>
              )}
              {linkAggregate && (
                <ProductLinkAggregateCard
                  aggregate={linkAggregate}
                  onOpen={(source) => {
                    const target = source || linkAggregate.sources[0];
                    const productRef = target?.product_ref || linkAggregate.product_ref;
                    const product = target?.product || linkAggregate.product;
                    void openProduct(product, productRef);
                  }}
                />
              )}
              <div className="product-list">
                {products.map((product, index) => (
                  <article className="product-editor" key={index}>
                    <div className="product-editor-head">
                      <span>候选 {index + 1}</span>
                      <button className="icon-button" title="删除候选" onClick={() => setProducts((items) => items.filter((_, i) => i !== index))}>
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <input aria-label="商品名称" className="title-input" value={product.title} onChange={(e) => updateProduct(index, { title: e.target.value })} />
                    <div className="field-grid">
                      <label>
                        平台
                        <input value={product.platform} onChange={(e) => updateProduct(index, { platform: e.target.value })} />
                      </label>
                      <label>
                        品牌
                        <input value={product.brand} onChange={(e) => updateProduct(index, { brand: e.target.value })} />
                      </label>
                      <label>
                        型号
                        <input value={product.model} onChange={(e) => updateProduct(index, { model: e.target.value })} />
                      </label>
                      <label>
                        SKU
                        <input value={product.sku} onChange={(e) => updateProduct(index, { sku: e.target.value })} />
                      </label>
                      <label>
                        已选规格
                        <input value={product.selected_variant || ""} onChange={(e) => updateProduct(index, { selected_variant: e.target.value })} />
                      </label>
                      <label>
                        地区
                        <input value={product.region || "unknown"} onChange={(e) => updateProduct(index, { region: e.target.value })} />
                      </label>
                      <label>
                        会员条件
                        <input value={product.membership || "unknown"} onChange={(e) => updateProduct(index, { membership: e.target.value })} />
                      </label>
                      <label>
                        页面价格
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={product.price}
                          onChange={(e) =>
                            updateProduct(index, {
                              price: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        优惠券
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={product.coupon}
                          onChange={(e) =>
                            updateProduct(index, {
                              coupon: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label>
                        平台优惠
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={product.platform_discount}
                          onChange={(e) =>
                            updateProduct(index, {
                              platform_discount: Number(e.target.value),
                            })
                          }
                        />
                      </label>
                    </div>
                    <label className="check-row">
                      <input
                        type="checkbox"
                        checked={product.official_store}
                        onChange={(e) =>
                          updateProduct(index, {
                            official_store: e.target.checked,
                          })
                        }
                      />
                      官方/自营店铺
                    </label>
                  </article>
                ))}
              </div>
            </div>
            <div className="panel result-panel">
              <div className="section-heading">
                <div>

                  <h2>看懂这次购买</h2>
                </div>
                <ShieldCheck size={24} />
              </div>
              {result ? (
                <div className="result-stack">
                  <div className="recommend-card">
                    <span>{best ? `推荐候选 ${best.index + 1}` : "需要补充信息"}</span>
                    <h3>{result.result.summary}</h3>
                    <p>{result.result.recommendation_reason}</p>
                  </div>
                  <div className="comparison-table">
                    <div className="table-row table-head">
                      <span>商品</span>
                      <span>到手价</span>
                      <span>同款</span>
                      <span>风险</span>
                      <span>适配</span>
                    </div>
                    {result.result.comparison_rows.map((row) => (
                      <div className="table-row" key={row.index}>
                        <strong>{row.title}</strong>
                        <span>{money(row.final_price)}</span>
                        <span>{row.same_item_relation === "same" ? "同款" : row.same_item_relation === "uncertain" ? "待确认" : "有差异"}</span>
                        <span className={`risk risk-${row.risk_level}`}>{riskLabel[row.risk_level] ?? row.risk_level}</span>
                        <span>{row.suitable_for_user ? "适合" : "谨慎"}</span>
                      </div>
                    ))}
                  </div>
                  <div className="risk-grid">
                    {result.result.risk_reports.map((risk, index) => (
                      <article key={index}>
                        <ShieldCheck size={20} />
                        <strong>
                          候选 {index + 1} · {riskLabel[risk.overall_risk] ?? risk.overall_risk}
                        </strong>
                        <p>{risk.reasons.slice(0, 2).join("；") || "暂未发现明显风险。"}</p>
                      </article>
                    ))}
                  </div>
                  <details className="report-details">
                    <summary>
                      <FileText size={16} />
                      查看完整决策报告
                    </summary>
                    <MarkdownContent className="report-markdown">{result.result.report_markdown}</MarkdownContent>
                  </details>
                </div>
              ) : (
                <div className="empty-result">
                  <TagIcon />
                  <h3>还没有分析结果</h3>
                  <p>确认商品价格和规格后，就能按预算和用途分析。</p>
                  <button className="soft-button" onClick={() => setAnalyzeTab("overview")}>返回需求概览</button>
                </div>
              )}
            </div>
          </section>
        </>
      )}
      {view === "monitors" && <SavingsCenter key={draftOwner} onAddProduct={() => addFromService("monitors")} monitors={monitors} products={products} monitorProduct={products[monitorProduct] ? monitorProduct : 0} targetPrice={targetPrice} onMonitorProduct={setMonitorProduct} onTargetPrice={setTargetPrice} onCreate={createMonitor} onAction={updateMonitor} onRefresh={refreshRecords} />}
      {view === "purchases" && <PurchaseCenter key={draftOwner} supportTarget={supportTarget} onAddProduct={() => addFromService("purchases")} purchases={purchases} products={products} purchaseProduct={products[purchaseProduct] ? purchaseProduct : 0} paidPrice={paidPrice} onPurchaseProduct={index => { setPurchaseProduct(index); setPaidPrice(null); }} onPaidPrice={setPaidPrice} onCreate={createPurchase} onRefresh={refreshRecords} />}
      {view === "history" && (
        <SavedWork
          reports={reports}
          comparisons={comparisons}
          onOpenReport={(report) => {
            rememberReport({
              task_id: report.task_id,
              status: "completed",
              result: report.result,
              events: [],
            }, JSON.stringify([report.goal, budget, report.products]));
            setAnalyzeTab("report");
            setProducts(report.products);
            setGoal(report.goal);
            setView("analyze");
          }}
          onOpenComparison={(comparison) => {
            setAnalyzeTab("compare");
            setProducts(comparison.products);
            setGoal(comparison.name);
            setView("analyze");
          }}
          onDeleteComparison={removeComparison}
          onShareReport={(report) =>
            void shareSnapshot("report", report.goal, {
              products: report.products,
              result: report.result,
            })
          }
          onShareComparison={(comparison) =>
            void shareSnapshot("comparison", comparison.name, {
              products: comparison.products,
            })
          }
        />
      )}
      {view === "family" && <FamilyWorkspacePanel />}
      {view === "settings" && (["profile", "notification-preferences", "llm-config"].every(key => libraryStatus[key] === "ready")
        ? <SettingsPanel key={draftOwner} modelFirst={modelSettings.current} profile={profile} preferences={notificationPreference} config={llmConfig}
            onProfile={next => { setProfile(next); setBudget(next.budget); }} onPreferences={setNotificationPreference} onConfig={setLlmConfig}/>
        : <section className="service-page"><h1>账号设置</h1><div className="service-sheet" role="status">
            {["profile", "notification-preferences", "llm-config"].some(key => libraryStatus[key] === "login")
              ? <button className="service-primary" onClick={loginForCurrentPage}>登录后继续</button>
              : ["profile", "notification-preferences", "llm-config"].some(key => libraryStatus[key] === "error")
                ? <button onClick={() => void refreshRecords()}>设置读取失败，重新加载</button> : "正在读取设置…"}
          </div></section>)}
      {view === "security" && localStorage.getItem("valuesee-token") && <SecurityPanel onLoggedOut={logout} />}
      {view === "membership" && <MembershipPanel />}
      {(detailRef || detailProduct) && (
        <ProductDetail key={draftOwner + ":" + (detailRef || "registering")}
          onLogin={loginForCurrentPage}
          productRef={detailRef || undefined}
          registrationError={!detailRef ? registerError : ""}
          fallbackProduct={detailProduct}
          favorite={Boolean(detailProduct && matchingFavorite(detailProduct))}
          following={Boolean(detailProduct?.brand && matchingBrand(detailProduct.brand))}
          onProductLoaded={recordViewedProduct}
          onClose={closeProduct}
          onFavorite={product => toggleSaved(product, "favorite")}
          onFollow={product => toggleSaved(product, "brand")}
          onRegister={openProduct}
          onCompare={(product, other) => {
            detailRequest.current++;
            addProduct(product, false);
            if (other) addProduct(other, false);
            setAnalyzeTab("compare"); setDetailProduct(null); setDetailRef("");
            window.history.replaceState({}, "", "/?view=analyze"); setView("analyze");
          }}
          request={request}
        />
      )}
      <FloatingNotifications
        notifications={notifications}
        onMessage={id => { setPreviewMessage(id); setView("messages"); }}
        onOpen={() => setView("messages")}
      />
      <MobileNav view={view} onChange={(next) => setView(next as View)} />
    </main>
  );
}

function ComparisonWorkbench({ products, onChange, onShare }: { products: Product[]; onChange: (products: Product[]) => void; onShare: () => void }) {
  const [onlyDifferences, setOnlyDifferences] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const finalPrice = (p: Product) => Math.max(0, (p.price ?? 0) - (p.coupon ?? 0) - (p.platform_discount ?? 0) - (p.member_discount ?? 0) - (p.subsidy ?? 0) - (p.pay_discount ?? 0) + (p.shipping ?? 0) - (p.gift_value ?? 0));
  const specs = Array.from(new Set(products.flatMap(product => Object.keys(product.specs || {}))));
  const rows = [
    { label: "到手价（含赠品折算）", values: products.map(p => money(finalPrice(p))) },
    { label: "页面价格", values: products.map(p => money(p.price)) },
    ...(["platform", "brand", "model", "sku", "selected_variant"] as const).map((field, index) => ({
      label: ["平台", "品牌", "型号", "SKU", "已选规格"][index],
      values: products.map(p => p[field] || "未提供"),
    })),
    ...specs.map(key => ({ label: key, values: products.map(p => p.specs?.[key] || "未提供") })),
  ].filter(row => row.values.some(value => value !== "未提供"));
  const visibleRows = onlyDifferences ? rows.filter(row => new Set(row.values).size > 1) : rows;
  function move(from: number, to: number) {
    if (from === to || to < 0 || to >= products.length) return;
    const next = [...products];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onChange(next);
  }
  function exportPng() {
    const width = 1400,
      rowHeight = 58,
      height = 190 + products.length * rowHeight;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.fillStyle = "#f7faf7";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#243832";
    context.font = "700 38px system-ui";
    context.fillText("ValuSee 商品对比", 64, 62);
    context.fillStyle = "#71817a";
    context.font = "20px system-ui";
    context.fillText(`生成于 ${new Date().toLocaleString("zh-CN")} · 价格与优惠请在下单前回到来源核验`, 64, 100);
    products.forEach((product, index) => {
      const y = 155 + index * rowHeight;
      context.fillStyle = index % 2 ? "#eef5f0" : "#ffffff";
      context.fillRect(48, y - 33, width - 96, 48);
      context.fillStyle = "#344841";
      context.font = "600 21px system-ui";
      context.fillText(`${index + 1}. ${product.title}`.slice(0, 55), 68, y);
      context.fillStyle = "#d85d68";
      context.fillText(money(finalPrice(product)), 1030, y);
      context.fillStyle = "#64756e";
      context.fillText(product.platform || "来源待确认", 1190, y);
    });
    const anchor = document.createElement("a");
    anchor.download = `ValuSee-compare-${Date.now()}.png`;
    anchor.href = canvas.toDataURL("image/png");
    anchor.click();
  }
  const matrixColumns = {
    gridTemplateColumns: `140px repeat(${products.length}, minmax(130px, 1fr))`,
  };
  return (
    <section className="comparison-workbench panel" aria-label="对比工作台">
      <div className="comparison-workbench-head">
        <div>
          <h2>商品对比表</h2>
        </div>
        <div className="comparison-tools">
          <button className={onlyDifferences ? "active" : ""} onClick={() => setOnlyDifferences((value) => !value)}>
            <ListFilter size={15} />
            {onlyDifferences ? "显示全部" : "仅看差异"}
          </button>
          <button title="分享对比" onClick={onShare}>
            <Share2 size={15} />
            分享
          </button>
          <button title="导出 PNG" onClick={exportPng}>
            <ImageDown size={15} />
            图片
          </button>
          <button title="打印或保存 PDF" onClick={() => window.print()}>
            <Printer size={15} />
            PDF
          </button>
        </div>
      </div>
      <div className="comparison-order">
        {products.map((product, index) => (
          <article
            key={`${product.url}-${index}`}
            draggable
            onDragStart={() => setDragIndex(index)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => {
              if (dragIndex !== null) move(dragIndex, index);
              setDragIndex(null);
            }}
          >
            <GripVertical size={17} />
            <div>
              <strong>
                {index + 1}. {product.title}
              </strong>
              <span>
                {product.platform || "来源待确认"} · {money(finalPrice(product))}
              </span>
            </div>
            <div>
              <button title="前移" disabled={index === 0} onClick={() => move(index, index - 1)}>
                ↑
              </button>
              <button title="后移" disabled={index === products.length - 1} onClick={() => move(index, index + 1)}>
                ↓
              </button>
            </div>
          </article>
        ))}
      </div>
      <details className="dimension-matrix" open>
        <summary>价格与规格 {onlyDifferences ? `· ${visibleRows.length} 项差异` : `· ${rows.length} 项`}</summary>
        {visibleRows.length ? (
          <div className="dimension-table">
            <div className="dimension-row dimension-head" style={matrixColumns}>
              <b>规格</b>
              {products.map((product, index) => (
                <span key={index}>{product.title || `候选 ${index + 1}`}</span>
              ))}
            </div>
            {visibleRows.map((row, i) => (
              <div className="dimension-row" style={matrixColumns} key={i}>
                <b>{row.label}</b>
                {row.values.map((value, index) => (
                  <span key={index}>{value}</span>
                ))}
              </div>
            ))}
          </div>
        ) : (
          <p>{rows.length ? "已录入的价格与规格均相同。" : "尚未录入可对比的规格。"}</p>
        )}
      </details>
    </section>
  );
}
function SavedWork({ reports, comparisons, onOpenReport, onOpenComparison, onDeleteComparison, onShareReport, onShareComparison }: { reports: SavedReport[]; comparisons: SavedComparison[]; onOpenReport: (report: SavedReport) => void; onOpenComparison: (comparison: SavedComparison) => void; onDeleteComparison: (id: string) => Promise<void>; onShareReport: (report: SavedReport) => void; onShareComparison: (comparison: SavedComparison) => void }) {
  return (
    <section className="page-section">
      <PageTitle icon={<History size={22} />} title="报告与清单" subtitle="报告和候选清单保存在你的账户中，可在不同设备继续。" />
      <div className="saved-work-grid">
        <section className="panel list-panel">
          <h3>
            购买决策报告 <span>{reports.length}</span>
          </h3>
          {reports.length ? (
            reports.map((report) => (
              <article className="history-card" key={report.report_id}>
                <div>
                  <strong>{report.result.summary || report.goal}</strong>
                  <span>
                    {date(report.created_at)} · {report.products.length} 个候选
                  </span>
                </div>
                <div className="row-actions">
                  <button title="分享报告" onClick={() => onShareReport(report)}>
                    <Share2 size={15} />
                  </button>
                  <button className="soft-button" onClick={() => onOpenReport(report)}>
                    打开 <ChevronRight size={16} />
                  </button>
                </div>
              </article>
            ))
          ) : (
            <Empty text="完成分析后，报告会安全保存在这里" />
          )}
        </section>
        <section className="panel list-panel">
          <h3>
            已保存清单 <span>{comparisons.length}</span>
          </h3>
          {comparisons.length ? (
            comparisons.map((comparison) => (
              <article className="history-card" key={comparison.comparison_id}>
                <div>
                  <strong>{comparison.name}</strong>
                  <span>
                    {date(comparison.updated_at)} · {comparison.products.length} 个候选
                  </span>
                </div>
                <div className="row-actions">
                  <button title="分享清单" onClick={() => onShareComparison(comparison)}>
                    <Share2 size={15} />
                  </button>
                  <button className="soft-button" onClick={() => onOpenComparison(comparison)}>
                    继续比较
                  </button>
                  <button className="danger icon-button" title="删除清单" onClick={() => void onDeleteComparison(comparison.comparison_id)}>
                    <Trash2 size={15} />
                  </button>
                </div>
              </article>
            ))
          ) : (
            <Empty text="保存候选商品后，可稍后继续比较" />
          )}
        </section>
      </div>
    </section>
  );
}

function AccountProfilePanel({ onName }: { onName: (name: string) => void }) {
  type Profile = {
    display_name: string;
    email: string;
    email_verified: boolean;
    bio: string;
    locale: string;
    currency: string;
    avatar_url?: string | null;
  };
  const [profile, setProfile] = useState<Profile | null>(null),
    [bindings, setBindings] = useState<Array<{ provider: string; account_hint: string; status: string }>>([]),
    [audits, setAudits] = useState<Array<{ audit_id: string; action: string; created_at: string }>>([]),
    [avatar, setAvatar] = useState(""),
    [notice, setNotice] = useState("");
  const { busy, error, run } = useShoppingAction();
  async function load() {
    const [next, linked, history] = await Promise.all([request<Profile>("/api/v1/auth/profile"), request<{ bindings: typeof bindings }>("/api/v1/auth/bindings"), request<{ items: typeof audits }>("/api/v1/auth/audits")]);
    setProfile(next);
    setBindings(linked.bindings);
    setAudits(history.items);
    if (next.avatar_url) {
      const response = await fetch(apiUrl(next.avatar_url), {
        headers: {
          Authorization: `Bearer ${localStorage.getItem("valuesee-token") || ""}`,
        },
      });
      if (response.ok) {
        const url = URL.createObjectURL(await response.blob());
        setAvatar(url);
      }
    }
  }
  useEffect(() => {
    void load().catch(() => setNotice("个人资料读取失败。"));
  }, []);
  useEffect(() => () => { if (avatar) URL.revokeObjectURL(avatar); }, [avatar]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!profile) return;
    const next = await request<Profile>("/api/v1/auth/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    });
    setProfile(next);
    onName(next.display_name);
    setNotice("个人资料已保存。");
    await load();
  }
  async function upload(file: File) {
    const form = new FormData();
    form.append("file", file);
    await request("/api/v1/auth/profile/avatar", {
      method: "POST",
      body: form,
    });
    setNotice("头像已更新。");
    await load();
  }
  if (!profile)
    return (
      <section className="page-section account-service">
        <PageTitle icon={<UserRound size={22} />} title="个人资料" subtitle="管理公开昵称与本地化偏好。" />
        <div className="panel">
          <Empty text={error || notice || "正在读取资料"} />{notice && <button className="service-outline" onClick={() => void run(load)}>重新读取</button>}
        </div>
      </section>
    );
  return (
    <section className="page-section account-service">
      <PageTitle icon={<UserRound size={22} />} title="个人资料" subtitle="管理头像、昵称、本地化偏好和真实账户绑定。" />
      {error && <p role="alert" className="service-feedback">{error}</p>}
      {notice && (
        <div className="toast">
          <CheckCircle2 size={16} />
          {notice}
        </div>
      )}
      <div className="profile-settings-grid">
        <form className="panel compact-form" onSubmit={event => { event.preventDefault(); void run(() => save(event)); }}>
          <div className="avatar-editor">
            {avatar ? <img src={avatar} alt="当前头像" /> : <UserRound size={32} />}
            <label>
              <Camera size={15} />
              更换头像
              <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void run(() => upload(file)); }} />
            </label>
          </div>
          <label>
            显示名称
            <input required maxLength={60} value={profile.display_name} onChange={(event) => setProfile({ ...profile, display_name: event.target.value })} />
          </label>
          <label>
            个人说明
            <textarea maxLength={300} value={profile.bio} onChange={(event) => setProfile({ ...profile, bio: event.target.value })} />
          </label>
          <label>
            界面语言
            <select value={profile.locale} onChange={(event) => setProfile({ ...profile, locale: event.target.value })}>
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English</option>
            </select>
          </label>
          <label>
            默认币种
            <select value={profile.currency} onChange={(event) => setProfile({ ...profile, currency: event.target.value })}>
              {["CNY", "USD", "EUR", "JPY"].map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </label>
          <button className="primary-button" disabled={busy}>
            <Save size={15} />
            保存资料
          </button>
        </form>
        <div className="profile-settings-side">
          <section className="panel">
            <h2>账户绑定</h2>
            {bindings.map((item) => (
              <article className="binding-row" key={item.provider}>
                <div>
                  <strong>{item.provider}</strong>
                  <span>{item.account_hint}</span>
                </div>
                <b className={item.status}>{item.status === "verified" ? "已验证" : "待验证"}</b>
              </article>
            ))}
          </section>
          <section className="panel">
            <h2>操作日志</h2>
            {audits.length ? (
              audits.slice(0, 20).map((item) => (
                <article className="audit-row" key={item.audit_id}>
                  <strong>{item.action === "profile.updated" ? "更新个人资料" : item.action === "avatar.updated" ? "更新头像" : item.action}</strong>
                  <span>{date(item.created_at)}</span>
                </article>
              ))
            ) : (
              <Empty text="还没有资料操作记录" />
            )}
          </section>
        </div>
      </div>
    </section>
  );
}

function FamilyPanel() {
  const [families, setFamilies] = useState<Array<Record<string, unknown>>>([]);
  const [members, setMembers] = useState<Array<Record<string, unknown>>>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("我的家庭");
  const [inviteEmail, setInviteEmail] = useState("");
  const [notice, setNotice] = useState("");
  async function load() {
    if (!localStorage.getItem("valuesee-token")) return;
    const rows = await request<Array<Record<string, unknown>>>("/api/v1/families");
    setFamilies(rows);
    const id = selected || String(rows[0]?.family_id || "");
    setSelected(id);
    if (id) setMembers(await request<Array<Record<string, unknown>>>(`/api/v1/families/${encodeURIComponent(id)}/members`));
  }
  useEffect(() => {
    void load();
  }, []);
  async function create(event: FormEvent) {
    event.preventDefault();
    await request("/api/v1/families", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    setNotice("家庭已创建。");
    await load();
  }
  async function invite(event: FormEvent) {
    event.preventDefault();
    await request("/api/v1/families/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ family_id: selected, email: inviteEmail }),
    });
    setInviteEmail("");
    setNotice("成员已加入家庭。");
    await load();
  }
  async function role(userId: string, nextRole: string) {
    await request(`/api/v1/families/${encodeURIComponent(selected)}/members/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: nextRole }),
    });
    await load();
  }
  async function remove(userId: string) {
    await request(`/api/v1/families/${encodeURIComponent(selected)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
    await load();
  }
  if (!localStorage.getItem("valuesee-token"))
    return (
      <section className="page-section">
        <PageTitle icon={<Users size={22} />} title="我的家庭" subtitle="登录后可与家庭成员共享设备档案和购买提醒。" />
        <div className="panel">
          <Empty text="请先登录账户" />
        </div>
      </section>
    );
  return (
    <section className="page-section">
      <PageTitle icon={<Users size={22} />} title="我的家庭" subtitle="管理家庭商品、设备档案和成员权限。" />
      {notice && (
        <div className="toast">
          <CheckCircle2 size={16} />
          {notice}
        </div>
      )}
      <div className="management-grid">
        <section className="panel">
          <div className="section-heading">
            <div>
              <span>家庭空间</span>
              <h2>创建或选择家庭</h2>
            </div>
          </div>
          <form className="family-form" onSubmit={create}>
            <input required value={name} onChange={(e) => setName(e.target.value)} />
            <button className="primary-button">创建家庭</button>
          </form>
          <div className="family-list">
            {families.map((item) => (
              <button
                key={String(item.family_id)}
                className={selected === String(item.family_id) ? "active" : ""}
                onClick={async () => {
                  const id = String(item.family_id);
                  setSelected(id);
                  setMembers(await request(`/api/v1/families/${encodeURIComponent(id)}/members`));
                }}
              >
                <strong>{String(item.name)}</strong>
                <span>{String(item.role)}</span>
              </button>
            ))}
          </div>
        </section>
        <section className="panel">
          <div className="section-heading">
            <div>
              <span>成员权限</span>
              <h2>家庭成员</h2>
            </div>
          </div>
          {selected && (
            <form className="family-form" onSubmit={invite}>
              <input type="email" required placeholder="已注册成员邮箱" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
              <button className="primary-button">添加成员</button>
            </form>
          )}
          <div className="family-members">
            {members.map((item) => (
              <article key={String(item.user_id)}>
                <div>
                  <strong>{String(item.display_name)}</strong>
                  <span>
                    {String(item.email)} · {String(item.role)}
                  </span>
                </div>
                {item.role !== "owner" && (
                  <div>
                    <button onClick={() => void role(String(item.user_id), item.role === "editor" ? "member" : "editor")}>{item.role === "editor" ? "设为成员" : "允许编辑"}</button>
                    <button className="danger" onClick={() => void remove(String(item.user_id))}>
                      移除
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}

function FamilyWorkspacePanel() {
  type Family = {
    family_id: string;
    name: string;
    owner_id: string;
    role: string;
  };
  type Member = {
    user_id: string;
    display_name: string;
    email: string;
    role: string;
  };
  type Invitation = {
    invitation_id: string;
    family_name: string;
    role: string;
    expires_at: string;
  };
  type Asset = {
    asset_id: string;
    name: string;
    category: string;
    brand?: string;
    model?: string;
    warranty_deadline?: string;
  };
  const [families, setFamilies] = useState<Family[]>([]),
    [members, setMembers] = useState<Member[]>([]),
    [invitations, setInvitations] = useState<Invitation[]>([]),
    [assets, setAssets] = useState<Asset[]>([]);
  const [selected, setSelected] = useState(""),
    [name, setName] = useState("我的家庭"),
    [inviteEmail, setInviteEmail] = useState(""),
    [notice, setNotice] = useState("");
  const [assetName, setAssetName] = useState(""),
    [assetCategory, setAssetCategory] = useState("数码设备");
  const [budget, setBudget] = useState({
    monthly_budget: 0,
    annual_budget: 0,
    currency: "CNY",
  });
  const current = families.find((item) => item.family_id === selected);
  async function loadFamily(id: string) {
    if (!id) return;
    const [nextMembers, nextAssets, nextBudget] = await Promise.all([request<Member[]>(`/api/v1/families/${encodeURIComponent(id)}/members`), request<Asset[]>(`/api/v1/families/${encodeURIComponent(id)}/assets`), request<typeof budget>(`/api/v1/families/${encodeURIComponent(id)}/budget`)]);
    setMembers(nextMembers);
    setAssets(nextAssets);
    setBudget(nextBudget);
  }
  async function load() {
    if (!localStorage.getItem("valuesee-token")) return;
    const [rows, pending] = await Promise.all([request<Family[]>("/api/v1/families"), request<Invitation[]>("/api/v1/families/invitations/pending")]);
    setFamilies(rows);
    setInvitations(pending);
    const id = selected || rows[0]?.family_id || "";
    setSelected(id);
    await loadFamily(id);
  }
  useEffect(() => {
    void load().catch(() => setNotice("家庭数据读取失败。"));
  }, []);
  async function create(event: FormEvent) {
    event.preventDefault();
    await request("/api/v1/families", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    setNotice("家庭已创建。");
    await load();
  }
  async function invite(event: FormEvent) {
    event.preventDefault();
    await request("/api/v1/families/invite", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ family_id: selected, email: inviteEmail }),
    });
    setInviteEmail("");
    setNotice("邀请已发送，等待对方确认。");
    await load();
  }
  async function respond(id: string, accept: boolean) {
    await request(`/api/v1/families/invitations/${encodeURIComponent(id)}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accept }),
    });
    setNotice(accept ? "已加入家庭。" : "已拒绝邀请。");
    await load();
  }
  async function role(userId: string, nextRole: string) {
    await request(`/api/v1/families/${encodeURIComponent(selected)}/members/${encodeURIComponent(userId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: nextRole }),
    });
    await loadFamily(selected);
  }
  async function remove(userId: string) {
    await request(`/api/v1/families/${encodeURIComponent(selected)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" });
    await loadFamily(selected);
  }
  async function addAsset(event: FormEvent) {
    event.preventDefault();
    await request(`/api/v1/families/${encodeURIComponent(selected)}/assets`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: assetName, category: assetCategory }),
    });
    setAssetName("");
    setNotice("家庭物品已保存。");
    await loadFamily(selected);
  }
  async function saveBudget(event: FormEvent) {
    event.preventDefault();
    await request(`/api/v1/families/${encodeURIComponent(selected)}/budget`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(budget),
    });
    setNotice("共享预算已更新。");
    await loadFamily(selected);
  }
  if (!localStorage.getItem("valuesee-token"))
    return (
      <section className="page-section">
        <PageTitle icon={<Users size={22} />} title="我的家庭" subtitle="登录后可与家庭成员共享设备档案和购买提醒。" />
        <div className="panel">
          <Empty text="请先登录账户" />
        </div>
      </section>
    );
  const editable = current?.role === "owner" || current?.role === "editor";
  return (
    <section className="page-section">
      <PageTitle icon={<Users size={22} />} title="家庭空间" subtitle="共享家庭物品、消费预算与售后信息，写入权限由所有者控制。" />
      {notice && (
        <div className="toast">
          <CheckCircle2 size={16} />
          {notice}
        </div>
      )}
      {invitations.length > 0 && (
        <section className="panel family-invitations">
          <h2>待确认邀请</h2>
          {invitations.map((item) => (
            <article key={item.invitation_id}>
              <div>
                <strong>{item.family_name}</strong>
                <span>
                  角色 {item.role} · {date(item.expires_at)} 前有效
                </span>
              </div>
              <button onClick={() => void respond(item.invitation_id, true)}>接受</button>
              <button className="danger" onClick={() => void respond(item.invitation_id, false)}>
                拒绝
              </button>
            </article>
          ))}
        </section>
      )}
      <div className="family-workspace-grid">
        <aside className="panel">
          <h2>家庭</h2>
          <form className="family-form" onSubmit={create}>
            <input required value={name} onChange={(event) => setName(event.target.value)} />
            <button className="primary-button">
              <Plus size={15} />
              创建
            </button>
          </form>
          <div className="family-list">
            {families.map((item) => (
              <button
                key={item.family_id}
                className={selected === item.family_id ? "active" : ""}
                onClick={() => {
                  setSelected(item.family_id);
                  void loadFamily(item.family_id);
                }}
              >
                <strong>{item.name}</strong>
                <span>{item.role}</span>
              </button>
            ))}
          </div>
        </aside>
        <div className="family-workspace-main">
          {selected ? (
            <>
              <section className="panel">
                <div className="section-heading">
                  <div>
                    <span>家庭档案</span>
                    <h2>共享物品</h2>
                  </div>
                  <b>{assets.length} 件</b>
                </div>
                {editable && (
                  <form className="family-asset-form" onSubmit={addAsset}>
                    <input required placeholder="物品名称" value={assetName} onChange={(event) => setAssetName(event.target.value)} />
                    <select value={assetCategory} onChange={(event) => setAssetCategory(event.target.value)}>
                      <option>数码设备</option>
                      <option>小家电</option>
                      <option>耗材</option>
                      <option>其他</option>
                    </select>
                    <button>
                      <Plus size={15} />
                      添加
                    </button>
                  </form>
                )}
                <div className="family-assets">
                  {assets.map((item) => (
                    <article key={item.asset_id}>
                      <div>
                        <strong>{item.name}</strong>
                        <span>
                          {item.category}
                          {item.brand ? ` · ${item.brand}` : ""}
                          {item.model ? ` ${item.model}` : ""}
                        </span>
                      </div>
                      <small>{item.warranty_deadline ? `保修至 ${date(item.warranty_deadline)}` : "未设置保修日期"}</small>
                    </article>
                  ))}
                  {!assets.length && <Empty text="还没有家庭物品" />}
                </div>
              </section>
              <section className="panel">
                <h2>共享预算</h2>
                <form className="family-budget-form" onSubmit={saveBudget}>
                  <label>
                    每月预算
                    <input
                      type="number"
                      min={0}
                      disabled={!editable}
                      value={budget.monthly_budget}
                      onChange={(event) =>
                        setBudget({
                          ...budget,
                          monthly_budget: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label>
                    年度预算
                    <input
                      type="number"
                      min={0}
                      disabled={!editable}
                      value={budget.annual_budget}
                      onChange={(event) =>
                        setBudget({
                          ...budget,
                          annual_budget: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  {editable && (
                    <button className="primary-button">
                      <Save size={15} />
                      保存预算
                    </button>
                  )}
                </form>
              </section>
              <section className="panel">
                <h2>成员与权限</h2>
                {current?.role === "owner" && (
                  <form className="family-form" onSubmit={invite}>
                    <input type="email" required placeholder="已注册成员邮箱" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} />
                    <button className="primary-button">发送邀请</button>
                  </form>
                )}
                <div className="family-members">
                  {members.map((item) => (
                    <article key={item.user_id}>
                      <div>
                        <strong>{item.display_name}</strong>
                        <span>
                          {item.email} · {item.role}
                        </span>
                      </div>
                      {current?.role === "owner" && item.role !== "owner" && (
                        <div>
                          <button onClick={() => void role(item.user_id, item.role === "editor" ? "member" : "editor")}>{item.role === "editor" ? "设为只读成员" : "允许编辑"}</button>
                          <button className="danger" onClick={() => void remove(item.user_id)}>
                            移除
                          </button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </section>
            </>
          ) : (
            <div className="panel">
              <Empty text="创建或选择一个家庭" />
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

type AccountSession = {
  session_id: string;
  device_name: string;
  ip_address?: string;
  status: string;
  current: boolean;
  created_at: string;
  last_seen_at: string;
  expires_at: string;
};

function SecurityPanel({ onLoggedOut }: { onLoggedOut: () => void }) {
  const [user, setUser] = useState<{
    email?: string;
    email_verified?: boolean;
  } | null>(null);
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [notice, setNotice] = useState("");
  const [verifyPreview, setVerifyPreview] = useState("");
  const { busy, error, run } = useShoppingAction();
  const load = async () => {
    const [me, active] = await Promise.all([request<{ user: { email?: string; email_verified?: boolean } }>("/api/v1/auth/me"), request<AccountSession[]>("/api/v1/auth/sessions")]);
    setUser(me.user);
    setSessions(active);
  };
  useEffect(() => {
    if (localStorage.getItem("valuesee-token")) void load().catch(() => setNotice("安全信息读取失败，请重新登录。"));
  }, []);
  async function revoke(item: AccountSession) {
    await request(`/api/v1/auth/sessions/${encodeURIComponent(item.session_id)}`, { method: "DELETE" });
    if (item.current) {
      onLoggedOut();
      setNotice("当前设备已退出。");
    } else {
      setNotice("该设备已退出。");
      await load();
    }
  }
  async function verifyEmail() {
    setVerifyPreview("");
    const result = await request<{ verification_token?: string }>("/api/v1/auth/email/verify/request", { method: "POST" });
    setVerifyPreview(result.verification_token || "");
    setNotice(result.verification_token ? "本地预览的验证链接已生成。" : "验证邮件已发送，请在 24 小时内完成。");
  }
  async function exportData() {
    const data = await request<Record<string, unknown>>("/api/v1/auth/export");
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `valuesee-account-${new Date().toISOString().slice(0, 10)}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setNotice("账户数据已导出。");
  }
  async function deleteAccount() {
    const confirmation = window.prompt("此操作会永久删除账户和关联购物数据。请输入 DELETE 确认：");
    if (confirmation !== "DELETE") return;
    await request("/api/v1/auth/account", { method: "DELETE" });
    onLoggedOut();
    setNotice("账户和关联数据已删除。");
  }
  if (!localStorage.getItem("valuesee-token"))
    return (
      <section className="page-section account-service">
        <PageTitle icon={<ShieldCheck size={22} />} title="账户与数据安全" subtitle="登录后管理设备、邮箱和个人数据。" />
        <div className="panel">
          <Empty text="请先登录账户" />
        </div>
      </section>
    );
  return (
    <section className="page-section account-service">
      <PageTitle icon={<ShieldCheck size={22} />} title="账户与数据安全" subtitle="控制登录设备、身份验证和数据生命周期。" />
      {error && <p className="service-feedback" role="alert">{error}</p>}
      {notice && (
        <div className="toast">
          <CheckCircle2 size={16} />
          {notice}
        </div>
      )}
      <div className="settings-grid">
        <section className="panel compact-form">
          <h3>身份与数据</h3>
          <div className="security-identity">
            <span>{user?.email || "邮箱读取中"}</span>
            <b className={user?.email_verified ? "verified" : ""}>{user?.email_verified ? "已验证" : "未验证"}</b>
          </div>
          {!user?.email_verified && (
            <button className="soft-button" disabled={busy || !user} onClick={() => void run(verifyEmail)}>
              发送验证邮件
            </button>
          )}
          {verifyPreview && <a href={"/?" + new URLSearchParams({ verify_token: verifyPreview })}>打开本地邮箱验证链接</a>}
          <button className="soft-button" disabled={busy} onClick={() => void run(exportData)}>
            <Download size={16} />
            导出我的数据
          </button>
          <button className="danger-button" disabled={busy} onClick={() => void run(deleteAccount)}>
            <Trash2 size={16} />
            永久注销账户
          </button>
          <p className="settings-note">注销会删除账户、监控、报告、购买记录、分享和家庭成员关系，无法恢复。</p>
        </section>
        <section className="panel compact-form">
          <h3>登录设备</h3>
          <div className="session-list">
            {sessions.map((item) => (
              <article key={item.session_id}>
                <div>
                  <strong>
                    {item.device_name || "未知设备"}
                    {item.current && <em>当前</em>}
                  </strong>
                  <span>
                    {item.ip_address || "IP 未记录"} · 最近活动 {date(item.last_seen_at)}
                  </span>
                </div>
                {item.status === "active" && (
                  <button title="退出该设备" disabled={busy} onClick={() => void run(() => revoke(item))}>
                    <LogOut size={16} />
                  </button>
                )}
              </article>
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}

function MembershipPanel() {
  const [status, setStatus] = useState<{
    plan_code: string;
    limits: Record<string, number>;
  } | null>(null);
  const [plans, setPlans] = useState<
    Array<{
      code: string;
      name: string;
      price: number | null;
      status?: string;
      benefits: string[];
    }>
  >([]);
  const [orders, setOrders] = useState<Array<{ order_id: string; plan_code: string; billing_cycle: string; amount: number; currency: string; status: string; created_at: string }>>([]);
  const [notice, setNotice] = useState("");
  const [paymentAvailable, setPaymentAvailable] = useState(false);
  useEffect(() => {
    void Promise.all([request<{ plan_code: string; limits: Record<string, number> }>("/api/v1/membership"), request<{ plans: typeof plans; payment_available: boolean; disclosure?: string }>("/api/v1/membership/plans"), request<{ orders: typeof orders }>("/api/v1/membership/orders")])
      .then(([member, catalog, billing]) => {
        setStatus(member);
        setPlans(catalog.plans);
        setOrders(billing.orders);
        setPaymentAvailable(catalog.payment_available);
        if (!catalog.payment_available) setNotice(catalog.disclosure || "付费服务暂未开放。");
      })
      .catch(() => setNotice("登录后可查看会员权益。"));
  }, []);
  async function cancelOrder(orderId: string) {
    const result = await request<{ order: (typeof orders)[number] }>(`/api/v1/membership/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" });
    setOrders((current) => current.map((item) => item.order_id === orderId ? result.order : item));
  }
  return (
    <section className="page-section">
      <PageTitle icon={<Crown size={22} />} title="会员权益" subtitle="额度与能力清晰可见，推荐排序不受会员或佣金影响。" />
      {notice && (
        <div className="membership-unavailable" role="status">
          <Clock3 size={17} />
          {notice}
        </div>
      )}
      <div className="membership-grid">
        {plans.map((plan) => (
          <article className={`panel ${status?.plan_code === plan.code ? "current" : ""}`} key={plan.code}>
            <span>{status?.plan_code === plan.code ? "当前方案" : plan.status === "coming_soon" ? "暂未开放" : "方案"}</span>
            <h2>{plan.name}</h2>
            <strong>{plan.price == null ? (plan.code === "free" ? "免费" : "暂未开放") : money(plan.price)}</strong>
            <ul>
              {plan.benefits.map((benefit) => (
                <li key={benefit}>
                  <CheckCircle2 size={15} />
                  {benefit}
                </li>
              ))}
            </ul>
            {plan.code === "pro" && status?.plan_code !== "pro" && (
              <button className="primary-button" disabled={!paymentAvailable}>
                暂未开放
              </button>
            )}
          </article>
        ))}
      </div>
      {status && (
        <div className="panel quota-strip">
          <span>当前额度</span>
          <b>{status.limits.active_monitors} 个监控</b>
          <b>{status.limits.monthly_comparisons} 次/月对比</b>
          <b>{status.limits.family_members} 位家庭成员</b>
        </div>
      )}
      {orders.length > 0 && <section className="panel membership-orders"><h2>历史订单记录</h2>{orders.map((order) => <article key={order.order_id}><div><strong>{order.plan_code.toUpperCase()} · {order.billing_cycle === "monthly" ? "月付" : "年付"}</strong><span>{money(order.amount)} · {date(order.created_at)}</span></div><b>{order.status === "pending_external_payment" ? "未支付 · 服务暂未开放" : order.status}</b>{order.status === "pending_external_payment" && <button className="soft-button" onClick={() => void cancelOrder(order.order_id)}>取消记录</button>}</article>)}</section>}
    </section>
  );
}

function AccountMenu({ name, onClose, onSettings, onSwitch, onLogout }: { name: string; onSwitch: () => void; onClose: () => void; onSettings: () => void; onLogout: () => Promise<void> }) {
  const { busy, error, run } = useShoppingAction();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return <dialog ref={ref} className="market-account-menu" aria-labelledby="account-menu-title" onCancel={onClose}>
    <div><h2 id="account-menu-title">{name}</h2><button onClick={onClose}>关闭</button></div>
    <button onClick={onSettings}><Settings size={17}/>账号设置</button>
    <button onClick={onSwitch}>切换账户</button>
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} onClick={() => void run(onLogout)}><LogOut size={17}/>退出登录</button>
  </dialog>;
}

function CapturePathPanel({ onFocusLink, onUploadScreenshot }: { onFocusLink: () => void; onUploadScreenshot: () => void }) {
  return (
    <section className="product-search-panel">
      <div className="product-search-copy">
        <span className="section-kicker">真实数据入口</span>
        <h2>把你正在纠结的商品交给 ValuSee</h2>
        <p>初期不搜索或伪造全平台商品。链接公开信息不完整时，使用扩展读取你当前看到的 SKU、地区价和会员优惠，或上传截图识别。</p>
      </div>
      <div className="capture-path-grid">
        <button type="button" onClick={onFocusLink}><Link2 size={20} /><strong>粘贴商品链接</strong><span>按需读取公开页面，缺失字段由你确认</span></button>
        <a href={apiUrl("/api/v1/downloads/browser-extension")}><Download size={20} /><strong>安装浏览器扩展</strong><span>读取当前可见 SKU、价格与优惠</span></a>
        <button type="button" onClick={onUploadScreenshot}><Camera size={20} /><strong>上传商品截图</strong><span>OCR 识别后进入同一确认流程</span></button>
      </div>
      <div className="platform-readiness"><span>不批量爬取</span><span>不绕过登录/验证码</span><span>确认后才沉淀价格</span></div>
    </section>
  );
}

function ProactiveFollowUpPanel({ questions, onSelect, onUploadScreenshot }: { questions: FollowUpQuestion[]; onSelect: (question: FollowUpQuestion) => void; onUploadScreenshot: () => void }) {
  if (!questions.length) return null;
  return (
    <section className="proactive-followup-panel">
      <div className="proactive-followup-head">
        <div>
          <span>主动追问</span>
          <h2>分析前先补齐关键信息</h2>
        </div>
        <MessageSquareWarning size={22} />
      </div>
      <div className="proactive-followup-list">
        {questions.slice(0, 6).map((item) => (
          <button key={item.question_id} type="button" onClick={() => onSelect(item)}>
            <span>{item.product_index == null ? "全局" : `候选 ${item.product_index + 1}`}</span>
            <strong>{item.question}</strong>
            <b>{item.severity === "blocking" ? "必填" : "建议"}</b>
          </button>
        ))}
      </div>
      <div className="proactive-followup-actions">
        <button type="button" onClick={() => onSelect(questions[0])}>
          <ClipboardList size={16} />
          补当前字段
        </button>
        <button type="button" onClick={onUploadScreenshot}>
          <Camera size={16} />
          用截图补齐
        </button>
      </div>
    </section>
  );
}

function OrchestrationPanel({ orchestration, onAction, onFocusLink }: { orchestration?: ShoppingOrchestration; onAction: (action: OrchestrationAction) => void; onFocusLink: () => void }) {
  if (!orchestration) return null;
  const readyActions = orchestration.actions.filter((action) => action.status === "ready");
  const waitingActions = orchestration.actions.filter((action) => action.status !== "ready");
  const statusText: Record<string, string> = {
    needs_input: "等待补齐",
    actionable: "可继续执行",
    completed: "已完成",
  };
  const toolStatus: Record<string, string> = {
    completed: "完成",
    running: "运行中",
    available: "可用",
    recommended: "建议",
    waiting_user: "等确认",
    waiting_input: "等输入",
  };
  return (
    <section className="orchestration-panel">
      <div className="orchestration-head">
        <div>
          <span>Orchestrator-Worker</span>
          <h2>{statusText[orchestration.status] || orchestration.status}</h2>
        </div>
        <ShieldCheck size={22} />
      </div>
      <div className="orchestration-progress">
        {orchestration.progress.map((step) => (
          <article key={step.step}>
            <CheckCircle2 size={16} />
            <div>
              <strong>{step.step}</strong>
              <span>{step.detail}</span>
            </div>
            <b>{toolStatus[step.status] || step.status}</b>
          </article>
        ))}
      </div>
      {orchestration.follow_up_questions.length > 0 && (
        <div className="follow-up-queue">
          <div className="mini-section-title">
            <MessageSquareWarning size={17} />
            <strong>需要确认</strong>
          </div>
          <div>
            {orchestration.follow_up_questions.slice(0, 5).map((item) => (
              <button key={item.question_id} type="button" onClick={item.suggested_tool === "parse_url" ? onFocusLink : () => document.getElementById("products")?.scrollIntoView({ behavior: "smooth" })}>
                <span>{item.product_index == null ? "全局" : `候选 ${item.product_index + 1}`}</span>
                <strong>{item.question}</strong>
                <b>{item.severity === "blocking" ? "必填" : "建议"}</b>
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="autonomous-actions">
        {[...readyActions, ...waitingActions].map((action) => (
          <button key={action.action_id} type="button" disabled={action.status === "waiting_input"} onClick={() => onAction(action)}>
            {action.type === "create_price_monitor" ? <Bell size={17} /> : action.type === "open_purchase_record" ? <Receipt size={17} /> : action.type === "save_comparison" ? <Save size={17} /> : <ClipboardList size={17} />}
            <span>
              <strong>{action.label}</strong>
              <small>{action.reason}</small>
            </span>
          </button>
        ))}
      </div>
      <details className="tool-contracts">
        <summary>
          <FileText size={16} />
          工具链路与接口契约
        </summary>
        <div>
          {orchestration.tool_plan.map((tool) => (
            <article key={tool.step_id}>
              <strong>{tool.tool}</strong>
              <span>{tool.purpose}</span>
              <b>{toolStatus[tool.status] || tool.status}</b>
            </article>
          ))}
        </div>
      </details>
    </section>
  );
}

function buildDraftFollowUps(goal: string, budget: number, products: Product[]): FollowUpQuestion[] {
  const questions: FollowUpQuestion[] = [];
  const add = (scope: string, productIndex: number | null, field: string, severity: string, question: string, suggestedTool: string) => {
    questions.push({
      question_id: `draft_${questions.length + 1}_${scope}_${field}_${productIndex ?? "global"}`,
      scope,
      product_index: productIndex,
      field,
      severity,
      question,
      suggested_tool: suggestedTool,
    });
  };
  if (!goal.trim()) add("goal", null, "goal", "blocking", "你主要想买什么，使用场景是什么？", "manual_follow_up");
  if (!Number.isFinite(Number(budget)) || Number(budget) <= 0) add("profile", null, "budget", "recommended", "你的最高预算或心理价位是多少？", "manual_follow_up");
  if (!products.length) add("products", null, "products", "blocking", "请先添加一个商品链接、截图或手动候选。", "parse_url");
  products.forEach((product, index) => {
    const title = String(product.title || "").trim();
    if (!title || title === "新商品候选" || title === "截图商品（待确认）") add("product", index, "title", "blocking", `候选 ${index + 1} 的商品标题是什么？`, "browser_extension_capture");
    if (Number(product.price || 0) <= 0) add("product", index, "price", "blocking", `候选 ${index + 1} 当前页面价、券后价或到手价是多少？`, "browser_extension_capture");
    if (!product.model && !product.sku && !product.selected_variant && !Object.keys(product.specs || {}).length) add("product", index, "identity", "recommended", `候选 ${index + 1} 缺少型号、SKU 或已选规格。`, "browser_extension_capture");
    if ((product.region || "unknown") === "unknown") add("product", index, "region", "recommended", `候选 ${index + 1} 没有地区信息，补贴和运费可能不准。`, "browser_extension_capture");
    if ((product.membership || "unknown") === "unknown" && [product.coupon, product.platform_discount, product.member_discount].some((value) => Number(value || 0) > 0)) add("product", index, "membership", "recommended", `候选 ${index + 1} 有优惠但缺少会员或用券条件。`, "browser_extension_capture");
  });
  return questions;
}

function DecisionEvidence({ events }: { events: Decision["events"] }) {
  const labels = ["需求理解", "规格核对", "到手价计算", "风险检查", "适配度判断", "建议整理"];
  return (
    <section className="agent-timeline">
      <div>
        <span className="section-kicker">分析依据</span>
        <strong>这份建议经过了哪些检查</strong>
      </div>
      <div className="agent-timeline-steps">
        {events.map((event, index) => (
          <div className="agent-step" key={`${event.node}-${index}`}>
            <i>{index + 1}</i>
            <div>
              <b>{labels[index] || "结果整理"}</b>
              <span>{event.content || "已完成"}</span>
            </div>
            <em>已完成</em>
          </div>
        ))}
      </div>
    </section>
  );
}

function PageTitle({ icon, title, subtitle }: { icon: React.ReactNode; title: string; subtitle: string }) {
  return (
    <div className="page-title">
      <div className="title-icon">{icon}</div>
      <div>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
    </div>
  );
}
function ToastStack({ notices, onDismiss }: { notices: ToastNotice[]; onDismiss: (id: string) => void }) {
  if (!notices.length) return null;
  return (
    <div className="toast-stack" aria-live="polite" aria-atomic="false">
      {notices.map((notice) => (
        <div className={`toast ${notice.tone === "error" ? "toast-error" : ""}`} role={notice.tone === "error" ? "alert" : "status"} key={notice.id}>
          {notice.tone === "error" ? <MessageSquareWarning size={17} /> : <CheckCircle2 size={17} />}
          <span>{notice.text}</span>
          <button aria-label="关闭提示" onClick={() => onDismiss(notice.id)}>关闭</button>
        </div>
      ))}
    </div>
  );
}
function Empty({ text }: { text: string }) {
  return (
    <div className="empty-list">
      <ClipboardList size={28} />
      <span>{text}</span>
    </div>
  );
}
function ProductLinkAggregateCard({ aggregate, onOpen }: { aggregate: ProductLinkAggregate; onOpen: (source?: ProductLinkSource) => void }) {
  const sources = aggregate.sources.filter((source) => source.product?.title).slice(0, 8);
  const primary = aggregate.product;
  const sourceCount = sources.length;
  const bestPrice = sources
    .map((source) => {
      const product = source.product;
      return Math.max(0, product.price - product.coupon - product.platform_discount - product.member_discount - product.subsidy - product.pay_discount + product.shipping - product.gift_value);
    })
    .filter((value) => value > 0)
    .sort((left, right) => left - right)[0];
  return (
    <article className="link-aggregate-card">
      <button className="link-aggregate-main" type="button" onClick={() => onOpen()}>
        <div className="link-aggregate-visual">
          {primary.image_url ? <img src={primary.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <ShoppingBagIcon />}
        </div>
        <div>
          <span>来源汇总 · {sourceCount} 个商品来源</span>
          <h3>{primary.title}</h3>
          <p>{primary.brand || primary.model ? `${primary.brand} ${primary.model}`.trim() : aggregate.message}</p>
        </div>
        <strong>{bestPrice ? money(bestPrice) : primary.price ? money(primary.price) : "价格待确认"}</strong>
        <ChevronRight size={18} />
      </button>
      <div className="link-aggregate-sources">
        {sources.map((source) => {
          const product = source.product;
          const finalPrice = Math.max(0, product.price - product.coupon - product.platform_discount - product.member_discount - product.subsidy - product.pay_discount + product.shipping - product.gift_value);
          return (
            <article
              role="button"
              tabIndex={0}
              key={`${source.provider}-${source.product_ref || source.source_url}`}
              onClick={() => onOpen(source)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onOpen(source);
                }
              }}
            >
              <span>
                <b>{product.platform || source.provider}</b>
                <small>{product.store_name || source.kind || "来源待确认"}</small>
              </span>
              <strong>{finalPrice ? money(finalPrice) : "待确认"}</strong>
              {source.source_url && (
                <a href={source.source_url} target="_blank" rel="noreferrer" onClick={(event) => event.stopPropagation()}>
                  <ExternalLink size={13} />
                  源地址
                </a>
              )}
            </article>
          );
        })}
      </div>
      <div className="link-aggregate-status">
        {aggregate.source_statuses.map((source) => (
          <span className={source.status === "ok" || source.status === "parsed" ? "source-ok" : "source-error"} key={`${source.provider}-${source.status}`}>
            {source.provider} {source.status === "ok" || source.status === "parsed" ? `${source.count || 0}` : "不可用"}
          </span>
        ))}
      </div>
    </article>
  );
}
function ShoppingBagIcon() {
  return <ShoppingBag size={30} />;
}
function TagIcon() {
  return (
    <div className="empty-icon">
      <Search size={34} />
    </div>
  );
}
