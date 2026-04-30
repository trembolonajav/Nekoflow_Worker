import { WorkerLayout } from "@/components/worker/WorkerLayout";
import { Construction } from "lucide-react";

interface PlaceholderPageProps {
  title: string;
  subtitle?: string;
  phase?: string;
}

export function PlaceholderPage({ title, subtitle, phase }: PlaceholderPageProps) {
  return (
    <WorkerLayout>
      <header className="border-b border-border px-8 py-6">
        <div className="flex items-baseline justify-between">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {phase && (
            <span className="mono text-[11px] uppercase tracking-widest text-muted-foreground">
              {phase}
            </span>
          )}
        </div>
        {subtitle && <p className="mono text-xs text-muted-foreground mt-1">{subtitle}</p>}
      </header>
      <div className="p-8">
        <div className="panel p-12 grid-bg flex flex-col items-center justify-center text-center">
          <Construction className="w-10 h-10 text-muted-foreground mb-4" />
          <div className="mono text-xs uppercase tracking-widest text-muted-foreground">
            em construção
          </div>
          <div className="text-sm text-foreground/70 mt-2 max-w-md">
            Esta tela faz parte de uma fase futura do roadmap. Volta no dashboard pra ver o progresso.
          </div>
        </div>
      </div>
    </WorkerLayout>
  );
}
