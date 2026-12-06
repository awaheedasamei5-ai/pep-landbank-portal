import { useRef, type ReactNode } from 'react';
import { Search, X } from 'lucide-react';
import styles from './PipelineRegister.module.css';

export function PipelineRegisterSearch({ value, onChange, children }: {
  value: string;
  onChange: (query: string) => void;
  children?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className={styles.registerTools}>
      <div className={styles.searchBox}>
        <Search className={styles.searchIcon} aria-hidden="true" />
        <input
          ref={input}
          type="search"
          aria-label="Search leads by name or contact"
          placeholder="Name or contact"
          className={styles.search}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        {value && (
          <button type="button" className={styles.clear} aria-label="Clear lead search" onClick={() => {
            onChange('');
            input.current?.focus();
          }}>
            <X aria-hidden="true" />
          </button>
        )}
      </div>
      {children}
    </div>
  );
}
