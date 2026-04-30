// Edge Function: seek-organize
// Organiza vídeos da pasta UPLOAD do SeekStreaming em Anime > Temporada N.
//
// Ações:
//   GET  ?action=inventory     -> lista vídeos da pasta Upload + plano
//   GET  ?action=folder-tree   -> lista todas as pastas
//   POST { videoIds?, dryRun?, uploadFolderId?, overrides? } -> organiza
//     overrides: { [videoId]: { animeFolderId?: string; season?: number } }
//
// Config (public.app_config):
//   - seek_upload_folder_id  (string)
//   - season_naming_pattern  (string, default "Temporada {n}")

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SEEK_BASE = "https://seekstreaming.com";

interface SeekFolder {
  id: string;
  name: string;
  parentId: string | null;
  folderCount?: number;
  videoCount?: number;
  isDefault?: boolean;
  createdAt?: string;
}

interface SeekVideo {
  id: string;
  name?: string;
  [k: string]: unknown;
}

interface ParsedTitle {
  anime: string;
  season: number;
  episode: number | null;
  raw: string;
}

interface AnimeAlias {
  alias_key: string;
  folder_id: string;
  folder_name: string;
}

interface FolderCandidate {
  folder_id: string;
  folder_name: string;
  score: number;
}

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Romanos -> int (até XX). Só usado quando bate como token isolado depois do nome.
const ROMAN_MAP: Record<string, number> = {
  i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10,
};

function ordinalToInt(s: string): number | null {
  const m = s.toLowerCase().match(/^(\d{1,2})(?:st|nd|rd|th|[ºª°])$/);
  if (m) return parseInt(m[1], 10);
  return null;
}

/**
 * Parse título de arquivo de anime.
 * Estratégia: extrair (e remover) tokens de season/episode/qualidade ANTES de calcular o nome do anime.
 */
function parseTitle(raw: string): ParsedTitle {
  let s = " " + raw + " ";

  // 1. extensão
  s = s.replace(/\.(mkv|mp4|avi|webm|mov|m4v|ts|flv)\b/gi, " ");

  // 2. brackets/parens (qualquer conteúdo)
  s = s.replace(/\[[^\]]*\]/g, " ").replace(/\([^)]*\)/g, " ");

  // 3. tokens de qualidade/codec/release
  s = s.replace(
    /\b(1080p|720p|480p|2160p|4k|x264|x265|h\.?264|h\.?265|hevc|10bit|hi10|aac|flac|opus|ac3|ddp|web[- ]?dl|web[- ]?rip|bluray|bd[- ]?rip|hdrip|dvdrip|dub|dual|legendado|nacional|multi|sub|subbed|raw|uncensored|censored|remux)\b/gi,
    " ",
  );

  let season = 1;
  let episode: number | null = null;

  // 4. SxxExx (mais forte)
  const sxe = s.match(/\bS(\d{1,2})\s*[._-]?\s*E(\d{1,3})\b/i);
  if (sxe) {
    season = parseInt(sxe[1], 10);
    episode = parseInt(sxe[2], 10);
    s = s.replace(sxe[0], " ");
  }

  // 5. Padrões explícitos de SEASON (executa todos, fica com o último número visto)
  const seasonPatterns: RegExp[] = [
    // "2nd Season", "3rd Season", "4th Season"
    /\b(\d{1,2})(?:st|nd|rd|th)\s+season\b/gi,
    // "Season 2", "Season II"
    /\bseason\s+([ivx]{1,4}|\d{1,2})\b/gi,
    // "Temporada 2", "2ª Temporada", "2a Temporada"
    /\b(\d{1,2})\s*[ºª°a]?\s*temporada\b/gi,
    /\btemporada\s+([ivx]{1,4}|\d{1,2})\b/gi,
    // "Part 2", "Cour 2"
    /\b(?:part|cour|parte)\s+([ivx]{1,4}|\d{1,2})\b/gi,
    // " S2 " standalone (cuidado: só se cercado por espaços, sem ser SxxExx que já foi tratado)
    /\bS(\d{1,2})\b(?!\s*E\d)/gi,
  ];
  for (const re of seasonPatterns) {
    let m: RegExpExecArray | null;
    let last: { match: string; n: number } | null = null;
    while ((m = re.exec(s)) !== null) {
      const tok = m[1].toLowerCase();
      const asInt = /^\d+$/.test(tok) ? parseInt(tok, 10) : ROMAN_MAP[tok] ?? null;
      if (asInt && asInt >= 1 && asInt <= 50) last = { match: m[0], n: asInt };
    }
    if (last) {
      season = last.n;
      s = s.replace(new RegExp(last.match.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ");
    }
  }

  // 6. Episódio (se não veio do SxxExx)
  if (episode === null) {
    // " - 12 " ou " – 12 " (mais comum em fansub)
    const epDash = s.match(/[-–—]\s*(\d{1,3})\b/);
    if (epDash) {
      episode = parseInt(epDash[1], 10);
      s = s.replace(epDash[0], " ");
    } else {
      // "Ep 12" / "Episode 12" / "Episodio 12"
      const epWord = s.match(/\b(?:ep|episode|episodio|epis[óo]dio)\s*(\d{1,3})\b/i);
      if (epWord) {
        episode = parseInt(epWord[1], 10);
        s = s.replace(epWord[0], " ");
      } else {
        // último número 1-3 dígitos como fallback
        const matches = [...s.matchAll(/\b(\d{1,3})\b/g)];
        if (matches.length > 0) {
          const lastM = matches[matches.length - 1];
          const n = parseInt(lastM[1], 10);
          if (n > 0 && n < 2000) {
            episode = n;
            const idx = lastM.index ?? -1;
            if (idx >= 0) s = s.slice(0, idx) + " " + s.slice(idx + lastM[0].length);
          }
        }
      }
    }
  }

  // 7. limpeza final do nome
  let anime = s
    .replace(/[._]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[-–—\s]+|[-–—\s]+$/g, "")
    .trim();

  // 8. remove romano isolado no fim do nome (ex: "Wistoria II" -> season 2 e nome limpo)
  const tailRoman = anime.match(/\b([ivx]{1,4})$/i);
  if (tailRoman) {
    const n = ROMAN_MAP[tailRoman[1].toLowerCase()];
    if (n && n >= 2 && n <= 10) {
      season = Math.max(season, n);
      anime = anime.slice(0, -tailRoman[1].length).trim().replace(/[-–—\s]+$/, "").trim();
    }
  }

  // 9. remove "season"/"temporada" sobrando se ficou solto
  anime = anime.replace(/\b(season|temporada|part|cour|parte)\b/gi, "").replace(/\s+/g, " ").trim();

  return { anime: anime || raw, season, episode, raw };
}

async function seekListAllFolders(token: string): Promise<SeekFolder[]> {
  const r = await fetch(`${SEEK_BASE}/api/v1/video/folder`, {
    headers: { "api-token": token, Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`list folders ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as SeekFolder[];
}

async function seekListVideosInFolder(token: string, folderId: string, perPage = 100): Promise<SeekVideo[]> {
  const out: SeekVideo[] = [];
  let page = 1;
  for (;;) {
    const u = `${SEEK_BASE}/api/v1/video/folder/${folderId}?page=${page}&perPage=${perPage}`;
    const r = await fetch(u, { headers: { "api-token": token, Accept: "application/json" } });
    if (!r.ok) throw new Error(`list folder videos ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { data?: SeekVideo[]; metadata?: { maxPage?: number } };
    out.push(...(j.data ?? []));
    const max = j.metadata?.maxPage ?? 1;
    if (page >= max) break;
    page++;
  }
  return out;
}

async function seekCreateFolder(token: string, name: string, parentId: string | null): Promise<string> {
  const r = await fetch(`${SEEK_BASE}/api/v1/video/folder`, {
    method: "POST",
    headers: { "api-token": token, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ folderId: parentId, name }),
  });
  if (r.status !== 201 && r.status !== 200) {
    throw new Error(`create folder ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
  const j = (await r.json()) as { id: string };
  return j.id;
}

async function seekLinkVideo(token: string, folderId: string, videoId: string): Promise<void> {
  const r = await fetch(`${SEEK_BASE}/api/v1/video/folder/${folderId}/link`, {
    method: "POST",
    headers: { "api-token": token, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ videoId }),
  });
  if (r.status !== 204 && r.status !== 200) {
    throw new Error(`link video ${r.status}: ${(await r.text()).slice(0, 200)}`);
  }
}

// deno-lint-ignore no-explicit-any
async function getConfig(supabase: any, key: string): Promise<unknown> {
  const { data, error } = await supabase.from("app_config").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(`config ${key}: ${error.message}`);
  return data?.value;
}

function seasonFolderName(pattern: string, n: number): string {
  return pattern.replace(/\{n\}/g, String(n));
}

// ===== Fuzzy matching =====

/** Dice coefficient sobre bigramas (0..1). */
function diceCoefficient(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      m.set(bg, (m.get(bg) ?? 0) + 1);
    }
    return m;
  };
  const A = bigrams(a);
  const B = bigrams(b);
  let intersection = 0;
  let total = 0;
  for (const [, v] of A) total += v;
  for (const [, v] of B) total += v;
  for (const [k, v] of A) {
    const w = B.get(k);
    if (w) intersection += Math.min(v, w);
  }
  return (2 * intersection) / total;
}

interface FolderIndex {
  byId: Map<string, SeekFolder>;
  rootByNorm: Map<string, SeekFolder>;
  rootList: SeekFolder[];
  childrenByParent: Map<string, SeekFolder[]>;
}

function buildFolderIndex(folders: SeekFolder[], uploadFolderId: string): FolderIndex {
  const byId = new Map<string, SeekFolder>();
  const childrenByParent = new Map<string, SeekFolder[]>();
  for (const f of folders) {
    byId.set(f.id, f);
    const p = f.parentId ?? "__root__";
    if (!childrenByParent.has(p)) childrenByParent.set(p, []);
    childrenByParent.get(p)!.push(f);
  }
  const rootByNorm = new Map<string, SeekFolder>();
  const rootList = folders.filter((f) => f.parentId === null && f.id !== uploadFolderId);
  for (const f of rootList) rootByNorm.set(normalize(f.name), f);
  return { byId, rootByNorm, rootList, childrenByParent };
}

const FUZZY_THRESHOLD = 0.78;
const FUZZY_AUTO_THRESHOLD = 0.88; // acima disso, casamento automático

interface AnimeMatch {
  folder?: SeekFolder;
  confidence: "exact" | "fuzzy" | "alias" | "new";
  score: number;
  candidates: FolderCandidate[];
}

function matchAnimeFolder(
  index: FolderIndex,
  animeName: string,
  aliases: Map<string, AnimeAlias>,
): AnimeMatch {
  const key = normalize(animeName);

  // 1. alias direto
  const alias = aliases.get(key);
  if (alias) {
    const folder = index.byId.get(alias.folder_id);
    if (folder)
      return {
        folder,
        confidence: "alias",
        score: 1,
        candidates: [{ folder_id: folder.id, folder_name: folder.name, score: 1 }],
      };
  }

  // 2. exato
  const exact = index.rootByNorm.get(key);
  if (exact)
    return {
      folder: exact,
      confidence: "exact",
      score: 1,
      candidates: [{ folder_id: exact.id, folder_name: exact.name, score: 1 }],
    };

  // 3. fuzzy: pontua todos os roots
  const scored: FolderCandidate[] = index.rootList
    .map((f) => {
      const fk = normalize(f.name);
      let score = diceCoefficient(key, fk);
      // bônus se um contém o outro inteiro (caso "Wistoria" vs "Tsue to Tsurugi no Wistoria")
      if (fk.includes(key) || key.includes(fk)) {
        const ratio = Math.min(key.length, fk.length) / Math.max(key.length, fk.length);
        score = Math.max(score, 0.7 + ratio * 0.3);
      }
      return { folder_id: f.id, folder_name: f.name, score: Number(score.toFixed(3)) };
    })
    .filter((c) => c.score >= FUZZY_THRESHOLD)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  if (scored.length > 0 && scored[0].score >= FUZZY_AUTO_THRESHOLD) {
    const folder = index.byId.get(scored[0].folder_id)!;
    return { folder, confidence: "fuzzy", score: scored[0].score, candidates: scored };
  }

  return { confidence: "new", score: 0, candidates: scored };
}

function findSeasonFolder(index: FolderIndex, animeFolderId: string, seasonName: string): SeekFolder | undefined {
  const children = index.childrenByParent.get(animeFolderId) ?? [];
  const key = normalize(seasonName);
  // exato
  const ex = children.find((c) => normalize(c.name) === key);
  if (ex) return ex;
  // fuzzy leve só pra "temporada 2" vs "temporada 02" etc.
  return children.find((c) => {
    const ck = normalize(c.name);
    return diceCoefficient(ck, key) >= 0.9;
  });
}

// deno-lint-ignore no-explicit-any
async function loadAliases(supabase: any): Promise<Map<string, AnimeAlias>> {
  const { data, error } = await supabase.from("anime_aliases").select("alias_key,folder_id,folder_name");
  if (error) return new Map();
  const m = new Map<string, AnimeAlias>();
  for (const row of (data ?? []) as AnimeAlias[]) {
    m.set(normalize(row.alias_key), row);
  }
  return m;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const token = Deno.env.get("SEEKSTREAMING_TOKEN");
    if (!token) return json({ ok: false, error: "SEEKSTREAMING_TOKEN ausente" }, 500);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "Supabase env vars ausentes" }, 500);
    const supabase = createClient(supabaseUrl, serviceKey);

    const url = new URL(req.url);
    const action = url.searchParams.get("action") ?? (req.method === "POST" ? "organize" : "inventory");

    const cfgUploadRaw = await getConfig(supabase, "seek_upload_folder_id");
    const cfgPatternRaw = await getConfig(supabase, "season_naming_pattern");
    let uploadFolderId = typeof cfgUploadRaw === "string" ? cfgUploadRaw : "";
    const seasonPattern =
      typeof cfgPatternRaw === "string" && cfgPatternRaw.trim() ? cfgPatternRaw : "Temporada {n}";

    let body: {
      videoIds?: string[];
      dryRun?: boolean;
      uploadFolderId?: string;
      overrides?: Record<string, { animeFolderId?: string; season?: number }>;
    } = {};
    if (req.method === "POST") {
      try {
        body = await req.json();
      } catch {
        /* ignore */
      }
      if (body.uploadFolderId) uploadFolderId = body.uploadFolderId;
    }

    // ---------- folder-tree ----------
    if (action === "folder-tree") {
      const folders = await seekListAllFolders(token);
      return json({ ok: true, folders }, 200);
    }

    // ---------- inventory ----------
    if (action === "inventory") {
      if (!uploadFolderId)
        return json({ ok: false, error: "Configure 'ID da pasta Upload' em Settings primeiro." }, 400);
      const folders = await seekListAllFolders(token);
      const index = buildFolderIndex(folders, uploadFolderId);
      const upload = folders.find((f) => f.id === uploadFolderId);
      if (!upload) return json({ ok: false, error: `Pasta upload '${uploadFolderId}' não encontrada` }, 404);

      const aliases = await loadAliases(supabase);
      const videos = await seekListVideosInFolder(token, uploadFolderId);
      const plan = videos.map((v) => {
        const parsed = parseTitle(String(v.name ?? ""));
        const am = matchAnimeFolder(index, parsed.anime, aliases);
        const seasonName = seasonFolderName(seasonPattern, parsed.season);
        let seasonFolder: SeekFolder | undefined;
        if (am.folder) seasonFolder = findSeasonFolder(index, am.folder.id, seasonName);
        return {
          video_id: v.id,
          video_name: v.name ?? "",
          parsed,
          target_anime_folder_name: am.folder?.name ?? parsed.anime,
          target_anime_folder_id: am.folder?.id ?? null,
          target_season_folder_name: seasonName,
          target_season_folder_id: seasonFolder?.id ?? null,
          will_create_anime: !am.folder,
          will_create_season: !seasonFolder,
          match_confidence: am.confidence,
          match_score: am.score,
          candidates: am.candidates,
        };
      });

      // candidatos globais (top-level roots) para o seletor de override no UI
      const allRoots = index.rootList.map((f) => ({ folder_id: f.id, folder_name: f.name }));

      return json(
        {
          ok: true,
          upload_folder: { id: upload.id, name: upload.name, total_videos: videos.length },
          season_pattern: seasonPattern,
          plan,
          all_roots: allRoots,
        },
        200,
      );
    }

    // ---------- organize ----------
    if (action === "organize") {
      if (!uploadFolderId)
        return json({ ok: false, error: "Configure 'seek_upload_folder_id' em Settings primeiro." }, 400);
      const dryRun = !!body.dryRun;
      const overrides = body.overrides ?? {};
      const folders = await seekListAllFolders(token);
      const index = buildFolderIndex(folders, uploadFolderId);
      const upload = folders.find((f) => f.id === uploadFolderId);
      if (!upload) return json({ ok: false, error: `Pasta upload '${uploadFolderId}' não encontrada` }, 404);

      const aliases = await loadAliases(supabase);

      let videos = await seekListVideosInFolder(token, uploadFolderId);
      if (body.videoIds && body.videoIds.length > 0) {
        const set = new Set(body.videoIds);
        videos = videos.filter((v) => set.has(v.id));
      }

      const stats = { processed: 0, moved: 0, foldersCreated: 0, errors: 0, skipped: 0 };
      const results: Array<Record<string, unknown>> = [];
      const createdAnime = new Map<string, string>();
      const createdSeason = new Map<string, string>();

      for (const v of videos) {
        stats.processed++;
        const parsed = parseTitle(String(v.name ?? ""));
        const ov = overrides[v.id] ?? {};
        const finalSeason = ov.season ?? parsed.season;
        const seasonName = seasonFolderName(seasonPattern, finalSeason);
        const animeKey = normalize(parsed.anime);
        const resBase: Record<string, unknown> = {
          video_id: v.id,
          video_name: v.name,
          parsed,
          target_anime: parsed.anime,
          target_season: seasonName,
          override_used: !!(ov.animeFolderId || ov.season),
        };

        try {
          // Resolve pasta do anime
          let animeFolderId: string | undefined;
          let animeFolderName = parsed.anime;

          if (ov.animeFolderId) {
            // override manual ganha de tudo
            const f = index.byId.get(ov.animeFolderId);
            if (!f) throw new Error(`override animeFolderId '${ov.animeFolderId}' inválido`);
            animeFolderId = f.id;
            animeFolderName = f.name;
          } else {
            const cached = createdAnime.get(animeKey);
            if (cached) {
              animeFolderId = cached;
              animeFolderName = index.byId.get(cached)?.name ?? animeFolderName;
            } else {
              const am = matchAnimeFolder(index, parsed.anime, aliases);
              if (am.folder) {
                animeFolderId = am.folder.id;
                animeFolderName = am.folder.name;
                resBase.match_confidence = am.confidence;
              } else {
                if (dryRun) {
                  resBase.action = "would_create_anime_and_season_and_link";
                  resBase.candidates = am.candidates;
                  results.push(resBase);
                  stats.skipped++;
                  continue;
                }
                animeFolderId = await seekCreateFolder(token, parsed.anime, null);
                createdAnime.set(animeKey, animeFolderId);
                stats.foldersCreated++;
                await supabase.from("seek_folders").insert({
                  anime_key: animeKey,
                  anime_title: parsed.anime,
                  kind: "anime",
                  folder_id: animeFolderId,
                  parent_folder_id: null,
                });
                const nf: SeekFolder = { id: animeFolderId, name: parsed.anime, parentId: null };
                index.byId.set(animeFolderId, nf);
                index.rootByNorm.set(animeKey, nf);
                index.rootList.push(nf);
                await sleep(150);
              }
            }
          }

          // Resolve pasta da temporada
          const seasonKey = `${animeFolderId}|${normalize(seasonName)}`;
          let seasonFolderId: string | undefined =
            createdSeason.get(seasonKey) ??
            findSeasonFolder(index, animeFolderId!, seasonName)?.id;
          if (!seasonFolderId) {
            if (dryRun) {
              resBase.action = "would_create_season_and_link";
              resBase.target_anime_folder = { id: animeFolderId, name: animeFolderName };
              results.push(resBase);
              stats.skipped++;
              continue;
            }
            seasonFolderId = await seekCreateFolder(token, seasonName, animeFolderId!);
            createdSeason.set(seasonKey, seasonFolderId);
            stats.foldersCreated++;
            await supabase.from("seek_folders").insert({
              anime_key: animeKey,
              anime_title: animeFolderName,
              season: finalSeason,
              kind: "season",
              folder_id: seasonFolderId,
              parent_folder_id: animeFolderId,
            });
            const nf: SeekFolder = { id: seasonFolderId, name: seasonName, parentId: animeFolderId! };
            index.byId.set(seasonFolderId, nf);
            if (!index.childrenByParent.has(animeFolderId!)) index.childrenByParent.set(animeFolderId!, []);
            index.childrenByParent.get(animeFolderId!)!.push(nf);
            await sleep(150);
          }

          if (dryRun) {
            resBase.action = "would_link";
            resBase.target_folder_id = seasonFolderId;
            resBase.target_anime_folder = { id: animeFolderId, name: animeFolderName };
            results.push(resBase);
            stats.skipped++;
            continue;
          }
          await seekLinkVideo(token, seasonFolderId, v.id);
          stats.moved++;
          resBase.action = "linked";
          resBase.target_folder_id = seasonFolderId;
          resBase.target_anime_folder = { id: animeFolderId, name: animeFolderName };
          results.push(resBase);

          await supabase.from("organize_log").insert({
            status: "ok",
            anime_title: animeFolderName,
            season: finalSeason,
            target_folder_id: seasonFolderId,
            seek_video_id: v.id,
          });
          await sleep(200);
        } catch (e) {
          stats.errors++;
          const msg = errMsg(e);
          resBase.action = "error";
          resBase.error = msg;
          results.push(resBase);
          await supabase.from("organize_log").insert({
            status: "error",
            anime_title: parsed.anime,
            season: finalSeason,
            seek_video_id: v.id,
            error: msg,
          });
        }
      }

      return json({ ok: true, dryRun, stats, results }, 200);
    }

    return json({ ok: false, error: `unknown action ${action}` }, 400);
  } catch (e) {
    return json({ ok: false, error: errMsg(e) }, 500);
  }
});
