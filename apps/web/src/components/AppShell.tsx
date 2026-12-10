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
  Type,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { cn } from '../lib/cn.js';
import { isStaticDemoMode } from '../lib/localDemoEngine.js';
import { gameSounds, isSoundEnabled, setSoundEnabled } from '../lib/soundFx.js';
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
  { to: '/banks', label: 'Banks', icon: BookOpen },
  { to: '/import', label: 'Import', icon: FileUp },
  { to: '/ai', label: 'AI Studio', icon: Sparkles },
  { to: '/quizzes', label: 'Quizzes', icon: ClipboardList },
  { to: '/live', label: 'Live Arena', icon: Radio },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/admin', label: 'Admin', icon: ShieldAlert, adminOnly: true },
];

const COMFORT_FONT_KEY = 'quizpilot_comfort_font';

export function AppShell(): React.ReactElement {
  const { actor, loading, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [soundOn, setSoundOn] = React.useState(() => isSoundEnabled());
  const [comfortFont, setComfortFont] = React.useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(COMFORT_FONT_KEY) === 'true';
  });
  const location = useLocation();
  const demoMode = isStaticDemoMode();

  React.useEffect(() => {
    document.documentElement.classList.toggle('comfort-reading', comfortFont);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(COMFORT_FONT_KEY, comfortFont ? 'true' : 'false');
    }
  }, [comfortFont]);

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

  function toggleSound() {
    const next = !soundOn;
    setSoundEnabled(next);
    setSoundOn(next);
    if (next) gameSounds.click();
  }

  return (
    <div className="min-h-screen flex flex-col studio-canvas-bg text-slate-900">
      {/* Modern Sticky Top Navigation Bar (Wayground / Brilliant style) */}
      <header className="sticky top-0 z-30 h-16 border-b border-violet-200/80 bg-white/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-xl border-2 border-violet-200 p-2 text-violet-900 hover:bg-violet-50 cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>

            <Link to="/" className="flex items-center gap-2.5 group shrink-0">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-fuchsia-600 shadow-[0_3px_0_0_#4c1d95] group-hover:scale-105 transition-transform">
                <img
                  src={`${import.meta.env.BASE_URL}favicon.svg`}
                  alt=""
                  className="h-5.5 w-5.5 rounded"
                />
              </div>
              <div className="leading-none">
                <span className="font-display text-lg font-extrabold tracking-tight text-slate-900">
                  QuizPilot
                </span>
                {demoMode ? (
                  <span className="ml-2 hidden sm:inline-flex items-center rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-900 align-middle">
                    Demo
                  </span>
                ) : null}
              </div>
            </Link>
          </div>

          {/* Centered Floating Pill Navigation */}
          <nav
            className="hidden lg:flex items-center gap-1 rounded-2xl bg-violet-100/75 p-1 border border-violet-200/80"
            aria-label="Main"
          >
            {visibleNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    cn(
                      'flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold transition-all whitespace-nowrap',
                      isActive
                        ? 'bg-white text-violet-900 shadow-xs'
                        : 'text-slate-600 hover:text-violet-900 hover:bg-white/50'
                    )
                  }
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>

          {/* Right Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setComfortFont((v) => !v)}
              title="Toggle Comfort Reading (Lexend) font"
              aria-pressed={comfortFont}
              className={cn(
                'hidden sm:inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                comfortFont
                  ? 'border-violet-400 bg-violet-100 text-violet-900'
                  : 'border-violet-200 bg-white text-slate-600 hover:bg-violet-50'
              )}
            >
              <Type className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">Readable</span>
            </button>

            <button
              type="button"
              onClick={toggleSound}
              title={soundOn ? 'Mute game sound effects' : 'Enable game sound effects'}
              aria-label={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
              aria-pressed={soundOn}
              className={cn(
                'inline-flex items-center justify-center h-9 w-9 rounded-xl border transition-colors cursor-pointer',
                soundOn
                  ? 'border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100'
                  : 'border-slate-200 bg-white text-slate-400 hover:bg-slate-50'
              )}
            >
              {soundOn ? (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              ) : (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <Link to="/join">
              <Button variant="gold" size="sm">
                <Ticket className="h-3.5 w-3.5" />
                Join Code
              </Button>
            </Link>

            {!loading && !actor ? (
              <Link to="/login">
                <Button variant="primary" size="sm">
                  <LogIn className="h-3.5 w-3.5" />
                  Sign in
                </Button>
              </Link>
            ) : actor ? (
              <div className="flex items-center gap-1.5">
                <Link to="/settings" title="Account & Settings">
                  <Badge variant="indigo" className="py-1.5 px-3 text-xs hover:bg-violet-200/70 transition-colors">
                    {actor.name}
                  </Badge>
                </Link>
                <button
                  type="button"
                  onClick={() => void logout()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="hidden sm:inline-flex items-center justify-center h-9 w-9 rounded-xl border border-violet-200 bg-white text-slate-500 hover:text-rose-600 hover:border-rose-200 transition-colors cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-indigo-950/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-72 max-w-[85vw] h-full bg-gradient-to-b from-[#1a0b3b] to-[#13072b] text-violet-100 shadow-2xl flex flex-col">
            <div className="flex h-16 items-center justify-between px-4 border-b border-violet-800/50">
              <span className="font-display text-lg font-extrabold text-white">
                QuizPilot
              </span>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg p-1.5 text-violet-300 hover:bg-violet-800/60 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {(
                [
                  ...visibleNavItems,
                  { to: '/join', label: 'Join Code', icon: Ticket },
                  { to: '/settings', label: 'Settings', icon: Settings },
                ] as NavItem[]
              ).map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      cn(
                        'flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all',
                        isActive
                          ? 'bg-violet-600 text-white'
                          : 'text-violet-200 hover:bg-violet-800/50'
                      )
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
            </nav>
            {actor ? (
              <div className="p-4 border-t border-violet-800/50">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => void logout()}
                  className="w-full justify-start text-violet-200 hover:bg-violet-800/60 hover:text-white"
                >
                  <LogOut className="h-4 w-4" />
                  Sign out ({actor.name})
                </Button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main Content */}
      <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8 max-w-7xl w-full mx-auto">
        <Outlet />
      </main>
    </div>
  );
}
