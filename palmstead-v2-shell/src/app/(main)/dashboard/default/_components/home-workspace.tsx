"use client";

import { Bell, CalendarDays, ChartNoAxesCombined, LayoutDashboard, UserPlus } from "lucide-react";
import NextLink from "next/link";
import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useAccraHomeDay } from "./home-accra-day";
import styles from "./home-workspace.module.css";

const ghanaDate = new Intl.DateTimeFormat("en-GH", { timeZone: "Africa/Accra", weekday: "short", day: "numeric", month: "short" });

function HomeMasthead() {
  const day = useAccraHomeDay();
  const profile = useAuthStore((state) => state.profile);
  const isManager = profile?.role === "manager" && profile.active === true;
  const access = useNavigationAccess(profile?.key, isManager);
  const calendar = isManager || access.data?.["operations.todos.view"] === true || access.data?.["operations.meetings.view"] === true;
  const announcements = isManager || access.data?.["announcements.view"] === true;
  const initials = profile?.name?.trim().split(/\s+/).slice(0, 2).map((part) => [...part][0] ?? "").join("").toUpperCase();
  return (
    <header className={styles.masthead}>
      <div className={styles.mastheadTitle}>
        <p className={styles.sectionLabel}>Palmstead workspace</p>
        <h1>Home</h1>
        <p className={styles.mastheadDate}>{day && <time dateTime={day}>{ghanaDate.format(new Date(`${day}T12:00:00Z`))} · Ghana</time>}</p>
      </div>
      <div className={styles.utilities} aria-label="Home tools">
        {calendar && <Link href="/dashboard/operations?view=schedule" aria-label="Open schedule" className={styles.utilityLink}><CalendarDays size={17} aria-hidden="true" /></Link>}
        {announcements && <Link href="/dashboard/announcements" aria-label="Company announcements" className={styles.utilityLink}><Bell size={17} aria-hidden="true" /></Link>}
        {initials && <span aria-label="Your initials" className={styles.initials}>{initials}</span>}
        {isManager && <Link href="/dashboard/settings/team#invite-staff" className={styles.inviteLink}><UserPlus size={16} aria-hidden="true" /> Invite Team</Link>}
      </div>
    </header>
  );
}

const sections = [
  { key: "overview", title: "Overview", icon: LayoutDashboard },
  { key: "sales", title: "Sales", icon: ChartNoAxesCombined },
] as const;

export function HomeWorkspace({ overview, sales }: { overview: ReactNode; sales: ReactNode }) {
  const params = useSearchParams();
  const active = params.get("view") === "sales" ? "sales" : "overview";

  return (
    <div className={styles.workspace}>
      <HomeMasthead />
      <nav className={styles.navigation} aria-label="Home views">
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
