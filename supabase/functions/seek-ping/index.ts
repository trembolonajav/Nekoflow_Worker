// Edge Function: seek-ping
// Testa se o token do SeekStreaming está válido chamando GET /api/v1/user/information
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

const SEEK_BASE = "https://seekstreaming.com";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const token = Deno.env.get("SEEKSTREAMING_TOKEN");
  if (!token) {
    return json({ ok: false, error: "SEEKSTREAMING_TOKEN não configurado" }, 500);
  }

  const started = performance.now();

  try {
    const res = await fetch(`${SEEK_BASE}/api/v1/user/information`, {
      method: "GET",
      headers: {
        "api-token": token,
        Accept: "application/json",
      },
    });

    const elapsed = Math.round(performance.now() - started);
    const text = await res.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* keep as text */ }

    if (!res.ok) {
      return json({
        ok: false,
        latency_ms: elapsed,
        status: res.status,
        statusText: res.statusText,
        body,
      }, 200);
    }

    return json({
      ok: true,
      latency_ms: elapsed,
      status: res.status,
      user: body,
    }, 200);
  } catch (err) {
    const elapsed = Math.round(performance.now() - started);
    const message = err instanceof Error ? err.message : String(err);
    return json({ ok: false, latency_ms: elapsed, error: message }, 200);
  }
});

function json(payload: unknown, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
