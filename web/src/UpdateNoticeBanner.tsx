import { ChevronDown, ChevronUp, ExternalLink, RefreshCw, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiUrl } from './runtime';

export type ReleaseNoticeInfo = {
  version: string;
  app_version?: string;
  released_at: string;
  title: string;
  summary: string;
  highlights: string[];
  links?: Array<{ label: string; href: string }>;
  commit?: string;
};

export const CLIENT_RELEASE: ReleaseNoticeInfo = {
  version: '2026.12.18',
  app_version: '0.2.0',
  released_at: '2026-12-18',
  title: 'ValuSee 见值 2026.12.18 版本已更新：GEO 生成式引擎优化上线',
  summary: '全面升级 AI 搜索可读性与导购引文透明度，新增 llms.txt、Markdown 直读、JSON-LD 结构化图谱与管理端 GEO 监测工作台。',
  highlights: [
    'AI 搜索与智能体直读：上线分级 /robots.txt、动态 /llms.txt、/llms-full.txt、/sitemap.xml 与 Markdown 镜像（Accept: text/markdown）。',
    '结构化图谱与语义快照：首页、选购指南与公开分享页支持服务端语义内容与 Schema.org JSON-LD（Article / FAQPage / Product / Offer）。',
    'AI 导购引文可信度增强：小值导购新增引用利用率、信源域名多样性与时效标注统计，每条结论更易核验。',
    '管理端新增「GEO 优化」工作台：支持 Princeton GEO 6 维内容与网页体检、PAWC / 竞品 SOV / 信源缺口监测及 AI 爬虫遥测。',
  ],
  links: [
    { label: 'AI 索引 (llms.txt)', href: '/llms.txt' },
    { label: '站点地图 (sitemap.xml)', href: '/sitemap.xml' },
  ],
};

const DISMISS_STORAGE_KEY = 'valuesee-dismissed-release';

function readDismissedVersion(): string {
  try {
    return localStorage.getItem(DISMISS_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function UpdateNoticeBanner({ variant = 'storefront' }: { variant?: 'storefront' | 'admin' }) {
  const [release, setRelease] = useState<ReleaseNoticeInfo>(CLIENT_RELEASE);
  const [dismissedVersion, setDismissedVersion] = useState<string>(() => readDismissedVersion());
  const [expanded, setExpanded] = useState(false);
  const [reloadAvailable, setReloadAvailable] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkLatestRelease() {
      try {
        const response = await fetch(apiUrl('/api/v1/release/latest'), { cache: 'no-store' });
        if (!response.ok) return;
        const data = (await response.json()) as Partial<ReleaseNoticeInfo>;
        if (!active || !data.version || !data.title) return;
        const nextRelease: ReleaseNoticeInfo = {
          version: String(data.version),
          app_version: data.app_version ? String(data.app_version) : CLIENT_RELEASE.app_version,
          released_at: String(data.released_at || CLIENT_RELEASE.released_at),
          title: String(data.title),
          summary: String(data.summary || CLIENT_RELEASE.summary),
          highlights: Array.isArray(data.highlights) && data.highlights.length ? data.highlights.map(String) : CLIENT_RELEASE.highlights,
          links: Array.isArray(data.links) ? data.links : CLIENT_RELEASE.links,
          commit: data.commit ? String(data.commit) : '',
        };
        setRelease(nextRelease);
        if (nextRelease.version !== CLIENT_RELEASE.version) {
          setReloadAvailable(true);
        }
      } catch {
        // Keep bundled release metadata when offline or API temporarily unreachable.
      }
    }

    function onServiceWorkerUpdate() {
      setReloadAvailable(true);
    }

    void checkLatestRelease();
    window.addEventListener('valuesee:sw-updated', onServiceWorkerUpdate);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkLatestRelease();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      active = false;
      window.removeEventListener('valuesee:sw-updated', onServiceWorkerUpdate);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  if (!reloadAvailable && dismissedVersion === release.version) {
    return null;
  }

  function dismiss() {
    try {
      localStorage.setItem(DISMISS_STORAGE_KEY, release.version);
    } catch {
      // Ignore storage quota / privacy mode errors.
    }
    setDismissedVersion(release.version);
    setReloadAvailable(false);
  }

  return (
    <aside
      className={`release-notice release-notice-${variant}`}
      role="status"
      aria-live="polite"
      aria-label="版本更新通知"
    >
      <div className="release-notice-bar">
        <div className="release-notice-copy">
          <span className="release-notice-badge">
            <Sparkles size={12} />
            {reloadAvailable ? `发现新版本 v${release.version}` : `更新通知 · v${release.version}`}
          </span>
          <strong>{release.title}</strong>
          <span className="release-notice-summary">{release.summary}</span>
        </div>
        <div className="release-notice-actions">
          {reloadAvailable && (
            <button
              type="button"
              className="release-notice-refresh"
              onClick={() => window.location.reload()}
            >
              <RefreshCw size={13} />
              立即刷新
            </button>
          )}
          <button
            type="button"
            className="release-notice-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? '收起详情' : '更新详情'}
            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          <button
            type="button"
            className="release-notice-dismiss"
            aria-label="关闭更新通知"
            onClick={dismiss}
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="release-notice-details">
          <ul>
            {release.highlights.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <div className="release-notice-meta">
            <span>发布日期：{release.released_at}{release.commit ? ` · 构建 ${release.commit}` : ''}</span>
            {release.links && release.links.length > 0 && (
              <div className="release-notice-links">
                {release.links.map((link) => (
                  <a key={link.href} href={link.href} target="_blank" rel="noreferrer">
                    <ExternalLink size={12} />
                    {link.label}
                  </a>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
