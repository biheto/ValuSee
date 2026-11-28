import { useState, useEffect, type FormEvent, type ReactNode } from "react";
import { ArrowRight, Bell, CalendarDays, ChevronRight, Download, FileText, LifeBuoy, PackageCheck, Paperclip, Pause, Play, Plus, Receipt, Trash2, Wallet, X } from "lucide-react";
import type { ConsumerProduct as Product } from "./ConsumerHub";
import { date, money, request } from "./shoppingClient";
import { useShoppingAction } from "./useShoppingAction";
import { apiUrl } from "./runtime";

export type Monitor = {
  monitor_id: string;
  status: string;
  target_price: number;
  current_final_price: number;
  product: Product;
  expires_at: string;
  last_message: string;
  group_name?: string;
  frequency?: string;
};
export type Purchase = {
  purchase_id: string;
  product: Product;
  paid_price: number;
  platform: string;
  store_name: string;
  purchased_at: string;
  price_protection_deadline?: string;
  return_deadline?: string;
  warranty_deadline?: string;
  status: string;
  reminders: Array<{ kind: string; deadline: string; label: string }>;
  notes: string;
};
type SupportTicket = {
  ticket_id: string;
  purchase_id?: string;
  category: string;
  subject: string;
  status: string;
  updated_at: string;
  sla_due_at?: string;
  first_response_at?: string;
  closed_at?: string;
  satisfaction?: number;
  assigned_to?: string;
  messages?: Array<{
    message_id: string;
    actor_role: string;
    content: string;
    created_at: string;
  }>;
};
function MonitorGroupField({ monitor, onSave }: { monitor: Monitor; onSave: (monitor: Monitor, value: string) => Promise<void> }) {
  const persisted = monitor.group_name || "默认分组";
  const [value, setValue] = useState(persisted);
  useEffect(() => setValue(persisted), [persisted]);
  async function commit() {
    const normalized = value.trim() || "默认分组";
    setValue(normalized);
    if (normalized !== persisted) await onSave(monitor, normalized);
  }
  return (
    <input
      aria-label="监控分组"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}


type SharedFields = {
  products: Product[];
  onCreate: (event: FormEvent) => Promise<void>;
  onAddProduct: () => void;
  onRefresh: () => Promise<void>;
};
type MonitorAction = "toggle" | "price" | "delete";
type BudgetPool = { pool_id: string; name: string; target_amount: number; spent_amount: number };
type Ledger = { items: { entry_id: string; title: string; amount: number; occurred_at: string }[]; total: number };
type CalendarDay = { day: string; observations: number; lowest_price: number };
const shopping = "/api/v1/shopping/";

function EmptyList({ children }: { children: ReactNode }) {
  return <p className="service-empty">{children}</p>;
}

function ProductField({ products, index, onSelect, onAdd }: {
  products: Product[]; index: number; onSelect: (value: number) => void; onAdd: () => void;
}) {
  if (!products.length) return <div className="service-next">
    <p>先把商品加入候选清单，就可以在这里选择。</p>
    <button type="button" onClick={onAdd}>去录入商品 <ArrowRight size={16} /></button>
  </div>;
  return <label>商品<select value={index} onChange={event => onSelect(Number(event.target.value))}>
    {products.map((item, i) => <option key={i} value={i}>{item.title || "未命名商品"}</option>)}
  </select></label>;
}

type SavingsProps = SharedFields & {
  monitors: Monitor[]; monitorProduct: number; targetPrice: number;
  onMonitorProduct: (index: number) => void; onTargetPrice: (price: number) => void;
  onAction: (item: Monitor, action: MonitorAction, price?: number) => Promise<void>;
};

export function SavingsCenter({ monitors, products, monitorProduct, targetPrice, onMonitorProduct, onTargetPrice, onCreate, onAction, onRefresh, onAddProduct }: SavingsProps) {
  const [tab, setTab] = useState<"monitor" | "budget" | "ledger">("monitor");
  const [pools, setPools] = useState<BudgetPool[]>([]);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [days, setDays] = useState<CalendarDay[]>([]);
  const [poolName, setPoolName] = useState("");
  const [poolAmount, setPoolAmount] = useState("");
  const [editingPool, setEditingPool] = useState("");
  const [spent, setSpent] = useState("0");
  function editPool(pool?: BudgetPool) {
    setEditingPool(pool?.pool_id || ""); setPoolName(pool?.name || "");
    setPoolAmount(pool ? String(pool.target_amount) : ""); setSpent(String(pool?.spent_amount ?? 0));
  }
  const [editTarget, setEditTarget] = useState("");
  const [nextPrice, setNextPrice] = useState("");
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { busy, error, run } = useShoppingAction();

  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setLoadError("");
    Promise.all([
      request<{ items: BudgetPool[] }>(shopping + "budget-pools", options).then(data => setPools(data.items)),
      request<Ledger>(shopping + "savings", options).then(setLedger),
      request<{ days: CalendarDay[] }>(shopping + "price-calendar?days=90", options).then(data => setDays(data.days)),
    ]).catch(() => { if (!controller.signal.aborted) setLoadError("部分省钱记录未能加载"); });
    return () => controller.abort();
  }, [attempt]);

  async function preference(item: Monitor, group: string, frequency: string) {
    await request(shopping + "monitors/" + item.monitor_id + "/preference", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ group_name: group.trim() || "默认分组", frequency }),
    });
    await onRefresh();
  }

  async function createPool(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const pool = await request<BudgetPool>(shopping + "budget-pools", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pool_id: editingPool || undefined, name: poolName.trim(), target_amount: Number(poolAmount), spent_amount: Number(spent), currency: "CNY" }),
      });
      setPools(current => [pool, ...current.filter(item => item.pool_id !== pool.pool_id)]);
      editPool();
    });
  }

  return <section className="service-page savings-center">
    <header className="service-heading"><h1>省钱中心</h1></header>
    <div className="savings-summary">
      <div><Receipt size={20}/><span>累计节省</span><strong>{ledger ? money(ledger.total) : "—"}</strong></div>
      <div><span>运行中监控</span><strong>{monitors.filter(item => ["watching", "target_reached"].includes(item.status)).length}</strong></div>
      <div><span>购物预算</span><strong>{pools.length}<small> 个</small></strong></div>
    </div>
    <div className="service-tabs" aria-label="省钱工具">{([
      ["monitor", "价格监控"], ["budget", "购物预算"], ["ledger", "节省明细"],
    ] as const).map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}</div>
    {loadError && <p role="alert" className="service-feedback">{loadError} <button onClick={() => setAttempt(n => n + 1)}>重试</button></p>}
    {error && <p role="alert" className="service-feedback">{error}</p>}
    {tab === "monitor" && <div className="service-columns">
      <div className="service-stack">
        <section className="service-sheet"><h2>我的价格监控 <small>{monitors.length}</small></h2>
          {monitors.map(item => <article key={item.monitor_id} className="monitor-line">
            <div className="service-row-head"><strong>{item.product.title}</strong><span className="service-status">{{ paused: "已暂停", watching: "监控中", target_reached: "已到目标价", expired: "已到期" }[item.status] ?? item.status}</span></div>
            <p>当前 {money(item.current_final_price)} · 目标 <b>{money(item.target_price)}</b> · 至 {date(item.expires_at)}</p>
            <div className="service-row-tools">
              <MonitorGroupField monitor={item} onSave={(row, group) => run(() => preference(row, group, row.frequency || "daily"))} />
              <select aria-label="提醒频率" disabled={busy} value={item.frequency || "daily"} onChange={e => void run(() => preference(item, item.group_name || "默认分组", e.target.value))}>
                <option value="realtime">实时</option><option value="daily">每日汇总</option><option value="weekly">每周汇总</option>
              </select>
              <button disabled={busy} onClick={() => void run(() => onAction(item, "toggle"))}>{item.status === "paused" ? <Play size={14}/> : <Pause size={14}/>} {item.status === "paused" ? "继续" : "暂停"}</button>
              <button onClick={() => { setEditTarget(item.monitor_id); setNextPrice(String(item.target_price)); }}>改目标价</button>
              <button aria-label="删除监控" disabled={busy} onClick={() => void run(() => onAction(item, "delete"))}><Trash2 size={15}/></button>
            </div>
            {editTarget === item.monitor_id && <form className="inline-editor" onSubmit={e => { e.preventDefault(); void run(async () => { await onAction(item, "price", Number(nextPrice)); setEditTarget(""); }); }}>
              <label>新目标价<input autoFocus required type="number" min="0" step="0.01" value={nextPrice} onChange={e => setNextPrice(e.target.value)}/></label>
              <button disabled={busy}>保存目标价</button><button type="button" onClick={() => setEditTarget("")}>取消</button>
            </form>}
          </article>)}
          {!monitors.length && <EmptyList>还没有价格监控。选好商品、设定目标价后，在这里查看降价进度。</EmptyList>}
        </section>
        <section className="service-sheet"><h2>价格日历 <small>近 90 天</small></h2>{days.length ? <div className="price-dates">{days.map(day => <div key={day.day}><span>{day.day.slice(5)}</span><b>{money(day.lowest_price)}</b><small>{day.observations} 条观测</small></div>)}</div> : <EmptyList>有价格观测后，这里会按天显示最低价。</EmptyList>}</section>
      </div>
      <form className="service-form" onSubmit={event => { event.preventDefault(); void run(() => onCreate(event)); }}>
        <h2><Bell size={20}/> 新建价格监控</h2><ProductField products={products} index={monitorProduct} onSelect={onMonitorProduct} onAdd={onAddProduct}/>
        {products.length > 0 && <><label>目标到手价（元）<input type="number" min="0" step="0.01" required value={targetPrice} onChange={e => onTargetPrice(Number(e.target.value))}/></label><button className="service-primary" disabled={busy}>开始监控</button></>}
      </form>
    </div>}
    {tab === "budget" && <div className="service-columns"><section className="service-sheet"><h2>我的预算 <small>{pools.length}</small></h2>{pools.length ? pools.map(pool => <article key={pool.pool_id} className="budget-line"><strong>{pool.name}</strong><span>已用 {money(pool.spent_amount)} / {money(pool.target_amount)}</span><button type="button" className="service-link" onClick={() => editPool(pool)}>调整预算</button><progress max={pool.target_amount} value={pool.spent_amount}/></article>) : <EmptyList>还没有预算池。可以为当月购物或一次大件采购设定预算。</EmptyList>}</section>
      <form className="service-form" onSubmit={createPool}><h2><Wallet size={20}/> {editingPool ? "调整预算" : "创建预算池"}</h2>
        <label>名称<input required maxLength={60} placeholder="例如：本月数码预算" value={poolName} onChange={e => setPoolName(e.target.value)}/></label>
        <label>目标金额（元）<input type="number" min="0.01" step="0.01" required placeholder="0.00" value={poolAmount} onChange={e => setPoolAmount(e.target.value)}/></label>
        {editingPool && <label>已用金额（元）<input type="number" required min="0" step="0.01" value={spent} onChange={e => setSpent(e.target.value)}/></label>}
        <button className="service-primary" disabled={busy || !poolName.trim()}>保存预算</button>{editingPool && <button className="service-link" type="button" onClick={() => editPool()}>取消编辑</button>}
      </form></div>}
    {tab === "ledger" && <section className="service-sheet"><h2>节省明细账</h2>{ledger?.items.length ? ledger.items.map(item => <article className="ledger-line" key={item.entry_id}><div><strong>{item.title}</strong><small>{date(item.occurred_at)}</small></div><b>+{money(item.amount)}</b></article>) : <EmptyList>记录优惠购买或保价退款后，可在这里核对每一笔节省。</EmptyList>}</section>}
  </section>;
}

const purchaseStates: Record<string, string> = {
  active: "已购买", received: "已收货", price_protection: "保价中", returning: "退货中",
  returned: "已退货", warranty: "保修中", completed: "已完成",
};
const attachmentTypes: Record<string, string> = {
  evidence: "通用凭证", invoice: "发票", order: "订单截图", price_protection: "保价证据", return: "退货材料", warranty: "保修材料",
};
type Attachment = { attachment_id: string; original_name: string; attachment_type: string };
type OrderEditor = { purchase: Purchase; kind: "ticket" | "refund"; id: string };
type PurchaseProps = SharedFields & {
  supportTarget?: string | null;
  purchases: Purchase[]; purchaseProduct: number; paidPrice: string | null;
  onPurchaseProduct: (index: number) => void; onPaidPrice: (value: string) => void;
};

async function downloadFile(path: string, name: string) {
  const headers = new Headers();
  const token = localStorage.getItem("valuesee-token");
  if (token) headers.set("Authorization", "Bearer " + token);
  const response = await fetch(apiUrl(shopping + path), { headers });
  if (!response.ok) throw new Error("下载失败，请重试");
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function OrderAttachments({ purchaseId }: { purchaseId: string }) {
  const [kind, setKind] = useState("evidence");
  const [rows, setRows] = useState<Attachment[]>([]);
  const [ready, setReady] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { run, error, busy } = useShoppingAction();
  async function load() {
    setRows(await request<Attachment[]>(shopping + "purchases/" + purchaseId + "/attachments"));
    setReady(true);
  }
  async function upload(file: File) {
    const data = new FormData(); data.append("file", file);
    await request(shopping + "purchases/" + purchaseId + "/attachments?attachment_type=" + kind, { method: "POST", body: data });
    await load();
  }
  return <div className="order-attachments">
    <button className="service-link" aria-expanded={expanded} onClick={() => {
      setExpanded(!expanded);
      if (!expanded && !ready) void run(load);
    }}><Paperclip size={15}/> {expanded ? "收起购买凭证" : "查看购买凭证"}</button>
    {expanded && <div className="attachment-drawer">
      {ready && !rows.length && <p>还没有上传凭证。</p>}
      {!ready && !busy && error && <button onClick={() => void run(load)}>重新加载凭证</button>}
      {rows.map(row => <button key={row.attachment_id} onClick={() => void run(() => downloadFile("attachments/" + row.attachment_id + "/download", row.original_name))}><FileText size={14}/>{row.original_name}<small>{attachmentTypes[row.attachment_type] || row.attachment_type}</small><Download size={14}/></button>)}
      <div className="service-row-tools"><select aria-label="凭证类型" value={kind} onChange={e => setKind(e.target.value)}>{Object.entries(attachmentTypes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        <label className="attach-upload"><Plus size={14}/>上传凭证<input type="file" disabled={busy} accept="application/pdf,image/png,image/jpeg,image/webp" onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void run(() => upload(file)); }}/></label>
      </div>
      {error && <p className="service-feedback" role="alert">{error}</p>}
    </div>}
  </div>;
}

export function PurchaseCenter({ supportTarget, purchases, products, purchaseProduct, paidPrice, onPurchaseProduct, onPaidPrice, onCreate, onRefresh, onAddProduct }: PurchaseProps) {
  const [section, setSection] = useState<"orders" | "support">(supportTarget != null ? "support" : "orders");
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [ticketLoadError, setTicketLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const [editor, setEditor] = useState<OrderEditor | null>(null);
  const [subject, setSubject] = useState("");
  const [detail, setDetail] = useState("");
  const [refund, setRefund] = useState("");
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("all");
  const { run, busy, error } = useShoppingAction();
  useEffect(() => {
    const controller = new AbortController();
    setTicketLoadError(false);
    request<SupportTicket[]>(shopping + "support/tickets", { signal: controller.signal })
      .then(setTickets).catch(() => { if (!controller.signal.aborted) setTicketLoadError(true); });
    return () => controller.abort();
  }, [reload]);
  useEffect(() => {
    if (supportTarget == null) return;
    setSection("support");
    setTicket(null);
    if (!supportTarget) return;
    const controller = new AbortController();
    request<SupportTicket>(shopping + "support/tickets/" + encodeURIComponent(supportTarget), { signal: controller.signal })
      .then(setTicket).catch(() => { if (!controller.signal.aborted) setNotice("这条工单暂时无法打开，可从工单列表重新选择。"); });
    return () => controller.abort();
  }, [supportTarget]);
  const orders = purchases.filter(item => filter === "all" || item.status === filter);
  function begin(purchase: Purchase, kind: OrderEditor["kind"]) {
    setEditor({ purchase, kind, id: crypto.randomUUID() }); setSubject(""); setDetail(""); setRefund(""); setNotice("");
  }
  function selectTicket(updated: SupportTicket) {
    setTicket(updated); setMessage("");
    setTickets(current => [updated, ...current.filter(row => row.ticket_id !== updated.ticket_id)]);
  }
  async function submitEditor(event: FormEvent) {
    event.preventDefault();
    if (!editor) return;
    const purchaseId = editor.purchase.purchase_id;
    await run(async () => {
      if (editor.kind === "ticket") {
        const updated = await request<SupportTicket>(shopping + "support/tickets", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ category: "after_sales", purchase_id: purchaseId, subject: subject.trim(), content: detail.trim() }),
        });
        selectTicket(updated); setSection("support"); setNotice("客服工单已创建。");
      } else {
        await request(shopping + "purchases/" + purchaseId + "/price-protection", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ claim_id: editor.id, status: "succeeded", requested_amount: Number(refund), approved_amount: Number(refund), notes: "用户根据平台保价结果手动确认" }),
        });
        setNotice("已将 " + money(Number(refund)) + " 记入节省明细账。");
        await onRefresh();
      }
      setEditor(null);
    });
  }
  async function ticketAction(method: string, suffix: string, payload: object) {
    if (!ticket) return;
    const updated = await request<SupportTicket>(shopping + "support/tickets/" + ticket.ticket_id + suffix, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    selectTicket(updated);
  }

  return <section className="service-page orders-center">
    <header className="service-heading"><h1>订单与售后</h1><button className="service-outline" disabled={busy || !purchases.length} onClick={() => void run(() => downloadFile("purchases/calendar.ics", "valuesee-shopping.ics"))}><CalendarDays size={16}/>导出提醒日历</button></header>
    <div className="service-tabs"><button aria-pressed={section === "orders"} onClick={() => setSection("orders")}>购买记录 <small>{purchases.length}</small></button><button aria-pressed={section === "support"} onClick={() => setSection("support")}>客服工单 <small>{tickets.length}</small></button></div>
    {notice && <p className="service-feedback" role="status">{notice}</p>}
    {error && <p className="service-feedback" role="alert">{error}</p>}
    {section === "orders" ? <div className="service-columns">
      <section className="service-sheet order-list"><div className="service-row-head"><h2>我的订单</h2><select aria-label="筛选订单状态" value={filter} onChange={e => setFilter(e.target.value)}><option value="all">全部状态</option>{Object.entries(purchaseStates).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></div>
        {orders.length === 0 && <EmptyList>{purchases.length ? "当前状态下没有订单。" : "还没有购买记录。记下实付金额，就可以管理凭证和售后期限。"}</EmptyList>}
        {orders.map(item => <article className="order-line" key={item.purchase_id}>
          <div className="service-row-head"><span>{item.platform || "平台待确认"} · {date(item.purchased_at)}</span><span className="service-status">{purchaseStates[item.status] || item.status}</span></div>
          <div className="order-product">{item.product.image_url ? <img src={item.product.image_url} alt=""/> : <PackageCheck size={28}/>}<strong>{item.product.title}</strong><div><small>实付</small><b>{money(item.paid_price)}</b></div></div>
          <div className="order-deadlines"><span>保价至 {date(item.price_protection_deadline)}</span><span>退货至 {date(item.return_deadline)}</span><span>保修至 {date(item.warranty_deadline)}</span></div>
          <div className="service-row-tools"><select aria-label="更新订单状态" disabled={busy} value={item.status} onChange={e => {
            const status = e.target.value;
            void run(async () => { await request(shopping + "purchases/" + item.purchase_id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }); await onRefresh(); });
          }}>{Object.entries(purchaseStates).map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select>
            <button onClick={() => begin(item, "refund")}>记录保价退款</button><button onClick={() => begin(item, "ticket")}><LifeBuoy size={14}/>联系客服</button>
          </div>
          {editor?.purchase.purchase_id === item.purchase_id && <form className="inline-editor order-editor" onSubmit={submitEditor}>
            <h3>{editor.kind === "ticket" ? "创建售后工单" : "记录已到账的退款"}</h3>
            {editor.kind === "ticket" ? <><label>问题标题<input autoFocus required maxLength={120} value={subject} onChange={e => setSubject(e.target.value)}/></label><label>问题描述<textarea required value={detail} onChange={e => setDetail(e.target.value)}/></label></> : <label>平台实际退款（元）<input autoFocus type="number" min="0.01" step="0.01" required value={refund} onChange={e => setRefund(e.target.value)}/></label>}
            <div className="service-row-tools"><button className="service-primary" disabled={busy || (editor.kind === "ticket" && (!subject.trim() || !detail.trim()))}>{editor.kind === "ticket" ? "提交工单" : "保存退款"}</button><button type="button" disabled={busy} onClick={() => setEditor(null)}>取消</button></div>
          </form>}
          <OrderAttachments purchaseId={item.purchase_id}/>
        </article>)}
      </section>
      <form className="service-form" onSubmit={e => { e.preventDefault(); void run(() => onCreate(e)); }}><h2><Receipt size={20}/>记录一笔购买</h2>
        <ProductField products={products} index={purchaseProduct} onSelect={onPurchaseProduct} onAdd={onAddProduct}/>
        {products.length > 0 && <><label>实际支付（元）<input type="number" required min="0" step="0.01" value={paidPrice ?? products[purchaseProduct]?.price ?? 0} onChange={e => onPaidPrice(e.target.value)}/></label><button disabled={busy} className="service-primary">保存购买</button></>}
      </form>
    </div> : <div className="service-columns support-columns"><section className="service-sheet"><h2>客服工单</h2>
      {ticketLoadError && <p className="service-feedback" role="alert">工单未能加载 <button onClick={() => setReload(n => n + 1)}>重试</button></p>}
      {!tickets.length && !ticketLoadError && <EmptyList>还没有客服工单。打开对应的购买记录，选择“联系客服”即可提交问题。</EmptyList>}
      {tickets.map(item => <button className="ticket-line" aria-pressed={ticket?.ticket_id === item.ticket_id} disabled={busy} key={item.ticket_id} onClick={() => void run(async () => { setTicket(await request<SupportTicket>(shopping + "support/tickets/" + item.ticket_id)); setMessage(""); })}><div><strong>{item.subject}</strong><small>{item.status === "closed" ? "已关闭" : "处理中"} · {date(item.updated_at)}</small></div><ChevronRight size={16}/></button>)}
    </section>
    {ticket && <section className="service-sheet ticket-thread"><div className="service-row-head"><h2>{ticket.subject}</h2><button aria-label="关闭工单详情" onClick={() => setTicket(null)}><X size={16}/></button></div>
      {ticket.sla_due_at && <p>服务目标 · {date(ticket.sla_due_at)}前响应</p>}
      {ticket.messages?.map(item => <article key={item.message_id}><strong>{item.actor_role === "admin" ? "ValuSee 客服" : "我"}</strong><span>{date(item.created_at)}</span><p>{item.content}</p></article>)}
      {ticket.status !== "closed" && <form className="inline-editor" onSubmit={e => { e.preventDefault(); void run(() => ticketAction("POST", "/messages", { content: message.trim() })); }}>
        <label>回复客服<textarea required value={message} onChange={e => setMessage(e.target.value)}/></label><button className="service-primary" disabled={busy || !message.trim()}>发送回复</button>
      </form>}
      <button className="service-link" disabled={busy} onClick={() => void run(() => ticketAction("PATCH", "", { status: ticket.status === "closed" ? "open" : "closed" }))}>{ticket.status === "closed" ? "重新打开" : "关闭工单"}</button>
      {ticket.status === "closed" && <div className="service-row-tools"><span>服务评分</span>{[1,2,3,4,5].map(n => <button disabled={busy} aria-pressed={ticket.satisfaction === n} key={n} onClick={() => void run(() => ticketAction("PATCH", "", { status: "closed", satisfaction: n }))}>{n}</button>)}</div>}
    </section>}</div>}
  </section>;
}
