import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Loader2 } from 'lucide-react';
import { ApiError, authApi } from '../../lib/api.js';
import { useAuth } from './AuthContext.js';
import {
  Alert,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../../components/ui/index.js';

export function VerifyMagicLinkPage(): React.ReactElement {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { refreshAuth } = useAuth();
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const token = searchParams.get('token');
    if (!token) {
      setError('Missing magic-link verification token.');
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const res = await authApi.verifyMagicLink(token);
        if (cancelled) return;
        await refreshAuth();
        navigate(res.redirectTo || '/', { replace: true });
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof ApiError
            ? err.message
            : 'That sign-in link is invalid or expired.'
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searchParams, navigate, refreshAuth]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <Card className="w-full max-w-md">
        <CardHeader>
          <CardTitle>Verifying sign-in link</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {error ? (
            <>
              <Alert variant="error" title="Verification failed">
                {error}
              </Alert>
              <Link to="/login">
                <Button variant="outline" className="w-full">
                  Return to Sign In
                </Button>
              </Link>
            </>
          ) : (
            <div className="flex items-center gap-3 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
              <span>Signing you in to QuizPilot...</span>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
