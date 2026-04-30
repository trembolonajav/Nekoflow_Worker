import { Activity, CheckCircle2, KeyRound, Loader2, Server, XCircle } from "lucide-react";
import { useState } from "react";
import { WorkerLayout } from "@/components/worker/WorkerLayout";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { apiBaseUrl, workerApi } from "@/lib/worker-api";
import { toast } from "sonner";

interface PingResult {
  ok: boolean;
  latency_ms?: number;
  status?: number;
  user?: Record<string, unknown>;
  error?: string;
  body?: unknown;
}

export default function SettingsPage() {
  const { user, signOut } = useAuth();
  const [pinging, setPinging] = useState(false);
  const [ping, setPing] = useState<PingResult | null>(null);

  async function testSeek() {
    setPinging(true);
    setPing(null);
    try {
      const data = (await workerApi.pingSeek()) as unknown as PingResult;
      setPing(data ?? { ok: false, error: "sem resposta" });
      if (data?.ok) toast.success(`Seek conectado em ${data.latency_ms}ms`);
      else toast.error("Falha ao conectar no Seek");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setPing({ ok: false, error: message });
      toast.error(`Erro: ${message}`);
    } finally {
      setPinging(false);
    }
  }

  return (
    <WorkerLayout>
      <header className="border-b border-border px-8 py-6">
        <h1 className="text-xl font-semibold tracking-tight">Config</h1>
        <p className="mono text-xs text-muted-foreground mt-1">
          sessão, backend local e integrações
        </p>
      </header>

      <div className="p-8 space-y-6 max-w-4xl">
        <section className="panel p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground mb-4">
            Sessão atual
          </h2>
          <div className="flex items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-medium">{user?.email ?? "sem sessão"}</div>
              <div className="mono text-[11px] text-muted-foreground">
                roles: {user?.roles?.join(", ") || "-"}
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={signOut}>
              Sair
            </Button>
          </div>
        </section>

        <section className="panel p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2 mb-4">
            <Server className="w-4 h-4" />
            Backend local
          </h2>
          <div className="rounded-md border border-border bg-surface-2 p-4">
            <div className="mono text-[10px] uppercase tracking-widest text-muted-foreground mb-1">
              VITE_NEKOFLOW_API_URL
            </div>
            <div className="mono text-sm text-foreground">{apiBaseUrl()}</div>
          </div>
        </section>

        <section className="panel p-6">
          <div className="flex items-start justify-between gap-4 mb-4">
            <div>
              <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
                <Activity className="w-4 h-4" />
                Conexão SeekStreaming
              </h2>
              <p className="text-sm text-foreground/80 mt-2">
                O token agora vem do backend Spring via `APP_SEEKSTREAMING_API_TOKEN`.
              </p>
            </div>
            <Button onClick={testSeek} disabled={pinging} size="sm">
              {pinging ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Testando...
                </>
              ) : (
                <>
                  <Activity className="w-4 h-4 mr-2" />
                  Testar conexão
                </>
              )}
            </Button>
          </div>

          {ping && (
            <div className="rounded-md border border-border bg-surface-2 p-4">
              <div className="flex items-center gap-3 mb-3">
                {ping.ok ? <CheckCircle2 className="w-5 h-5 text-success" /> : <XCircle className="w-5 h-5 text-destructive" />}
                <span className={`font-medium ${ping.ok ? "text-success" : "text-destructive"}`}>
                  {ping.ok ? "Conectado" : "Falhou"}
                </span>
                {ping.latency_ms !== undefined && (
                  <span className="mono text-xs text-muted-foreground ml-auto">
                    {ping.latency_ms}ms · HTTP {ping.status ?? "-"}
                  </span>
                )}
              </div>
              <pre className="mono text-xs text-muted-foreground overflow-x-auto whitespace-pre-wrap break-all">
                {ping.ok ? JSON.stringify(ping.user ?? {}, null, 2) : ping.error ?? JSON.stringify(ping.body, null, 2)}
              </pre>
            </div>
          )}
        </section>

        <section className="panel p-6">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2 mb-4">
            <KeyRound className="w-4 h-4" />
            Variáveis esperadas no backend
          </h2>
          <div className="space-y-2 text-sm text-muted-foreground">
            <div className="mono">APP_SEEKSTREAMING_API_TOKEN</div>
            <div className="mono">APP_WORKER_WEBHOOK_SECRET</div>
            <div className="mono">APP_CORS_ALLOWED_ORIGINS=http://localhost:5173</div>
          </div>
        </section>
      </div>
    </WorkerLayout>
  );
}
