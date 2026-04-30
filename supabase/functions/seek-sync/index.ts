// Edge Function: seek-sync
// Pagina GET /api/v1/video/manage e faz upsert em seek_videos.
// Após o sync, tenta casar vídeos novos com release_queue:
//   1) Por seek_upload_task_id (rota ingest: vídeo veio do nosso advance-upload)
//   2) Por similaridade de filename com parsed_title (rota legado/manual)
// Quando casa: preenche seek_video_id, transição ingesting → matched.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SEEK_BASE = "https://seekstreaming.com";
const PER_PAGE = 100;
const MAX_PAGES = 200;

interface SeekVideo {
  id: string;
  name?: string;
  poster?: string;
  duration?: number;
  size?: number;
  status?: string;
  createdAt?: string;
  task_id?: string;     // alguns endpoints retornam o id do task de origem
  uploadId?: string;
  [k: string]: unknown;
}

interface SeekListResponse {
  data: SeekVideo[];
  metadata: {
    currentPage: number;
    perPage: number;
    total: number;
    maxPage: number;
    offset: number;
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const token = Deno.env.get("SEEKSTREAMING_TOKEN");
  if (!token) return json({ ok: false, error: "SEEKSTREAMING_TOKEN ausente" }, 500);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "Supabase env vars ausentes" }, 500);

  const supabase = createClient(supabaseUrl, serviceKey);
  const started = performance.now();

  let page = 1;
  let totalApi = 0;
  let fetched = 0;
  let upserted = 0;
  let errors = 0;
  let matchedFromIngest = 0;
  let matchedFromName = 0;
  const errorDetails: string[] = [];
  const newSeekVideos: SeekVideo[] = [];

  try {
    while (page <= MAX_PAGES) {
      const url = new URL(`${SEEK_BASE}/api/v1/video/manage`);
      url.searchParams.set("page", String(page));
      url.searchParams.set("perPage", String(PER_PAGE));

      const res = await fetch(url.toString(), {
        headers: { "api-token": token, Accept: "application/json" },
      });

      if (!res.ok) {
        const text = await res.text();
        errorDetails.push(`page ${page}: HTTP ${res.status} ${text.slice(0, 200)}`);
        errors++;
        if (res.status === 401 || res.status === 403) break;
        if (page === 1) break;
        page++;
        continue;
      }

      const body = (await res.json()) as SeekListResponse;
      totalApi = body.metadata?.total ?? totalApi;
      const items = body.data ?? [];
      fetched += items.length;

      if (items.length > 0) {
        const rows = items.map((v) => ({
          seek_video_id: String(v.id),
          filename: v.name ?? null,
          title: v.name ?? null,
          thumbnail_url: v.poster ?? null,
          duration_seconds: typeof v.duration === "number" ? Math.round(v.duration) : null,
          size_bytes: typeof v.size === "number" ? v.size : null,
          seek_status: v.status ?? null,
          raw_payload: v as unknown as Record<string, unknown>,
          last_synced_at: new Date().toISOString(),
        }));

        const { error: upsertErr } = await supabase
          .from("seek_videos")
          .upsert(rows, { onConflict: "seek_video_id" });

        if (upsertErr) {
          errors++;
          errorDetails.push(`page ${page} upsert: ${upsertErr.message}`);
        } else {
          upserted += rows.length;
          newSeekVideos.push(...items);
        }
      }

      const maxPage = body.metadata?.maxPage ?? page;
      if (page >= maxPage || items.length === 0) break;
      page++;
    }

    // ============ FECHAR CICLO INGEST → MATCHED ============
    // 1) Match por task_id (vídeos que vieram do nosso advance-upload)
    const taskIds = newSeekVideos
      .map((v) => (v.task_id ?? v.uploadId) as string | undefined)
      .filter((t): t is string => !!t);
    if (taskIds.length > 0) {
      const { data: ingestRows } = await supabase
        .from("release_queue")
        .select("id, seek_upload_task_id, parsed_title")
        .in("seek_upload_task_id", taskIds)
        .is("seek_video_id", null);
      for (const r of ingestRows ?? []) {
        const v = newSeekVideos.find((x) => String(x.task_id ?? x.uploadId) === r.seek_upload_task_id);
        if (!v) continue;
        await supabase.from("release_queue").update({
          seek_video_id: String(v.id),
          status: "matched",
          status_reason: "Seek concluiu ingest",
        }).eq("id", r.id);
        matchedFromIngest++;
      }
    }

    // 2) Match por nome (fallback se Seek não devolve task_id no listing).
    // Pega itens em 'ingesting' sem seek_video_id e tenta achar pelo filename.
    const { data: pendingIngests } = await supabase
      .from("release_queue")
      .select("id, parsed_title, seek_upload_task_id")
      .eq("status", "ingesting")
      .is("seek_video_id", null)
      .limit(200);
    if (pendingIngests && pendingIngests.length > 0) {
      for (const r of pendingIngests) {
        const t = (r.parsed_title ?? "").trim();
        if (!t) continue;
        const norm = t.toLowerCase().slice(0, 60);
        const hit = newSeekVideos.find((v) =>
          (v.name ?? "").toLowerCase().includes(norm.slice(0, 25)),
        );
        if (hit) {
          await supabase.from("release_queue").update({
            seek_video_id: String(hit.id),
            status: "matched",
            status_reason: "Seek vídeo casado por filename",
          }).eq("id", r.id);
          matchedFromName++;
        }
      }
    }

    const elapsed = Math.round(performance.now() - started);
    return json({
      ok: errors === 0 || upserted > 0,
      latency_ms: elapsed,
      total_in_seek: totalApi,
      fetched,
      upserted,
      matched_from_ingest: matchedFromIngest,
      matched_from_name: matchedFromName,
      pages_scanned: page,
      errors,
      error_details: errorDetails.slice(0, 5),
    }, 200);
  } catch (err) {
    const elapsed = Math.round(performance.now() - started);
    const message = err instanceof Error ? err.message : String(err);
    return json({
      ok: false, latency_ms: elapsed, fetched, upserted, pages_scanned: page,
      error: message, error_details: errorDetails,
    }, 200);
  }
});

function json(payload: unknown, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
