import { LayoutGrid, ShieldCheck, UsersRound } from "lucide-react";
import Link from "next/link";

import styles from "./management-settings-console.module.css";

export const MANAGEMENT_SETTINGS_CONSOLE = (process.env.NEXT_PUBLIC_PALMSTEAD_MANAGEMENT_SETTINGS_CONSOLE ?? "1") === "1";
export { styles as managementConsoleStyles };

const sections = {
  apps: {
    label: "Apps",
    href: "/dashboard/settings/access",
    icon: LayoutGrid,
    title: "Staff access",
    detail: "See which controls each application supports. Individual overrides can change available capabilities, not the underlying record scope.",
  },
  people: {
    label: "People",
    href: "/dashboard/settings/team",
    icon: UsersRound,
    title: "Team roster",
    detail: "Review staff accounts, work-role submissions, and invitations. Staff maintain their own personal information in My settings.",
  },
} as const;

export function ManagementSettingsConsole({ current, navigationPaused }: { current: keyof typeof sections; navigationPaused: boolean }) {
  return (
    <aside className={styles.console} data-management-settings-console={current}>
      <p className={styles.railTitle}><ShieldCheck size={16} aria-hidden="true" /> Management settings</p>
      <nav className={styles.nav} aria-label="Management settings">
        {Object.entries(sections).map(([key, item]) => {
          const Icon = item.icon;
          const selected = key === current;
          return selected ? (
            <span key={key} className={styles.navItem} aria-current="page"><Icon size={17} aria-hidden="true" />{item.label}</span>
          ) : navigationPaused ? (
            <span key={key} className={styles.navItem} aria-disabled="true"><Icon size={17} aria-hidden="true" />{item.label}</span>
          ) : (
            <Link key={key} className={styles.navItem} prefetch={false} href={item.href}>
              <Icon size={17} aria-hidden="true" />{item.label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}

export function ManagementSettingsHeading({ current }: { current: keyof typeof sections }) {
  const section = sections[current];
  const Icon = section.icon;
  return (
    <header className={styles.title}>
      <span className={styles.titleIcon}><Icon size={21} aria-hidden="true" /></span>
      <div>
        <h1>{section.title}</h1>
        <p className={styles.detail}>{section.detail}</p>
      </div>
    </header>
  );
}
