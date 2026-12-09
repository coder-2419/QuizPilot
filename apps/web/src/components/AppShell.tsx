import * as React from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  FileUp,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Radio,
  Settings,
  ShieldAlert,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react';
import { cn } from '../lib/cn.js';
import { useAuth } from '../features/auth/AuthContext.js';
import { Badge, Button } from './ui/index.js';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  adminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/banks', label: 'Question Banks', icon: BookOpen },
  { to: '/import', label: 'Universal Import', icon: FileUp },
  { to: '/ai', label: 'AI Studio', icon: Sparkles },
  { to: '/quizzes', label: 'Quizzes', icon: ClipboardList },
  { to: '/live', label: 'Live Sessions', icon: Radio },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/join', label: 'Join Code', icon: Ticket },
  { to: '/settings', label: 'Settings', icon: Settings },
  { to: '/admin', label: 'Admin', icon: ShieldAlert, adminOnly: true },
];

export function AppShell(): React.ReactElement {
  const { actor, loading, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const location = useLocation();

  React.useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const visibleNavItems = NAV_ITEMS.filter(
    (item) => !item.adminOnly || actor?.role === 'admin'
  );

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      <div className="flex h-15 items-center justify-between px-4 border-b border-slate-800">
        <Link to="/" className="flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="h-8 w-8 rounded-lg" />
          <div className="leading-tight">
            <span className="block text-sm font-semibold tracking-tight text-white">
              QuizPilot
            </span>
            <span className="block text-[11px] text-slate-400">
              Exam &amp; Live Engine
            </span>
          </div>
        </Link>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Main">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-150',
                  isActive
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-3.5">
        {loading ? (
          <div className="h-12 rounded-lg bg-slate-800/80 animate-pulse" />
        ) : actor ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-white">
                  {actor.name}
                </p>
                <p className="truncate text-xs text-slate-400">
                  {actor.isGuest ? 'Guest Participant' : actor.email}
                </p>
              </div>
              <Badge
                variant={actor.isGuest ? 'warning' : 'indigo'}
                className="shrink-0 capitalize"
              >
                {actor.isGuest ? 'Guest' : actor.role}
              </Badge>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void logout()}
              className="w-full justify-start text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        ) : (
          <Link to="/login" className="block">
            <Button variant="primary" size="sm" className="w-full">
              <LogIn className="h-4 w-4" />
              Sign in / Join
            </Button>
          </Link>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-64 max-w-[85vw] h-full shadow-xl">
            {sidebarContent}
          </div>
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-15 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg border border-slate-200 p-2 text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <span className="text-sm font-medium text-slate-600 hidden sm:inline">
              QuizPilot Workspace
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <Link to="/join">
              <Button variant="outline" size="sm">
                <Ticket className="h-3.5 w-3.5 text-indigo-600" />
                Join Code
              </Button>
            </Link>
            {!loading && !actor ? (
              <Link to="/login">
                <Button variant="primary" size="sm">
                  Sign in
                </Button>
              </Link>
            ) : actor ? (
              <Link to="/settings">
                <Badge variant="outline" className="py-1 px-3 text-xs">
                  {actor.name}
                </Badge>
              </Link>
            ) : null}
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-6xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
