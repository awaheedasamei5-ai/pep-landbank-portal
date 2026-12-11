type DeployEnv = Record<string, string | undefined>;
const project = "sbydzrlzqxcdbudjaube";
const publicUrl = `https://${project}.supabase.co`;

export function recoveryConfig(env: DeployEnv) {
  if (env.VERCEL_ENV !== "production") return null;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  let configured: URL;
  try { configured = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? ""); } catch { return null; }
  if (configured.origin !== publicUrl || configured.username || configured.password ||
    configured.pathname !== "/" || configured.search || configured.hash || !key) return null;
  if (/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(key)) return { url: publicUrl, publishableKey: key };
  // Recognize only the public legacy anon credential. Never render a service credential.
  const segments = key.split(".");
  if (segments.length !== 3 || segments.some(part => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  try {
    const claims = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));
    return claims?.role === "anon" && claims.ref === project ? { url: publicUrl, publishableKey: key } : null;
  } catch { return null; }
}
