-- ============================================================
-- NekoFlow Worker — schema completo (migrations 1..5 consolidadas)
-- ============================================================

-- Trigger genérico para updated_at
CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.touch_updated_at() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.touch_updated_at() FROM anon;
REVOKE EXECUTE ON FUNCTION public.touch_updated_at() FROM authenticated;

-- ============ app_config ============
CREATE TABLE public.app_config (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.app_config ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read app_config" ON public.app_config FOR SELECT TO authenticated USING (true);
CREATE POLICY "app_config insert auth" ON public.app_config FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "app_config update auth" ON public.app_config FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "app_config delete auth" ON public.app_config FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);
CREATE TRIGGER trg_app_config_updated_at
  BEFORE UPDATE ON public.app_config
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
INSERT INTO public.app_config (key, value) VALUES
  ('seek_upload_folder_id', '""'::jsonb),
  ('season_naming_pattern', '"Temporada {n}"'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ============ seek_folders ============
CREATE TABLE public.seek_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  anime_key text NOT NULL,
  anime_title text NOT NULL,
  season integer,
  kind text NOT NULL CHECK (kind IN ('anime','season')),
  folder_id text NOT NULL,
  parent_folder_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (anime_key, kind, season)
);
CREATE INDEX idx_seek_folders_anime_key ON public.seek_folders(anime_key);
CREATE TRIGGER seek_folders_touch BEFORE UPDATE ON public.seek_folders
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
ALTER TABLE public.seek_folders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read seek_folders" ON public.seek_folders FOR SELECT TO authenticated USING (true);
CREATE POLICY "seek_folders insert auth" ON public.seek_folders FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "seek_folders update auth" ON public.seek_folders FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "seek_folders delete auth" ON public.seek_folders FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

-- ============ organize_log ============
CREATE TABLE public.organize_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seek_video_id text,
  release_queue_id uuid,
  anime_title text,
  season integer,
  target_folder_id text,
  status text NOT NULL,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_organize_log_created ON public.organize_log(created_at DESC);
ALTER TABLE public.organize_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read organize_log" ON public.organize_log FOR SELECT TO authenticated USING (true);
CREATE POLICY "organize_log insert auth" ON public.organize_log FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "organize_log update auth" ON public.organize_log FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "organize_log delete auth" ON public.organize_log FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

-- ============ anime_aliases ============
CREATE TABLE public.anime_aliases (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  alias_key TEXT NOT NULL UNIQUE,
  folder_id TEXT NOT NULL,
  folder_name TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.anime_aliases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read anime_aliases" ON public.anime_aliases FOR SELECT TO authenticated USING (true);
CREATE POLICY "anime_aliases insert auth" ON public.anime_aliases FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "anime_aliases update auth" ON public.anime_aliases FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "anime_aliases delete auth" ON public.anime_aliases FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);
CREATE TRIGGER touch_anime_aliases_updated_at
  BEFORE UPDATE ON public.anime_aliases
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
CREATE INDEX idx_anime_aliases_alias_key ON public.anime_aliases(alias_key);

-- ============ seek_videos ============
CREATE TABLE public.seek_videos (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  seek_video_id TEXT NOT NULL UNIQUE,
  filename TEXT,
  title TEXT,
  thumbnail_url TEXT,
  duration_seconds INTEGER,
  size_bytes BIGINT,
  seek_status TEXT,
  raw_payload JSONB,
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_seek_videos_status ON public.seek_videos(seek_status);
CREATE INDEX idx_seek_videos_synced ON public.seek_videos(last_synced_at DESC);
CREATE TRIGGER trg_seek_videos_updated BEFORE UPDATE ON public.seek_videos
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
ALTER TABLE public.seek_videos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read seek_videos" ON public.seek_videos FOR SELECT TO authenticated USING (true);
CREATE POLICY "seek_videos insert auth" ON public.seek_videos FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "seek_videos update auth" ON public.seek_videos FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "seek_videos delete auth" ON public.seek_videos FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

-- ============ release_queue ============
CREATE TABLE public.release_queue (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  seek_video_id TEXT UNIQUE,
  source TEXT NOT NULL,
  source_url TEXT,
  seek_upload_task_id TEXT,
  parsed_title TEXT,
  parsed_season INTEGER,
  parsed_episode INTEGER,
  anilist_id INTEGER,
  anilist_payload JSONB,
  match_confidence NUMERIC(4,3),
  matched_anime_id TEXT,
  thumbnail_url TEXT,
  duration_seconds INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  status_reason TEXT,
  approved_at TIMESTAMPTZ,
  approved_by TEXT,
  published_at TIMESTAMPTZ,
  ingested_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_release_queue_status ON public.release_queue(status);
CREATE INDEX idx_release_queue_anilist ON public.release_queue(anilist_id);
CREATE INDEX idx_release_queue_created ON public.release_queue(created_at DESC);
CREATE INDEX idx_release_queue_seek_task ON public.release_queue(seek_upload_task_id) WHERE seek_upload_task_id IS NOT NULL;
CREATE TRIGGER trg_release_queue_updated BEFORE UPDATE ON public.release_queue
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
ALTER TABLE public.release_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read release_queue" ON public.release_queue FOR SELECT TO authenticated USING (true);
CREATE POLICY "release_queue insert auth" ON public.release_queue FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "release_queue update auth" ON public.release_queue FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "release_queue delete auth" ON public.release_queue FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

-- ============ anilist_cache ============
CREATE TABLE public.anilist_cache (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  search_key TEXT NOT NULL UNIQUE,
  anilist_id INTEGER,
  payload JSONB,
  hit_count INTEGER NOT NULL DEFAULT 0,
  last_hit_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '30 days')
);
CREATE INDEX idx_anilist_cache_anilist_id ON public.anilist_cache(anilist_id);
CREATE INDEX idx_anilist_cache_expires ON public.anilist_cache(expires_at);
CREATE TRIGGER trg_anilist_cache_updated BEFORE UPDATE ON public.anilist_cache
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
ALTER TABLE public.anilist_cache ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read anilist_cache" ON public.anilist_cache FOR SELECT TO authenticated USING (true);
CREATE POLICY "anilist_cache insert auth" ON public.anilist_cache FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "anilist_cache update auth" ON public.anilist_cache FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "anilist_cache delete auth" ON public.anilist_cache FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

-- ============ rss_sources ============
CREATE TABLE public.rss_sources (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  release_group_filter TEXT,
  quality_filter TEXT,
  enabled BOOLEAN NOT NULL DEFAULT true,
  last_polled_at TIMESTAMPTZ,
  last_poll_items INTEGER,
  last_poll_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER trg_rss_sources_updated BEFORE UPDATE ON public.rss_sources
  FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
ALTER TABLE public.rss_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read rss_sources" ON public.rss_sources FOR SELECT TO authenticated USING (true);
CREATE POLICY "rss_sources insert auth" ON public.rss_sources FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "rss_sources update auth" ON public.rss_sources FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "rss_sources delete auth" ON public.rss_sources FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

-- ============ seen_releases ============
CREATE TABLE public.seen_releases (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  infohash TEXT UNIQUE,
  guid TEXT,
  source_id UUID REFERENCES public.rss_sources(id) ON DELETE SET NULL,
  release_name TEXT,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  release_queue_id UUID REFERENCES public.release_queue(id) ON DELETE SET NULL
);
CREATE INDEX idx_seen_releases_guid ON public.seen_releases(guid);
CREATE INDEX idx_seen_releases_first_seen ON public.seen_releases(first_seen_at DESC);
ALTER TABLE public.seen_releases ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read seen_releases" ON public.seen_releases FOR SELECT TO authenticated USING (true);
CREATE POLICY "seen_releases insert auth" ON public.seen_releases FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "seen_releases update auth" ON public.seen_releases FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "seen_releases delete auth" ON public.seen_releases FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

-- ============ webhook_log ============
CREATE TABLE public.webhook_log (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  release_queue_id UUID REFERENCES public.release_queue(id) ON DELETE SET NULL,
  endpoint TEXT NOT NULL,
  request_body JSONB,
  response_status INTEGER,
  response_body TEXT,
  error TEXT,
  attempt INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_webhook_log_queue ON public.webhook_log(release_queue_id);
CREATE INDEX idx_webhook_log_created ON public.webhook_log(created_at DESC);
ALTER TABLE public.webhook_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "auth read webhook_log" ON public.webhook_log FOR SELECT TO authenticated USING (true);
CREATE POLICY "webhook_log insert auth" ON public.webhook_log FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "webhook_log update auth" ON public.webhook_log FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "webhook_log delete auth" ON public.webhook_log FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);