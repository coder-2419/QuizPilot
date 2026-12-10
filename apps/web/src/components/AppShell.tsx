import * as React from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  FileUp,
  Gamepad2,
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
  { to: '/banks', label: 'Question Banks', icon: BookOpen },
  { to: '/import', label: 'Universal Import', icon: FileUp },
  { to: '/ai', label: 'AI Studio', icon: Sparkles },
  { to: '/quizzes', label: 'Quizzes', icon: ClipboardList },
  { to: '/live', label: 'Live Arena', icon: Radio },
  { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/join', label: 'Join Code', icon: Ticket },
  { to: '/settings', label: 'Settings', icon: Settings },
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

  const sidebarContent = (
    <div className="flex h-full flex-col bg-gradient-to-b from-[#1a0b3b] via-[#220e4d] to-[#13072b] text-violet-100 border-r border-violet-900/60">
      <div className="flex h-16 items-center justify-between px-4 border-b border-violet-800/50">
        <Link to="/" className="flex items-center gap-2.5 group">
          <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-[0_3px_0_0_#4c1d95] group-hover:scale-105 transition-transform">
            <img
              src={`${import.meta.env.BASE_URL}favicon.svg`}
              alt=""
              className="h-6 w-6 rounded"
            />
          </div>
          <div className="leading-tight">
            <span className="font-display block text-base font-extrabold tracking-tight text-white">
              QuizPilot
            </span>
            <span className="block text-[11px] font-medium text-violet-300">
              Game &amp; Exam Studio
            </span>
          </div>
        </Link>
        <button
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden rounded-lg p-1.5 text-violet-300 hover:bg-violet-800/60 hover:text-white cursor-pointer"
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
                  'flex items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all duration-150',
                  isActive
                    ? 'bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-[0_3px_0_0_#3b0764]'
                    : 'text-violet-200/85 hover:bg-violet-800/45 hover:text-white'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-violet-800/50 p-3.5 space-y-2.5 bg-black/15">
        {demoMode ? (
          <div className="rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[11px] text-amber-200">
            <span className="font-bold text-amber-300 block">GitHub Pages Demo Mode</span>
            Local browser storage &amp; live bot arena active.
          </div>
        ) : null}

        {loading ? (
          <div className="h-12 rounded-xl bg-violet-900/60 animate-pulse" />
        ) : actor ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {actor.name}
                </p>
                <p className="truncate text-xs text-violet-300">
                  {actor.isGuest ? 'Guest Player' : actor.email}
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
              className="w-full justify-start text-violet-200 hover:bg-violet-800/60 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        ) : (
          <Link to="/login" className="block">
            <Button variant="gold" size="sm" className="w-full">
              <LogIn className="h-4 w-4" />
              Sign in / Join
            </Button>
          </Link>
        )}
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#f5f3ff] text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 lg:sticky lg:top-0 lg:h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-indigo-950/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-68 max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </div>
        </div>
      ) : null}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 border-b border-violet-200/80 bg-white/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation menu"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-xl border-2 border-violet-200 p-2 text-violet-900 hover:bg-violet-50 cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="hidden sm:flex items-center gap-2">
              <Gamepad2 className="h-4 w-4 text-violet-600" aria-hidden="true" />
              <span className="text-sm font-semibold text-slate-700">
                QuizPilot Studio
              </span>
              {demoMode ? (
                <Badge variant="warning">Static Demo Mode</Badge>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setComfortFont((v) => !v)}
              title="Toggle Comfort Reading (Lexend) font"
              aria-pressed={comfortFont}
              className={cn(
                'hidden sm:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer',
                comfortFont
                  ? 'border-violet-400 bg-violet-100 text-violet-900'
                  : 'border-violet-200 bg-white text-slate-600 hover:bg-violet-50'
              )}
            >
              <Type className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Readable</span>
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
                  Sign in
                </Button>
              </Link>
            ) : actor ? (
              <Link to="/settings">
                <Badge variant="indigo" className="py-1.5 px-3 text-xs">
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
