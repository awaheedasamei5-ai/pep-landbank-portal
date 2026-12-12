"use client";

import type { ReactNode } from "react";
import type { SveSalesContact, SveSalesFeedback } from '../../../types/domain';
import { StarRating } from './StarRating';
import styles from './SveFeedbackScreen.module.css';

export function SalesContactFeedback({
  contact, value, onChange, verification,
}: { contact: SveSalesContact; value: SveSalesFeedback | null; onChange: (value: SveSalesFeedback | null) => void; verification?: ReactNode }) {
  const confirmed = value?.version === contact.version;
  return (
    <section className={styles.card} aria-labelledby="sve-sales-title">
      <h2 id="sve-sales-title" className={styles.sectionTitle}>Your sales contact · Optional</h2>
      <div className={styles.field}>
        <label className={styles.label}>
          <input type="checkbox" checked={confirmed} onChange={(e) => onChange(e.target.checked
            ? { version: contact.version, rating: 0, remarks: '' }
            : null)} />{' '}
          {contact.displayName} was my sales contact
        </label>
        <p className={styles.label} style={{ fontWeight: 400 }}>If someone else helped you, or you’re not sure, leave this unchecked.</p>
      </div>
      {confirmed && (
        <>
          <div className={styles.field}>
            <p id="sve-sales-rating" className={styles.label}>How would you rate your interaction with your sales contact?</p>
            <StarRating labelledBy="sve-sales-rating" value={value.rating} onChange={(rating) => onChange({ ...value, rating })} />
          </div>
          {verification}
          <div className={styles.field}>
            <label htmlFor="sve-sales-remarks" className={styles.label}>Anything you’d like management to know? (Optional)</label>
            <textarea id="sve-sales-remarks" className={styles.textarea} value={value.remarks} maxLength={1000}
              onChange={(e) => onChange({ ...value, remarks: e.target.value })} />
          </div>
        </>
      )}
    </section>
  );
}
