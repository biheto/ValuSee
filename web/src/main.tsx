import React from 'react';
import ReactDOM from 'react-dom/client';
const App = React.lazy(() => import('./App').then(module => ({ default: module.App })));
const AdminConsole = React.lazy(() => import('./AdminConsole').then(module => ({ default: module.AdminConsole })));
const AuthPage = React.lazy(() => import('./AuthPage').then(module => ({ default: module.AuthPage })));
import './styles.css';
import './storefront.css';
import './shoppingWorkspaces.css';
import './shoppingLibrary.css';
import './shoppingAccount.css';

class AppErrorBoundary extends React.Component<React.PropsWithChildren, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error, info: React.ErrorInfo) { console.error('ValuSee render failure', error, info.componentStack); }
  render() { return this.state.failed ? <main className="fatal-error" role="alert"><strong>页面暂时无法显示</strong><p>你的数据没有丢失，请刷新页面后重试。</p><button onClick={() => window.location.reload()}>重新加载</button></main> : this.props.children; }
}

const path = window.location.pathname.replace(/\/+$/, '') || '/';
const accountRoute = path === '/login' || path === '/register' ||
  (path === '/' && new URLSearchParams(window.location.search).has('reset_token'));

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppErrorBoundary><React.Suspense fallback={<main role="status">正在打开 ValuSee…</main>}>
      {path.startsWith('/admin') ? <AdminConsole /> : accountRoute ? <AuthPage /> : <App />}
    </React.Suspense></AppErrorBoundary>
  </React.StrictMode>,
);

const productionHost = !['localhost', '127.0.0.1'].includes(window.location.hostname);
if ('serviceWorker' in navigator && productionHost) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').then((registration) => {
      registration.addEventListener('updatefound', () => {
        const nextWorker = registration.installing;
        if (!nextWorker) return;
        nextWorker.addEventListener('statechange', () => {
          if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
            window.dispatchEvent(new CustomEvent('valuesee:sw-updated'));
          }
        });
      });
    });
  });
}
