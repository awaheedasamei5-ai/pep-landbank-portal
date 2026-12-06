"use client";

import { ChartNoAxesCombined, LayoutDashboard } from "lucide-react";
import NextLink from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import styles from "./home-workspace.module.css";

const sections = [
  { key: "overview", title: "Overview", icon: LayoutDashboard },
  { key: "sales", title: "Sales", icon: ChartNoAxesCombined },
] as const;

export function HomeWorkspace({ overview, sales }: { overview: ReactNode; sales: ReactNode }) {
  const params = useSearchParams();
  const active = params.get("view") === "sales" ? "sales" : "overview";

  return (
    <div className={styles.workspace}>
      <nav className={styles.navigation} aria-label="Home views">
        <span className={styles.sectionLabel}>Workspace</span>
        <div className={styles.navLinks}>
          {sections.map(({ key, title, icon: Icon }) => {
            const next = new URLSearchParams(params.toString());
            if (key === "overview") next.delete("view");
            else next.set("view", "sales");
            const href = "/dashboard/default" + (next.size ? `?${next}` : "");
            return (
              <NextLink
                key={key}
                href={href}
                prefetch={false}
                aria-current={active === key ? "page" : undefined}
                className={styles.navLink}
                onNavigate={(event) => {
                  event.preventDefault();
                  if (active !== key) window.history.pushState(null, "", href);
                }}
              >
                <Icon aria-hidden="true" size={17} />
                <span>{title}</span>
              </NextLink>
            );
          })}
        </div>
      </nav>
      <div key={active} className={styles.currentView}>
        {active === "overview" ? overview : sales}
      </div>
    </div>
  );
}
