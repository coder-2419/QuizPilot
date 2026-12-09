import * as React from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Ticket } from 'lucide-react';
import { ApiError, authApi } from '../../lib/api.js';
import { useAuth } from '../auth/AuthContext.js';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from '../../components/ui/index.js';

export function JoinPage(): React.ReactElement {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { refreshAuth } = useAuth();

  const [joinCode, setJoinCode] = React.useState(
    (searchParams.get('code') ?? '').toUpperCase()
  );
  const [displayName, setDisplayName] = React.useState('');
  const [passcode, setPasscode] = React.useState('');
  const [identifier, setIdentifier] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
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
    <div className="max-w-lg mx-auto space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Join a Quiz
        </h1>
        <p className="text-sm text-slate-600">
          Enter the code shared by your instructor or host to participate as a
          guest.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Session Access</CardTitle>
          <CardDescription>
            Guest tokens are scoped strictly to the quiz you join.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <Label htmlFor="join-code-input">Join Code</Label>
              <Input
                id="join-code-input"
                required
                maxLength={12}
                placeholder="e.g. MATH101"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                className="font-mono uppercase tracking-wider"
              />
            </div>

            <div>
              <Label htmlFor="join-display-name">Display Name</Label>
              <Input
                id="join-display-name"
                required
                maxLength={48}
                placeholder="How should your name appear?"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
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

            <Button type="submit" size="lg" isLoading={busy} className="w-full">
              <Ticket className="h-4 w-4" />
              Enter Quiz Session
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export default JoinPage;
