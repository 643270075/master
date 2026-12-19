import { useLayoutEffect, useRef } from 'react';
import {
  Outlet,
  Link,
  NavLink,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router-dom';
import {
  LayoutDashboard,
  BookOpenText,
  Plus,
  NotebookPen,
  ChartNoAxesCombined,
  Calculator,
  RefreshCw,
  Settings,
  ChevronLeft,
} from 'lucide-react';
import { useSync, isSyncing } from '@/lib/SyncProvider';
import { Source } from './JournalUI';

const tabs = [
  { path: '/', label: '看板', Icon: LayoutDashboard },
  { path: '/trades', label: '交易', Icon: BookOpenText },
  { path: '/trades/new', label: '记一笔', Icon: Plus },
  { path: '/review', label: '复盘', Icon: NotebookPen },
  { path: '/analysis', label: '分析', Icon: ChartNoAxesCombined },
];
const titles = {
  '/': '交易复盘',
  '/trades': '交易记录',
  '/trades/new': '记一笔',
  '/review': '复盘日记',
  '/analysis': '表现分析',
  '/position-sizing': '仓位计算',
  '/settings': '设置',
  '/sync': '同步交易',
};
const positions = new Map<string, number>();
export default function Layout() {
  const { status } = useSync();
  const syncing = Object.values(status).some(isSyncing);
  const syncIssue = Object.values(status).some(
    (s) => s.phase === 'error' || s.phase === 'partial',
  );
  const { pathname: path, key, search } = useLocation();
  const action = useNavigationType();
  const nav = useNavigate();
  const main = tabs.some((t) => t.path === path && t.Icon !== Plus);
  const title =
    titles[path] ||
    (path.endsWith('/edit')
      ? search.includes('review=1')
        ? '写复盘'
        : search.includes('close=1')
          ? '记录平仓'
          : '编辑交易'
      : '交易详情');
  const lastPath = useRef(path);
  useLayoutEffect(() => {
    document.title = title;
    if (action !== 'REPLACE' || lastPath.current !== path)
      window.scrollTo(0, action === 'POP' ? positions.get(key) || 0 : 0);
    lastPath.current = path;
    return () => {
      positions.set(key, window.scrollY);
      if (positions.size > 80) positions.delete(positions.keys().next().value);
    };
  }, [path, key]);
  const back = () => {
    if (history.state?.idx > 0) nav(-1);
    else nav(path.startsWith('/trades/') ? '/trades' : '/', { replace: true });
  };
  return (
    <div className={'journal ' + (main ? 'hasTabs' : 'subpage')}>
      <header className="appbar">
        <div className="barInner">
          {!main ? (
            <button className="iconBtn" aria-label="返回" onClick={back}>
              <ChevronLeft />
            </button>
          ) : path === '/' ? (
            <svg className="mark" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="6" fill="currentColor" />
              <path d="M7 22V15m9 10V10m9 7V6" stroke="white" strokeWidth="2" />
              <path d="M7 20v-4m9 5v-8m9 2V9" stroke="white" strokeWidth="5" />
            </svg>
          ) : null}
          <h1>{title}</h1>
          {main && <Source />}
          <div className="tools">
            {(main || path === '/trades/new') && (
              <Link
                className="iconBtn"
                aria-label="仓位计算"
                to="/position-sizing"
              >
                <Calculator />
              </Link>
            )}
            {main && (
              <Link
                className="iconBtn"
                aria-label={
                  syncing
                    ? '同步交易中，查看进度'
                    : syncIssue
                      ? '同步交易有异常，查看详情'
                      : '同步交易'
                }
                to="/sync"
              >
                <RefreshCw
                  className={syncing ? 'animate-spin text-primary' : ''}
                />
                {syncIssue && (
                  <span className="syncIssue" aria-hidden="true">
                    !
                  </span>
                )}
              </Link>
            )}
            {(main || path === '/sync') && (
              <Link className="iconBtn" aria-label="设置" to="/settings">
                <Settings />
              </Link>
            )}
          </div>
        </div>
      </header>
      <main key={path}>
        <Outlet />
      </main>
      {main && (
        <nav aria-label="主导航" className="dock">
          <div>
            {tabs.map(({ path, label, Icon }) => (
              <NavLink
                key={path}
                to={path}
                end
                className={Icon === Plus ? 'newTrade' : ''}
              >
                <Icon />
                {label}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </div>
  );
}
