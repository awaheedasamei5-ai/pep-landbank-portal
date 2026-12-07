import { num } from "@/lib/palmstead/format";

const homeAmount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** Use the Ghana cedi sign consistently, independent of browser locale. */
export function homeCedi(value: unknown): string {
  return `GH\u20B5 ${homeAmount.format(num(value))}`;
}
