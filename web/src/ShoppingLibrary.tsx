import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Bell, Bookmark, Check, ChevronRight, Folder, FolderPlus, Inbox, LifeBuoy, Package, RotateCcw, Search, Trash2, X } from "lucide-react";
import type { ConsumerNotification, ConsumerProduct, SavedGroup, SavedItem } from "./ConsumerHub";
import { money } from "./shoppingClient";
import { useShoppingAction } from "./useShoppingAction";

const stamp = (value: string) => new Date(value).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
type SavedTab = SavedItem["item_type"];
const savedTabs = [["favorite", "收藏商品"], ["recent", "浏览足迹"], ["brand", "关注品牌"]] as const;
const categories = [["all", "全部消息"], ["price", "价格提醒"], ["after_sales", "售后消息"], ["system", "系统消息"]] as const;
type Category = typeof categories[number][0];

function useChecked() {
  const [ids, setIds] = useState<string[]>([]);
  function toggle(id: string) {
    setIds(old => old.includes(id) ? old.filter(value => value !== id) : old.length < 100 ? [...old, id] : old);
  }
  return { ids, toggle, clear: () => setIds([]) };
}

type SavedProps = {
  items: SavedItem[]; groups: SavedGroup[];
  onOpen: (product: ConsumerProduct, ref?: string) => void;
  onBrowse: () => void; onDelete: (id: string) => Promise<void>;
  onCreateGroup: (value: string) => Promise<void>;
  onBulk: (ids: string[], action: "delete" | "move", group?: string) => Promise<void>;
};

export function SavedPage({ items, groups, onOpen, onBrowse, onDelete, onCreateGroup, onBulk }: SavedProps) {
  const [tab, setTab] = useState<SavedTab>("favorite");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [brand, setBrand] = useState("");
  const [newGroup, setNewGroup] = useState("");
  const [creating, setCreating] = useState(false);
  const [manage, setManage] = useState(false);
  const [moveTo, setMoveTo] = useState("");
  const { ids, toggle, clear } = useChecked();
  const { run, busy, error } = useShoppingAction();
  const term = query.trim().toLowerCase();
  const rows = items.filter(item => item.item_type === tab && (!group || group === item.group_id)
    && (!brand || item.product?.brand?.toLowerCase() === brand.toLowerCase())
    && [item.label, item.product?.title, item.product?.brand, item.product?.model, item.product?.platform, item.product?.sku].some(text => (text || "").toLowerCase().includes(term)));
  const selection = rows.filter(item => ids.includes(item.saved_id)).map(item => item.saved_id);
  function chooseTab(key: SavedTab) { setTab(key); setQuery(""); setBrand(""); setGroup(""); setMoveTo(""); clear(); }
  function chooseGroup(value: string) { setGroup(value); clear(); }
  function clearFilters() { setQuery(""); setBrand(""); setGroup(""); clear(); }
  async function changeSelection(action: "delete" | "move") {
    await run(async () => { await onBulk(selection, action, moveTo || undefined); clear(); setMoveTo(""); });
  }
  const filtered = Boolean(query || group || brand);
  return <section className="service-page collection-page">
    <header className="service-heading"><h1>收藏与足迹</h1><button className="service-outline" onClick={onBrowse}>去逛逛 <ArrowRight size={15}/></button></header>
    <div className="service-tabs">{savedTabs.map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => chooseTab(key)}>{label} <small>{items.filter(item => item.item_type === key).length}</small></button>)}</div>
    <div className="collection-layout">
      <aside className="service-sheet group-rail">
        <div className="lib-head"><h2>我的分组</h2><button aria-label="新建分组" aria-expanded={creating} onClick={() => setCreating(!creating)}><FolderPlus size={18}/></button></div>
        {creating && <form className="group-create" onSubmit={event => {
          event.preventDefault();
          void run(async () => { await onCreateGroup(newGroup.trim()); setNewGroup(""); setCreating(false); });
        }}><label>分组名称<input autoFocus required maxLength={40} value={newGroup} onChange={e => setNewGroup(e.target.value)} placeholder="例如：桌面升级"/></label>
          <button className="service-primary" disabled={busy || !newGroup.trim()}>保存分组</button></form>}
        <div className="group-links">
          <button aria-pressed={!group} onClick={() => chooseGroup("")}><Bookmark size={15}/>全部分组</button>
          {groups.map(item => <button key={item.group_id} aria-pressed={group === item.group_id} onClick={() => chooseGroup(item.group_id)}><Folder size={15}/><span>{item.name}</span></button>)}
        </div>
      </aside>
      <div className="service-sheet collection-list">
        <div className="collection-tools"><label className="lib-search"><Search size={16}/><input aria-label="搜索收藏、品牌或型号" placeholder="搜索商品、品牌或型号" value={query} onChange={e => { setQuery(e.target.value); clear(); }}/></label>
          <button className="service-outline" aria-pressed={manage} onClick={() => { setManage(!manage); clear(); }}>{manage ? "完成管理" : "批量管理"}</button></div>
        {brand && <button className="filter-tag" aria-label="取消品牌筛选" onClick={() => { setBrand(""); clear(); }}>{brand}<X size={13}/></button>}
        {manage && <div className="lib-bulk"><strong>已选 {selection.length} 项</strong>
          <select aria-label="移动到分组" value={moveTo} onChange={e => setMoveTo(e.target.value)}><option value="">选择分组</option>{groups.map(item => <option value={item.group_id} key={item.group_id}>{item.name}</option>)}</select>
          <button disabled={busy || !moveTo || !selection.length} onClick={() => void changeSelection("move")}>移动</button>
          <button disabled={busy || !selection.length} onClick={() => void changeSelection("delete")}>删除所选</button>
        </div>}
        {error && <p className="service-feedback" role="alert">{error}</p>}
        {rows.length ? <div className="collection-grid">{rows.map(item => <article className="collection-card" key={item.saved_id}>
          {manage && <label className="collection-select"><input type="checkbox" aria-label={"选择 " + item.label} checked={selection.includes(item.saved_id)} disabled={busy || (selection.length >= 100 && !ids.includes(item.saved_id))} onChange={() => toggle(item.saved_id)}/>选择此项</label>}
          <button className="collection-open" onClick={() => {
            if (item.item_type === "brand") { chooseTab("favorite"); setBrand(item.label); }
            else onOpen({ ...item.product, title: item.product?.title || item.label }, item.product_ref);
          }}>
            <div className={"collection-image" + (tab === "brand" ? " brand-tile" : "")}>{tab === "brand" ? <b>{item.label.slice(0,2)}</b> : item.product?.image_url ? <img src={item.product.image_url} loading="lazy" alt=""/> : <Package size={32}/>}</div>
            <strong>{item.label}</strong>
            {tab === "brand" ? <span>查看该品牌的收藏商品 <ChevronRight size={13}/></span> : <><span>{[item.product?.platform, item.product?.model || item.product?.store_name].filter(Boolean).join(" · ") || "来源待确认"}</span>
              <b>{item.product?.price ? money(item.product.price) : "价格待确认"}</b></>}
          </button>
          <footer><small>{item.group_name || (tab === "recent" ? stamp(item.updated_at) : "未分组")}</small>
            <button disabled={busy} aria-label={(tab === "brand" ? "取消关注 " : "移除 ") + item.label} onClick={() => void run(() => onDelete(item.saved_id))}><Trash2 size={15}/></button>
          </footer>
        </article>)}</div> : <div className="collection-empty">
          {!filtered && <img src="/brand/market/desk.webp" alt=""/>}
          <div><h2>{filtered ? "没有匹配的记录" : tab === "favorite" ? "收藏夹还是空的" : tab === "recent" ? "还没有浏览足迹" : "还没有关注品牌"}</h2>
            <p>{filtered ? "可以清除筛选，查看这个列表的全部记录。" : tab === "favorite" ? "逛到想再比较的商品，在详情页点一下收藏。" : tab === "recent" ? "打开商品详情后，就能从这里找回来。" : "在商品详情里关注品牌，再从这里查看收藏。"}</p>
            <button className="service-outline" onClick={filtered ? clearFilters : onBrowse}>{filtered ? "清除筛选" : "去购物发现"} <ArrowRight size={15}/></button>
          </div></div>}
      </div>
    </div>
  </section>;
}

type MessageProps = {
  notifications: ConsumerNotification[]; previewId: string; onPreview: (id: string) => void;
  onRead: (id: string) => Promise<void>; onReadAll: () => Promise<void>; onDelete: (id: string) => Promise<void>;
  onRetry: (id: string) => Promise<void>; onBulk: (ids: string[], action: "read" | "delete") => Promise<void>;
  onNavigate: (target: string) => void;
};
function categoryOf(item: ConsumerNotification): Category {
  if (item.category) return item.category;
  if (["price", "price_reached", "price_drop", "monitor", "price_confirmation_required", "recapture_required"].includes(item.kind || "")) return "price";
  if (["support", "price_protection", "return_deadline", "warranty_deadline", "after_sales", "consumable"].includes(item.kind || "")) return "after_sales";
  return "system";
}
const messageIcon = { all: Inbox, price: Bell, after_sales: LifeBuoy, system: Inbox };
export function MessagesPage({ notifications, previewId, onPreview, onRead, onReadAll, onDelete, onRetry, onBulk, onNavigate }: MessageProps) {
  const [filter, setFilter] = useState<Category>("all");
  const [unread, setUnread] = useState(false);
  const [manage, setManage] = useState(false);
  const { ids, toggle, clear } = useChecked();
  const { run, busy, error } = useShoppingAction();
  const totalUnread = notifications.filter(item => item.status === "unread").length;
  const active = notifications.find(item => item.notification_id === previewId);
  const attempted = useRef("");
  useEffect(() => {
    if (!previewId) { attempted.current = ""; return; }
    if (active?.status === "unread" && attempted.current !== previewId && !busy) {
      attempted.current = previewId;
      void run(() => onRead(previewId));
    }
  }, [previewId, active?.status, busy, onRead, run]);
  const rows = notifications.filter(item => (!unread || item.status === "unread") && (filter === "all" || categoryOf(item) === filter));
  const selection = rows.filter(item => ids.includes(item.notification_id)).map(item => item.notification_id);
  function resetSelection() { clear(); onPreview(""); }
  function bulk(action: "read" | "delete") { void run(async () => { await onBulk(selection, action); resetSelection(); }); }
  return <section className="service-page inbox-page">
    <header className="service-heading"><div className="inbox-title"><h1>消息</h1><span>{totalUnread ? totalUnread + " 条未读" : "全部已读"}</span></div><button className="service-outline" disabled={!totalUnread || busy} onClick={() => void run(onReadAll)}><Check size={15}/>全部标为已读</button></header>
    <div className="service-tabs">{categories.map(([key, name]) => <button key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); resetSelection(); }}>{name}</button>)}</div>
    {error && <p className="service-feedback" role="alert">{error}</p>}
    <div className={"inbox-layout" + (active ? " is-reading" : "")}>
      <div className="service-sheet inbox-list">
        <div className="lib-head"><label><input type="checkbox" checked={unread} onChange={e => { setUnread(e.target.checked); resetSelection(); }}/>只看未读</label>
          <button aria-pressed={manage} onClick={() => { setManage(!manage); clear(); }}>{manage ? "完成管理" : "批量管理"}</button></div>
        {manage && <div className="lib-bulk"><strong>已选 {selection.length} 条</strong><button disabled={busy || !selection.length} onClick={() => bulk("read")}>标为已读</button><button disabled={busy || !selection.length} onClick={() => bulk("delete")}>删除所选</button></div>}
        {rows.map(item => {
          const Icon = messageIcon[categoryOf(item)];
          return <article className="inbox-row" key={item.notification_id}>
            {manage && <input type="checkbox" aria-label={"选择 " + item.title} disabled={busy || (selection.length >= 100 && !ids.includes(item.notification_id))} checked={selection.includes(item.notification_id)} onChange={() => toggle(item.notification_id)}/>}
            <button aria-pressed={previewId === item.notification_id} onClick={() => onPreview(item.notification_id)}>
              <Icon size={17}/><div><strong>{item.title}</strong><p>{item.message}</p><small>{stamp(item.created_at)}</small></div>
              {item.status === "unread" && <i aria-label="未读"/>}
            </button></article>;
        })}
        {!rows.length && <div className="mail-empty"><Inbox size={30}/><h2>{unread ? "没有匹配的未读消息" : "暂无这类消息"}</h2><p>降价进度和售后回复会保存在这里。</p>{unread && <button className="service-link" onClick={() => { setUnread(false); clear(); }}>查看已读消息</button>}</div>}
      </div>
      {active ? <article className="service-sheet mail-reader">
        <button className="service-link" onClick={() => onPreview("")}><ArrowLeft size={14}/>返回列表</button>
        <div className="mail-meta"><span>{categories.find(([key]) => key === categoryOf(active))?.[1]}</span><time>{stamp(active.created_at)}</time></div>
        <h2>{active.title}</h2><p>{active.message}</p>
        <div className="mail-actions">
          {active.target_url && active.target_url !== "/?view=messages" && <button className="service-primary" onClick={() => onNavigate(active.target_url!)}>{active.kind === "support" ? "查看客服工单" : active.kind === "price_confirmation_required" ? "查看待确认采集" : active.kind === "recapture_required" ? "去录入商品" : categoryOf(active) === "price" ? "查看价格监控" : "查看关联记录"} <ArrowRight size={15}/></button>}
          {active.status === "unread" && <button disabled={busy} onClick={() => void run(() => onRead(active.notification_id))}>标为已读</button>}
          {active.delivery?.status === "failed" && <button disabled={busy} onClick={() => void run(() => onRetry(active.notification_id))}><RotateCcw size={15}/>重试投递</button>}
          <button disabled={busy} onClick={() => void run(async () => { await onDelete(active.notification_id); onPreview(""); })}><Trash2 size={15}/>删除消息</button>
        </div>
      </article> : <aside className="inbox-rest"><Bell size={23}/><h2>消息详情</h2><p>{notifications.length ? "选择左侧消息，查看完整内容和相关记录。" : "有新消息时，可在这里查看详情。"}</p></aside>}
    </div>
  </section>;
}
