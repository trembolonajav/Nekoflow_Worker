import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Loader2, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { login } from "@/lib/worker-api";
import { toast } from "sonner";

export default function AuthPage() {
  const nav = useNavigate();
  const { session, loading: authLoading, setUser } = useAuth();
  const [email, setEmail] = useState("admin@nekoflow.app");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!authLoading && session) nav({ to: "/", replace: true });
  }, [session, authLoading, nav]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const user = await login(email, password);
      setUser(user);
      toast.success("Logado");
      nav({ to: "/", replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-6">
        <div className="text-center space-y-2">
          <div className="flex items-center justify-center gap-2">
            <div className="relative w-2.5 h-2.5">
              <span className="absolute inset-0 rounded-full bg-primary status-dot-pulse" />
              <span className="absolute inset-0 rounded-full bg-primary" />
            </div>
            <span className="font-semibold tracking-tight">NEKOFLOW</span>
            <span className="mono text-[10px] text-muted-foreground uppercase tracking-widest">
              worker
            </span>
          </div>
          <p className="mono text-xs text-muted-foreground">painel interno · acesso restrito</p>
        </div>

        <form onSubmit={onSubmit} className="panel p-6 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email" className="mono text-xs uppercase tracking-wider">
              Email
            </Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password" className="mono text-xs uppercase tracking-wider">
              Senha
            </Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          <Button type="submit" disabled={loading} className="w-full">
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Entrando…
              </>
            ) : (
              <>
                <LogIn className="w-4 h-4 mr-2" />
                Entrar
              </>
            )}
          </Button>
        </form>

        <p className="mono text-[10px] text-muted-foreground text-center">
          signup desabilitado · contas só via admin
        </p>
      </div>
    </div>
  );
}
