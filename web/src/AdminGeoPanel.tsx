import {
  Activity,
  Bot,
  ExternalLink,
  FileSearch,
  Globe,
  Play,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { formatApiError } from './apiError';
import { apiUrl } from './runtime';

type GeoCheck = {
  key: string;
  label: string;
  status: string;
  path: string;
  detail: string;
};

type GeoDimension = {
  key: string;
  label: string;
  score: number;
  weight: number;
  evidence: string;
};

type GeoRecommendation = {
  priority: string;
  dimension: string;
  action: string;
  example?: string;
};

type GeoAntiPattern = {
  code: string;
  label: string;
  detail: string;
};

type GeoAudit = {
  audit_id?: string;
  target_type: string;
  target_id: string;
  title: string;
  overall_score: number;
  grade: string;
  dimensions: GeoDimension[];
  recommendations: GeoRecommendation[];
  anti_patterns: GeoAntiPattern[];
  generated_assets?: Record<string, unknown>;
  created_at?: string;
  audited_at?: string;
};

type GeoTarget = {
  target_id: string;
  name: string;
  prompt: string;
  category: string;
  brand_terms: string[];
  brand_domains: string[];
  competitors: string[];
  engines: string[];
  status: string;
  updated_at: string;
};

type GeoEngineResult = {
  engine: string;
  provider: string;
  status: string;
  answer_preview: string;
  message: string;
  metrics?: {
    mentioned: boolean;
    mention_count: number;
    first_mention_rank: number | null;
    pawc_score: number;
    citation_share: number;
    sentiment: string;
  } | null;
};

type GeoProbeRun = {
  run_id: string;
  target_id: string;
  prompt: string;
  engines: string[];
  overall_visibility: number;
  mention_rate: number;
  citation_share: number;
  avg_pawc: number;
  competitor_sov: Array<{ brand: string; mentions: number; share_pct: number; is_target: boolean }>;
  cited_domains: Array<{ domain: string; count: number; is_brand: boolean }>;
  source_gaps: Array<{ domain: string; count: number; suggestion: string }>;
  engine_results: GeoEngineResult[];
  created_at: string;
};

type GeoOverview = {
  site: {
    public_base_url: string;
    readiness_score: number;
    ready_checks: number;
    total_checks: number;
    published_content_count: number;
    canonical_product_count: number;
    knowledge_doc_count: number;
    allow_training_bots: boolean;
    indexnow_configured: boolean;
    checks: GeoCheck[];
    telemetry: {
      crawler_hits_total: number;
      referral_hits_total: number;
      crawlers: Array<{ bot: string; bot_type: string; hits: number }>;
      referrals: Array<{ engine: string; hits: number }>;
    };
  };
  summary: {
    readiness_score: number;
    avg_content_geo_score: number;
    avg_visibility_score: number;
    target_count: number;
    probe_run_count: number;
    audit_count: number;
    total_content_count: number;
    published_content_count: number;
  };
  content_items: Array<{
    content_id: string;
    title: string;
    category: string;
    status: string;
    source_url: string;
    updated_at: string;
  }>;
  audits: GeoAudit[];
  targets: GeoTarget[];
  runs: GeoProbeRun[];
};

async function geoApi<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const token = localStorage.getItem('valuesee-token');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(apiUrl(path), { ...init, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(formatApiError(body.detail, `请求失败：${response.status}`));
  return body as T;
}

export function AdminGeoPanel() {
  const [overview, setOverview] = useState<GeoOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedAudit, setSelectedAudit] = useState<GeoAudit | null>(null);
  const [selectedRun, setSelectedRun] = useState<GeoProbeRun | null>(null);

  const [auditUrl, setAuditUrl] = useState('');
  const [promptInput, setPromptInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('数码选购');
  const [brandTermsInput, setBrandTermsInput] = useState('ValuSee,见值');
  const [competitorsInput, setCompetitorsInput] = useState('什么值得买,慢慢买');

  async function load() {
    setLoading(true);
    setError('');
    try {
      const data = await geoApi<GeoOverview>('/api/v1/admin/geo/overview');
      setOverview(data);
      if (!selectedAudit && data.audits[0]) setSelectedAudit(data.audits[0]);
      if (!selectedRun && data.runs[0]) setSelectedRun(data.runs[0]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GEO 数据加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function auditContent(contentId: string) {
    setBusyKey(`audit:${contentId}`);
    setError('');
    setNotice('');
    try {
      const result = await geoApi<{ audit: GeoAudit }>(`/api/v1/admin/geo/audit/content/${encodeURIComponent(contentId)}`, {
        method: 'POST',
      });
      setSelectedAudit(result.audit);
      setNotice(`已完成内容 GEO 体检：${result.audit.overall_score} 分（${result.audit.grade} 级）`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '内容体检失败');
    } finally {
      setBusyKey('');
    }
  }

  async function auditAllContent() {
    setBusyKey('audit-all');
    setError('');
    setNotice('');
    try {
      const result = await geoApi<{ count: number; avg_score: number; audits: GeoAudit[] }>('/api/v1/admin/geo/audit/content-all', {
        method: 'POST',
      });
      if (result.audits[0]) setSelectedAudit(result.audits[0]);
      setNotice(`已批量体检 ${result.count} 篇内容，平均分 ${result.avg_score}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '批量体检失败');
    } finally {
      setBusyKey('');
    }
  }

  async function submitUrlAudit(event: FormEvent) {
    event.preventDefault();
    if (!auditUrl.trim()) return;
    setBusyKey('audit-url');
    setError('');
    setNotice('');
    try {
      const result = await geoApi<{ audit: GeoAudit }>('/api/v1/admin/geo/audit/url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: auditUrl.trim() }),
      });
      setSelectedAudit(result.audit);
      setAuditUrl('');
      setNotice(`外部页面 GEO 审计完成：${result.audit.overall_score} 分（${result.audit.grade} 级）`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '外部页面审计失败');
    } finally {
      setBusyKey('');
    }
  }

  async function saveTarget(event: FormEvent) {
    event.preventDefault();
    if (!promptInput.trim()) return;
    setBusyKey('save-target');
    setError('');
    setNotice('');
    try {
      await geoApi('/api/v1/admin/geo/targets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: promptInput.trim(),
          category: categoryInput.trim() || '数码选购',
          brand_terms: brandTermsInput,
          competitors: competitorsInput,
          engines: ['valuesee_site', 'web_search', 'llm_answer'],
        }),
      });
      setPromptInput('');
      setNotice('已新增 GEO 可见度监测目标。');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '监测目标保存失败');
    } finally {
      setBusyKey('');
    }
  }

  async function deleteTarget(targetId: string) {
    setBusyKey(`del:${targetId}`);
    setError('');
    try {
      await geoApi(`/api/v1/admin/geo/targets/${encodeURIComponent(targetId)}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '删除监测目标失败');
    } finally {
      setBusyKey('');
    }
  }

  async function probeTarget(targetId: string) {
    setBusyKey(`probe:${targetId}`);
    setError('');
    setNotice('');
    try {
      const result = await geoApi<{ run: GeoProbeRun }>(`/api/v1/admin/geo/targets/${encodeURIComponent(targetId)}/probe`, {
        method: 'POST',
      });
      setSelectedRun(result.run);
      setNotice(`可见度探测完成：综合可见度 ${result.run.overall_visibility} · PAWC ${result.run.avg_pawc}`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '可见度探测失败');
    } finally {
      setBusyKey('');
    }
  }

  async function pingIndexNow() {
    setBusyKey('indexnow');
    setError('');
    setNotice('');
    try {
      const result = await geoApi<{ status: string; message: string }>('/api/v1/admin/geo/indexnow/ping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      setNotice(result.message || `IndexNow 状态：${result.status}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'IndexNow 推送失败');
    } finally {
      setBusyKey('');
    }
  }

  if (!overview) {
    return (
      <section className="admin-content">
        {error ? <div className="admin-error">{error}</div> : <div className="admin-empty">{loading ? '正在加载 GEO 控制台…' : '暂无 GEO 数据'}</div>}
      </section>
    );
  }

  const telemetry = overview.site.telemetry;

  return (
    <section className="admin-content governance-stack">
      {error && <div className="admin-error">{error}</div>}
      {notice && <div className="admin-geo-notice">{notice}</div>}

      <div className="admin-kpis">
        <article>
          <Globe size={19} />
          <span>站点 GEO 就绪度</span>
          <strong>{overview.summary.readiness_score}%</strong>
        </article>
        <article>
          <Sparkles size={19} />
          <span>内容平均 GEO 分</span>
          <strong>{overview.summary.avg_content_geo_score || '—'}</strong>
        </article>
        <article>
          <Bot size={19} />
          <span>AI 爬虫 / 引流</span>
          <strong>{telemetry.crawler_hits_total} / {telemetry.referral_hits_total}</strong>
        </article>
        <article>
          <Activity size={19} />
          <span>监测目标 / 探测</span>
          <strong>{overview.summary.target_count} / {overview.summary.probe_run_count}</strong>
        </article>
      </div>

      <div className="admin-grid">
        <section className="admin-panel">
          <div className="admin-panel-title">
            <h2>站点 GEO 基础设施检查</h2>
            <span>{overview.site.ready_checks}/{overview.site.total_checks} 项就绪</span>
          </div>
          <div className="admin-geo-links">
            <a href="/robots.txt" target="_blank" rel="noreferrer"><ExternalLink size={13} />robots.txt</a>
            <a href="/llms.txt" target="_blank" rel="noreferrer"><ExternalLink size={13} />llms.txt</a>
            <a href="/llms-full.txt" target="_blank" rel="noreferrer"><ExternalLink size={13} />llms-full.txt</a>
            <a href="/sitemap.xml" target="_blank" rel="noreferrer"><ExternalLink size={13} />sitemap.xml</a>
            <button type="button" className="admin-close" disabled={busyKey === 'indexnow'} onClick={() => void pingIndexNow()}>
              <Send size={13} />IndexNow 推送
            </button>
          </div>
          {overview.site.checks.map((check) => (
            <div className="admin-row" key={check.key}>
              <div>
                <strong>{check.label}</strong>
                <span>{check.detail}</span>
              </div>
              <b className={check.status === 'ready' ? 'status-ok' : ''}>
                {check.status === 'ready' ? '已就绪' : '可选'}
              </b>
            </div>
          ))}
        </section>

        <section className="admin-panel">
          <div className="admin-panel-title">
            <h2>AI 爬虫与搜索引流遥测</h2>
            <span>无 PII 聚合计数</span>
          </div>
          {telemetry.crawlers.length ? (
            telemetry.crawlers.map((item) => (
              <div className="admin-row" key={item.bot}>
                <div>
                  <strong>{item.bot}</strong>
                  <span>分类：{item.bot_type}</span>
                </div>
                <b>{item.hits} 次</b>
              </div>
            ))
          ) : (
            <div className="admin-empty">当前进程尚未记录到 AI 爬虫访问（支持 OAI-SearchBot、PerplexityBot、Claude-SearchBot、Bytespider 等）</div>
          )}
          {telemetry.referrals.length > 0 && (
            <>
              <div className="admin-panel-title admin-geo-subtitle">
                <h2>AI 搜索引流来源</h2>
                <span>Referer 识别</span>
              </div>
              {telemetry.referrals.map((item) => (
                <div className="admin-row" key={item.engine}>
                  <div><strong>{item.engine}</strong></div>
                  <b>{item.hits} 次</b>
                </div>
              ))}
            </>
          )}
        </section>
      </div>

      <section className="admin-panel">
        <div className="admin-panel-title">
          <h2>内容与网页 GEO 可引用度体检（Princeton GEO 6 维评分）</h2>
          <button type="button" className="admin-close" disabled={busyKey === 'audit-all'} onClick={() => void auditAllContent()}>
            <RefreshCw size={13} className={busyKey === 'audit-all' ? 'spin' : ''} />批量体检全部内容
          </button>
        </div>

        <form className="admin-geo-form" onSubmit={submitUrlAudit}>
          <input
            type="url"
            placeholder="输入任意公网 HTTPS 网页进行 GEO 审计（例如 https://valusee.com/）"
            value={auditUrl}
            onChange={(event) => setAuditUrl(event.target.value)}
          />
          <button type="submit" disabled={busyKey === 'audit-url' || !auditUrl.trim()}>
            <FileSearch size={14} />审计网页
          </button>
        </form>

        <div className="admin-grid">
          <div>
            {overview.content_items.length ? (
              overview.content_items.map((item) => {
                const latest = overview.audits.find((audit) => audit.target_type === 'content' && audit.target_id === item.content_id);
                return (
                  <div className="admin-row" key={item.content_id}>
                    <div>
                      <strong>{item.title}</strong>
                      <span>
                        {item.category} · {item.status}
                        {latest ? ` · GEO ${latest.overall_score} 分 (${latest.grade})` : ' · 未体检'}
                      </span>
                    </div>
                    <div className="admin-row-buttons">
                      {item.status === 'published' && (
                        <a
                          className="admin-geo-mini-link"
                          href={`/content/${encodeURIComponent(item.content_id)}.md`}
                          target="_blank"
                          rel="noreferrer"
                          title="查看 Markdown 镜像"
                        >
                          MD
                        </a>
                      )}
                      <button
                        type="button"
                        title="执行 GEO 体检"
                        disabled={busyKey === `audit:${item.content_id}`}
                        onClick={() => void auditContent(item.content_id)}
                      >
                        <FileSearch size={14} />
                      </button>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="admin-empty">暂无站内指南内容；可在「业务治理 → 内容发现」发布指南后执行 GEO 体检，或直接审计外部 HTTPS 页面。</div>
            )}
          </div>

          <div className="admin-geo-detail">
            {selectedAudit ? (
              <>
                <div className="admin-geo-score-head">
                  <div>
                    <strong>{selectedAudit.title}</strong>
                    <span>{selectedAudit.target_type} · {selectedAudit.target_id}</span>
                  </div>
                  <div className={`admin-geo-grade grade-${selectedAudit.grade.toLowerCase()}`}>
                    {selectedAudit.overall_score} <b>{selectedAudit.grade}</b>
                  </div>
                </div>
                <div className="admin-geo-dims">
                  {selectedAudit.dimensions.map((dim) => (
                    <div className="admin-geo-dim" key={dim.key}>
                      <div className="admin-geo-dim-top">
                        <span>{dim.label}</span>
                        <b>{dim.score}</b>
                      </div>
                      <div className="admin-geo-bar"><i style={{ width: `${Math.min(100, Math.max(0, dim.score))}%` }} /></div>
                      <small>{dim.evidence}</small>
                    </div>
                  ))}
                </div>
                {selectedAudit.anti_patterns.length > 0 && (
                  <div className="admin-geo-alerts">
                    <strong>反模式警告</strong>
                    {selectedAudit.anti_patterns.map((ap) => (
                      <div key={ap.code}><b>{ap.label}：</b>{ap.detail}</div>
                    ))}
                  </div>
                )}
                {selectedAudit.recommendations.length > 0 && (
                  <div className="admin-geo-recs">
                    <strong>优先优化建议</strong>
                    {selectedAudit.recommendations.slice(0, 5).map((rec, idx) => (
                      <div key={`${rec.dimension}-${idx}`}>
                        <span className={`prio-${rec.priority}`}>{rec.priority}</span>
                        <span>{rec.action}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="admin-empty">点击任意内容或提交 URL 查看 6 维 GEO 审计详情</div>
            )}
          </div>
        </div>
      </section>

      <section className="admin-panel">
        <div className="admin-panel-title">
          <h2>多引擎 GEO 可见度、PAWC 与信源缺口监测</h2>
          <span>仅使用已配置真实来源，未配置引擎诚实标记</span>
        </div>

        <form className="admin-inline-form admin-geo-target-form" onSubmit={saveTarget}>
          <input
            required
            placeholder="买前真实提问 Prompt（例：2000元 MacBook 外接显示器推荐）"
            value={promptInput}
            onChange={(event) => setPromptInput(event.target.value)}
          />
          <input
            placeholder="类目（例：显示器）"
            value={categoryInput}
            onChange={(event) => setCategoryInput(event.target.value)}
          />
          <input
            placeholder="品牌词（逗号分隔）"
            value={brandTermsInput}
            onChange={(event) => setBrandTermsInput(event.target.value)}
          />
          <input
            placeholder="竞品词（逗号分隔）"
            value={competitorsInput}
            onChange={(event) => setCompetitorsInput(event.target.value)}
          />
          <button type="submit" title="新增监测 Prompt" disabled={busyKey === 'save-target'}>
            <Plus size={15} />
          </button>
        </form>

        <div className="admin-grid">
          <div>
            {overview.targets.length ? (
              overview.targets.map((target) => (
                <div className="admin-row" key={target.target_id}>
                  <div>
                    <strong>{target.prompt}</strong>
                    <span>
                      {target.category} · 品牌：{target.brand_terms.join('/')}
                      {target.competitors.length ? ` · 竞品：${target.competitors.join('/')}` : ''}
                    </span>
                  </div>
                  <div className="admin-row-buttons">
                    <button
                      type="button"
                      title="立即执行可见度探测"
                      disabled={busyKey === `probe:${target.target_id}`}
                      onClick={() => void probeTarget(target.target_id)}
                    >
                      <Play size={14} />
                    </button>
                    <button
                      type="button"
                      title="删除监测目标"
                      disabled={busyKey === `del:${target.target_id}`}
                      onClick={() => void deleteTarget(target.target_id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))
            ) : (
              <div className="admin-empty">尚未创建 Prompt 监测目标，请在上方添加高频购物问题开始追踪可见度与引用源。</div>
            )}

            {overview.runs.length > 0 && (
              <>
                <div className="admin-panel-title admin-geo-subtitle">
                  <h2>历史探测记录</h2>
                  <span>{overview.runs.length} 次</span>
                </div>
                {overview.runs.slice(0, 8).map((run) => (
                  <div className="admin-row admin-row-action" key={run.run_id}>
                    <div>
                      <strong>{run.prompt}</strong>
                      <span>
                        可见度 {run.overall_visibility} · 提及率 {run.mention_rate}% · 引用占比 {run.citation_share}% · PAWC {run.avg_pawc}
                      </span>
                    </div>
                    <button type="button" onClick={() => setSelectedRun(run)}>查看</button>
                  </div>
                ))}
              </>
            )}
          </div>

          <div className="admin-geo-detail">
            {selectedRun ? (
              <>
                <div className="admin-geo-score-head">
                  <div>
                    <strong>{selectedRun.prompt}</strong>
                    <span>探测时间：{selectedRun.created_at.slice(0, 19).replace('T', ' ')}</span>
                  </div>
                  <div className="admin-geo-grade grade-b">
                    {selectedRun.overall_visibility} <b>VIS</b>
                  </div>
                </div>
                <div className="admin-geo-metrics-strip">
                  <span>提及率 <b>{selectedRun.mention_rate}%</b></span>
                  <span>引用占比 <b>{selectedRun.citation_share}%</b></span>
                  <span>PAWC <b>{selectedRun.avg_pawc}</b></span>
                </div>

                <div className="admin-geo-recs">
                  <strong>分引擎执行结果</strong>
                  {selectedRun.engine_results.map((eng) => (
                    <div key={eng.engine}>
                      <span className={eng.status === 'ok' ? 'prio-ok' : 'prio-low'}>{eng.engine} · {eng.status}</span>
                      <span>
                        {eng.message}
                        {eng.metrics ? `（PAWC ${eng.metrics.pawc_score} / 引用占比 ${eng.metrics.citation_share}% / 情感 ${eng.metrics.sentiment}）` : ''}
                      </span>
                    </div>
                  ))}
                </div>

                {selectedRun.competitor_sov.length > 0 && (
                  <div className="admin-geo-recs">
                    <strong>品牌与竞品声量对比 (SOV)</strong>
                    {selectedRun.competitor_sov.map((item) => (
                      <div key={item.brand}>
                        <span className={item.is_target ? 'prio-ok' : 'prio-low'}>{item.brand}</span>
                        <span>提及 {item.mentions} 次 · 声量占比 {item.share_pct}%</span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedRun.source_gaps.length > 0 && (
                  <div className="admin-geo-alerts">
                    <strong>第三方高权重信源缺口 (Source Gaps)</strong>
                    {selectedRun.source_gaps.map((gap) => (
                      <div key={gap.domain}><b>{gap.domain}</b>（引用 {gap.count} 次）：{gap.suggestion}</div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="admin-empty">执行探测后可在此查看 PAWC、竞品 SOV、引用域名分布与信源缺口</div>
            )}
          </div>
        </div>
      </section>
    </section>
  );
}
