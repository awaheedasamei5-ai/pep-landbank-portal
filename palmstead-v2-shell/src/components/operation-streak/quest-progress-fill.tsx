"use client";
// Adapted from BrunixD/Quest-Prod XPBar.tsx. See UPSTREAM.md.
import { motion, useReducedMotion } from "motion/react";

// The same upstream progress animation is used for the operational
// count and the separate earned milestone, without conflating the two.
export function QuestProgressFill({ percent, testId }: { percent: number; testId?: string }) {
  const reduce = useReducedMotion();
  const width = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  return <motion.div initial={reduce ? false : { width: 0 }} animate={{ width: `${width}%` }}
    transition={{ duration: reduce ? 0 : 1, ease: "easeOut" }} data-testid={testId}
    className="absolute top-0 left-0 h-full rounded-full bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-600" />;
}
