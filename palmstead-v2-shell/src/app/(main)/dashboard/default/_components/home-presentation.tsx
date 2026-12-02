"use client";

import { ArrowUpRight, Bell, CalendarDays, ChartNoAxesCombined, GitBranch } from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, type ReactNode, useId, useRef, useState, useSyncExternalStore } from "react";

import type { Role } from "@/lib/palmstead/types";

import styles from "./home-desktop.module.css";

const desktopQuery = "(width >= 64rem)";
const sections = ["overview", "sales"] as const;
type Section = (typeof sections)[number];

function subscribeToDesktop(notify: () => void) {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
}

function onDesktop() {
  return window.matchMedia(desktopQuery).matches;
}

function onServer() {
  return false;
}

function initials(name: string | undefined) {
  return name?.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0]?.toLocaleUpperCase()).join("");
}

export function HomePresentation({
  name, role, date, dateLabel, canOpenSchedule, canOpenUpdates, hasUnreadUpdates, overview,
}: {
  name?: string;
  role?: Role;
  date: string;
  dateLabel: string;
  canOpenSchedule: boolean;
  canOpenUpdates: boolean;
  hasUnreadUpdates: boolean;
  overview: ReactNode;
}) {
  const isDesktop = useSyncExternalStore(subscribeToDesktop, onDesktop, onServer);
  const [selected, setSelected] = useState<Section>("overview");
  const tabRefs = useRef<Partial<Record<Section, HTMLButtonElement | null>>>({});
  const prefix = useId();
  const active = isDesktop ? selected : "overview";
  const tabId = (section: Section) => `${prefix}-${section}-tab`;
  const panelId = (section: Section) => `${prefix}-${section}-panel`;
  const personalInitials = initials(name);

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, section: Section) {
    const other = section === "overview" ? "sales" : "overview";
    const next = event.key === "Home" ? "overview" : event.key === "End" ? "sales" :
      event.key === "ArrowLeft" || event.key === "ArrowRight" ? other : undefined;
    if (!next) return;
    event.preventDefault();
    tabRefs.current[next]?.focus();
  }

  return <>
    <div className={styles.salesStudioHeader}>
      <div className={styles.salesStudioTop}>
        <div className={styles.salesStudioLabel}>
          <p className={styles.salesStudioTitle}>Home</p>
          <time dateTime={date} className={styles.salesStudioDate}>{dateLabel}</time>
        </div>
        <div className={styles.salesStudioUtility} role="group" aria-label="Home shortcuts">
          {canOpenSchedule ? <Link href="/dashboard/operations?view=schedule" aria-label="Open Operations schedule">
            <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />
          </Link> : null}
          {canOpenUpdates ? <Link
            href="/dashboard/announcements"
            aria-label={hasUnreadUpdates ? "Company updates, unread items" : "Company updates"}
          >
            <Bell size={16} strokeWidth={1.75} aria-hidden="true" />
            {hasUnreadUpdates ? <span className={styles.salesStudioUnread} aria-hidden="true" /> : null}
          </Link> : null}
          {personalInitials ? <span
            className={styles.salesStudioIdentity}
            data-role={role}
            aria-label={name}
          >
            <span aria-hidden="true">{personalInitials}</span>
            <span className="sr-only">{name}</span>
          </span> : null}
        </div>
      </div>
      <div className={styles.salesStudioTabs} role="tablist" aria-label="Home sections" aria-orientation="horizontal">
        {sections.map((section) => <button
          key={section}
          type="button"
          role="tab"
          id={tabId(section)}
          aria-controls={panelId(section)}
          aria-selected={active === section}
          tabIndex={active === section ? 0 : -1}
          ref={(node) => { tabRefs.current[section] = node; }}
          onClick={() => setSelected(section)}
          onKeyDown={(event) => moveFocus(event, section)}
        >
          {section === "overview" ? "Overview" : "Sales"}
        </button>)}
      </div>
    </div>
    <div
      className={styles.salesStudioOverview}
      data-has-schedule-shortcut={canOpenSchedule ? "true" : undefined}
      id={isDesktop ? panelId("overview") : undefined}
      role={isDesktop ? "tabpanel" : undefined}
      aria-labelledby={isDesktop ? tabId("overview") : undefined}
      tabIndex={isDesktop ? 0 : undefined}
      hidden={active !== "overview"}
    >
      {overview}
    </div>
    <section
      className={styles.salesStudioPanel}
      id={panelId("sales")}
      role="tabpanel"
      aria-labelledby={tabId("sales")}
      tabIndex={0}
      hidden={active !== "sales"}
    >
      <div className={styles.salesStudioIntro}>
        <p>{role === "manager" ? "Management workspace" : role === "agent" ? "Staff workspace" : "Sales workspace"}</p>
        <h1>{role === "manager" ? "Company Sales Overview" : role === "agent" ? "My Sales Overview" : "Sales Overview"}</h1>
        <p>Review pipeline records and keep contract value separate from money received.</p>
      </div>
      <div className={styles.salesStudioCards}>
        <section className={styles.salesStudioCard}>
          <span className={styles.salesStudioGlyph}><GitBranch size={16} strokeWidth={1.75} aria-hidden="true" /></span>
          <h2>Pipeline records</h2>
          <p>{role === "manager"
            ? "Review leads and contract values using your current Management access."
            : role === "agent"
              ? "Review the leads and contract values assigned to you."
              : "Sign in with an active staff account to open your pipeline."}</p>
          {role ? <Link href="/dashboard/pipeline">
            {role === "manager" ? "Open Master Pipeline" : "Open My Pipeline"}
            <ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
          </Link> : null}
        </section>
        <section className={styles.salesStudioCard}>
          <span className={styles.salesStudioGlyph}><ChartNoAxesCombined size={16} strokeWidth={1.75} aria-hidden="true" /></span>
          <h2>Approved collections</h2>
          <p className={styles.salesStudioUnavailable}>Totals not shown here</p>
          <p>We haven’t verified that this view includes every approved payment. Pipeline value is not cash received.</p>
        </section>
      </div>
    </section>
  </>;
}
