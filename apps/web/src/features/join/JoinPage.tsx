import * as React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Gamepad2, Sparkles, Ticket, Zap } from 'lucide-react';
import { ApiError, authApi } from '../../lib/api.js';
import { isStaticDemoMode } from '../../lib/localDemoEngine.js';
import { gameSounds } from '../../lib/soundFx.js';
import { useAuth } from '../auth/AuthContext.js';
import { ShapeMarker } from '../../components/ShapeMarker.js';
import {
  Alert,
  Badge,
  Button,
  Input,
  Label,
} from '../../components/ui/index.js';

const AVATAR_CHOICES = ['🚀', '⚡', '🦊', '🦉', '🧠', '🏆'];

export function JoinPage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refreshAuth } = useAuth();
  const demoMode = isStaticDemoMode();

  const [joinCode, setJoinCode] = React.useState(
    (searchParams.get('code') ?? '').toUpperCase()
  );
  const [displayName, setDisplayName] = React.useState('');
  const [selectedAvatar, setSelectedAvatar] = React.useState('🚀');
  const [passcode, setPasscode] = React.useState('');
  const [identifier, setIdentifier] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const cleanName = displayName.trim();
      const res = await authApi.guestJoin({
        joinCode: joinCode.trim().toUpperCase(),
        displayName: cleanName,
        passcode: passcode.trim() || undefined,
        identifier: identifier.trim() || undefined,
      });
      gameSounds.join();
      await refreshAuth();
      if (res.quiz.mode === 'live') {
        navigate(`/live?code=${encodeURIComponent(res.quiz.joinCode)}`);
      } else {
        navigate(`/attempt/${encodeURIComponent(res.quiz.id)}`);
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not join quiz. Check your join code and try again.'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="game-arena-bg rounded-3xl px-4 py-10 sm:py-14 min-h-[calc(100vh-7rem)] flex items-center justify-center relative overflow-hidden shadow-2xl">
      <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-15" aria-hidden="true">
        <ShapeMarker index={0} className="absolute top-10 left-10 h-16 w-16 text-sky-300 animate-float-slow" />
        <ShapeMarker index={1} className="absolute bottom-14 left-16 h-14 w-14 text-teal-300 animate-float-slow" />
        <ShapeMarker index={2} className="absolute top-16 right-14 h-16 w-16 text-amber-300 animate-float-slow" />
        <ShapeMarker index={3} className="absolute bottom-12 right-16 h-14 w-14 text-rose-300 animate-float-slow" />
      </div>
      <div className="w-full max-w-lg space-y-6 relative z-10 animate-pop-in">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/20 px-3.5 py-1 text-xs font-bold text-amber-300 backdrop-blur-xs">
            <Zap className="h-3.5 w-3.5" />
            INSTANT PLAYER ENTRY · NO ACCOUNT REQUIRED
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-white">
            Join a QuizPilot Game
          </h1>
          <p className="text-sm text-violet-200">
            Enter your Game PIN, pick a player avatar, and jump into the arena.
          </p>
        </div>

        <div className="rounded-3xl border-2 border-white/15 bg-white p-6 sm:p-7 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.65)] space-y-5">
          {demoMode ? (
            <div className="rounded-2xl border border-violet-200 bg-violet-50/70 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-violet-900 flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-violet-600" />
                  Try Built-in Demo PINs
                </span>
                <Badge variant="warning">Static Demo</Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { code: 'SPACE24', label: 'SPACE24 (Live Show)' },
                  { code: 'CALC101', label: 'CALC101 (Practice)' },
                  { code: 'EXAM99', label: 'EXAM99 (Timed Exam)' },
                ].map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => {
                      gameSounds.click();
                      setJoinCode(item.code);
                      if (!displayName.trim()) setDisplayName('Nova Player');
                    }}
                    className="rounded-lg border border-violet-300 bg-white px-2.5 py-1 text-xs font-bold text-violet-900 hover:bg-violet-100 cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="join-code-input" className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Game Join Code
              </Label>
              <Input
                id="join-code-input"
                required
                maxLength={12}
                placeholder="SPACE24"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                className="h-14 text-center text-2xl font-extrabold font-mono uppercase tracking-[0.22em] border-2 border-violet-200 bg-violet-50/50 focus:border-violet-600"
              />
            </div>

            <div>
              <span className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                Pick Player Icon
              </span>
              <div className="grid grid-cols-6 gap-2">
                {AVATAR_CHOICES.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      gameSounds.click();
                      setSelectedAvatar(emoji);
                    }}
                    className={`h-11 rounded-xl border-2 text-xl flex items-center justify-center cursor-pointer transition-all ${
                      selectedAvatar === emoji
                        ? 'border-violet-600 bg-violet-100 scale-105 shadow-xs'
                        : 'border-slate-200 bg-slate-50 hover:bg-violet-50'
                    }`}
                    aria-label={`Select avatar ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <Label htmlFor="join-display-name" className="text-xs font-bold uppercase tracking-wider text-slate-600">
                Display Name
              </Label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-lg select-none" aria-hidden="true">
                  {selectedAvatar}
                </span>
                <Input
                  id="join-display-name"
                  required
                  maxLength={48}
                  placeholder="How should your name appear?"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-11 pl-11 font-semibold border-2 border-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <Label htmlFor="join-passcode">Passcode (optional)</Label>
                <Input
                  id="join-passcode"
                  type="password"
                  placeholder="If required by host"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="join-roster-id">Roster ID (optional)</Label>
                <Input
                  id="join-roster-id"
                  placeholder="Student ID or email"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                />
              </div>
            </div>

            {error ? (
              <Alert variant="error" title="Unable to join">
                {error}
              </Alert>
            ) : null}

            <Button
              type="submit"
              variant="arcade"
              size="lg"
              isLoading={busy}
              className="w-full h-12 text-base"
            >
              <Gamepad2 className="h-5 w-5" />
              Enter Quiz Session
            </Button>
          </form>

          <p className="text-center text-xs text-slate-500 flex items-center justify-center gap-1.5">
            <Ticket className="h-3.5 w-3.5 text-violet-600" />
            Guest sessions stay scoped cleanly to the active game.
          </p>
        </div>
      </div>
    </div>
  );
}

export default JoinPage;
