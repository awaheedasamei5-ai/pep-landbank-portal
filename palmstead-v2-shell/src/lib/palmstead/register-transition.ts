const nestedRegisters = new Set(["pipeline", "company-leads", "clients", "plots"]);
const reserved = new Set(["new", "reports", "calls", "analytics", "archived", "daily-reports", "experience", "reconciliation"]);

/** Preserve a mounted register while its immediate record detail opens or closes. */
export function registerTransitionKey(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "dashboard" || !nestedRegisters.has(parts[1])) return pathname;
  const base = `/dashboard/${parts[1]}`;
  if (parts.length === 2 || (parts.length === 3 && !reserved.has(parts[2]))) return base;
  return pathname;
}

export function preserveRegisterScroll(from: string, to: string, desktop: boolean): boolean {
  if (!desktop || from === to) return false;
  const key = registerTransitionKey(from);
  return nestedRegisters.has(key.split("/")[2]) && key === registerTransitionKey(to);
}
