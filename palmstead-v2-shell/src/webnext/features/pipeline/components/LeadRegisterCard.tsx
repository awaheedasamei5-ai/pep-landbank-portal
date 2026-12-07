'use client';

import { AlertTriangle, ArrowUpRight, type LucideIcon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';

import { ghs } from '../../../shared/lib/format';
import type { Lead } from '../../../types/domain';
import { isLeadOverdue } from '../lib/pipelineListLogic';
import { StageBadge } from './StageBadge';
import styles from './LeadRegisterCard.module.css';

type LeadAction = {
  label: string;
  accessibleLabel: string;
  icon: LucideIcon;
  glyph?: string;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  opensClient?: boolean;
  disabled?: boolean;
  expanded?: boolean;
};

type LeadRegisterCardProps = {
  lead: Lead;
  variant?: 'pipeline' | 'default';
  onOpen: (event: MouseEvent<HTMLButtonElement>) => void;
  selection?: { checked: boolean; onChange: () => void };
  actions: LeadAction[];
  children?: ReactNode;
};

/** Shared mobile register for personal, master and company sales, with caller-owned actions. */
export function LeadRegisterCard({ lead, onOpen, selection, actions, children, variant = 'default' }: LeadRegisterCardProps) {
  const initials = lead.name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? '').join('');
  const isPipeline = variant === 'pipeline';
  const overdue = !isPipeline && isLeadOverdue(lead);
  return (
    <article className={styles.row}>
      <div className={styles.rowTop}>
        {selection && (
          <label className={styles.rowCheckTarget}>
            <input type="checkbox" aria-label={`Select ${lead.name}`} checked={selection.checked} onChange={selection.onChange} />
          </label>
        )}
        <button type="button" className={styles.rowBody} data-client-entry="true" onClick={onOpen}>
          <span className={styles.avatar} aria-hidden="true">{initials}</span>
          <span className={styles.name}>{lead.name}</span>
          <ArrowUpRight className={styles.openArrow} size={16} aria-hidden="true" />
        </button>
      </div>
      <div className={styles.leadContext}>
        <StageBadge stage={lead.stage} />
        {lead.leadSource && <span className={styles.sourceTag}>{lead.leadSource}</span>}
      </div>
      {isPipeline && <p className="flex flex-wrap gap-x-3 gap-y-1 break-all text-xs text-muted-foreground"><span>{lead.contact || 'No contact'}</span><span>{lead.plotType || 'Plot not specified'}</span></p>}
      <dl className={styles.amounts}>
        <div><dt>Lead value</dt><dd>{ghs(lead.grandTotal)}</dd></div>
        <div><dt>Balance due</dt><dd>{ghs(Math.max(lead.grandTotal - lead.amtPaid, 0))}</dd></div>
      </dl>
      {isPipeline && <p className="text-xs tabular-nums text-muted-foreground">Paid <strong className="ml-1 font-semibold text-foreground">{ghs(lead.amtPaid)}</strong></p>}
      {!isPipeline && (lead.nextAction || overdue) && <div className={styles.nextAction}>
        <span className={styles.nextActionLabel}>{overdue && <AlertTriangle size={14} aria-hidden="true" />}{overdue ? 'Overdue follow-up' : 'Next action'}</span>
        {lead.nextAction && <span>{lead.nextAction}</span>}
      </div>}
      <div className={styles.rowActions}>
        {actions.map(({ label, accessibleLabel, icon: Icon, onClick, disabled, expanded, opensClient, glyph }) => (
          <button key={label} type="button" className={styles.action} aria-label={accessibleLabel} disabled={disabled} aria-expanded={expanded} data-client-entry={opensClient ? "true" : undefined} onClick={onClick}>
            {glyph ? <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center rounded-[3px] border border-current text-[11px] leading-none font-semibold">{glyph}</span> : <Icon size={15} aria-hidden="true" />}<span>{label}</span>
          </button>
        ))}
      </div>
      {children}
    </article>
  );
}
