type PilotEnv = Record<string, string | undefined>;

export function readRecoveryPilotConfig(env: PilotEnv) {
  if (env.VERCEL_ENV !== "preview" || env.PALMSTEAD_RECOVERY_PILOT !== "enabled") return null;
  const ref = env.PALMSTEAD_RECOVERY_STAGING_REF;
  const publishableKey = env.PALMSTEAD_RECOVERY_STAGING_PUBLISHABLE_KEY;
  if (!ref || !/^[a-z0-9]{20}$/.test(ref) || ref === "sbydzrlzqxcdbudjaube" ||
    !publishableKey || !/^sb_publishable_[A-Za-z0-9_-]{12,}$/.test(publishableKey)) return null;
  const url = `https://${ref}.supabase.co`;
  try {
    if (!env.NEXT_PUBLIC_SUPABASE_URL || new URL(env.NEXT_PUBLIC_SUPABASE_URL).origin === url) return null;
  } catch { return null; }
  return { url, publishableKey };
}
