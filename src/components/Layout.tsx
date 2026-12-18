import type { CSSProperties } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import {
  LayoutDashboardIcon,
  ListIcon,
  BarChart3Icon,
  CalculatorIcon,
  SettingsIcon,
  TrendingUpIcon,
  UserIcon,
} from 'lucide-react';
import { useEffect } from 'react';
import { TradeSourceProvider, useTradeSourceView, type TradeSourceView } from '@/lib/tradeSource';

const navItems = [
  { path: '/', label: '交易看板', icon: LayoutDashboardIcon },
  { path: '/trades', label: '交易记录', icon: ListIcon },
  { path: '/analysis', label: '复盘分析', icon: BarChart3Icon },
  { path: '/position-sizing', label: '仓位计算', icon: CalculatorIcon },
  { path: '/settings', label: '设置', icon: SettingsIcon },
];

const sourceViewOptions: Array<{ value: TradeSourceView; label: string; hint: string }> = [
  { value: 'bitget', label: 'Bitget', hint: '只看 Bitget 模拟盘记录' },
  { value: 'gate', label: 'Gate', hint: '只看 Gate 记录' },
  { value: 'all', label: '全部', hint: '显示全部来源（含手动记录）' },
];

const LayoutContent = () => {
  const { pathname } = useLocation();
  const { sourceView, setSourceView } = useTradeSourceView();

  return (
    <>
      <Sidebar
        collapsible="icon"
        style={
          {
            '--sidebar': 'hsl(222 47% 11%)',
            '--sidebar-foreground': 'hsl(0 0% 95%)',
            '--sidebar-primary': 'hsl(221 83% 53%)',
            '--sidebar-primary-foreground': 'hsl(0 0% 100%)',
            '--sidebar-accent': 'hsl(222 40% 18%)',
            '--sidebar-accent-foreground': 'hsl(0 0% 95%)',
            '--sidebar-border': 'hsl(222 30% 20%)',
            '--sidebar-ring': 'hsl(221 83% 53%)',
          } as CSSProperties
        }
      >
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" asChild>
                <Link to="/">
                  <div className="flex aspect-square size-8 items-center justify-center rounded-sm bg-primary text-primary-foreground">
                    <TrendingUpIcon className="size-4" />
                  </div>
                  <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                    <span className="truncate font-semibold">交易复盘</span>
                    <span className="truncate text-xs text-sidebar-foreground/70">Trade Journal</span>
                  </div>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {navItems.map((item) => (
                  <SidebarMenuItem key={item.path}>
                    <SidebarMenuButton asChild isActive={pathname === item.path}>
                      <Link to={item.path}>
                        <item.icon className="size-4" />
                        <span>{item.label}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton disabled>
                <UserIcon className="size-4" />
                <span className="truncate">本机模式</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 sm:py-8">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-2">
          <SidebarTrigger />
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-muted-foreground sm:inline">数据来源</span>
            <div
              className="flex items-center rounded-sm border border-border bg-card p-0.5 shadow-sm"
              role="group"
              aria-label="数据来源切换"
            >
              {sourceViewOptions.map((option) => {
                const active = sourceView === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    title={option.hint}
                    onClick={() => setSourceView(option.value)}
                    className={`rounded-sm px-3 py-1 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                      active
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </header>
        <Outlet />
      </main>
    </>
  );
};

const Layout = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <TradeSourceProvider>
      <SidebarProvider>
        <LayoutContent />
      </SidebarProvider>
    </TradeSourceProvider>
  );
};

export default Layout;
