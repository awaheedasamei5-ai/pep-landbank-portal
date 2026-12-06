"use client";

import { useState } from 'react';
import { ArrowLeft, Check } from 'lucide-react';
import { useNavigate } from 'react-router';
import { ghs } from '../../../shared/lib/format';
import { useArchivedLeads, useRestoreLead } from '../hooks/useLead';
import { useSessionStore } from '../../../auth/useSessionStore';
import { friendlyError } from '../../../shared/lib/friendlyError';
import styles from './ArchivedLeadsScreen.module.css';

// Master Spec Section 4.5: "Management sees the archived record and
// deletion reason. A restore action can unarchive a lead." Manager-only
// in practice -- leads_sel RLS only lets deleted_at IS NOT NULL rows
// through for my_role()='manager', so a non-manager session's
// useArchivedLeads() query is simply disabled rather than erroring.
export function ArchivedLeadsScreen() {
  const navigate = useNavigate();
  const profile = useSessionStore((s) => s.profile);
  const { data, isLoading, isError, isFetchedAfterMount, refetch } = useArchivedLeads();
  const leads = isFetchedAfterMount && !isError ? data : undefined;
  if (profile?.role !== 'manager' || profile.active === false) {
    return <p className={styles.emptyMsg}>Management access is required for archived leads.</p>;
  }

  return (
    <div className={styles.wrap}>
      <button type="button" className={styles.backBtn} onClick={() => navigate(-1)}>
        <ArrowLeft className="size-4" aria-hidden="true" /> Back
      </button>
      <h1 className={styles.title}>Archived leads</h1>
      <p className={styles.sub}>{leads ? leads.length + ' archived · ' : ''}Restore brings a lead back to the active pipeline.</p>

      {!isError && (isLoading || !isFetchedAfterMount) && <p className={styles.emptyMsg}>Loading…</p>}
      {isError && <div role="alert" className={styles.emptyMsg}>Archived leads could not be loaded. <button type="button" onClick={() => void refetch()}>Retry</button></div>}
      {leads && leads.length === 0 && !isLoading && <p className={styles.emptyMsg}>Nothing archived.</p>}
      <div className={styles.list}>
        {leads?.map((l) => (
          <ArchivedRow key={l.id} lead={l} />
        ))}
      </div>
    </div>
  );
}

function ArchivedRow({ lead }: { lead: NonNullable<ReturnType<typeof useArchivedLeads>['data']>[number] }) {
  const restore = useRestoreLead();
  const [restored, setRestored] = useState(false);

  return (
    <div className={styles.row}>
      <div className={styles.rowTop}>
        <div>
          <div className={styles.name}>{lead.name}</div>
          <div className={styles.meta}>
            {lead.contact} · {lead.plotType} · {ghs(lead.grandTotal)}
          </div>
        </div>
        <div className={styles.archivedAt}>{lead.deletedAt?.slice(0, 10)}</div>
      </div>
      <div className={styles.reasonRow}>
        <span className={styles.reasonLabel}>Reason</span>
        <span>{lead.deletionReason || '—'}</span>
      </div>
      {lead.deletedByName && <div className={styles.byLine}>Archived by {lead.deletedByName}</div>}
      {restore.isError && <p className={styles.err}>{friendlyError(restore.error, 'Failed to restore this lead')}</p>}
      <button
        type="button"
        className={styles.restoreBtn}
        disabled={restore.isPending || restored}
        onClick={() => restore.mutate(lead.id, { onSuccess: () => setRestored(true) })}
      >
        {restore.isPending ? 'Restoring…' : restored ? (<span className="inline-flex items-center gap-1">Restored <Check className="size-3" aria-hidden="true" /></span>) : 'Restore to pipeline'}
      </button>
    </div>
  );
}