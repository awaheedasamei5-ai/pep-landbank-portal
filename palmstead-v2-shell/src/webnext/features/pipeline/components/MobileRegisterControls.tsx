"use client";

import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, Ellipsis } from 'lucide-react';
import { STAGE_FUNNEL_LABELS, STAGE_FUNNEL_ORDER, type PipelineFilters } from '../lib/pipelineListLogic';
import styles from './MobileRegisterControls.module.css';

export function RegisterActionBar({ add, children }: { add: ReactNode; children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <div className={styles.actions}>
    {add}
    <button className={styles.disclosure} type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(open => !open)}>
      <Ellipsis size={18} aria-hidden="true" /> Tools
    </button>
    <div id={id} className={styles.tools} data-mobile-open={expanded}>{children}</div>
  </div>;
}

export function MobileStageSelect({ stage, onStage }: { stage: PipelineFilters['stage']; onStage: (stage: PipelineFilters['stage']) => void }) {
  return <label className={styles.mobileStage}>
    <select aria-label="Lead stage" value={stage} onChange={(e) => {
      const selected = STAGE_FUNNEL_ORDER.find(key => key === e.target.value);
      onStage(selected ?? '');
    }}>
      <option value="">All stages</option>
      {STAGE_FUNNEL_ORDER.map(key => <option value={key} key={key}>{STAGE_FUNNEL_LABELS[key]}</option>)}
    </select>
    <ChevronDown size={16} aria-hidden="true" />
  </label>;
}
