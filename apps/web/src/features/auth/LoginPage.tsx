import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  KeyRound,
  Mail,
  ShieldCheck,
  Terminal,
  Ticket,
} from 'lucide-react';
import type { UserRole } from '@quizpilot/shared';
import { ApiError, authApi } from '../../lib/api.js';
import { getConfiguredApiBase } from '../../lib/localDemoEngine.js';
import { useAuth } from './AuthContext.js';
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '../../components/ui/index.js';

export function LoginPage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'guest' ? 'guest' : 'account';
  const [activeTab, setActiveTab] = React.useState<string>(initialTab);

  const { actor, providers, refreshAuth } = useAuth();

  // Magic link state
  const [email, setEmail] = React.useState('');
  const [magicBusy, setMagicBusy] = React.useState(false);
  const [magicError, setMagicError] = React.useState<string | null>(null);
  const [magicResult, setMagicResult] = React.useState<{
    mode: 'email' | 'local_preview';
    previewUrl?: string;
    previewToken?: string;
  } | null>(null);

  // Local dev state
  const [devEmail, setDevEmail] = React.useState('creator@quizpilot.local');
  const [devName, setDevName] = React.useState('Local Creator');
  const [devRole, setDevRole] = React.useState<UserRole>('creator');
  const [devBusy, setDevBusy] = React.useState(false);
  const [devError, setDevError] = React.useState<string | null>(null);

  // Guest join state
  const [joinCode, setJoinCode] = React.useState(
    (searchParams.get('code') ?? '').toUpperCase()
  );
  const [displayName, setDisplayName] = React.useState('');
  const [passcode, setPasscode] = React.useState('');
  const [identifier, setIdentifier] = React.useState('');
  const [guestBusy, setGuestBusy] = React.useState(false);
  const [guestError, setGuestError] = React.useState<string | null>(null);

  async function handleMagicLinkSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMagicError(null);
    setMagicResult(null);
    setMagicBusy(true);
    try {
      const res = await authApi.requestMagicLink({ email, redirectTo: '/' });
      setMagicResult({
        mode: res.mode,
        previewUrl: res.previewUrl,
        previewToken: res.previewToken,
      });
    } catch (err) {
      setMagicError(
        err instanceof ApiError
          ? err.message
          : 'Could not send magic link. Verify your email address and try again.'
      );
    } finally {
      setMagicBusy(false);
    }
  }

  async function handleVerifyPreviewToken(token: string) {
    setMagicBusy(true);
    setMagicError(null);
    try {
      await authApi.verifyMagicLink(token);
      await refreshAuth();
      navigate('/');
    } catch (err) {
      setMagicError(
        err instanceof ApiError ? err.message : 'Verification link failed.'
      );
    } finally {
      setMagicBusy(false);
    }
  }

  async function handleLocalDevSubmit(e: React.FormEvent) {
    e.preventDefault();
    setDevError(null);
    setDevBusy(true);
    try {
      await authApi.localDevLogin({
        email: devEmail,
        name: devName,
        role: devRole,
      });
      await refreshAuth();
      navigate('/');
    } catch (err) {
      setDevError(
        err instanceof ApiError ? err.message : 'Local dev sign-in failed.'
      );
    } finally {
      setDevBusy(false);
    }
  }

  async function handleGuestJoin(e: React.FormEvent) {
    e.preventDefault();
    setGuestError(null);
    setGuestBusy(true);
    try {
      const res = await authApi.guestJoin({
        joinCode: joinCode.trim().toUpperCase(),
        displayName: displayName.trim(),
        passcode: passcode.trim() || undefined,
        identifier: identifier.trim() || undefined,
      });
      await refreshAuth();
      if (res.quiz.mode === 'live') {
        navigate(`/live?code=${encodeURIComponent(res.quiz.joinCode)}`);
      } else {
        navigate(`/attempt/${encodeURIComponent(res.quiz.id)}`);
      }
    } catch (err) {
      setGuestError(
        err instanceof ApiError
          ? err.message
          : 'Unable to join with that code. Check the code and try again.'
      );
    } finally {
      setGuestBusy(false);
    }
  }

  return (
    <div className="min-h-screen game-arena-bg flex flex-col justify-center py-10 px-4">
      <div className="mx-auto w-full max-w-lg space-y-6 animate-pop-in">
        <div className="flex items-center justify-between">
          <Link to="/" className="inline-flex items-center gap-3 group">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-fuchsia-500 shadow-[0_4px_0_0_#4c1d95] group-hover:scale-105 transition-transform">
              <img
                src={`${import.meta.env.BASE_URL}favicon.svg`}
                alt=""
                className="h-7 w-7 rounded"
              />
            </div>
            <div>
              <span className="font-display text-xl font-extrabold tracking-tight text-white block">
                QuizPilot
              </span>
              <span className="block text-xs text-violet-200">
                Game Show &amp; Assessment Studio
              </span>
            </div>
          </Link>
          {actor ? (
            <Badge variant="indigo">
              Signed in as {actor.name}
            </Badge>
          ) : null}
        </div>

        <Card className="border-2 border-white/15 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.65)]">
          <CardHeader>
            <CardTitle className="text-xl">Sign in or join a quiz</CardTitle>
            <CardDescription>
              Creators and students can sign in below, or guests can enter a quiz
              join code directly without creating an account.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="w-full grid grid-cols-2">
                <TabsTrigger value="account">Account Sign-In</TabsTrigger>
                <TabsTrigger value="guest">Join with Code</TabsTrigger>
              </TabsList>

              <TabsContent value="account" className="space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <Button
                    variant="outline"
                    disabled={!providers.github}
                    onClick={() => {
                      window.location.href = `${getConfiguredApiBase()}/api/auth/github`;
                    }}
                    className="w-full justify-center"
                    title={
                      providers.github
                        ? 'Continue with GitHub'
                        : 'Configure GITHUB_CLIENT_ID to enable GitHub OAuth'
                    }
                  >
                    <ShieldCheck className="h-4 w-4 text-slate-700" />
                    Continue with GitHub
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!providers.google}
                    onClick={() => {
                      window.location.href = `${getConfiguredApiBase()}/api/auth/google`;
                    }}
                    className="w-full justify-center"
                    title={
                      providers.google
                        ? 'Continue with Google'
                        : 'Configure GOOGLE_CLIENT_ID to enable Google OAuth'
                    }
                  >
                    <KeyRound className="h-4 w-4 text-slate-700" />
                    Continue with Google
                  </Button>
                </div>

                {!providers.github && !providers.google ? (
                  <p className="text-xs text-slate-500">
                    OAuth providers are currently disabled until{' '}
                    <code className="font-mono text-slate-700">
                      GITHUB_CLIENT_ID
                    </code>{' '}
                    or{' '}
                    <code className="font-mono text-slate-700">
                      GOOGLE_CLIENT_ID
                    </code>{' '}
                    is configured.
                  </p>
                ) : null}

                <div className="border-t border-slate-200 pt-4">
                  <form onSubmit={handleMagicLinkSubmit} className="space-y-3">
                    <div>
                      <Label htmlFor="magic-email">
                        Passwordless Magic Link
                      </Label>
                      <div className="flex gap-2">
                        <Input
                          id="magic-email"
                          type="email"
                          required
                          placeholder="educator@university.edu"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                        />
                        <Button type="submit" isLoading={magicBusy}>
                          <Mail className="h-4 w-4" />
                          Send Link
                        </Button>
                      </div>
                    </div>

                    {magicError ? (
                      <Alert variant="error" title="Magic link error">
                        {magicError}
                      </Alert>
                    ) : null}

                    {magicResult ? (
                      <Alert
                        variant="success"
                        title={
                          magicResult.mode === 'local_preview'
                            ? 'Local preview link generated'
                            : 'Check your inbox'
                        }
                      >
                        {magicResult.mode === 'local_preview' &&
                        magicResult.previewToken ? (
                          <div className="space-y-2 mt-1">
                            <p>
                              Email sending is in local preview mode. Click below
                              to complete sign-in immediately:
                            </p>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() =>
                                handleVerifyPreviewToken(
                                  magicResult.previewToken!
                                )
                              }
                            >
                              Verify &amp; Sign In
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <span>
                            We sent a one-time sign-in link to{' '}
                            <strong>{email}</strong>.
                          </span>
                        )}
                      </Alert>
                    ) : null}
                  </form>
                </div>

                {providers.localDev ? (
                  <div className="border-t border-slate-200 pt-4">
                    <form
                      onSubmit={handleLocalDevSubmit}
                      className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-semibold text-indigo-950">
                          <Terminal className="h-4 w-4 text-indigo-600" />
                          Local Development Login
                        </div>
                        <Badge variant="indigo">ENVIRONMENT=local</Badge>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="dev-email">Email</Label>
                          <Input
                            id="dev-email"
                            type="email"
                            required
                            value={devEmail}
                            onChange={(e) => setDevEmail(e.target.value)}
                          />
                        </div>
                        <div>
                          <Label htmlFor="dev-name">Display Name</Label>
                          <Input
                            id="dev-name"
                            type="text"
                            required
                            value={devName}
                            onChange={(e) => setDevName(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-end justify-between gap-3">
                        <div className="flex-1 min-w-[140px]">
                          <Label htmlFor="dev-role">Role</Label>
                          <select
                            id="dev-role"
                            value={devRole}
                            onChange={(e) =>
                              setDevRole(e.target.value as UserRole)
                            }
                            className="w-full h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900"
                          >
                            <option value="creator">Creator</option>
                            <option value="participant">Participant</option>
                            <option value="admin">Admin</option>
                          </select>
                        </div>
                        <Button
                          type="submit"
                          variant="secondary"
                          isLoading={devBusy}
                        >
                          Quick Sign In
                          <ArrowRight className="h-4 w-4" />
                        </Button>
                      </div>

                      {devError ? (
                        <Alert variant="error">{devError}</Alert>
                      ) : null}
                    </form>
                  </div>
                ) : null}
              </TabsContent>

              <TabsContent value="guest">
                <form onSubmit={handleGuestJoin} className="space-y-4">
                  <div>
                    <Label htmlFor="guest-code">Quiz Join Code</Label>
                    <Input
                      id="guest-code"
                      required
                      maxLength={12}
                      placeholder="e.g. PHY204"
                      value={joinCode}
                      onChange={(e) =>
                        setJoinCode(e.target.value.toUpperCase())
                      }
                      className="font-mono uppercase tracking-wider"
                    />
                  </div>

                  <div>
                    <Label htmlFor="guest-name">Your Display Name</Label>
                    <Input
                      id="guest-name"
                      required
                      maxLength={48}
                      placeholder="e.g. Ada Lovelace"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <Label htmlFor="guest-passcode">
                        Passcode (if required)
                      </Label>
                      <Input
                        id="guest-passcode"
                        type="password"
                        placeholder="Optional"
                        value={passcode}
                        onChange={(e) => setPasscode(e.target.value)}
                      />
                    </div>
                    <div>
                      <Label htmlFor="guest-identifier">
                        Roster ID (if required)
                      </Label>
                      <Input
                        id="guest-identifier"
                        placeholder="Student ID or email"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                      />
                    </div>
                  </div>

                  {guestError ? (
                    <Alert variant="error" title="Could not join quiz">
                      {guestError}
                    </Alert>
                  ) : null}

                  <Button
                    type="submit"
                    size="lg"
                    isLoading={guestBusy}
                    className="w-full"
                  >
                    <Ticket className="h-4 w-4" />
                    Join Quiz as Guest
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-slate-500">
          Return to{' '}
          <Link to="/" className="text-indigo-700 hover:underline font-medium">
            QuizPilot Workspace
          </Link>
        </p>
      </div>
    </div>
  );
}
