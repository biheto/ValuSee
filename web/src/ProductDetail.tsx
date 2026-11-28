import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, Check, ExternalLink, Heart, Package, Store, X } from "lucide-react";
import type { ConsumerProduct, ProductDetailData } from "./ConsumerHub";
import { money } from "./shoppingClient";
import { useShoppingAction } from "./useShoppingAction";

type Props = {
  productRef?: string; registrationError: string; fallbackProduct: ConsumerProduct | null; favorite: boolean; following: boolean;
  request: <T>(path: string, init?: RequestInit) => Promise<T>;
  onProductLoaded: (product: ConsumerProduct, ref: string) => Promise<void>;
  onLogin: () => void; onClose: () => void; onCompare: (product: ConsumerProduct, other?: ConsumerProduct) => void;
  onFavorite: (product: ConsumerProduct) => Promise<void>; onFollow: (product: ConsumerProduct) => Promise<void>;
  onRegister: (product: ConsumerProduct) => Promise<void>;
};
const tabs = [["specs", "规格与保障"], ["history", "价格走势"], ["offers", "关联报价"], ["reviews", "评论证据"]] as const;

function PriceHistory({ history }: { history: ProductDetailData["price_history"] }) {
  const points = [...(history.snapshots || [])].filter(item => Number.isFinite(item.final_price) && Number.isFinite(Date.parse(item.captured_at)))
    .sort((a,b) => Date.parse(a.captured_at) - Date.parse(b.captured_at));
  if (!points.length) return <p>还没有可核对的价格记录。确认商品采集后，可在这里查看趋势。</p>;
  const values = points.map(item => item.final_price);
  const min = Math.min(...values), max = Math.max(...values);
  const first = Date.parse(points[0].captured_at), last = Date.parse(points[points.length - 1].captured_at);
  const x = (time: string) => last === first ? 200 : 4 + 392 * (Date.parse(time) - first) / (last - first);
  const y = (price: number) => min === max ? 45 : 84 - 78 * (price - min) / (max - min);
  const day = (time: number) => new Date(time).toLocaleDateString("zh-CN");
  return <div className="item-history">
    <div className="item-metrics"><div><span>最低折算价</span><b>{money(min)}</b></div><div><span>平均折算价</span><b>{money(history.average_price ?? values.reduce((a,b) => a+b,0)/values.length)}</b></div><div><span>有效记录</span><b>{points.length}</b></div></div>
    <figure><div className="chart-axis"><span>{money(max)}</span>{max !== min && <span>{money(min)}</span>}</div>
      <svg viewBox="0 0 400 90" preserveAspectRatio="none" role="img" aria-label={points.length + " 条价格记录，最低 " + money(min) + "，最高 " + money(max)}>
        <path d="M0 6H400 M0 45H400 M0 84H400" stroke="#e7dfd7" fill="none"/>
        {last === first ? points.map((point, i) => <circle key={i} cx="200" cy={y(point.final_price)} r="3" fill="currentColor"/>) :
          <polyline points={points.map(point => x(point.captured_at) + "," + y(point.final_price)).join(" ")} fill="none" stroke="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke"/>}
      </svg><figcaption><span>{day(first)}</span>{last !== first && <span>{day(last)}</span>}</figcaption>
    </figure>
  </div>;
}

export function ProductDetail({ productRef, registrationError, fallbackProduct, favorite, following, onProductLoaded, onLogin, onClose, onCompare, onFavorite, onFollow, onRegister, request }: Props) {
  const [detail, setDetail] = useState<ProductDetailData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<typeof tabs[number][0]>("specs");
  const [needsLogin, setNeedsLogin] = useState(false);
  const [missing, setMissing] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const viewed = useRef(onProductLoaded);
  viewed.current = onProductLoaded;
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const { run, busy, error } = useShoppingAction();
  useEffect(() => {
    const node = dialog.current;
    const old = document.body.style.overflow;
    node?.showModal();
    document.body.style.overflow = "hidden";
    return () => { node?.close(); document.body.style.overflow = old; };
  }, []);
  useEffect(() => {
    if (!productRef) return;
    const controller = new AbortController();
    setDetail(null); setLoadError(""); setMissing(false); setNeedsLogin(false);
    request<ProductDetailData>("/api/v1/shopping/products/" + encodeURIComponent(productRef), { signal: controller.signal })
      .then(async data => {
        if (controller.signal.aborted) return;
        setDetail(data);
        try { await viewed.current(data.product, productRef); }
        catch { if (!controller.signal.aborted) setLoadError("商品已打开，浏览足迹暂未保存。"); }
      })
      .catch(err => { if (!controller.signal.aborted) {
        setNeedsLogin(err?.status === 401);
        setMissing(err?.status === 404);
        setLoadError(err?.status === 401 ? "登录后可查看账户中的商品详情。" : err?.status === 404 ? "当前账户没有这条商品详情。" : "暂时无法读取商品详情。");
      } });
    return () => controller.abort();
  }, [productRef, attempt, request]);
  const product = detail?.product || fallbackProduct;
  const brand = product?.brand?.trim();
  const discounts = product ? [product.coupon, product.platform_discount, product.member_discount, product.subsidy, product.pay_discount].reduce((sum, value) => sum + Number(value || 0), 0) : 0;
  const cash = Math.max(0, Number(product?.price || 0) - discounts + Number(product?.shipping || 0));
  const gift = Number(product?.gift_value || 0);
  const review = detail?.review_evidence?.report;
  const [showMath, setShowMath] = useState(false);
  const safeSource = (value?: string) => /^https?:\/\//i.test(value || "") ? value : undefined;
  const url = safeSource(product?.url);
  return <dialog ref={dialog} className="item-dialog" aria-labelledby={headingId} onCancel={event => { event.preventDefault(); onClose(); }} onClick={event => { if (event.target === dialog.current) {
    const bounds = dialog.current!.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
  } }}>
    <article className="product-detail item-sheet">
      <header className="item-bar"><span><Package size={17}/> 商品详情</span><button aria-label="关闭商品详情" autoFocus onClick={onClose}><X size={19}/></button></header>
      <div className="item-scroll">
        {registrationError && fallbackProduct && <div className="service-feedback" role="alert">{registrationError} <button onClick={() => void onRegister(fallbackProduct)}>重试读取</button></div>}
        {loadError && <div className="service-feedback" role="alert">{loadError} <button onClick={() => needsLogin ? onLogin() : missing && fallbackProduct ? void onRegister(fallbackProduct) : setAttempt(n => n+1)}>{needsLogin ? "登录后继续" : missing && fallbackProduct ? "从已保存商品恢复" : "重新加载"}</button></div>}
        {error && <p className="service-feedback" role="alert">{error}</p>}
        {!product ? <h2 id={headingId} className="item-loading">{loadError ? "商品详情未能打开" : "正在读取商品…"}</h2> : <>
          <div className="item-overview">
            <div className="item-image">{product.image_url && !imageFailed ? <img src={product.image_url} alt={product.title} onError={() => setImageFailed(true)}/> : <div><Package size={42}/><small>暂无商品图</small></div>}</div>
            <div className="item-intro">
              <div className="item-source"><Store size={15}/>{[product.platform, product.store_name].filter(Boolean).join(" · ") || "来源待确认"}</div>
              <h2 id={headingId}>{product.title || "未命名商品"}</h2>
              {brand && <div className="item-brand"><span>{brand}</span><button aria-pressed={following} disabled={busy} onClick={() => void run(() => onFollow(product))}>{following ? <Check size={13}/> : null}{following ? "已关注品牌" : "关注品牌"}</button></div>}
              <div className="item-price"><span>预计实付</span><strong>{product.price > 0 ? money(cash) : "待核价"}</strong>
                <button aria-expanded={showMath} onClick={() => setShowMath(!showMath)}>{showMath ? "收起明细" : "价格明细"}</button>
                {showMath && <dl><div><dt>页面价</dt><dd>{product.price > 0 ? money(product.price) : "待核价"}</dd></div><div><dt>已录入优惠</dt><dd>−{money(discounts)}</dd></div><div><dt>运费</dt><dd>+{money(product.shipping)}</dd></div>
                  {gift > 0 && <div><dt>含赠品折算（赠品估值 {money(gift)}）</dt><dd>{product.price > 0 ? money(Math.max(0, cash-gift)) : "待核价"}</dd></div>}</dl>}
              </div>
            </div>
          </div>
          <div className="service-tabs item-tabs">{tabs.map(([key,label]) => <button key={key} aria-pressed={tab===key} onClick={() => setTab(key)}>{label}</button>)}</div>
          <div className="item-panel">
            {tab === "specs" && <><h3>商品规格</h3><dl className="item-specs">{Object.entries({ "型号": product.model, "SKU": product.sku, "已选规格": product.selected_variant, "成色": product.condition, ...product.specs }).filter(([,v])=>v).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>
              <h3>购买保障</h3><p>{product.official_store ? "官方 / 自营店铺" : "店铺资质待核验"} · {product.return_days ? product.return_days+" 天退货" : "退货期待确认"} · {product.warranty_months ? product.warranty_months+" 个月保修" : "保修期待确认"}</p>
              {product.notes && <><h3>来源说明</h3><p>{product.notes}</p></>}</>}
            {tab !== "specs" && !detail && <p>{loadError ? "详情暂未加载，请重试。" : "正在读取来源记录…"}</p>}
            {detail && tab === "history" && <><h3>价格走势</h3>{Boolean(detail.price_history.snapshots?.length) && <p>按每次记录的优惠、运费和赠品估值折算。</p>}<PriceHistory history={detail.price_history}/></>}
            {detail && tab === "offers" && <><h3>同款报价</h3>
              {detail.offers.length ? detail.offers.map((item,i)=><div className="item-offer" key={i}><div><b>{item.title}</b><small>{item.platform || "来源待确认"}</small></div><strong>{item.price ? money(item.price) : "待核价"}</strong>{safeSource(item.url) && <a href={safeSource(item.url)} target="_blank" rel="noreferrer">查看来源</a>}</div>) : <p>暂无可核对的同款报价。</p>}
              {detail.alternatives.length > 0 && <><h3>可比较商品</h3>{detail.alternatives.map((item,i)=><div className="item-offer" key={i}><div><b>{item.title}</b><small>{item.platform}</small></div><button onClick={() => onCompare(product, item)}>与当前商品对比</button></div>)}</>}</>}
            {detail && tab === "reviews" && <><h3>评论证据</h3>{review ? <><p><b>{{ low:"低风险", medium:"中风险", high:"高风险" }[review.risk_level] || "证据不足"}</b> · {review.sample_size} 条评论</p><p>{review.summary}</p>
              {review.sample_size > 0 && <p>置信度 {Math.round(review.confidence * 100)}% · 来源 {detail.review_evidence?.sources.join("、") || "待确认"}</p>}
              {review.issue_groups.map(group => <details key={group.name}><summary>{group.name} · {Math.round(group.ratio*100)}%</summary>{group.evidence.map((text,i)=><p key={i}>{text}</p>)}</details>)}</> : <p>尚无可追溯的评论，暂无法判断口碑风险。</p>}</>}
          </div>
        </>}
      </div>
      {product && <footer className="item-footer"><button aria-pressed={favorite} disabled={busy} onClick={() => void run(() => onFavorite(product))}><Heart size={16} fill={favorite ? "currentColor" : "none"}/>{favorite ? "已收藏" : "收藏"}</button>{url && <a href={url} target="_blank" rel="noreferrer"><ExternalLink size={15}/>查看原商品</a>}<button className="item-compare" onClick={() => onCompare(product)}>加入对比<ArrowRight size={16}/></button></footer>}
    </article>
  </dialog>;
}
