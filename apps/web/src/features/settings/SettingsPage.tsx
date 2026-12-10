import * as React from 'react';
import { Link } from 'react-router-dom';
import { Globe, LogOut, RotateCcw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthContext.js';
import {
  getConfiguredApiBase,
  isStaticDemoMode,
  resetDemoState,
  setRuntimeApiBase,
} from '../../lib/localDemoEngine.js';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '../../components/ui/index.js';

export function SettingsPage(): React.ReactElement {
  const { actor, user, providers, logout, refreshAuth } = useAuth();
  const [apiBaseInput, setApiBaseInput] = React.useState(() => getConfiguredApiBase());
  const [statusMsg, setStatusMsg] = React.useState<string | null>(null);
  const demoMode = isStaticDemoMode();

  async function handleSaveApiBase(e: React.FormEvent) {
    e.preventDefault();
    setRuntimeApiBase(apiBaseInput.trim() || null);
    await refreshAuth();
    setStatusMsg(
      apiBaseInput.trim()
        ? `Connected to Worker API: ${apiBaseInput.trim()}`
        : 'Cleared custom Worker API URL.'
    );
  }

  async function handleResetDemo() {
    resetDemoState();
    await refreshAuth();
    setStatusMsg('Demo banks, quizzes, and sample attempts were reset to defaults.');
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
          Account &amp; Workspace Settings
        </h1>
        <p className="text-sm text-slate-600">
          Manage your active session, sign-in methods, and GitHub Pages / Worker API backend mode.
        </p>
      </div>

      {statusMsg ? <Alert variant="success">{statusMsg}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>Session Profile</CardTitle>
          <CardDescription>
            Authentication uses HMAC-SHA256 HttpOnly cookies on Cloudflare Workers, or local browser state in GitHub Pages demo mode.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {actor ? (
            <div className="space-y-4">
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
                <div>
                  <dt className="text-xs font-medium text-slate-500">
                    Display Name
                  </dt>
                  <dd className="mt-0.5 font-semibold text-slate-900">
                    {actor.name}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Role</dt>
                  <dd className="mt-0.5">
                    <Badge variant={actor.isGuest ? 'warning' : 'indigo'}>
                      {actor.isGuest ? 'Guest Participant' : actor.role}
                    </Badge>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">Email</dt>
                  <dd className="mt-0.5 text-slate-700">
                    {user?.email ?? 'Scoped guest session'}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs font-medium text-slate-500">
                    Account ID
                  </dt>
                  <dd className="mt-0.5 font-mono text-xs text-slate-600">
                    {actor.userId ?? actor.guestId}
                  </dd>
                </div>
              </dl>

              <div className="pt-2">
                <Button variant="outline" onClick={() => void logout()}>
                  <LogOut className="h-4 w-4" />
                  Sign Out of Session
                </Button>
              </div>
            </div>
          ) : (
            <Alert variant="info" title="Not signed in">
              You do not currently have an active session.{' '}
              <Link to="/login" className="font-medium underline">
                Sign in or join with a quiz code
              </Link>
              .
            </Alert>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-violet-600" />
              GitHub Pages &amp; Backend Mode
            </CardTitle>
            <Badge variant={demoMode ? 'warning' : 'success'}>
              {demoMode ? 'Static Demo Mode' : 'Cloud / Local Worker API'}
            </Badge>
          </div>
          <CardDescription>
            When hosted on GitHub Pages without a Cloudflare Worker URL, QuizPilot runs an offline browser demo engine. Optionally point it to a deployed Cloudflare Worker API below.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleSaveApiBase} className="space-y-3">
            <div>
              <Label htmlFor="settings-api-base">Optional Cloudflare Worker API URL</Label>
              <Input
                id="settings-api-base"
                type="url"
                placeholder="https://quizpilot-api.your-subdomain.workers.dev"
                value={apiBaseInput}
                onChange={(e) => setApiBaseInput(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm">
                Save API Endpoint
              </Button>
              {demoMode ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleResetDemo()}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Reset Demo Data
                </Button>
              ) : null}
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-violet-600" />
            Configured Sign-In Providers
          </CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-2 text-sm">
            <li className="flex items-center justify-between py-1">
              <span className="text-slate-700">Passwordless Magic Link</span>
              <Badge variant={providers.magicLink ? 'success' : 'default'}>
                {providers.magicLink ? 'Enabled' : 'Disabled'}
              </Badge>
            </li>
            <li className="flex items-center justify-between py-1 border-t border-violet-100">
              <span className="text-slate-700">GitHub OAuth</span>
              <Badge variant={providers.github ? 'success' : 'default'}>
                {providers.github ? 'Configured' : 'Not Configured'}
              </Badge>
            </li>
            <li className="flex items-center justify-between py-1 border-t border-violet-100">
              <span className="text-slate-700">Google OAuth</span>
              <Badge variant={providers.google ? 'success' : 'default'}>
                {providers.google ? 'Configured' : 'Not Configured'}
              </Badge>
            </li>
            <li className="flex items-center justify-between py-1 border-t border-violet-100">
              <span className="text-slate-700">Local Development / Demo Login</span>
              <Badge variant={providers.localDev ? 'indigo' : 'default'}>
                {providers.localDev ? 'Active' : 'Disabled'}
              </Badge>
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

export default SettingsPage;
