import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { clearAuth, getStoredToken, getStoredUser, loadMe, logout, type WorkerUser } from "@/lib/worker-api";

interface AuthCtx {
  user: WorkerUser | null;
  session: { accessToken: string } | null;
  loading: boolean;
  setUser: (user: WorkerUser | null) => void;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>({
  user: null,
  session: null,
  loading: true,
  setUser: () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<WorkerUser | null>(() => getStoredUser());
  const [session, setSession] = useState<{ accessToken: string } | null>(() => {
    const accessToken = getStoredToken();
    return accessToken ? { accessToken } : null;
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setLoading(false);
      return;
    }
    loadMe()
      .then((me) => {
        setUser(me);
        setSession({ accessToken: token });
      })
      .catch(() => {
        clearAuth();
        setUser(null);
        setSession(null);
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <Ctx.Provider
      value={{
        user,
        session,
        loading,
        setUser: (nextUser) => {
          setUser(nextUser);
          const accessToken = getStoredToken();
          setSession(nextUser && accessToken ? { accessToken } : null);
        },
        signOut: async () => {
          await logout();
          setUser(null);
          setSession(null);
        },
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);
