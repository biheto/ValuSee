import { money } from "./shoppingClient";
import { MarketEntrance } from "./ShoppingMarket";
import { ArrowLeft, Bell, Bookmark, ChevronRight, Clock3, Crown, ExternalLink, FolderPlus, Heart, History, Laptop, Loader2, MessageSquare, PackageCheck, Plus, Receipt, RotateCcw, Search, ShieldCheck, Sparkles, Tag, Trash2, UserRound, WalletCards, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MarkdownContent } from './MarkdownContent';

export type ConsumerProduct = {
  title: string; platform: string; url: string; brand: string; model: string; sku: string;
  specs: Record<string, string>; price: number; coupon: number; platform_discount: number;
  member_discount: number; subsidy: number; pay_discount: number; shipping: number; gift_value: number;
  condition: string; official_store: boolean; return_days: number; warranty_months: number; notes: string;
  store_name?: string; image_url?: string; selected_variant?: string; region?: string; membership?: string;
  observation_status?: string; evidence?: Record<string, unknown>;
};
export type SavedItem = { saved_id: string; item_type: 'favorite' | 'recent' | 'brand'; reference_key: string; label: string; product: ConsumerProduct; group_id?: string | null; group_name?: string | null; updated_at: string; product_ref?: string };
export type SavedGroup = { group_id: string; name: string; item_count: number };
export type Dashboard = { reports?: number; monitors?: number; purchases?: number; unread?: number; favorite?: number; recent?: number; brand?: number; actual_savings?: number };
export type ConsumerNotification = { notification_id: string; kind?: string; category?: 'price' | 'after_sales' | 'system'; title: string; message: string; status: string; target_url?: string; delivery?: { status: string; result: string; attempt: number } | null; created_at: string };
export type ProductDetailData = {
  product_ref: string; product: ConsumerProduct; offers: ConsumerProduct[]; alternatives: ConsumerProduct[]; updated_at: string;
  price_history: { snapshots?: Array<{ captured_at: string; final_price: number }>; lowest_price?: number; average_price?: number };
  review_evidence?: { report: { risk_level: string; confidence: number; summary: string; sample_size: number; issue_groups: Array<{ name: string; ratio: number; evidence: string[] }> }; sources: string[]; created_at: string } | null;
};
export type ContentItem = { content_id: string; content_type: string; title: string; summary: string; body: string; category: string; source_url?: string; published_at?: string };
type CampaignItem = { campaign_id: string; title: string; summary: string; placement: string; target_url?: string };
export type CommerceSearchResult = { provider: string; kind: string; product: ConsumerProduct };
export type CommerceSearchResponse = {
  query: string;
  results: CommerceSearchResult[];
  sources: Array<{ source_type?: string; provider: string; status: string; count?: number; error?: string; message?: string }>;
  message: string;
};
export type CopilotCitation = {
  id: number; source_type: 'web' | 'commerce' | string; provider: string; title: string; url: string;
  domain: string; snippet: string; published_at?: string; fetched_at?: string; score?: number;
};
export type CopilotChatResponse = CommerceSearchResponse & {
  search_query: string;
  answer: string;
  answer_source: string;
  model?: string | null;
  citations: CopilotCitation[];
  rag_results: Array<{ chunk_id?: string; path?: string; content?: string; score?: number }>;
  citation_metrics?: {
    total_citations?: number;
    used_citation_count?: number;
    citation_utilization_ratio?: number;
    unique_domain_count?: number;
    dated_citation_count?: number;
  };
};


const day = (value: string) => new Date(value).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });

export function DiscoverPage({ dashboard, recent, onAsk, onCompare, onSearch, onAdd, onOpen, onOpenContent }: { dashboard: Dashboard; recent: SavedItem[]; onAsk: (question: string) => void; onCompare: () => void; onSearch: (query: string) => Promise<CommerceSearchResponse>; onAdd: (product: ConsumerProduct) => void; onOpen: (product: ConsumerProduct) => void; onOpenContent: (contentId: string) => void }) {
  const [query, setQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchResponse, setSearchResponse] = useState<CommerceSearchResponse | null>(null);
  const [searchError, setSearchError] = useState('');
  const [content, setContent] = useState<ContentItem[]>([]);
  const [campaigns, setCampaigns] = useState<CampaignItem[]>([]);
  const [contentQuery, setContentQuery] = useState('');
  const [contentCategory, setContentCategory] = useState('');
  const [contentCategories, setContentCategories] = useState<string[]>([]);
  useEffect(() => { void fetch('/api/v1/shopping/content').then((response) => response.json()).then((data) => { setContent(data.items || []); setContentCategories(data.categories || []); }).catch(() => setContent([])); }, []);
  useEffect(() => { void fetch('/api/v1/shopping/campaigns').then((response) => response.json()).then((data) => setCampaigns(data.items || [])).catch(() => setCampaigns([])); }, []);
  const searchSequence = useRef(0);
  async function searchProducts(value: string) {
    const keyword = value.trim();
    if (!keyword || searchLoading) return;
    const sequence = ++searchSequence.current;
    setSearchLoading(true);
    setSearchError('');
    try {
      const response = await onSearch(keyword);
      if (sequence === searchSequence.current) setSearchResponse(response);
    } catch (error) {
      if (sequence !== searchSequence.current) return;
      setSearchResponse(null);
      setSearchError(error instanceof Error ? error.message : '商品搜索暂时不可用');
    } finally {
      if (sequence === searchSequence.current) setSearchLoading(false);
    }
  }
  const browsing = !searchLoading && !searchResponse && !searchError;
  const returnToBrowse = () => { ++searchSequence.current; setSearchLoading(false); setSearchResponse(null); setSearchError(''); };
  return <section className="discover-page">
    <MarketEntrance query={query} onQuery={setQuery} onAsk={onAsk} onCompare={onCompare}
      onSearch={searchProducts} busy={searchLoading} browsing={browsing} onBrowse={returnToBrowse} />
    {searchLoading && <p role="status" className="commerce-search-message">正在查询商品与报价…</p>}
    {!searchLoading && (searchResponse || searchError) && <section className="commerce-search-section" aria-live="polite"><div className="consumer-section-title"><div><span>授权平台商品</span><h2>{searchResponse ? `“${searchResponse.query}”的搜索结果` : '商品搜索失败'}</h2></div>{searchResponse && <small>{searchResponse.sources.map((source) => `${source.provider.toUpperCase()} ${source.status === 'ok' ? `${source.count || 0} 条` : '不可用'}`).join(' · ')}</small>}</div>{searchError ? <div className="commerce-search-message error" role="alert">{searchError}</div> : searchResponse?.results.length ? <><div className="commerce-product-grid">{searchResponse.results.map((result, index) => { const product = result.product; const finalPrice = Math.max(0, product.price - product.coupon - product.platform_discount - product.member_discount - product.subsidy - product.pay_discount + product.shipping - product.gift_value); return <article key={`${product.sku || product.url}-${index}`}>
          <button className="commerce-product-image" aria-label={`查看${product.title}详情`} onClick={() => onOpen(product)}>
            {product.image_url ? <img src={product.image_url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <PackageCheck size={32} />}
          </button>
          <div className="commerce-product-copy">
            <span>{product.platform} · {product.store_name || '店铺待确认'}</span>
            <h3><button onClick={() => onOpen(product)}>{product.title}</button></h3>
            <div><strong>{product.price ? money(finalPrice) : '价格待确认'}</strong>{product.coupon > 0 && <small>含券减 {money(product.coupon)}</small>}</div>
          </div>
          <div className="commerce-product-actions">
            <button onClick={() => onAdd(product)}><Plus size={16} />加入对比</button>
            {product.url && <a href={product.url} target="_blank" rel="noreferrer"><ExternalLink size={15} />查看商品</a>}
          </div>
        </article>; })}</div><p className="commerce-disclosure">{searchResponse.message} 标有推广属性的链接可能为推广链接，推荐排序不因佣金变化。</p></> : <div className="commerce-search-message">{searchResponse?.message || '没有找到可展示的授权商品。'}</div>}</section>}
    {browsing && <>
    {campaigns.length > 0 && <section className="campaign-strip" aria-label="当前活动">{campaigns.slice(0, 3).map((item) => <article key={item.campaign_id}><span>ValuSee 活动 · {item.placement}</span><strong>{item.title}</strong><p>{item.summary}</p>{item.target_url && <a href={item.target_url} target="_blank" rel="noreferrer">查看详情<ExternalLink size={13} /></a>}</article>)}</section>}
    {content.length > 0 && <section className="content-shelf"><div className="consumer-section-title"><div><span>选购指南</span><h2>把复杂参数讲清楚</h2></div><BookOpenIcon /></div><div className="content-filter"><label><Search size={14} /><input value={contentQuery} onChange={(event) => setContentQuery(event.target.value)} placeholder="搜索指南与专题" /></label><select value={contentCategory} onChange={(event) => setContentCategory(event.target.value)}><option value="">全部分类</option>{contentCategories.map((category) => <option key={category}>{category}</option>)}</select></div><div className="content-grid">{content.filter((item) => (!contentCategory || item.category === contentCategory) && (!contentQuery.trim() || `${item.title} ${item.summary} ${item.body}`.toLowerCase().includes(contentQuery.trim().toLowerCase()))).map((item) => <article key={item.content_id}><span>{item.category} · {item.content_type}</span><h3>{item.title}</h3><p>{item.summary}</p><div><button onClick={() => onOpenContent(item.content_id)}>阅读全文<ChevronRight size={13} /></button>{item.source_url && <a href={item.source_url} target="_blank" rel="noreferrer"><ExternalLink size={13} />来源</a>}</div></article>)}</div></section>}
    <div className="discover-grid"><section><div className="consumer-section-title"><div><h2>最近看过</h2></div><History size={20} /></div>{recent.length ? <div className="consumer-product-grid">{recent.slice(0, 6).map((item) => <ProductTile key={item.saved_id} product={item.product} subtitle={`${item.product.platform || '来源待确认'} · ${day(item.updated_at)}`} onOpen={() => onOpen(item.product)} />)}</div> : <EmptyState icon={<Clock3 />} title="还没有浏览足迹" text="搜索或打开商品后，会在这里继续你的购买决策。" />}</section><aside><div className="consumer-section-title"><div><h2>我的购物记录</h2></div><WalletCards size={20} /></div><div className="home-stats"><article><Bell /><strong>{dashboard.monitors || 0}</strong><span>降价监控</span></article><article><Heart /><strong>{dashboard.favorite || 0}</strong><span>收藏商品</span></article><article><Receipt /><strong>{dashboard.purchases || 0}</strong><span>购买记录</span></article><article><MessageSquare /><strong>{dashboard.unread || 0}</strong><span>未读提醒</span></article></div><p className="savings-line">累计记录节省 <strong>{money(dashboard.actual_savings)}</strong></p></aside></div>
    </>}
  </section>;
}

export function ContentDetailPage({ contentId, onBack, onOpenContent }: { contentId: string; onBack: () => void; onOpenContent: (contentId: string) => void }) {
  const [data, setData] = useState<{ item: ContentItem; related: ContentItem[] } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setData(null); setError(''); void fetch(`/api/v1/shopping/content/${encodeURIComponent(contentId)}`).then(async (response) => { if (!response.ok) throw new Error('内容不存在或已下线'); return response.json(); }).then(setData).catch((reason) => setError(reason instanceof Error ? reason.message : '内容读取失败')); }, [contentId]);
  if (!data) return <main className="content-detail-page"><button className="content-back" onClick={onBack}><ArrowLeft size={16} />返回发现</button><div className="content-loading" role={error ? 'alert' : 'status'}>{error || '正在读取内容...'}</div></main>;
  const { item, related } = data;
  return <main className="content-detail-page"><button className="content-back" onClick={onBack}><ArrowLeft size={16} />返回发现</button><article><header><span>{item.category} · {item.content_type}</span><h1>{item.title}</h1><p>{item.summary}</p><small>{item.published_at ? day(item.published_at) : '发布时间待确认'}</small></header><div className="content-body">{item.body.split(/\n{2,}/).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>{item.source_url && <a className="content-source" href={item.source_url} target="_blank" rel="noreferrer"><ExternalLink size={15} />查看原始资料来源</a>}</article>{related.length > 0 && <aside><h2>相关推荐</h2><div>{related.map((content) => <button key={content.content_id} onClick={() => onOpenContent(content.content_id)}><span>{content.category}</span><strong>{content.title}</strong><ChevronRight size={15} /></button>)}</div></aside>}</main>;
}

function BookOpenIcon() { return <Bookmark size={20} />; }

function ProductTile({ product, subtitle, onOpen }: { product: ConsumerProduct; subtitle: string; onOpen: () => void }) {
  return <button className="consumer-product-tile" onClick={onOpen}><div className="product-placeholder">{product.image_url ? <img alt="" loading="lazy" src={product.image_url} /> : <Laptop size={28} />}</div><div><strong>{product.title || '未命名商品'}</strong><span>{subtitle}</span><b>{product.price ? money(product.price) : '价格待确认'}</b></div><ChevronRight size={17} /></button>;
}

export function FloatingNotifications({ notifications, onMessage, onOpen }: { notifications: ConsumerNotification[]; onMessage: (id: string) => void; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const unread = notifications.filter((item) => item.status === 'unread').length;
  const recent = [...notifications].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 5);
  function openMessage(item: ConsumerNotification) {
    setOpen(false);
    onMessage(item.notification_id);
  }
  return <div className={`floating-notifications${open ? ' is-open' : ''}`}>
    {open && <div className="floating-notification-panel" role="dialog" aria-label="最近消息">
      <div className="floating-notification-head"><div><span>实时提醒</span><strong>最近消息</strong></div><button className="floating-close" title="关闭消息预览" aria-label="关闭消息预览" onClick={() => setOpen(false)}><X size={16} /></button></div>
      {recent.length ? <div className="floating-notification-list">{recent.map((item) => <button key={item.notification_id} className={item.status === 'unread' ? 'unread' : ''} onClick={() => openMessage(item)}><i><Bell size={15} /></i><span><strong>{item.title}</strong><small>{item.message}</small></span>{item.status === 'unread' && <em>未读</em>}</button>)}</div> : <div className="floating-notification-empty"><Bell size={20} /><span>暂无新消息</span></div>}
      <button className="floating-view-all" onClick={() => { setOpen(false); onOpen(); }}>查看全部消息<ChevronRight size={15} /></button>
    </div>}
    <button className="floating-notification-trigger" aria-label={unread ? `消息，有 ${unread} 条未读` : '打开消息'} aria-expanded={open} onClick={() => setOpen((value) => !value)}><Bell size={21} />{unread > 0 && <b>{unread > 99 ? '99+' : unread}</b>}</button>
  </div>;
}

export function AccountHome({ name, dashboard, onNavigate, onLogin }: { name: string; dashboard: Dashboard; onNavigate: (view: string) => void; onLogin: () => void }) {
  const loggedIn = Boolean(localStorage.getItem('valuesee-token'));
  const shortcuts = [
    { title: '累计记录节省', value: money(dashboard.actual_savings), view: 'monitors' },
    { title: '决策报告', value: dashboard.reports ?? 0, view: 'history' },
    { title: '收藏商品', value: dashboard.favorite ?? 0, view: 'saved' },
    { title: '购买记录', value: dashboard.purchases ?? 0, view: 'purchases' },
  ];
  return <section className="member-center service-page">
    <h1>我的</h1>
    <header className="member-card">
      <div className="member-identity">
        <div className="member-avatar" aria-hidden="true">{loggedIn ? Array.from(name)[0] : <UserRound size={28} />}</div>
        <div><h2>{name}</h2><p>{loggedIn ? '个人购物账户' : '登录后可同步购物记录'}</p></div>
        <button type="button" onClick={() => loggedIn ? onNavigate('profile') : onLogin()}>{loggedIn ? '编辑资料' : '登录 / 注册'} <ChevronRight size={15} /></button>
      </div>
      <div className="member-shortcuts">{shortcuts.map(item => <button key={item.view} aria-label={`打开${item.title}`} onClick={() => onNavigate(item.view)}><strong>{item.value}</strong><span>{item.title}</span></button>)}</div>
    </header>
    <div className="member-columns">
      <section className="service-sheet"><h2>购物服务</h2><div className="account-menu">
        <MenuRow icon={<Receipt />} title="订单与售后" text="购买记录、凭证和客服工单" onClick={() => onNavigate('purchases')} />
        <MenuRow icon={<History />} title="报告与对比清单" text="继续比较，查看已保存的报告" onClick={() => onNavigate('history')} />
        <MenuRow icon={<Bell />} title="降价提醒" text="查看监控商品，调整目标价" onClick={() => onNavigate('monitors')} />
        <MenuRow icon={<WalletCards />} title="购物偏好与设备档案" text="预算、品牌、已有设备和风险偏好" onClick={() => onNavigate('settings')} />
      </div></section>
      <section className="service-sheet"><h2>账户管理</h2><div className="account-menu">
        <MenuRow icon={<UserRound />} title="个人资料" text="头像、昵称和账户绑定" onClick={() => loggedIn ? onNavigate('profile') : onLogin()} />
        <MenuRow icon={<PackageCheck />} title="家庭账户" text="共享家庭设备和售后提醒" onClick={() => onNavigate('family')} />
        <MenuRow icon={<Crown />} title="会员权益" text="查看可用额度与权益" onClick={() => onNavigate('membership')} />
        {loggedIn && <MenuRow icon={<UserRound />} title="管理登录" text="切换账户或退出登录" onClick={onLogin} />}
        <MenuRow icon={<ShieldCheck />} title="账户与数据安全" text="登录设备、邮箱验证、导出和注销" onClick={() => loggedIn ? onNavigate('security') : onLogin()} />
      </div></section>
    </div>
  </section>;
}

function MenuRow({ icon, title, text, onClick }: { icon: React.ReactNode; title: string; text: string; onClick: () => void }) { return <button onClick={onClick}><i>{icon}</i><div><strong>{title}</strong><span>{text}</span></div><ChevronRight size={18} /></button>; }

export function MobileNav({ view, onChange }: { view: string; onChange: (view: string) => void }) {
  const items = [['discover', '首页', Search], ['copilot', '导购', Sparkles], ['analyze', '对比', Sparkles], ['monitors', '省钱', Bell], ['messages', '消息', MessageSquare], ['account', '我的', UserRound]] as const;
  return <nav className="mobile-nav">{items.map(([key, label, Icon]) => <button key={key} className={view === key ? 'active' : ''} onClick={() => onChange(key)}><Icon size={19} /><span>{label}</span></button>)}</nav>;
}

export function SharedDecisionPage({ share }: { share: { title: string; share_type: string; payload: Record<string, unknown>; expires_at: string } | null | undefined }) {
  if (share === undefined) return <main className="shared-page"><div className="panel"><div className="consumer-empty" role="status" aria-live="polite"><i><Clock3 /></i><strong>正在读取分享</strong><span>正在校验链接和有效期，请稍候。</span></div></div></main>;
  if (!share) return <main className="shared-page"><div className="panel"><EmptyState icon={<Clock3 />} title="分享不存在或已失效" text="请向分享者获取新的 ValuSee 链接。" /></div></main>;
  const products = Array.isArray(share.payload.products) ? share.payload.products as ConsumerProduct[] : [];
  const result = share.payload.result as Record<string, unknown> | undefined;
  return <main className="shared-page"><header><a href="/">ValuSee</a><span>公开只读分享</span></header><section className="shared-hero"><span>{share.share_type === 'report' ? '购买决策报告' : '商品对比清单'}</span><h1>{share.title}</h1><p>此页面仅展示分享时的快照，不会随商品页面自动更新。有效期至 {day(share.expires_at)}。</p></section>{result && <section className="panel shared-summary"><h2>{String(result.summary || '决策摘要')}</h2><p>{String(result.recommendation_reason || '')}</p>{typeof result.report_markdown === 'string' && result.report_markdown.trim() && <MarkdownContent className="shared-report-markdown">{result.report_markdown}</MarkdownContent>}</section>}<section className="shared-products">{products.map((product, index) => <article className="panel" key={`${product.url}-${index}`}><div className="product-placeholder">{product.image_url ? <img alt="" loading="lazy" src={product.image_url} /> : <Laptop size={28} />}</div><span>候选 {index + 1} · {product.platform || '来源待确认'}</span><h3>{product.title}</h3><b>{product.price ? money(product.price) : '价格待确认'}</b><small>{product.brand} {product.model}</small>{product.url && <a href={product.url} target="_blank" rel="noreferrer"><ExternalLink size={14} />查看来源</a>}</article>)}</section><footer>ValuSee 不保证分享快照中的价格仍然有效，下单前请回到原平台核验。</footer></main>;
}

function EmptyState({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) { return <div className="consumer-empty"><i>{icon}</i><strong>{title}</strong><span>{text}</span></div>; }
