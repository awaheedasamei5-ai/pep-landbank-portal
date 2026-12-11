// A standalone quote never depends on Pipeline storage. Keep the integration
// hidden until the target schema and signed-in permissions are verified.
const mode = process.env.NEXT_PUBLIC_PIPELINE_MIXED_QUOTATIONS;
export const mixedQuoteRelease = {
  visible: mode === 'enabled' || mode === 'read-only',
  canAttach: mode === 'enabled',
} as const;
