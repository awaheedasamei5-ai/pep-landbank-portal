"use client";

import { Star } from 'lucide-react';
import styles from './SveFeedbackScreen.module.css';

export function StarRating({ value, onChange, labelledBy, max = 5 }: { value: number; onChange: (n: number) => void; labelledBy: string; max?: number }) {
  return (
    <div className={styles.stars} role="radiogroup" aria-labelledby={labelledBy}>
      {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          className={`${styles.star} ${n <= value ? styles.starActive : ''}`}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          aria-checked={value === n}
          role="radio"
          onClick={() => onChange(n)}
        >
          <Star className="size-6" fill={n <= value ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
