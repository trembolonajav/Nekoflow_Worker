// Edge Function: rss-poll
// Lê todas as fontes RSS habilitadas, faz fetch de cada feed,
// dedupe via seen_releases (por guid/infohash) e injeta novos itens
// na release_queue como source='rss', salvando o link/magnet em source_url
// para que seek-ingest possa enviar pro Seek depois.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

interface RssItem {
  title: string;
  guid: string | null;
  infohash: string | null;
  link: string | null;
  magnet: string | null;
  pubDate: string | null;
}

function parseRss(xml: string): RssItem[] {
  const items: RssItem[] = [];
  const itemRe = /<item\b[\s\S]*?<\/item>/gi;
  const matches = xml.match(itemRe) ?? [];

  for (const block of matches) {
    const title = pick(block, "title");
    const guid = pick(block, "guid");
    const link = pick(block, "link");
    const pubDate = pick(block, "pubDate");
    const infohash =
      pick(block, "nyaa:infoHash") ||
      pick(block, "torrent:infoHash") ||
      extractInfohashFromMagnet(block);
    const magnet = extractMagnet(block);

    if (!title) continue;
    items.push({
      title: title.trim(),
      guid: guid?.trim() || null,
      infohash: infohash?.toLowerCase() || null,
      link: link?.trim() || null,
      magnet: magnet || null,
      pubDate: pubDate?.trim() || null,
    });
  }
  return items;
}

function pick(block: string, tag: string): string | null {
  const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  if (!m) return null;
  return stripCdata(m[1]);
}

function stripCdata(s: string): string {
  return s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").trim();
}

function extractInfohashFromMagnet(block: string): string | null {
  const m = block.match(/btih:([a-fA-F0-9]{40})/);
  return m ? m[1] : null;
}

function extractMagnet(block: string): string | null {
  // captura o primeiro magnet:? do bloco
  const m = block.match(/magnet:\?[^\s"'<>]+/i);
  return m ? m[0] : null;
}

// Decide qual URL guardar em source_url para o seek-ingest:
// magnet > infohash sintético > link http (.torrent direto, página, etc)
function pickSourceUrl(item: RssItem): string | null {
  if (item.magnet) return item.magnet;
  if (item.infohash) return `magnet:?xt=urn:btih:${item.infohash}&dn=${encodeURIComponent(item.title)}`;
  if (item.link && /^https?:\/\//i.test(item.link)) return item.link;
  return null;
}

function applyFilters(
  item: RssItem,
  releaseGroupFilter: string | null,
  qualityFilter: string | null,
): boolean {
  if (releaseGroupFilter) {
    const groups = releaseGroupFilter.split(",").map((g) => g.trim().toLowerCase()).filter(Boolean);
    if (groups.length > 0 && !groups.some((g) => item.title.toLowerCase().includes(g))) return false;
  }
  if (qualityFilter) {
    const qs = qualityFilter.split(",").map((q) => q.trim().toLowerCase()).filter(Boolean);
    if (qs.length > 0 && !qs.some((q) => item.title.toLowerCase().includes(q))) return false;
  }
  return true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );

  let onlySourceId: string | null = null;
  if (req.method === "POST") {
    try {
      const body = await req.json();
      if (body?.sourceId) onlySourceId = body.sourceId;
    } catch { /* sem body */ }
  }

  let q = supabase.from("rss_sources").select("*").eq("enabled", true);
  if (onlySourceId) q = q.eq("id", onlySourceId);
  const { data: sources, error: sErr } = await q;
  if (sErr) {
    return new Response(JSON.stringify({ ok: false, error: sErr.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const summary: Array<Record<string, unknown>> = [];

  for (const src of sources ?? []) {
    const sourceSummary: Record<string, unknown> = {
      source_id: src.id,
      name: src.name,
      url: src.url,
      fetched: 0,
      filtered: 0,
      new: 0,
      error: null as string | null,
    };

    try {
      const res = await fetch(src.url, {
        headers: { "User-Agent": "nekoflow-worker/0.1 (+rss-poll)" },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const items = parseRss(xml);
      sourceSummary.fetched = items.length;

      for (const item of items) {
        if (!applyFilters(item, src.release_group_filter, src.quality_filter)) {
          (sourceSummary.filtered as number)++;
          continue;
        }

        const dedupKey = item.guid || item.infohash;
        if (dedupKey) {
          const { data: existing } = await supabase
            .from("seen_releases")
            .select("id")
            .or(
              [
                item.guid ? `guid.eq.${item.guid}` : null,
                item.infohash ? `infohash.eq.${item.infohash}` : null,
              ].filter(Boolean).join(","),
            )
            .limit(1)
            .maybeSingle();
          if (existing) continue;
        }

        const sourceUrl = pickSourceUrl(item);

        const { data: queued, error: qErr } = await supabase
          .from("release_queue")
          .insert({
            source: "rss",
            source_url: sourceUrl,
            parsed_title: item.title,
            status: "pending",
            status_reason: `rss:${src.name}`,
          })
          .select("id")
          .single();

        if (qErr) {
          console.error("queue insert error", qErr);
          continue;
        }

        await supabase.from("seen_releases").insert({
          guid: item.guid,
          infohash: item.infohash,
          source_id: src.id,
          release_name: item.title,
          release_queue_id: queued.id,
        });

        (sourceSummary.new as number)++;
      }

      await supabase.from("rss_sources").update({
        last_polled_at: new Date().toISOString(),
        last_poll_items: sourceSummary.new,
        last_poll_error: null,
      }).eq("id", src.id);
    } catch (e) {
      sourceSummary.error = (e as Error).message;
      await supabase.from("rss_sources").update({
        last_polled_at: new Date().toISOString(),
        last_poll_error: sourceSummary.error,
      }).eq("id", src.id);
    }

    summary.push(sourceSummary);
  }

  return new Response(
    JSON.stringify({ ok: true, sources: summary.length, summary }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
