export default function LoadingSiteVisits() {
  return (
    <div aria-busy="true" className="mx-auto flex w-full max-w-6xl flex-col gap-4 p-4 md:p-8">
      <p role="status" className="text-sm font-medium text-muted-foreground">
        Opening Site Visits…
      </p>
      <div aria-hidden="true" className="flex flex-col gap-3 motion-safe:animate-pulse">
        <div className="h-7 w-48 rounded-md bg-muted" />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="h-16 rounded-xl border bg-muted/60" />
          <div className="h-16 rounded-xl border bg-muted/60" />
        </div>
        <div className="h-32 rounded-xl border bg-muted/40" />
      </div>
    </div>
  );
}
