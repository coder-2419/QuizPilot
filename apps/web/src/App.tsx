import * as React from 'react';
import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell.js';
import { Skeleton } from './components/ui/index.js';
import { AuthProvider } from './features/auth/AuthContext.js';
import { LoginPage } from './features/auth/LoginPage.js';
import { VerifyMagicLinkPage } from './features/auth/VerifyMagicLinkPage.js';

const DashboardPage = React.lazy(
  () => import('./features/dashboard/DashboardPage.js')
);
const BanksPage = React.lazy(() => import('./features/banks/BanksPage.js'));
const ImporterPage = React.lazy(
  () => import('./features/importer/ImporterPage.js')
);
const AiStudioPage = React.lazy(
  () => import('./features/ai-studio/AiStudioPage.js')
);
const QuizzesPage = React.lazy(
  () => import('./features/quiz-builder/QuizzesPage.js')
);
const AttemptPage = React.lazy(
  () => import('./features/attempt/AttemptPage.js')
);
const LivePage = React.lazy(() => import('./features/live/LivePage.js'));
const AnalyticsPage = React.lazy(
  () => import('./features/analytics/AnalyticsPage.js')
);
const AdminPage = React.lazy(() => import('./features/admin/AdminPage.js'));
const SettingsPage = React.lazy(
  () => import('./features/settings/SettingsPage.js')
);
const JoinPage = React.lazy(() => import('./features/join/JoinPage.js'));

function PageFallback(): React.ReactElement {
  return (
    <div className="space-y-4">
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-44 w-full rounded-xl" />
    </div>
  );
}

function LazyRoute({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  return <React.Suspense fallback={<PageFallback />}>{children}</React.Suspense>;
}

function useHashRouting(): boolean {
  if (import.meta.env.VITE_ROUTER_MODE === 'hash') return true;
  if (typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io')) {
    return true;
  }
  return false;
}

export function App(): React.ReactElement {
  const routesTree = (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/verify" element={<VerifyMagicLinkPage />} />

      <Route element={<AppShell />}>
        <Route
          path="/"
          element={
            <LazyRoute>
              <DashboardPage />
            </LazyRoute>
          }
        />
        <Route
          path="/banks"
          element={
            <LazyRoute>
              <BanksPage />
            </LazyRoute>
          }
        />
        <Route
          path="/import"
          element={
            <LazyRoute>
              <ImporterPage />
            </LazyRoute>
          }
        />
        <Route
          path="/ai"
          element={
            <LazyRoute>
              <AiStudioPage />
            </LazyRoute>
          }
        />
        <Route
          path="/quizzes"
          element={
            <LazyRoute>
              <QuizzesPage />
            </LazyRoute>
          }
        />
        <Route
          path="/attempt/:quizId"
          element={
            <LazyRoute>
              <AttemptPage />
            </LazyRoute>
          }
        />
        <Route
          path="/live"
          element={
            <LazyRoute>
              <LivePage />
            </LazyRoute>
          }
        />
        <Route
          path="/analytics"
          element={
            <LazyRoute>
              <AnalyticsPage />
            </LazyRoute>
          }
        />
        <Route
          path="/join"
          element={
            <LazyRoute>
              <JoinPage />
            </LazyRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <LazyRoute>
              <SettingsPage />
            </LazyRoute>
          }
        />
        <Route
          path="/admin"
          element={
            <LazyRoute>
              <AdminPage />
            </LazyRoute>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );

  return (
    <AuthProvider>
      {useHashRouting() ? (
        <HashRouter>{routesTree}</HashRouter>
      ) : (
        <BrowserRouter basename={import.meta.env.BASE_URL}>{routesTree}</BrowserRouter>
      )}
    </AuthProvider>
  );
}

export default App;
