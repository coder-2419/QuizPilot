import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  KeyRound,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Ticket,
} from 'lucide-react';
import { ApiError, authApi } from '../../lib/api.js';
import { useAuth } from '../auth/AuthContext.js';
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
  Skeleton,
} from '../../components/ui/index.js';
import {
  liveApi,
  type LiveSessionListItem,
  type LiveStateResponse,
} from './api.js';
import { HostConsole } from './HostConsole.js';
import { ParticipantRunner } from './ParticipantRunner.js';
import { useLiveSocket } from './useLiveSocket.js';

export function LivePage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { actor, loading: authLoading, refreshAuth } = useAuth();

  const rawCode = (searchParams.get('code') ?? '').trim().toUpperCase();
  const initialCohostParam = searchParams.get('cohost') ?? '';

  // Landing state (when no ?code= is set)
  const [codeInput, setCodeInput] = React.useState('');
  const [sessions, setSessions] = React.useState<LiveSessionListItem[]>([]);
  const [sessionsLoading, setSessionsLoading] = React.useState(false);
  const [sessionsError, setSessionsError] = React.useState<string | null>(null);

  // Co-host takeover form
  const [cohostJoinCode, setCohostJoinCode] = React.useState(rawCode);
  const [cohostTokenInput, setCohostTokenInput] = React.useState(initialCohostParam);
  const [cohostBusy, setCohostBusy] = React.useState(false);
  const [cohostError, setCohostError] = React.useState<string | null>(null);
  const [claimedWsUrl, setClaimedWsUrl] = React.useState<string | null>(null);
  const [claimedAsHost, setClaimedAsHost] = React.useState(false);

  // Unauthenticated inline guest join when visiting /live?code=...
  const [guestName, setGuestName] = React.useState('');
  const [guestPasscode, setGuestPasscode] = React.useState('');
  const [guestIdentifier, setGuestIdentifier] = React.useState('');
  const [guestBusy, setGuestBusy] = React.useState(false);
  const [guestError, setGuestError] = React.useState<string | null>(null);

  // Active room state
  const [liveState, setLiveState] = React.useState<LiveStateResponse | null>(null);
  const [stateLoading, setStateLoading] = React.useState(false);
  const [stateError, setStateError] = React.useState<string | null>(null);

  // Host init setup
  const [questionDurationSec, setQuestionDurationSec] = React.useState('30');
  const [initBusy, setInitBusy] = React.useState(false);
  const [initError, setInitError] = React.useState<string | null>(null);
  const [initialCohostToken, setInitialCohostToken] = React.useState<string | null>(null);

  // Signed-in participant access credentials for passcode/roster quizzes
  const [participantName, setParticipantName] = React.useState('');
  const [participantPasscode, setParticipantPasscode] = React.useState('');
  const [participantIdentifier, setParticipantIdentifier] = React.useState('');
  const [participantAccessSubmitted, setParticipantAccessSubmitted] = React.useState(false);

  React.useEffect(() => {
    setCohostJoinCode(rawCode);
    setLiveState(null);
    setStateError(null);
    setClaimedWsUrl(null);
    setClaimedAsHost(false);
    setParticipantAccessSubmitted(false);
    setInitialCohostToken(null);
  }, [rawCode]);

  React.useEffect(() => {
    if (actor?.name && !participantName) {
      setParticipantName(actor.name);
    }
  }, [actor?.name, participantName]);

  // Fetch creator's live quizzes when on /live without a code
  React.useEffect(() => {
    if (rawCode || authLoading || !actor || actor.isGuest) {
      return;
    }
    let cancelled = false;
    setSessionsLoading(true);
    setSessionsError(null);
    liveApi
      .listSessions()
      .then((res) => {
        if (!cancelled) setSessions(res.sessions);
      })
      .catch((err) => {
        if (!cancelled) {
          setSessionsError(
            err instanceof ApiError ? err.message : 'Unable to load your live quizzes.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setSessionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rawCode, authLoading, actor]);

  const fetchLiveState = React.useCallback(async () => {
    if (!rawCode || !actor) return;
    setStateLoading(true);
    setStateError(null);
    try {
      const data = await liveApi.getState(rawCode);
      setLiveState(data);
      if (data.quiz.durationSec) {
        setQuestionDurationSec(String(Math.max(10, Math.min(300, data.quiz.durationSec))));
      }
    } catch (err) {
      setStateError(
        err instanceof ApiError ? err.message : 'Could not load live quiz room.'
      );
    } finally {
      setStateLoading(false);
    }
  }, [rawCode, actor]);

  React.useEffect(() => {
    if (!authLoading && rawCode && actor) {
      void fetchLiveState();
    }
  }, [authLoading, rawCode, actor, fetchLiveState]);

  const isHost = Boolean(liveState?.isHost || claimedAsHost);
  const roomInitialized = Boolean(liveState?.room.initialized);

  const needsParticipantGate =
    Boolean(liveState) &&
    !isHost &&
    !actor?.isGuest &&
    (liveState?.quiz.accessMode === 'passcode' ||
      liveState?.quiz.accessMode === 'roster_verified') &&
    !participantAccessSubmitted;

  const socketEnabled =
    Boolean(rawCode) &&
    Boolean(actor) &&
    Boolean(liveState) &&
    liveState?.quiz.mode === 'live' &&
    roomInitialized &&
    !needsParticipantGate;

  const socket = useLiveSocket({
    joinCode: rawCode,
    enabled: socketEnabled,
    displayName: isHost ? '' : participantName || actor?.name || 'Participant',
    passcode: participantPasscode || undefined,
    identifier: participantIdentifier || undefined,
    cohostToken: cohostTokenInput || undefined,
    initialWsUrl: claimedWsUrl,
  });

  async function handleInlineGuestJoin(e: React.FormEvent) {
    e.preventDefault();
    setGuestError(null);
    setGuestBusy(true);
    try {
      await authApi.guestJoin({
        joinCode: rawCode,
        displayName: guestName.trim(),
        passcode: guestPasscode.trim() || undefined,
        identifier: guestIdentifier.trim() || undefined,
      });
      setParticipantName(guestName.trim());
      await refreshAuth();
    } catch (err) {
      setGuestError(err instanceof ApiError ? err.message : 'Unable to join live quiz.');
    } finally {
      setGuestBusy(false);
    }
  }

  async function handleInitRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!rawCode) return;
    setInitError(null);
    setInitBusy(true);
    try {
      const parsedDuration = Math.max(5, Math.min(3600, Number(questionDurationSec) || 30));
      const res = await liveApi.initRoom(rawCode, {
        questionDurationSec: parsedDuration,
      });
      setInitialCohostToken(res.cohostToken);
      await fetchLiveState();
    } catch (err) {
      setInitError(err instanceof ApiError ? err.message : 'Failed to initialize live room.');
    } finally {
      setInitBusy(false);
    }
  }

  async function handleCohostClaim(e: React.FormEvent) {
    e.preventDefault();
    const targetCode = cohostJoinCode.trim().toUpperCase();
    const token = cohostTokenInput.trim();
    if (!targetCode || !token) return;
    setCohostError(null);
    setCohostBusy(true);
    try {
      const res = await liveApi.claimCohost(targetCode, token);
      setClaimedWsUrl(res.wsUrl);
      setClaimedAsHost(true);
      if (targetCode !== rawCode) {
        navigate(`/live?code=${encodeURIComponent(targetCode)}`);
      } else {
        await fetchLiveState();
      }
    } catch (err) {
      setCohostError(err instanceof ApiError ? err.message : 'Invalid co-host token.');
    } finally {
      setCohostBusy(false);
    }
  }

  // --------------------------------------------------------------------------
  // Landing View: /live (no join code)
  // --------------------------------------------------------------------------

  if (!rawCode) {
    return (
      <div className="space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Live Quiz Sessions
          </h1>
          <p className="text-sm text-slate-600">
            Host synchronized real-time quizzes or enter a session code to participate live.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <Ticket className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                <CardTitle>Join a Live Room</CardTitle>
              </div>
              <CardDescription>
                Enter the session code shared by your instructor to open the live runner.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const code = codeInput.trim().toUpperCase();
                  if (code) navigate(`/live?code=${encodeURIComponent(code)}`);
                }}
                className="flex flex-col sm:flex-row gap-2.5"
              >
                <Input
                  required
                  maxLength={12}
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                  placeholder="e.g. MATH101"
                  className="font-mono uppercase tracking-wider"
                />
                <Button type="submit" variant="primary" className="shrink-0">
                  Open Room
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                <CardTitle>Co-Host Handoff</CardTitle>
              </div>
              <CardDescription>
                Signed-in co-hosts can enter the room code and handoff token to assume host controls.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {!actor || actor.isGuest ? (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-sm">
                  <span className="text-slate-600">Sign in to claim co-host access.</span>
                  <Link to="/login">
                    <Button variant="outline" size="sm">
                      Sign in
                    </Button>
                  </Link>
                </div>
              ) : (
                <form onSubmit={handleCohostClaim} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <Input
                      required
                      maxLength={12}
                      placeholder="Join code"
                      value={cohostJoinCode}
                      onChange={(e) => setCohostJoinCode(e.target.value.toUpperCase())}
                      className="font-mono uppercase"
                    />
                    <Input
                      required
                      placeholder="Co-host token"
                      value={cohostTokenInput}
                      onChange={(e) => setCohostTokenInput(e.target.value)}
                      className="font-mono"
                    />
                  </div>
                  {cohostError ? <Alert variant="error">{cohostError}</Alert> : null}
                  <Button type="submit" variant="outline" size="sm" isLoading={cohostBusy}>
                    Claim Host Console
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </div>

        {actor && !actor.isGuest ? (
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3">
              <div>
                <CardTitle>Your Live Quizzes</CardTitle>
                <CardDescription>
                  Published live-mode quizzes ready to initialize and host.
                </CardDescription>
              </div>
              <Link to="/quizzes">
                <Button variant="outline" size="sm">
                  Manage Quizzes
                </Button>
              </Link>
            </CardHeader>
            <CardContent>
              {sessionsLoading ? (
                <div className="space-y-2.5">
                  <Skeleton className="h-14 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              ) : sessionsError ? (
                <Alert variant="error">{sessionsError}</Alert>
              ) : sessions.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center space-y-2">
                  <Radio className="h-6 w-6 text-slate-400 mx-auto" aria-hidden="true" />
                  <p className="text-sm font-medium text-slate-800">No live-mode quizzes yet</p>
                  <p className="text-xs text-slate-600">
                    Create and publish a quiz in Live mode from the Quiz Builder to host it here.
                  </p>
                  <Link to="/quizzes" className="inline-block pt-1">
                    <Button variant="primary" size="sm">
                      Go to Quizzes
                    </Button>
                  </Link>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {sessions.map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900 truncate">
                            {item.title}
                          </span>
                          <Badge
                            variant={
                              item.status === 'active'
                                ? 'success'
                                : item.status === 'published'
                                  ? 'indigo'
                                  : 'default'
                            }
                          >
                            {item.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-slate-600">
                          Code <span className="font-mono font-semibold">{item.joinCode}</span> ·{' '}
                          {item.accessMode.replace('_', ' ')}
                        </p>
                      </div>
                      <Button
                        variant={item.status === 'draft' ? 'outline' : 'primary'}
                        size="sm"
                        disabled={item.status === 'draft' || item.status === 'closed'}
                        onClick={() =>
                          navigate(`/live?code=${encodeURIComponent(item.joinCode)}`)
                        }
                      >
                        <Play className="h-3.5 w-3.5" />
                        {item.status === 'draft'
                          ? 'Publish in Quizzes First'
                          : item.status === 'closed'
                            ? 'Session Closed'
                            : 'Open Console'}
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ) : null}
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // Room View: /live?code=...
  // --------------------------------------------------------------------------

  if (authLoading) {
    return (
      <div className="max-w-2xl mx-auto space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-56 w-full rounded-xl" />
      </div>
    );
  }

  // Unauthenticated visitor landing on /live?code=...
  if (!actor) {
    return (
      <div className="max-w-lg mx-auto space-y-6">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Join Live Room {rawCode}
          </h1>
          <p className="text-sm text-slate-600">
            Enter your display name to connect as a guest, or sign in with your account.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Quick Guest Entry</CardTitle>
            <CardDescription>
              Guest access is scoped only to room {rawCode}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={handleInlineGuestJoin} className="space-y-4">
              <div>
                <Label htmlFor="live-guest-name">Display Name</Label>
                <Input
                  id="live-guest-name"
                  required
                  maxLength={48}
                  placeholder="e.g. Grace Hopper"
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="live-guest-passcode">Passcode (if required)</Label>
                  <Input
                    id="live-guest-passcode"
                    type="password"
                    value={guestPasscode}
                    onChange={(e) => setGuestPasscode(e.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="live-guest-id">Roster ID (if required)</Label>
                  <Input
                    id="live-guest-id"
                    value={guestIdentifier}
                    onChange={(e) => setGuestIdentifier(e.target.value)}
                  />
                </div>
              </div>

              {guestError ? <Alert variant="error">{guestError}</Alert> : null}

              <Button type="submit" variant="primary" size="lg" isLoading={guestBusy} className="w-full">
                Enter Live Room
              </Button>
            </form>

            <div className="border-t border-slate-100 pt-3 flex items-center justify-between text-xs text-slate-600">
              <span>Hosting this session or have an account?</span>
              <Link to="/login" className="font-medium text-indigo-600 hover:text-indigo-700">
                Sign in
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (stateLoading && !liveState) {
    return (
      <div className="max-w-3xl mx-auto space-y-4">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (stateError || !liveState) {
    return (
      <div className="max-w-lg mx-auto py-8 space-y-4">
        <Alert variant="error" title="Could not open live room">
          {stateError ?? 'Quiz room could not be loaded.'}
        </Alert>
        <div className="flex gap-3">
          <Button variant="primary" onClick={() => void fetchLiveState()}>
            Retry
          </Button>
          <Link to="/live">
            <Button variant="outline">Back to Live Sessions</Button>
          </Link>
        </div>
      </div>
    );
  }

  if (liveState.quiz.mode !== 'live') {
    return (
      <div className="max-w-lg mx-auto py-8">
        <Card>
          <CardHeader>
            <CardTitle>{liveState.quiz.title}</CardTitle>
            <CardDescription>
              This quiz is configured for <strong>{liveState.quiz.mode}</strong> mode rather than a synchronous live room.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex gap-3">
            <Link to={`/attempt/${encodeURIComponent(liveState.quiz.id)}`}>
              <Button variant="primary">Open Quiz Runner</Button>
            </Link>
            <Link to="/live">
              <Button variant="outline">Back</Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Room not initialized yet
  if (!roomInitialized) {
    if (isHost) {
      return (
        <div className="max-w-lg mx-auto space-y-6">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Prepare Live Room
            </h1>
            <p className="text-sm text-slate-600">
              Load the published snapshot for <strong>{liveState.quiz.title}</strong> ({liveState.quiz.joinCode}) into the live room.
            </p>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Room Settings</CardTitle>
              <CardDescription>
                Answers buffer inside Durable Object SQLite during play and flush to D1 when you end the session.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleInitRoom} className="space-y-4">
                <div>
                  <Label htmlFor="question-duration-sec">
                    Seconds per Question
                  </Label>
                  <Input
                    id="question-duration-sec"
                    type="number"
                    min={5}
                    max={3600}
                    required
                    value={questionDurationSec}
                    onChange={(e) => setQuestionDurationSec(e.target.value)}
                    className="tabular-nums"
                  />
                </div>

                <div className="flex flex-wrap gap-2 text-xs">
                  <Badge variant="outline">
                    Access: {liveState.quiz.accessMode.replace('_', ' ')}
                  </Badge>
                  <Badge variant="outline">
                    Late Join: {liveState.quiz.config.lateJoinAllowed ? 'Allowed' : 'Disabled'}
                  </Badge>
                  <Badge variant="outline">
                    Profanity Filter: {liveState.quiz.config.profanityFilterEnabled ? 'On' : 'Off'}
                  </Badge>
                </div>

                {initError ? <Alert variant="error">{initError}</Alert> : null}

                <Button type="submit" variant="primary" size="lg" isLoading={initBusy} className="w-full">
                  <Radio className="h-4 w-4" />
                  Open Waiting Lobby
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      );
    }

    return (
      <div className="max-w-lg mx-auto py-8 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{liveState.quiz.title}</CardTitle>
            <CardDescription>
              Join Code <span className="font-mono font-semibold">{liveState.quiz.joinCode}</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-2.5 rounded-lg border border-indigo-200 bg-indigo-50/60 px-3.5 py-3 text-sm text-indigo-950">
              <Loader2 className="h-4 w-4 animate-spin shrink-0 text-indigo-600" aria-hidden="true" />
              <span>The host has not opened this live lobby yet.</span>
            </div>

            <Button variant="outline" onClick={() => void fetchLiveState()} className="w-full">
              <RefreshCw className="h-4 w-4" />
              Check Again
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Signed-in participant passcode/roster verification gate before WS ticket
  if (needsParticipantGate) {
    return (
      <div className="max-w-lg mx-auto py-6 space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>{liveState.quiz.title}</CardTitle>
            <CardDescription>
              Verify room credentials to enter live session {liveState.quiz.joinCode}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setParticipantAccessSubmitted(true);
              }}
              className="space-y-4"
            >
              <div>
                <Label htmlFor="part-display-name">Display Name</Label>
                <Input
                  id="part-display-name"
                  required
                  maxLength={48}
                  value={participantName}
                  onChange={(e) => setParticipantName(e.target.value)}
                />
              </div>

              {liveState.quiz.accessMode === 'passcode' ? (
                <div>
                  <Label htmlFor="part-passcode">Room Passcode</Label>
                  <Input
                    id="part-passcode"
                    type="password"
                    required
                    value={participantPasscode}
                    onChange={(e) => setParticipantPasscode(e.target.value)}
                  />
                </div>
              ) : null}

              {liveState.quiz.accessMode === 'roster_verified' ? (
                <div>
                  <Label htmlFor="part-identifier">Roster Identifier</Label>
                  <Input
                    id="part-identifier"
                    placeholder={actor.email ?? 'Student ID or email'}
                    value={participantIdentifier}
                    onChange={(e) => setParticipantIdentifier(e.target.value)}
                  />
                </div>
              ) : null}

              <Button type="submit" variant="primary" size="lg" className="w-full">
                Join Live Room
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isHost) {
    return (
      <HostConsole
        quizMeta={liveState.quiz}
        socket={socket}
        initialCohostToken={initialCohostToken}
      />
    );
  }

  return (
    <ParticipantRunner
      quizMeta={liveState.quiz}
      socket={socket}
      initialDisplayName={participantName || actor.name}
      onDisplayNameChange={setParticipantName}
    />
  );
}

export default LivePage;
