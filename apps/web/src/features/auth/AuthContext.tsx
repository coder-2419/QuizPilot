import * as React from 'react';
import type { SessionActor, User } from '@quizpilot/shared';
import { authApi, type AuthProvidersStatus } from '../../lib/api.js';

interface AuthContextValue {
  actor: SessionActor | null;
  user: User | null;
  providers: AuthProvidersStatus;
  loading: boolean;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
}

const DEFAULT_PROVIDERS: AuthProvidersStatus = {
  github: false,
  google: false,
  localDev: false,
  magicLink: true,
};

const AuthContext = React.createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const [actor, setActor] = React.useState<SessionActor | null>(null);
  const [user, setUser] = React.useState<User | null>(null);
  const [providers, setProviders] =
    React.useState<AuthProvidersStatus>(DEFAULT_PROVIDERS);
  const [loading, setLoading] = React.useState(true);

  const refreshAuth = React.useCallback(async () => {
    try {
      const data = await authApi.me();
      setActor(data.actor);
      setUser(data.user);
      setProviders(data.providers);
    } catch {
      setActor(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const logout = React.useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setActor(null);
      setUser(null);
    }
  }, []);

  const value = React.useMemo<AuthContextValue>(
    () => ({
      actor,
      user,
      providers,
      loading,
      refreshAuth,
      logout,
    }),
    [actor, user, providers, loading, refreshAuth, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = React.useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
