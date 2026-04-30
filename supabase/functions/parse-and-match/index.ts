// Edge Function: parse-and-match
// Para cada seek_video sem entrada em release_queue, parseia o nome do arquivo,
// consulta o AniList e cria/atualiza o item da fila.
// Resiliente: se AniList retornar 403 (API desativada), marca como
// status='anilist_unavailable' para reprocessamento futuro.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const ANILIST_URL = "https://graphql.anilist.co";
const CACHE_TTL_DAYS = 30;

// Regex principal: [Group] Title - 01 [quality].ext
const RE_FANSUB = /^\[(?<group>[^\]]+)\]\s+(?<title>.+?)\s+-\s+(?<ep>\d{1,3})(?:v\d+)?\s*[\[(]/i;
// Fallback: Title - S01E02 ...
const RE_SXX = /^(?<title>.+?)\s+S(?<season>\d{1,2})E(?<ep>\d{1,3})/i;
// Fallback simples: Title 01.mkv / Title - 01.mkv
const RE_SIMPLE = /^(?<title>.+?)[\s\-_.]+(?<ep>\d{1,3})\s*\.[a-z0-9]+$/i;

interface Parsed {
  title: string;
  season: number;
  episode: number;
  group: string | null;
}

function parseFilename(name: string): Parsed | null {
  if (!name) return null;
  const cleaned = name.trim();

  let m = RE_FANSUB.exec(cleaned);
  if (m?.groups) {
    return {
      title: m.groups.title.replace(/[._]/g, " ").trim(),
      season: 1,
      episode: parseInt(m.groups.ep, 10),
      group: m.groups.group,
    };
  }
  m = RE_SXX.exec(cleaned);
  if (m?.groups) {
    return {
      title: m.groups.title.replace(/[._]/g, " ").trim(),
      season: parseInt(m.groups.season, 10),
      episode: parseInt(m.groups.ep, 10),
      group: null,
    };
  }
  m = RE_SIMPLE.exec(cleaned);
  if (m?.groups) {
    return {
      title: m.groups.title.replace(/[._]/g, " ").trim(),
      season: 1,
      episode: parseInt(m.groups.ep, 10),
      group: null,
    };
  }
  return null;
}

interface AniListMedia {
  id: number;
  title: { romaji?: string; english?: string; native?: string };
  episodes?: number;
  coverImage?: { large?: string; extraLarge?: string };
  format?: string;
  season?: string;
  seasonYear?: number;
}

type AniListResult =
  | { kind: "ok"; media: AniListMedia | null }
  | { kind: "unavailable"; message: string }
  | { kind: "error"; message: string };

async function searchAniList(title: string): Promise<AniListResult> {
  const query = `query ($search: String) {
    Media(search: $search, type: ANIME) {
      id
      title { romaji english native }
      episodes
      coverImage { large extraLarge }
      format
      season
      seasonYear
    }
  }`;
  try {
    const res = await fetch(ANILIST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ query, variables: { search: title } }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status === 403) {
      const msg = body?.errors?.[0]?.message ?? "AniList temporarily disabled";
      return { kind: "unavailable", message: msg };
    }
    if (!res.ok) {
      return { kind: "error", message: `HTTP ${res.status}` };
    }
    if (body?.errors?.length) {
      const msg = body.errors[0].message ?? "anilist error";
      if (/disabled|unavailable/i.test(msg)) return { kind: "unavailable", message: msg };
      return { kind: "error", message: msg };
    }
    return { kind: "ok", media: body?.data?.Media ?? null };
  } catch (e) {
    return { kind: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

function confidence(parsedTitle: string, media: AniListMedia): number {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const p = norm(parsedTitle);
  const candidates = [media.title?.romaji, media.title?.english, media.title?.native]
    .filter(Boolean)
    .map((s) => norm(s as string));
  let best = 0;
  for (const c of candidates) {
    if (!c) continue;
    if (c === p) best = Math.max(best, 1);
    else if (c.includes(p) || p.includes(c)) best = Math.max(best, 0.8);
    else {
      const pw = new Set(p.split(" "));
      const cw = c.split(" ");
      const overlap = cw.filter((w) => pw.has(w)).length / Math.max(cw.length, 1);
      best = Math.max(best, overlap * 0.7);
    }
  }
  return Math.round(best * 100) / 100;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, error: "Supabase env vars ausentes" }, 500);
  }
  const supabase = createClient(supabaseUrl, serviceKey);

  const url = new URL(req.url);
  let limit = Math.min(parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 500);
  let reprocess = url.searchParams.get("reprocess") === "1";
  let onlyIds: string[] | null = null;

  // Aceita { ids: string[], reprocess?: boolean, limit?: number } via POST body
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (Array.isArray(body?.ids) && body.ids.length > 0) {
        const ids = body.ids.map((x: unknown) => String(x));
        onlyIds = ids;
        limit = Math.min(ids.length, 500);
        reprocess = true; // import explícito sempre processa, ignorando "já existe"
      }
      if (typeof body?.limit === "number") limit = Math.min(body.limit, 500);
      if (body?.reprocess === true) reprocess = true;
    } catch {
      // sem body, segue com query params
    }
  }

  const started = performance.now();
  const stats = {
    scanned: 0,
    parsed: 0,
    parse_failed: 0,
    matched: 0,
    needs_review: 0,
    anilist_unavailable: 0,
    cache_hits: 0,
    errors: 0,
  };
  const errorDetails: string[] = [];

  try {
    // 1) Pega seek_videos (filtrado por ids se fornecido) que ainda não estão na release_queue (ou reprocess)
    let vq = supabase
      .from("seek_videos")
      .select("seek_video_id, filename, title, thumbnail_url, duration_seconds")
      .order("last_synced_at", { ascending: false });
    if (onlyIds) vq = vq.in("seek_video_id", onlyIds);
    else vq = vq.limit(1000);
    const { data: videos, error: vErr } = await vq;
    if (vErr) return json({ ok: false, error: vErr.message }, 500);

    const seekIds = (videos ?? []).map((v) => v.seek_video_id);
    let existingIds = new Set<string>();
    if (!reprocess && seekIds.length > 0) {
      const { data: existing } = await supabase
        .from("release_queue")
        .select("seek_video_id, status")
        .in("seek_video_id", seekIds);
      // Considera "existente" se já foi processado com sucesso. anilist_unavailable e needs_review podem ser reprocessados.
      existingIds = new Set(
        (existing ?? [])
          .filter((e) => e.status !== "anilist_unavailable" && e.status !== "needs_review")
          .map((e) => e.seek_video_id as string),
      );
    }

    const todo = (videos ?? []).filter((v) => !existingIds.has(v.seek_video_id)).slice(0, limit);

    for (const v of todo) {
      stats.scanned++;
      const filename = v.filename ?? v.title ?? "";
      const parsed = parseFilename(filename);

      if (!parsed) {
        stats.parse_failed++;
        await supabase.from("release_queue").upsert(
          {
            seek_video_id: v.seek_video_id,
            source: "seek",
            parsed_title: null,
            status: "needs_review",
            status_reason: "filename não reconhecido pelo parser",
            thumbnail_url: v.thumbnail_url,
            duration_seconds: v.duration_seconds,
          },
          { onConflict: "seek_video_id" },
        );
        continue;
      }
      stats.parsed++;

      // 2) cache lookup
      const cacheKey = parsed.title.toLowerCase();
      let media: AniListMedia | null = null;
      let unavailable = false;

      const { data: cached } = await supabase
        .from("anilist_cache")
        .select("payload, anilist_id, expires_at")
        .eq("search_key", cacheKey)
        .maybeSingle();

      if (cached && new Date(cached.expires_at) > new Date()) {
        stats.cache_hits++;
        media = (cached.payload as AniListMedia | null) ?? null;
        await supabase
          .from("anilist_cache")
          .update({ hit_count: 1, last_hit_at: new Date().toISOString() })
          .eq("search_key", cacheKey);
      } else {
        const result = await searchAniList(parsed.title);
        if (result.kind === "unavailable") {
          unavailable = true;
        } else if (result.kind === "error") {
          stats.errors++;
          errorDetails.push(`${parsed.title}: ${result.message}`);
        } else {
          media = result.media;
          // grava cache mesmo se null (negativo) para evitar re-hit
          await supabase.from("anilist_cache").upsert(
            {
              search_key: cacheKey,
              anilist_id: media?.id ?? null,
              payload: media as unknown as Record<string, unknown> | null,
              expires_at: new Date(Date.now() + CACHE_TTL_DAYS * 86400_000).toISOString(),
              hit_count: 1,
              last_hit_at: new Date().toISOString(),
            },
            { onConflict: "search_key" },
          );
        }
        // pequeno respiro pra não martelar AniList
        await new Promise((r) => setTimeout(r, 120));
      }

      // 3) decide status
      let status = "needs_review";
      let reason: string | null = "sem match no AniList";
      let conf = 0;

      if (unavailable) {
        status = "anilist_unavailable";
        reason = "AniList API temporariamente desativada (403)";
        stats.anilist_unavailable++;
      } else if (media) {
        conf = confidence(parsed.title, media);
        if (conf >= 0.8) {
          status = "matched";
          reason = null;
          stats.matched++;
        } else {
          status = "needs_review";
          reason = `match fraco (confidence=${conf})`;
          stats.needs_review++;
        }
      } else {
        stats.needs_review++;
      }

      const thumb = media?.coverImage?.extraLarge ?? media?.coverImage?.large ?? v.thumbnail_url;

      await supabase.from("release_queue").upsert(
        {
          seek_video_id: v.seek_video_id,
          source: "seek",
          parsed_title: parsed.title,
          parsed_season: parsed.season,
          parsed_episode: parsed.episode,
          anilist_id: media?.id ?? null,
          anilist_payload: (media as unknown as Record<string, unknown>) ?? null,
          match_confidence: conf,
          matched_anime_id: media?.id ? String(media.id) : null,
          thumbnail_url: thumb,
          duration_seconds: v.duration_seconds,
          status,
          status_reason: reason,
        },
        { onConflict: "seek_video_id" },
      );
    }

    const elapsed = Math.round(performance.now() - started);
    return json({ ok: true, latency_ms: elapsed, ...stats, error_details: errorDetails.slice(0, 5) }, 200);
  } catch (err) {
    const elapsed = Math.round(performance.now() - started);
    return json(
      {
        ok: false,
        latency_ms: elapsed,
        ...stats,
        error: err instanceof Error ? err.message : String(err),
        error_details: errorDetails,
      },
      200,
    );
  }
});

function json(payload: unknown, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
