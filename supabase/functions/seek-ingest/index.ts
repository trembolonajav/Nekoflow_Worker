// Edge Function: seek-ingest
// Pega itens em release_queue com source_url (magnet/link) e sem seek_video_id,
// envia pro Seek via POST /api/v1/video/advance-upload (ingestão remota — Seek baixa o magnet/url),
// salva o task id retornado em seek_upload_task_id e marca status='ingesting'.
// Também faz o follow-up: para itens já 'ingesting', consulta o status do task
// e quando o vídeo aparecer, transição é feita pelo seek-sync via match de task_id.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SEEK_BASE = "https://seekstreaming.com";
const DEFAULT_LIMIT = 20; // não martelar o Seek

interface QueueRow {
  id: string;
  parsed_title: string | null;
  source_url: string | null;
  seek_upload_task_id: string | null;
  status: string;
}

function buildName(row: QueueRow): string {
  // Tenta um nome amigável a partir do parsed_title; cai pro id se vazio.
  const t = (row.parsed_title ?? "").trim();
  if (t) return t.slice(0, 250);
  return `release-${row.id.slice(0, 8)}`;
}

async function ingestOne(token: string, row: QueueRow): Promise<{ ok: boolean; task_id?: string; status?: number; error?: string; raw?: unknown }> {
  if (!row.source_url) return { ok: false, error: "sem source_url" };
  try {
    const res = await fetch(`${SEEK_BASE}/api/v1/video/advance-upload`, {
      method: "POST",
      headers: {
        "api-token": token,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        url: row.source_url,
        name: buildName(row),
      }),
    });
    const text = await res.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* keep text */ }

    if (!res.ok) {
      return { ok: false, status: res.status, error: typeof body === "string" ? body.slice(0, 300) : JSON.stringify(body).slice(0, 300), raw: body };
    }
    // Seek geralmente retorna { id: "task_id" } ou { data: { id } }
    const b = body as Record<string, unknown>;
    const taskId =
      (b?.id as string | undefined) ||
      ((b?.data as Record<string, unknown> | undefined)?.id as string | undefined) ||
      ((b?.task as Record<string, unknown> | undefined)?.id as string | undefined);
    if (!taskId) return { ok: false, status: res.status, error: "resposta sem task id", raw: body };
    return { ok: true, task_id: String(taskId), status: res.status, raw: body };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const token = Deno.env.get("SEEKSTREAMING_TOKEN");
  if (!token) return json({ ok: false, error: "SEEKSTREAMING_TOKEN ausente" }, 500);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "supabase env ausente" }, 500);
  const supabase = createClient(supabaseUrl, serviceKey);

  const url = new URL(req.url);
  let limit = Math.min(parseInt(url.searchParams.get("limit") ?? String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, 100);
  let onlyIds: string[] | null = null;
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (Array.isArray(body?.ids) && body.ids.length > 0) {
        const ids = body.ids.map((x: unknown) => String(x));
        onlyIds = ids;
        limit = Math.min(ids.length, 100);
      }
      if (typeof body?.limit === "number") limit = Math.min(body.limit, 100);
    } catch { /* sem body */ }
  }

  const started = performance.now();
  const stats = { scanned: 0, sent: 0, errors: 0, skipped: 0 };
  const details: Array<Record<string, unknown>> = [];

  // Busca candidatos: tem source_url, ainda não tem seek_upload_task_id nem seek_video_id,
  // status = 'pending' (vindos do RSS) — não toca nos já 'ingesting' aqui.
  let q = supabase
    .from("release_queue")
    .select("id, parsed_title, source_url, seek_upload_task_id, status")
    .is("seek_upload_task_id", null)
    .is("seek_video_id", null)
    .not("source_url", "is", null)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);
  if (onlyIds) q = supabase
    .from("release_queue")
    .select("id, parsed_title, source_url, seek_upload_task_id, status")
    .in("id", onlyIds);

  const { data: rows, error: rErr } = await q;
  if (rErr) return json({ ok: false, error: rErr.message }, 500);

  for (const row of (rows ?? []) as QueueRow[]) {
    stats.scanned++;
    if (!row.source_url) { stats.skipped++; continue; }
    const result = await ingestOne(token, row);
    if (result.ok && result.task_id) {
      stats.sent++;
      await supabase.from("release_queue").update({
        seek_upload_task_id: result.task_id,
        status: "ingesting",
        status_reason: `Seek aceitou ingest (task=${result.task_id})`,
        ingested_at: new Date().toISOString(),
      }).eq("id", row.id);
      details.push({ id: row.id, ok: true, task_id: result.task_id });
    } else {
      stats.errors++;
      await supabase.from("release_queue").update({
        status: "error",
        status_reason: `seek-ingest falhou: ${result.error ?? "desconhecido"} (HTTP ${result.status ?? "—"})`,
      }).eq("id", row.id);
      details.push({ id: row.id, ok: false, status: result.status, error: result.error });
    }
    // breve respiro para não martelar
    await new Promise((r) => setTimeout(r, 200));
  }

  const elapsed = Math.round(performance.now() - started);
  return json({ ok: true, latency_ms: elapsed, ...stats, details: details.slice(0, 20) }, 200);
});

function json(payload: unknown, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
