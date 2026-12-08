export type Identity = { userId: string; sessionUserId: string };
export type RecoveryAuth = {
  verifyRecoveryToken(tokenHash: string): Promise<Identity | null>;
  getVerifiedUserId(): Promise<string | null>;
  changePassword(password: string): Promise<boolean>;
  closeRecoverySession(): Promise<boolean>;
};

export function readRecoveryHash(fragment: string): string | null {
  const fields = new URLSearchParams(fragment.replace(/^#/, ""));
  const tokens = fields.getAll("token_hash"), types = fields.getAll("type");
  if ([...fields.keys()].some((key) => key !== "token_hash" && key !== "type")) return null;
  if (tokens.length !== 1 || types.length !== 1 || types[0] !== "recovery") return null;
  return /^[a-zA-Z0-9_-]{20,256}$/.test(tokens[0]) ? tokens[0] : null;
}

export function makeRecoveryFlow(auth: RecoveryAuth, clock = Date.now) {
  let proof: { subject: string; expires: number } | null = null;
  let working = false, exchanged = false;
  return {
    async verify(tokenHash: string): Promise<boolean> {
      if (exchanged || working || !/^[a-zA-Z0-9_-]{20,256}$/.test(tokenHash)) return false;
      working = true; exchanged = true;
      try {
        const identity = await auth.verifyRecoveryToken(tokenHash);
        if (!identity?.userId || identity.userId !== identity.sessionUserId) return false;
        if (await auth.getVerifiedUserId() !== identity.userId) return false;
        proof = { subject: identity.userId, expires: clock() + 10 * 60_000 };
        return true;
      } catch { return false; }
      finally { working = false; }
    },
    async save(password: string, confirm: string): Promise<"invalid"|"unavailable"|"unconfirmed"|"changed"|"changed-cleanup-unconfirmed"> {
      if (working || !proof || clock() >= proof.expires) return "unavailable";
      if (password.length < 12 || password !== confirm) return "invalid";
      working = true;
      try {
        if (await auth.getVerifiedUserId() !== proof.subject || clock() >= proof.expires) {
          proof = null;
          return "unavailable";
        }
        // Never automatically repeat a password update whose response is lost.
        proof = null;
        if (!await auth.changePassword(password)) return "unconfirmed";
        try { return await auth.closeRecoverySession() ? "changed" : "changed-cleanup-unconfirmed"; }
        catch { return "changed-cleanup-unconfirmed"; }
      } catch { proof = null; return "unconfirmed"; }
      finally { working = false; }
    },
  };
}
