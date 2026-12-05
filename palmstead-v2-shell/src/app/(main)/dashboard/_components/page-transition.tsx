"use client";

import { usePathname } from "next/navigation";
import { registerTransitionKey } from "@/lib/palmstead/register-transition";

import styles from "./page-transition.module.css";

// Keep the existing register mounted for record drawers. A separate
// progress indicator responds on intent; this entrance follows the commit.
export function PageTransition({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return <div key={registerTransitionKey(pathname)} className={styles.page}>{children}</div>;
}
