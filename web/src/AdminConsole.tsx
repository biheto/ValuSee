import { Activity, BarChart3, Bot, Database, ExternalLink, Eye, Globe, RefreshCw, Server, ShieldCheck, ShoppingBag, Timer, Workflow } from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import { BrandMark } from './BrandArt';
import { AdminGeoPanel } from './AdminGeoPanel';
import { AdminGovernance } from './AdminGovernance';
import { UpdateNoticeBanner } from './UpdateNoticeBanner';
import { CharacterCaptcha } from './AuthPage';
import { formatApiError } from './apiError';
import { apiUrl } from './runtime';

type Overview = {
  health: Record<string, number>;
  tasks: Array<Record<string, unknown>>;
  agent_activities: Array<Record<string, unknown>>;
  monitors: Array<Record<string, unknown>>;
  traces: Array<Record<string, unknown>>;
  benchmarks: Array<Record<string, unknown>>;
  llm_usage: Record<string, unknown>;
  mcp: Record<string, unknown>;
  commerce_providers: Array<Record<string, unknown>>;
};

async function adminRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const token = localStorage.getItem('valuesee-token');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(apiUrl(path), { ...init, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(formatApiError(body.detail, `请求失败：${response.status}`));
  return body as T;
}

export function AdminConsole() {
  const [data, setData] = useState<Overview | null>(null);
  const [tab, setTab] = useState<'overview' | 'governance' | 'geo' | 'tasks' | 'traces' | 'sources' | 'security'>('overview');
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [captchaId, setCaptchaId] = useState('');
  const [captchaImage, setCaptchaImage] = useState('');
  const [captchaCode, setCaptchaCode] = useState('');
  const [captchaVersion, setCaptchaVersion] = useState(0);
  const captchaRequestKey = useRef('');
  const [loggingIn, setLoggingIn] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (data) return;
    const requestKey = String(captchaVersion);
    if (captchaRequestKey.current === requestKey) return;
    captchaRequestKey.current = requestKey;
    setCaptchaId('');
    setCaptchaImage('');
    setCaptchaCode('');
    void adminRequest<{ captcha_id: string; image: string }>('/api/v1/auth/captcha').then((result) => {
      if (captchaRequestKey.current !== requestKey) return;
      setCaptchaId(result.captcha_id);
      setCaptchaImage(result.image);
    }).catch((err) => {
      if (captchaRequestKey.current === requestKey) setError(err instanceof Error ? err.message : '图形验证码加载失败');
    });
  }, [data, captchaVersion]);

  async function load() {
    setLoading(true); setError('');
    try { setData(await adminRequest<Overview>('/api/v1/admin/overview')); }
    catch (err) { setError(err instanceof Error ? err.message : '管理端加载失败'); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, []);

  async function login(event: FormEvent) {
    event.preventDefault(); setLoggingIn(true); setError('');
    try {
      if (!captchaId || !/^[A-Za-z0-9]{4,6}$/.test(captchaCode)) throw new Error('请输入图形验证码');
      const result = await adminRequest<{ access_token: string }>('/api/v1/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, captcha_id: captchaId, captcha_code: captchaCode, mfa_code: mfaCode }) });
      localStorage.setItem('valuesee-token', result.access_token); await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败');
      setCaptchaVersion((value) => value + 1);
    }
    finally { setLoggingIn(false); }
  }

  if (!data) return <main className="admin-app"><div className="admin-login"><div className="admin-logo"><BrandMark /> ValuSee Admin</div><h1>管理端登录</h1><p>查看商品来源、Agent 任务、模型调用和运行状态。</p><form onSubmit={login}><input aria-label="管理员邮箱" type="email" required placeholder="管理员邮箱" value={email} onChange={(event) => setEmail(event.target.value)} /><input aria-label="密码" type="password" required placeholder="密码" value={password} onChange={(event) => setPassword(event.target.value)} /><input aria-label="动态验证码或恢复码" inputMode="numeric" autoComplete="one-time-code" placeholder="动态验证码或恢复码（启用后必填）" value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} /><CharacterCaptcha image={captchaImage} value={captchaCode} onChange={setCaptchaCode} onReset={() => setCaptchaVersion((value) => value + 1)} /><button className="admin-primary" disabled={loggingIn || !captchaId || !/^[A-Za-z0-9]{4,6}$/.test(captchaCode)}>{loggingIn ? '登录中…' : '进入管理端'}</button></form>{error && <div className="admin-error">{error}</div>}<a className="admin-back" href="/">返回用户端</a></div></main>;

  const tabs = [['overview', '总览', BarChart3], ['governance', '业务治理', ShieldCheck], ['geo', 'GEO 优化', Globe], ['tasks', 'Agent 任务', Workflow], ['traces', 'LLM Trace', Activity], ['sources', '商品来源', ShoppingBag], ['security', '账户安全', ShieldCheck]] as const;
  return <main className="admin-app"><header className="admin-header"><div><div className="admin-logo"><BrandMark /> ValuSee Admin</div><h1>运营与 Agent 控制台</h1><p>商品来源、决策任务、模型调用、GEO 优化和系统健康状态集中管理。</p></div><div className="admin-header-actions"><button className="admin-icon-button" title="刷新数据" onClick={() => void load()}><RefreshCw size={17} className={loading ? 'spin' : ''} /></button><a href="/" className="admin-back">用户端</a></div></header><UpdateNoticeBanner variant="admin" /><nav className="admin-tabs">{tabs.map(([key, label, Icon]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}><Icon size={16} />{label}</button>)}</nav>{error && <div className="admin-error">{error}</div>}{tab === 'overview' && <OverviewTab data={data} />}{tab === 'governance' && <AdminGovernance />}{tab === 'geo' && <AdminGeoPanel />}{tab === 'tasks' && <><AgentActivityTab activities={data.agent_activities ?? []} /><TaskTab tasks={data.tasks} /></>}{tab === 'traces' && <TraceTab traces={data.traces} usage={data.llm_usage} />}{tab === 'sources' && <SourceTab providers={data.commerce_providers} mcp={data.mcp} />}{tab === 'security' && <AdminSecurity />}</main>;
}

function AdminSecurity() {
  const [status, setStatus] = useState<{ configured: boolean; enabled: boolean } | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauth_uri: string; recovery_codes: string[] } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState('');
  async function loadStatus() { setStatus(await adminRequest<{ configured: boolean; enabled: boolean }>('/api/v1/admin/security/mfa')); }
  useEffect(() => { void loadStatus().catch((err) => setNotice(err instanceof Error ? err.message : '安全状态读取失败')); }, []);
  async function begin() { try { setSetup(await adminRequest<{ secret: string; otpauth_uri: string; recovery_codes: string[] }>('/api/v1/admin/security/mfa/setup', { method: 'POST' })); setNotice('请将密钥添加到身份验证器，并妥善保存恢复码。'); } catch (err) { setNotice(err instanceof Error ? err.message : '绑定失败'); } }
  async function confirm() { try { const result = await adminRequest<{ access_token: string }>('/api/v1/admin/security/mfa/confirm', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }); localStorage.setItem('valuesee-token', result.access_token); setSetup(null); setCode(''); setNotice('双因素验证已启用，旧会话已撤销。'); await loadStatus(); } catch (err) { setNotice(err instanceof Error ? err.message : '验证码确认失败'); } }
  async function disable() { try { await adminRequest('/api/v1/admin/security/mfa', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, password }) }); setCode(''); setPassword(''); setNotice('双因素验证已停用。'); await loadStatus(); } catch (err) { setNotice(err instanceof Error ? err.message : '停用失败'); } }
  return <section className="admin-content"><section className="admin-panel admin-security"><div className="admin-panel-title"><h2>管理员双因素验证</h2><span>{status?.enabled ? '已启用' : '未启用'}</span></div><p>TOTP 动态验证码用于保护管理端；恢复码每个只能使用一次。</p>{!status?.enabled && !setup && <button className="admin-primary" onClick={() => void begin()}>开始绑定身份验证器</button>}{setup && <div className="admin-mfa-setup"><label>身份验证器密钥<input readOnly value={setup.secret} /></label><small>{setup.otpauth_uri}</small><div className="admin-recovery-codes">{setup.recovery_codes.map((item) => <code key={item}>{item}</code>)}</div></div>}{(setup || status?.enabled) && <div className="admin-security-form"><input inputMode="numeric" autoComplete="one-time-code" placeholder={status?.enabled ? '动态验证码或恢复码（任选）' : '6 位动态验证码'} value={code} onChange={(event) => setCode(event.target.value)} />{status?.enabled && <><span className="admin-security-or">或使用账户密码确认</span><input type="password" autoComplete="current-password" placeholder="管理员账户密码（任选）" value={password} onChange={(event) => setPassword(event.target.value)} /></>}{setup ? <button className="admin-primary" onClick={() => void confirm()}>确认启用</button> : <button className="admin-close" disabled={!code.trim() && !password} onClick={() => void disable()}>停用双因素验证</button>}</div>}{notice && <div className="admin-error">{notice}</div>}</section></section>;
}

function OverviewTab({ data }: { data: Overview }) {
  const cards = [['任务总数', data.health.tasks, Workflow], ['运行中', data.health.running_tasks, Timer], ['价格监控', data.health.active_monitors, ShoppingBag], ['LLM Trace', data.health.traces, Activity]] as const;
  return <section className="admin-content"><div className="admin-kpis">{cards.map(([label, value, Icon]) => <article key={label}><Icon size={19} /><span>{label}</span><strong>{value}</strong></article>)}</div><div className="admin-grid"><section className="admin-panel"><div className="admin-panel-title"><h2>最近 Agent 任务</h2><span>可追溯执行结果</span></div>{data.tasks.length ? data.tasks.slice(0, 8).map((task) => <div className="admin-row" key={String(task.task_id)}><div><strong>{String(task.goal ?? task.task_id)}</strong><span>{String(task.execution_mode ?? 'shopping')} · {String(task.status ?? 'unknown')}</span></div><b>{String(task.updated_at ?? task.created_at ?? '')}</b></div>) : <EmptyAdmin text="暂无任务记录" />}</section><section className="admin-panel"><div className="admin-panel-title"><h2>系统依赖</h2><span>生产环境健康检查</span></div><div className="dependency-list"><div><Database size={17} /><span>数据库</span><b className="status-ok">在线</b></div><div><Server size={17} /><span>消息与缓存</span><b className="status-ok">已配置</b></div><div><Bot size={17} /><span>MCP Provider</span><b>{String((data.mcp as { provider?: string }).provider ?? 'local')}</b></div></div></section></div></section>;
}

function TaskTab({ tasks }: { tasks: Array<Record<string, unknown>> }) {
  const [selected, setSelected] = useState<{ task: Record<string, unknown>; artifacts: Array<Record<string, unknown>> } | null>(null);
  const [detailError, setDetailError] = useState('');
  async function showDetail(task: Record<string, unknown>) {
    setDetailError('');
    try { const detail = await adminRequest<{ task: Record<string, unknown>; artifacts: Array<Record<string, unknown>> }>(`/api/v1/tasks/${encodeURIComponent(String(task.task_id))}`); setSelected(detail); }
    catch (err) { setDetailError(err instanceof Error ? err.message : '任务详情加载失败'); }
  }
  return <section className="admin-content"><section className="admin-panel"><div className="admin-panel-title"><h2>Agent 执行任务</h2><span>{tasks.length} 条</span></div>{tasks.length ? tasks.map((task) => <div className="admin-row admin-row-action" key={String(task.task_id)}><div><strong>{String(task.goal ?? task.task_id)}</strong><span>模式：{String(task.execution_mode ?? 'unknown')} · 状态：{String(task.status ?? 'unknown')}</span></div><b>{String(task.created_at ?? '')}</b><button title="查看任务详情" onClick={() => void showDetail(task)}><Eye size={15} /></button></div>) : <EmptyAdmin text="暂无 Agent 任务" />}{detailError && <div className="admin-error">{detailError}</div>}</section>{selected && <section className="admin-panel admin-detail-panel"><div className="admin-panel-title"><h2>任务详情</h2><button className="admin-close" onClick={() => setSelected(null)}>关闭</button></div><div className="detail-summary"><b>{String(selected.task?.task_id ?? '')}</b><span>{String(selected.task?.status ?? '')} · {String(selected.task?.execution_mode ?? '')}</span></div><pre>{JSON.stringify(selected, null, 2)}</pre></section>}</section>;
}
function AgentActivityTab({ activities }: { activities: Array<Record<string, unknown>> }) {
  return <section className="admin-content"><section className="admin-panel"><div className="admin-panel-title"><h2>导购 Agent 运行记录</h2><span>{activities.length} 条 · 持久化记录</span></div>{activities.length ? activities.map((item) => {
    const sources = Array.isArray(item.sources) ? item.sources.map((source) => {
      const detail = source as Record<string, unknown>;
      return `${String(detail.source_type ?? detail.provider ?? 'source')}: ${String(detail.status ?? 'unknown')}`;
    }).join(' · ') : '';
    return <div className="admin-row" key={String(item.activity_id)}><div><strong>{String(item.query_preview || '无文本请求')}</strong><span>{String(item.agent)} · {String(item.mode)} · {String(item.status)} · {String(item.answer_source || '无模型回答')} · {String(item.model || '证据汇总')}</span><span>用户 {String(item.user_id)} · {String(item.latency_ms ?? 0)} ms · Trace {String(item.trace_id || '无')}</span>{sources && <span>来源：{sources}</span>}{Boolean(item.error) && <span>错误：{String(item.error)}</span>}</div><b>{String(item.created_at ?? '')}</b></div>;
  }) : <EmptyAdmin text="暂无导购 Agent 运行记录" />}</section></section>;
}

function TraceTab({ traces, usage }: { traces: Array<Record<string, unknown>>; usage: Record<string, unknown> }) { return <section className="admin-content"><section className="admin-panel"><div className="admin-panel-title"><h2>LLM 调用 Trace</h2><span>用量：{String(usage.total_tokens ?? 0)} tokens</span></div>{traces.length ? traces.map((trace, index) => <div className="admin-row" key={String(trace.trace_id ?? index)}><div><strong>{String(trace.agent ?? 'unknown agent')}</strong><span>{String(trace.model ?? 'fallback')} · 输入 {String(trace.input_tokens ?? 0)} · 输出 {String(trace.output_tokens ?? 0)}</span></div><b>{String(trace.latency_ms ?? 0)} ms</b></div>) : <EmptyAdmin text="暂无模型调用记录" />}</section></section>; }
function SourceTab({ providers, mcp }: { providers: Array<Record<string, unknown>>; mcp: Record<string, unknown> }) {
  const providerStates = new Map(providers.map((item) => [String(item.name).toLowerCase(), item]));
  const configured = new Set(providers.filter((item) => item.status === 'ready' || !item.status).map((item) => String(item.name).toLowerCase()));
  const platforms = [['jd', '京东'], ['taobao', '淘宝 / 天猫'], ['pdd', '拼多多']] as const;
  const [checks, setChecks] = useState<Record<string, Record<string, unknown>>>({});
  const [checking, setChecking] = useState('');
  async function checkProvider(code: string) {
    setChecking(code);
    try {
      const result = await adminRequest<Record<string, unknown>>(`/api/v1/admin/providers/${encodeURIComponent(code)}/health`, { method: 'POST' });
      setChecks((items) => ({ ...items, [code]: result }));
    } catch (error) {
      setChecks((items) => ({ ...items, [code]: { status: 'unhealthy', error: error instanceof Error ? error.message : '来源测试失败' } }));
    } finally {
      setChecking('');
    }
  }
  return <section className="admin-content"><div className="admin-grid"><section className="admin-panel"><div className="admin-panel-title"><h2>商品数据来源</h2><span>授权后在用户端展示真实商品</span></div>{platforms.map(([code, label]) => { const check = checks[code]; const state = providerStates.get(code); const missing = Array.isArray(state?.missing) ? state.missing.join('、') : ''; return <div className="admin-row" key={code}><div><strong>{label}</strong><span>{configured.has(code) ? '官方或联盟适配器已就绪' : missing ? `尚缺：${missing}` : '已保留搜索结果、价格、优惠和跳转链接展示位'}</span>{check && <span className={check.status === 'healthy' ? 'source-check-ok' : 'source-check-error'}>{check.status === 'healthy' ? `调用正常 · ${String(check.latency_ms ?? 0)} ms · 样本 ${String(check.sample_count ?? 0)}` : `调用失败 · ${String(check.error ?? '请检查权限与密钥')}`}</span>}</div><div className="source-row-actions"><b className={configured.has(code) ? 'status-ok' : ''}>{configured.has(code) ? '已就绪' : state ? '待补齐' : '待授权'}</b>{configured.has(code) && <button title={`测试${label}接口`} onClick={() => void checkProvider(code)} disabled={checking === code}><RefreshCw size={14} className={checking === code ? 'spin' : ''} /></button>}</div></div>; })}</section><section className="admin-panel"><div className="admin-panel-title"><h2>接入状态</h2><span>不会用假商品填充空结果</span></div><div className="dependency-list"><div><ShoppingBag size={17} /><span>已就绪来源</span><b>{configured.size}</b></div><div><Server size={17} /><span>内部工具服务</span><b className="status-ok">{String(mcp.status ?? 'ready')}</b></div></div><a className="admin-doc-link" href="/docs" target="_blank" rel="noreferrer"><ExternalLink size={14} />查看接口文档</a></section></div></section>;
}
function EmptyAdmin({ text }: { text: string }) { return <div className="admin-empty">{text}</div>; }
