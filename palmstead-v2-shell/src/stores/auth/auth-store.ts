import { create } from "zustand";

import type { Profile } from "@/lib/palmstead/types";
import { supabase } from "@/lib/supabase.client";

interface AuthState {
  profile: Profile | null;
  loginLive: (profile: Profile) => void;
  logout: () => Promise<void>;
}

// The Palmstead profile is runtime state, not a second session cache.
// Preserve the provider's session storage and clear only our old key;
// reading or deserializing the legacy profile is deliberately unnecessary.
if (typeof window !== "undefined") {
  try {
    window.localStorage.removeItem("palmstead_v2_session");
  } catch {
    // Browser storage can be blocked. Continue without ever using the cache.
  }
}

export const useAuthStore = create<AuthState>()((set) => ({
  profile: null,
  loginLive: (profile) => set({ profile }),
  logout: async () => {
    set({ profile: null });
    try {
      await supabase?.auth.signOut();
    } catch {
      // Provider sign-out failure should not block clearing the runtime profile.
    }
  },
}));
