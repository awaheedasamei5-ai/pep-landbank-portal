// A display-only reference for private drafts. The actual draft ID and
// existing access checks still control resume, saving and discarding.
export function contractDraftReference(id: string): string | null {
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) return null;
  return "D-" + id.slice(-10).toUpperCase();
}
