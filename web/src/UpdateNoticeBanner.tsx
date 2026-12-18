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
  version: '2026.12.18-r2',
  app_version: '0.2.1',
  released_at: '2026-12-18',
  title: 'ValuSee 见值已更新：导购与分享体验升级',
  summary: 'AI 导购来源展示更清晰，公开指南与对比分享更易查看和转发。',
  highlights: [
    '小值导购回答补充了更清晰的来源核验信息，下单前对照原平台核查更方便。',
    '公开选购指南与对比分享页的内容摘要和商品信息展示更完整，发给家人朋友一目了然。',
    '优化了公开指南在各类搜索工具中的查找体验，常见选购问题更容易直达对应页面。',
    '新增版本更新提示，后续上线新功能时会第一时间提醒并支持一键刷新。',
  ],
  links: [],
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
            <span>发布日期：{release.released_at}</span>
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
