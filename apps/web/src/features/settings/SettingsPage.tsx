import * as React from 'react';
import { Link } from 'react-router-dom';
import { LogOut, ShieldCheck } from 'lucide-react';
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
} from '../../components/ui/index.js';

export function SettingsPage(): React.ReactElement {
  const { actor, user, providers, logout } = useAuth();

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Account &amp; Workspace Settings
        </h1>
        <p className="text-sm text-slate-600">
          Manage your active session, sign-in methods, and workspace security.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Session Profile</CardTitle>
          <CardDescription>
            Authentication uses HMAC-SHA256 HttpOnly cookies for zero client-side
            token exposure.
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
                  <dd className="mt-0.5 font-medium text-slate-900">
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
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-indigo-600" />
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
            <li className="flex items-center justify-between py-1 border-t border-slate-100">
              <span className="text-slate-700">GitHub OAuth</span>
              <Badge variant={providers.github ? 'success' : 'default'}>
                {providers.github ? 'Configured' : 'Not Configured'}
              </Badge>
            </li>
            <li className="flex items-center justify-between py-1 border-t border-slate-100">
              <span className="text-slate-700">Google OAuth</span>
              <Badge variant={providers.google ? 'success' : 'default'}>
                {providers.google ? 'Configured' : 'Not Configured'}
              </Badge>
            </li>
            <li className="flex items-center justify-between py-1 border-t border-slate-100">
              <span className="text-slate-700">Local Development Login</span>
              <Badge variant={providers.localDev ? 'indigo' : 'default'}>
                {providers.localDev ? 'Active (local)' : 'Disabled'}
              </Badge>
            </li>
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}

export default SettingsPage;
