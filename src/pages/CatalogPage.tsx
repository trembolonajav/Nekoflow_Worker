import { LibraryBig, Radio } from "lucide-react";
import { WorkerLayout } from "@/components/worker/WorkerLayout";
import { Button } from "@/components/ui/button";

export default function CatalogPage() {
  return (
    <WorkerLayout>
      <header className="border-b border-border px-8 py-6">
        <h1 className="text-xl font-semibold tracking-tight">Catálogo</h1>
        <p className="mono text-xs text-muted-foreground mt-1">
          crawl em massa do Nyaa será portado para o backend local
        </p>
      </header>

      <div className="p-8 max-w-4xl">
        <section className="panel p-8 grid-bg">
          <LibraryBig className="w-10 h-10 text-muted-foreground mb-4" />
          <h2 className="text-lg font-semibold tracking-tight">Crawler Nyaa pendente no backend</h2>
          <p className="text-sm text-muted-foreground mt-2 max-w-2xl">
            Esta tela dependia das tabelas Supabase `crawl_jobs` e da Edge Function `nyaa-crawl`.
            O console já está local, mas essa capacidade precisa virar endpoint Spring antes de ser
            reativada aqui.
          </p>
          <div className="mt-5">
            <Button asChild variant="outline" size="sm">
              <a href="/sources">
                <Radio className="w-4 h-4 mr-2" />
                Usar fontes RSS locais
              </a>
            </Button>
          </div>
        </section>
      </div>
    </WorkerLayout>
  );
}
