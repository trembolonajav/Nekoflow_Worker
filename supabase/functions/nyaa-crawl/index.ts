// Edge Function: nyaa-crawl
// Recebe um job_id, varre todas as páginas de uma URL do Nyaa.si,
// extrai magnets, dedupa via seen_releases (por infohash) e injeta
// novos itens na release_queue como source='nyaa', exatamente como o RSS faz.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const UA = "nekoflow-worker/0.1 (+nyaa-crawl)";
const MAX_PAGES = 200; // safety cap
const PAGE_DELAY_MS = 800;

interface NyaaItem {
  title: string;
  infohash: string | null;
  magnet: string | null;
  torrentUrl: string | null;
}

function buildPageUrl(baseUrl: string, page: number): string {
  const u = new URL(baseUrl);
  if (page <= 1) {
    u.searchParams.delete("p");
  } else {
    u.searchParams.set("p", String(page));
  }
  return u.toString();
}

// Detecta o número da última página a partir do paginador do Nyaa.
// Procura por links ?p=N e pega o maior; senão tenta "Last" link; senão 1.
function detectLastPage(html: string): number {
  let max = 1;
  const re = /[?&]p=(\d+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const n = parseInt(m[1], 10);
    if (Number.isFinite(n) && n > max) max = n;
  }
  return max;
}

// Extrai itens de uma página de listagem do Nyaa.
// Cada linha da tabela tem um título <a href="/view/ID"> e na coluna seguinte
// dois links: um magnet:?xt=urn:btih:HASH e um /download/ID.torrent.
function parseNyaaPage(html: string, baseUrl: string): NyaaItem[] {
  const items: NyaaItem[] = [];
  // Quebra por linhas <tr ...>...</tr>
  const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let row: RegExpExecArray | null;
  while ((row = rowRe.exec(html)) !== null) {
    const block = row[1];

    // Título: primeiro <a href="/view/..."> com title="..."
    const titleMatch =
      block.match(/<a[^>]+href="\/view\/\d+[^"]*"[^>]*title="([^"]+)"/i) ||
      block.match(/<a[^>]+href="\/view\/\d+[^"]*"[^>]*>([^<]+)<\/a>/i);
    const title = titleMatch ? decodeHtml(titleMatch[1]).trim() : null;
    if (!title) continue;

    const magnetMatch = block.match(/href="(magnet:\?[^"]+)"/i);
    const magnet = magnetMatch ? magnetMatch[1] : null;

    let infohash: string | null = null;
    if (magnet) {
      const ih = magnet.match(/btih:([a-fA-F0-9]{40})/);
      if (ih) infohash = ih[1].toLowerCase();
    }

    const torrentMatch = block.match(/href="(\/download\/\d+\.torrent)"/i);
    const torrentUrl = torrentMatch ? new URL(torrentMatch[1], baseUrl).toString() : null;

    if (!magnet && !torrentUrl) continue;
    items.push({ title, infohash, magnet, torrentUrl });
  }
  return items;
}

function decodeHtml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function applyFilters(
  title: string,
  releaseGroupFilter: string | null,
  qualityFilter: string | null,
): boolean {
  if (releaseGroupFilter) {
    const groups = releaseGroupFilter.split(",").map((g) => g.trim().toLowerCase()).filter(Boolean);
    if (groups.length > 0 && !groups.some((g) => title.toLowerCase().includes(g))) return false;
  }
  if (qualityFilter) {
    const qs = qualityFilter.split(",").map((q) => q.trim().toLowerCase()).filter(Boolean);
    if (qs.length > 0 && !qs.some((q) => title.toLowerCase().includes(q))) return false;
  }
  return true;
}

function pickSourceUrl(item: NyaaItem): string | null {
  if (item.magnet) return item.magnet;
  if (item.infohash) return `magnet:?xt=urn:btih:${item.infohash}`;
  return item.torrentUrl;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let jobId: string | null = null;
  try {
    const body = await req.json();
    jobId = body?.jobId ?? null;
  } catch { /* */ }

  if (!jobId) {
    return new Response(JSON.stringify({ ok: false, error: "jobId required" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const { data: job, error: jErr } = await supabase
    .from("crawl_jobs").select("*").eq("id", jobId).single();
  if (jErr || !job) {
    return new Response(JSON.stringify({ ok: false, error: jErr?.message ?? "job not found" }), {
      status: 404,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  await supabase.from("crawl_jobs").update({
    status: "running",
    status_reason: null,
    started_at: new Date().toISOString(),
    pages_done: 0,
    items_found: 0,
    items_new: 0,
    items_filtered: 0,
    items_failed: 0,
  }).eq("id", jobId);

  let pageNum = 1;
  let pagesTotal: number | null = null;
  let itemsFound = 0, itemsNew = 0, itemsFiltered = 0, itemsFailed = 0;

  try {
    while (pageNum <= MAX_PAGES) {
      const pageUrl = buildPageUrl(job.url, pageNum);
      const res = await fetch(pageUrl, { headers: { "User-Agent": UA } });
      if (!res.ok) throw new Error(`HTTP ${res.status} on page ${pageNum}`);
      const html = await res.text();

      if (pagesTotal === null) {
        pagesTotal = detectLastPage(html);
        await supabase.from("crawl_jobs").update({ pages_total: pagesTotal }).eq("id", jobId);
      }

      const items = parseNyaaPage(html, pageUrl);
      itemsFound += items.length;

      for (const item of items) {
        if (!applyFilters(item.title, job.release_group_filter, job.quality_filter)) {
          itemsFiltered++;
          continue;
        }
        if (item.infohash) {
          const { data: existing } = await supabase
            .from("seen_releases").select("id")
            .eq("infohash", item.infohash).limit(1).maybeSingle();
          if (existing) continue;
        }

        const sourceUrl = pickSourceUrl(item);
        if (!sourceUrl) { itemsFailed++; continue; }

        const { data: queued, error: qErr } = await supabase.from("release_queue").insert({
          source: "nyaa",
          source_url: sourceUrl,
          parsed_title: item.title,
          status: "pending",
          status_reason: `nyaa-crawl:${jobId}`,
        }).select("id").single();

        if (qErr) { itemsFailed++; continue; }

        await supabase.from("seen_releases").insert({
          infohash: item.infohash,
          guid: null,
          source_id: null,
          release_name: item.title,
          release_queue_id: queued.id,
        });

        itemsNew++;
      }

      await supabase.from("crawl_jobs").update({
        pages_done: pageNum,
        items_found: itemsFound,
        items_new: itemsNew,
        items_filtered: itemsFiltered,
        items_failed: itemsFailed,
      }).eq("id", jobId);

      if (pagesTotal !== null && pageNum >= pagesTotal) break;
      if (items.length === 0) break;

      pageNum++;
      await new Promise((r) => setTimeout(r, PAGE_DELAY_MS));
    }

    await supabase.from("crawl_jobs").update({
      status: "done",
      finished_at: new Date().toISOString(),
    }).eq("id", jobId);

    // Dispara o seek-ingest em loop até esvaziar a fila (DEFAULT_LIMIT=20 não cobre crawls grandes)
    try {
      for (let i = 0; i < 20; i++) {
        const { data: ingestRes } = await supabase.functions.invoke("seek-ingest", {
          body: { limit: 100 },
        });
        const sent = (ingestRes as { stats?: { sent?: number } } | null)?.stats?.sent ?? 0;
        if (sent === 0) break;
      }
    } catch (e) {
      console.error("seek-ingest invoke failed", e);
    }

    return new Response(JSON.stringify({
      ok: true,
      jobId,
      pages: pageNum,
      itemsFound, itemsNew, itemsFiltered, itemsFailed,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    const msg = (e as Error).message;
    await supabase.from("crawl_jobs").update({
      status: "failed",
      status_reason: msg,
      finished_at: new Date().toISOString(),
      pages_done: pageNum - 1,
      items_found: itemsFound,
      items_new: itemsNew,
      items_filtered: itemsFiltered,
      items_failed: itemsFailed,
    }).eq("id", jobId);
    return new Response(JSON.stringify({ ok: false, jobId, error: msg }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
