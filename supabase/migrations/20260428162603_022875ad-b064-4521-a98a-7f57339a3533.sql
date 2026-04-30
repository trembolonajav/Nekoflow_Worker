CREATE TABLE public.crawl_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  url text NOT NULL,
  source text NOT NULL DEFAULT 'nyaa',
  status text NOT NULL DEFAULT 'pending',
  status_reason text,
  pages_total integer,
  pages_done integer NOT NULL DEFAULT 0,
  items_found integer NOT NULL DEFAULT 0,
  items_new integer NOT NULL DEFAULT 0,
  items_filtered integer NOT NULL DEFAULT 0,
  items_failed integer NOT NULL DEFAULT 0,
  release_group_filter text,
  quality_filter text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.crawl_jobs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "auth read crawl_jobs" ON public.crawl_jobs
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "crawl_jobs insert auth" ON public.crawl_jobs
  FOR INSERT TO authenticated WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "crawl_jobs update auth" ON public.crawl_jobs
  FOR UPDATE TO authenticated USING (auth.uid() IS NOT NULL) WITH CHECK (auth.uid() IS NOT NULL);
CREATE POLICY "crawl_jobs delete auth" ON public.crawl_jobs
  FOR DELETE TO authenticated USING (auth.uid() IS NOT NULL);

CREATE TRIGGER crawl_jobs_touch_updated_at
BEFORE UPDATE ON public.crawl_jobs
FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

CREATE INDEX crawl_jobs_status_idx ON public.crawl_jobs(status);
CREATE INDEX crawl_jobs_created_at_idx ON public.crawl_jobs(created_at DESC);