export default function LoadingWorkspace() {
  return (
    <section aria-busy="true" className="mx-auto grid w-full max-w-6xl gap-4 py-4">
      <p role="status" className="text-sm font-medium text-muted-foreground">Opening workspace…</p>
      <div aria-hidden="true" className="grid gap-3">
        <div className="h-7 w-44 max-w-full rounded-md bg-muted" />
        <div className="h-24 rounded-xl border bg-muted/50" />
        <div className="h-36 rounded-xl border bg-muted/30" />
      </div>
    </section>
  );
}
