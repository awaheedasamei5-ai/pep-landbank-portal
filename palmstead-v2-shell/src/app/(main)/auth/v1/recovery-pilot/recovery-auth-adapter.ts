import { createClient } from "@supabase/supabase-js";

import type { RecoveryAuth } from "./verified-recovery";

export function createIsolatedRecoveryAuth(url: string, publishableKey: string): RecoveryAuth {
  const client = createClient(url, publishableKey, {
    auth: {
      storageKey: "palmstead-isolated-password-recovery",
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return {
    async verifyRecoveryToken(tokenHash) {
      const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type: "recovery" });
      if (error || !data.user?.id || !data.session?.user.id) return null;
      return { userId: data.user.id, sessionUserId: data.session.user.id };
    },
    async getVerifiedUserId() {
      const { data, error } = await client.auth.getUser();
      return error ? null : data.user?.id ?? null;
    },
    async changePassword(password) {
      const { error } = await client.auth.updateUser({ password });
      return !error;
    },
    async closeRecoverySession() {
      const { error } = await client.auth.signOut({ scope: "local" });
      return !error;
    },
  };
}
