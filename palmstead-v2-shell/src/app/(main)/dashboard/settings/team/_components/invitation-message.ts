import { describeInvitationExpiry } from "./invite-expiry";

export const STAFF_REGISTRATION_URL = "https://palmstead-v2-shell.vercel.app/auth/v1/register";

export function buildInvitationMessage(
  invitation: { name: string | null; expires_at: string | null },
  now: number,
): string | null {
  const expiry = describeInvitationExpiry(invitation.expires_at, now);
  if (expiry.label !== "Expires") return null;
  const name = invitation.name?.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, 80);
  return [
    name ? `Hi ${name},` : "Hello,",
    "",
    "Your work email is approved for Palmstead staff registration.",
    "Open the link below and register using the work email this invitation was sent to:",
    STAFF_REGISTRATION_URL,
    "",
    `Please register before ${expiry.formatted} Ghana time.`,
    "If Palmstead asks you to confirm your email, look for its confirmation message and then sign in.",
    "",
    "Palmstead Management",
  ].join("\n");
}
