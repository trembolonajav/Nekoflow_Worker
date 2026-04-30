// Edge Function: publish-release
// Publica uma release aprovada no Nekoflow via webhook HTTP POST.
// Body: { id: string }  (id da linha em release_queue)
// Retry com backoff curto (3 tentativas) e log em webhook_log.
// Se NEKOFLOW_WEBHOOK_URL não estiver configurada, usa httpbin.org/post (echo) — útil pra dev.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const FALLBACK_URL = "https://httpbin.org/post";
const MAX_ATTEMPTS = 3;

interface ReleaseRow {
  id: string;
  seek_video_id: string | null;
  parsed_title: string | null;
  parsed_season: number | null;
  parsed_episode: number | null;
  anilist_id: number | null;
  anilist_payload: Record<string, unknown> | null;
  match_confidence: number | null;
  matched_anime_id: string | null;
  thumbnail_url: string | null;
  duration_seconds: number | null;
  status: string;
  source: string;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "supabase env ausente" }, 500);

  const supabase = createClient(supabaseUrl, serviceKey);
  const webhookUrl = Deno.env.get("NEKOFLOW_WEBHOOK_URL") || FALLBACK_URL;
  const webhookSecret = Deno.env.get("NEKOFLOW_WEBHOOK_SECRET");
  const isPlaceholder = !Deno.env.get("NEKOFLOW_WEBHOOK_URL");

  let body: { id?: string; ids?: string[] } = {};
  try {
    body = await req.json();
  } catch {
    // ok
  }
  const ids = body.ids ?? (body.id ? [body.id] : []);
  if (ids.length === 0) return json({ ok: false, error: "informe { id } ou { ids: [] }" }, 400);

  const results: Array<Record<string, unknown>> = [];

  for (const id of ids) {
    const { data: row, error: rErr } = await supabase
      .from("release_queue")
      .select("id, seek_video_id, parsed_title, parsed_season, parsed_episode, anilist_id, anilist_payload, match_confidence, matched_anime_id, thumbnail_url, duration_seconds, status, source")
      .eq("id", id)
      .maybeSingle();

    if (rErr || !row) {
      results.push({ id, ok: false, error: rErr?.message ?? "não encontrado" });
      continue;
    }
    const r = row as ReleaseRow;

    const payload = {
      event: "release.publish",
      release_queue_id: r.id,
      source: r.source,
      seek_video_id: r.seek_video_id,
      title: r.parsed_title,
      season: r.parsed_season,
      episode: r.parsed_episode,
      anilist_id: r.anilist_id,
      matched_anime_id: r.matched_anime_id,
      match_confidence: r.match_confidence,
      thumbnail_url: r.thumbnail_url,
      duration_seconds: r.duration_seconds,
      anilist: r.anilist_payload,
      sent_at: new Date().toISOString(),
    };
    const bodyStr = JSON.stringify(payload);

    let success = false;
    let lastStatus: number | null = null;
    let lastError: string | null = null;
    let lastResp: string | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          "User-Agent": "nekoflow-worker/0.1",
        };
        if (webhookSecret) {
          headers["X-Nekoflow-Signature"] = `sha256=${await hmacSha256Hex(webhookSecret, bodyStr)}`;
        }
        const res = await fetch(webhookUrl, { method: "POST", headers, body: bodyStr });
        lastStatus = res.status;
        lastResp = (await res.text()).slice(0, 1000);

        // log
        await supabase.from("webhook_log").insert({
          release_queue_id: r.id,
          endpoint: webhookUrl,
          request_body: payload as unknown as Record<string, unknown>,
          response_status: res.status,
          response_body: lastResp,
          attempt,
        });

        if (res.ok) {
          success = true;
          break;
        }
        // 4xx que não vão melhorar com retry
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) break;
      } catch (e) {
        lastError = e instanceof Error ? e.message : String(e);
        await supabase.from("webhook_log").insert({
          release_queue_id: r.id,
          endpoint: webhookUrl,
          request_body: payload as unknown as Record<string, unknown>,
          error: lastError,
          attempt,
        });
      }
      await new Promise((res) => setTimeout(res, 500 * attempt));
    }

    const newStatus = success ? "published" : "publish_failed";
    const reason = success
      ? isPlaceholder
        ? "publicado em fallback (httpbin) — configure NEKOFLOW_WEBHOOK_URL"
        : null
      : `falhou após ${MAX_ATTEMPTS} tentativas (status=${lastStatus ?? "n/a"}${lastError ? `, err=${lastError}` : ""})`;

    await supabase
      .from("release_queue")
      .update({
        status: newStatus,
        status_reason: reason,
        published_at: success ? new Date().toISOString() : null,
      })
      .eq("id", r.id);

    results.push({ id: r.id, ok: success, status: lastStatus, error: lastError, placeholder: isPlaceholder });
  }

  const okCount = results.filter((x) => x.ok).length;
  return json({ ok: true, total: results.length, published: okCount, failed: results.length - okCount, placeholder: isPlaceholder, results }, 200);
});

function json(payload: unknown, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
