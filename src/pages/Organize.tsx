import { FolderTree, Settings } from "lucide-react";
import { WorkerLayout } from "@/components/worker/WorkerLayout";
import { Button } from "@/components/ui/button";

export default function OrganizePage() {
  return (
    <WorkerLayout>
      <header className="border-b border-border px-8 py-6">
        <h1 className="text-xl font-semibold tracking-tight flex items-center gap-2">
          <FolderTree className="w-5 h-5" />
          Organizar pastas
        </h1>
        <p className="mono text-xs text-muted-foreground mt-1">
          movimentação de vídeos no Seek será portada para o backend local
        </p>
      </header>

      <div className="p-8 max-w-4xl">
        <section className="panel p-8 grid-bg">
          <FolderTree className="w-10 h-10 text-muted-foreground mb-4" />
          <h2 className="text-lg font-semibold tracking-tight">Organizador pendente no backend</h2>
          <p className="text-sm text-muted-foreground mt-2 max-w-2xl">
            Esta tela usava a Edge Function `seek-organize` e tabelas de configuração do Supabase.
            Para manter o console local e previsível, ela fica desativada até essas rotas existirem
            no Spring Boot.
          </p>
          <div className="mt-5">
            <Button asChild variant="outline" size="sm">
              <a href="/settings">
                <Settings className="w-4 h-4 mr-2" />
                Ver configuração local
              </a>
            </Button>
          </div>
        </section>
      </div>
    </WorkerLayout>
  );
}
