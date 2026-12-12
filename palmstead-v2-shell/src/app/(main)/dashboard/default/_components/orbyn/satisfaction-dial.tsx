"use client";

// Uses the same Recharts Pie primitive as the Orbyn dashboard and shadcn chart registry.
// This dial shows one category only, never a synthetic score or sample size.
import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import styles from "./satisfaction-dial.module.css";

type Category = "needs_attention" | "mixed" | "positive";
const segments: { key: Category; fill: string; size: number }[] = [
  { key: "needs_attention", fill: "#d14361", size: 1 },
  { key: "mixed", fill: "#c17619", size: 1 },
  { key: "positive", fill: "#179762", size: 1 },
];

export function SatisfactionDial({ category, animate }: { category?: Category; animate: boolean }) {
  return <div aria-hidden="true" data-satisfaction-dial="" className={`absolute inset-0 pointer-events-none ${animate ? styles.reveal : ""}`}>
    <ResponsiveContainer width="100%" height="100%" initialDimension={{width:148,height:75}}>
      <PieChart>
        <Pie data={segments} dataKey="size" startAngle={181} endAngle={-1} cx="50%" cy="89%" innerRadius={47} outerRadius={58}
          stroke="none" paddingAngle={4} cornerRadius={2.5} isAnimationActive={false} rootTabIndex={-1}>
          {segments.map(s=><Cell key={s.key} fill={category===s.key?s.fill:"currentColor"} className={category===s.key?"":"text-slate-300 dark:text-slate-600"}/>)}
        </Pie>
      </PieChart>
    </ResponsiveContainer>
  </div>;
}
