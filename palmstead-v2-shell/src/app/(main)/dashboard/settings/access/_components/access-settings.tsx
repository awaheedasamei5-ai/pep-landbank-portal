"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, CalendarClock, ChevronRight, ClipboardList, LayoutGrid, ListChecks, MessageSquare, Search, ShieldCheck, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { accessDirectory, accessGroups, appBadge, capabilityLabel, supportedKeys } from "./access-directory";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sidebarItems } from "@/navigation/sidebar/sidebar-items";
import { requireSupabase } from "@/lib/supabase.client";

type Staff = { agent_key: string; name: string; role: string; department: string | null; active: boolean };
type AccessSnapshot =
  | { staffKey: string; state: "loading" | "unavailable" }
  | { staffKey: string; state: "ready"; overrides: Map<string, boolean>; defaults: Set<string> };
type Pending = { staffKey: string; staffName: string; key: string; label: string; current: Setting };
const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase();

async function verifyManagement(client: ReturnType<typeof requireSupabase>) {
  const { data: auth, error: authError } = await client.auth.getUser();
  if (authError || !auth.user) throw new Error("Sign in to review access settings.");
  const { data: manager, error: managerError } = await client
    .from("profiles")
    .select("role,active")
    .eq("id", auth.user.id)
    .single();
  if (managerError || manager?.role !== "manager" || manager?.active !== true) {
    throw new Error("Only active Management can review staff access.");
  }
}

async function readScopedAccess(person: Staff) {
  const client = requireSupabase();
  const [overrides, defaults] = await Promise.all([
    client.from("staff_permission_overrides").select("staff_key,permission_key,granted", { count: "exact" })
      .eq("staff_key", person.agent_key).in("permission_key", supportedKeys),
    client.from("role_permissions").select("role,permission_key", { count: "exact" })
      .eq("role", person.role).in("permission_key", supportedKeys),
    verifyManagement(client),
  ]);
  const known = new Set(supportedKeys);
  const values = new Map<string, boolean>();
  const roleKeys = new Set<string>();
  if (overrides.error || defaults.error || !overrides.data || !defaults.data ||
      overrides.count !== overrides.data.length || defaults.count !== defaults.data.length) {
    throw new Error("Could not verify the full access list.");
  }
  for (const row of overrides.data) {
    if (row.staff_key !== person.agent_key || !known.has(row.permission_key) ||
        typeof row.granted !== "boolean" || values.has(row.permission_key)) throw new Error("Unexpected override data.");
    values.set(row.permission_key, row.granted);
  }
  for (const row of defaults.data) {
    if (row.role !== person.role || !known.has(row.permission_key) || roleKeys.has(row.permission_key)) throw new Error("Unexpected role data.");
    roleKeys.add(row.permission_key);
  }
  return { staffKey: person.agent_key, state: "ready" as const, overrides: values, defaults: roleKeys };
}
type Setting = "allow" | "deny" | "default";
type AccessView = "all" | "editable" | "overrides";
const settingLabels = { allow: "Enable access", deny: "Restrict access", default: "Use role default" } as const;
const appIcons = new Map(sidebarItems.flatMap(group => group.items.flatMap(item => item.icon ? [[item.id, item.icon] as const] : [])));
const extraIcons: Record<string, LucideIcon> = {
  "site-visit-experience": ClipboardList, "operations-todos": ListChecks,
  "operations-projects": ClipboardList, "operations-meetings": CalendarClock,
  "polls": MessageSquare, "staff-access": ShieldCheck,
};
const groupTone: Record<string, string> = {
  Sales: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200",
  Team: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  Office: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  Management: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
};

export function AccessSettings() {
  const [authorized, setAuthorized] = useState(false);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [access, setAccess] = useState<AccessSnapshot | null>(null);
  const [accessReload, setAccessReload] = useState(0);
  const writeInFlight = useRef(false);
  const [selected, setSelected] = useState("");
  const [group, setGroup] = useState("All");
  const [query, setQuery] = useState("");
  const [accessView, setAccessView] = useState<AccessView>("all");
  const [staffQuery, setStaffQuery] = useState("");
  const [openApp, setOpenApp] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const moveFocus = useRef(false);
  const [draft, setDraft] = useState<Setting>("default");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const client = requireSupabase();
    await verifyManagement(client);
    const [people, defs] = await Promise.all([
      client.from("profiles").select("agent_key,name,role,department,active").order("name"),
      client.from("permissions").select("key,label,description").in("key", supportedKeys).order("key"),
    ]);
    if (people.error || defs.error) {
      throw new Error("Access settings could not be loaded. Please retry.");
    }
    setStaff((people.data ?? []) as Staff[]);
    if (defs.data?.length !== supportedKeys.length) {
      throw new Error("App access controls are not ready. Please retry later.");
    }
    setAuthorized(true);
    setSelected((current) => people.data?.some((person) => person.agent_key === current && person.role !== "manager") ? current : "");
  }, []);

  useEffect(() => {
    let cancelled = false;
    void load()
      .catch((error) => {
        if (!cancelled) setNotice(error instanceof Error ? error.message : "Access settings could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    heading.current?.focus();
  }, [selected, openApp]);

  const person = staff.find((entry) => entry.agent_key === selected);
  useEffect(() => {
    if (!person) return;
    let active = true;
    setAccess({ staffKey: person.agent_key, state: "loading" });
    void readScopedAccess(person)
      .then(result => { if (active) setAccess(result); })
      .catch(() => { if (active) setAccess({ staffKey: person.agent_key, state: "unavailable" }); });
    return () => { active = false; };
  }, [person, accessReload]);

  const scoped = access?.staffKey === person?.agent_key && access?.state === "ready" ? access : null;
  const unavailable = access?.staffKey === person?.agent_key && access?.state === "unavailable";
  const roleAllows = (key: string) => scoped?.defaults.has(key) ?? false;
  const configured = (key: string): Setting => {
    const value = scoped?.overrides.get(key);
    return value === undefined ? "default" : value ? "allow" : "deny";
  };
  const allows = (key: string) => configured(key) === "allow" || (configured(key) === "default" && roleAllows(key));
  const search = query.trim().toLocaleLowerCase();
  const results = accessDirectory.filter(app => (group === "All" || group === app.group) &&
    (accessView === "all" || (accessView === "editable" && app.capabilities.length > 0) ||
      (accessView === "overrides" && !!scoped && app.capabilities.some(item => scoped.overrides.has(item.key)))) &&
    (!search || [app.title, app.summary, ...app.capabilities.map(item => item.label)].some(value => value.toLocaleLowerCase().includes(search))));

  const needle = staffQuery.trim().toLocaleLowerCase();
  const staffResults = staff.filter(entry => entry.role !== "manager" && entry.name.toLocaleLowerCase().includes(needle));
  const duplicateNames = new Map<string, number>();
  for (const entry of staff) {
    const name = normalizeName(entry.name);
    duplicateNames.set(name, (duplicateNames.get(name) ?? 0) + 1);
  }
  const ambiguous = (entry: Staff) => (duplicateNames.get(normalizeName(entry.name)) ?? 0) > 1;
  const pickedApp = accessDirectory.find(entry => entry.id === openApp);
  function startEdit(capability: { key: string; label: string }, button: HTMLButtonElement) {
    if (!person?.active || person.role === "manager" || busy || !scoped) return;
    const current = configured(capability.key);
    editTrigger.current = button;
    setPending({ ...capability, current, staffKey: person.agent_key, staffName: person.name });
    setDraft(current);
    setNotice("");
  }

  async function change(target: Pending, setting: Setting) {
    if (!person?.active || person.role === "manager" || !scoped || person.agent_key !== target.staffKey ||
        configured(target.key) !== target.current || !supportedKeys.includes(target.key) || writeInFlight.current) return;
    writeInFlight.current = true;
    setBusy(target.key);
    setNotice("");
    try {
      const client = requireSupabase();
      await verifyManagement(client);
      const { error } = setting === "default"
        ? await client.rpc("clear_permission_override", { p_staff_key: target.staffKey, p_permission_key: target.key })
        : await client.rpc("set_permission_override", {
            p_staff_key: target.staffKey, p_permission_key: target.key, p_granted: setting === "allow",
          });
      setPending(null);
      if (error) throw error;
      const fresh = await readScopedAccess(person);
      const saved = fresh.overrides.get(target.key);
      setAccess(fresh);
      const expected = setting === "default" ? undefined : setting === "allow";
      setNotice(saved === expected ? "Access change verified." : "The requested change could not be confirmed. Review the current access before retrying.");
    } catch {
      setPending(null);
      setAccess({ staffKey: target.staffKey, state: "unavailable" });
      setNotice("Could not verify the access change. Refresh access before trying again.");
    } finally {
      writeInFlight.current = false;
      setBusy("");
    }
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl space-y-5 pb-8">
      <header className="rounded-xl border bg-muted/35 p-4 sm:p-6">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground"><ShieldCheck className="size-4" aria-hidden="true" /> PALMSTEAD · MANAGEMENT</div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Staff access</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Choose a staff member, then select an app. Existing role and record rules still apply.</p>
      </header>
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading access settings…</p>}
      {notice && !pending && <p role={authorized ? "status" : "alert"} className="text-sm">{notice}</p>}
      {authorized && <>
        {!person ? (
          <section aria-labelledby="choose-staff" className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-[1fr_minmax(14rem,20rem)] sm:items-end">
              <div><h2 id="choose-staff" ref={heading} tabIndex={-1} className="text-lg font-semibold">Choose staff</h2><p className="text-sm text-muted-foreground">Select a name to see their apps.</p></div>
              <div>
                <label htmlFor="staff-find" className="sr-only">Find staff</label>
                <Input id="staff-find" className="h-11" value={staffQuery} onChange={event => setStaffQuery(event.target.value)} placeholder="Find staff by name" />
              </div>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {staffResults.map(entry => <li key={entry.agent_key}>
                <button type="button" className="flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl border bg-card p-3 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => { moveFocus.current = true; setSelected(entry.agent_key); setQuery(""); setGroup("All"); setAccessView("all"); setOpenApp(null); setNotice(""); }}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-emerald-100 font-semibold text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" aria-hidden="true">
                    {entry.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold">{entry.name}</span>
                    <span className="block break-words text-xs text-muted-foreground">{entry.department || "Staff"}{ambiguous(entry) ? ` · ID: ${entry.agent_key}` : ""}{entry.active ? "" : " · Inactive"}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0" aria-hidden="true" />
                </button>
              </li>)}
            </ul>
            {!staffResults.length && <p className="text-sm text-muted-foreground">No staff match this search.</p>}
          </section>
        ) : (
          <section aria-labelledby="staff-apps" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
              <div className="min-w-0">
                <h2 id="staff-apps" ref={pickedApp ? undefined : heading} tabIndex={-1} className="break-words text-lg font-semibold">{person.name} · Apps</h2>
                <p className="text-xs text-muted-foreground">{ambiguous(person) ? `ID: ${person.agent_key} · ` : ""}{person.active ? "Select an app to review or change access." : "Inactive account · access is read only."}</p>
              </div>
              <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={!!busy || !!pending}
                onClick={() => { moveFocus.current = true; setSelected(""); setOpenApp(null); setNotice(""); }}>Change staff</Button>
            </div>
            {!scoped && <div role={unavailable ? "alert" : "status"} className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              {unavailable ? "Access is unavailable for this staff member." : "Checking staff access…"}
              {unavailable && <Button type="button" variant="outline" onClick={() => { setAccess({ staffKey: person.agent_key, state: "loading" }); setNotice(""); setAccessReload(n => n + 1); }}>Refresh access</Button>}
            </div>}
            {!pickedApp ? <>
              <div className="grid gap-2 sm:grid-cols-[1fr_minmax(12rem,15rem)]">
                <div className="relative">
                  <label htmlFor="access-search" className="sr-only">Find an app</label>
                  <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden="true" />
                  <Input id="access-search" className="h-11 pl-9" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find an app" />
                </div>
                <Select value={group} onValueChange={setGroup}>
                  <SelectTrigger aria-label="Filter by app group" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{["All", ...accessGroups].map(area => <SelectItem key={area} value={area}>{area === "All" ? "All groups" : area}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-wrap items-center gap-2" aria-label="Access view">
                {([["all", "All apps"], ["editable", "With controls"], ["overrides", "Individual overrides"]] as const).map(([mode, label]) => (
                  <Button type="button" key={mode} size="sm" className="min-h-11" variant={accessView === mode ? "default" : "outline"}
                    aria-pressed={accessView === mode} disabled={mode === "overrides" && !scoped} onClick={() => setAccessView(mode)}>
                    {label}{mode === "overrides" && scoped ? ` (${scoped.overrides.size})` : ""}
                  </Button>
                ))}
              </div>
              <p className="text-xs text-muted-foreground" role="status">{results.length} of {accessDirectory.length} apps</p>
              {!results.length && <p className="text-sm text-muted-foreground">
                {accessView === "overrides" && scoped?.overrides.size === 0 ? "No individual overrides for this staff member." : "No apps match these filters."}
              </p>}
              {accessGroups.map(area => {
                const apps = results.filter(app => app.group === area);
                if (!apps.length) return null;
                return <section className="space-y-2" key={area} aria-label={area}>
                  <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{area}</h3>
                  <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                    {apps.map(app => {
                      const Icon = appIcons.get(app.id) ?? extraIcons[app.id] ?? LayoutGrid;
                      const display = !scoped && app.capabilities.length ? (unavailable ? "Access unavailable" : "Checking access") : !person.active && app.coverage === "paired" ? "Read only" : appBadge(app, allows);
                      return <li key={app.id} className="min-w-0">
                        <button type="button" className="group flex h-full min-h-24 w-full min-w-0 flex-col items-start gap-2 rounded-xl border bg-card p-3 text-left hover:border-foreground/30 hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
                          onClick={event => {
                            if (scoped && person.active && app.capabilities.length === 1) { startEdit(app.capabilities[0], event.currentTarget); return; }
                            moveFocus.current = true;
                            setOpenApp(app.id);
                          }}>
                          <Icon className={`size-9 shrink-0 rounded-lg p-2 ${groupTone[area] ?? groupTone.Management}`} aria-hidden="true" />
                          <span className="min-w-0 break-words text-sm font-semibold">{app.title}</span>
                          <span className="min-w-0 break-words text-xs leading-snug text-muted-foreground">{display}</span>
                        </button>
                      </li>;
                    })}
                  </ul>
                </section>;
              })}
            </> : (
              <section className="grid gap-3 rounded-xl border bg-card p-4" aria-labelledby="selected-app-title">
                <Button type="button" size="sm" variant="outline" className="min-h-11 w-fit" onClick={() => { moveFocus.current = true; setOpenApp(null); }}>
                  <ArrowLeft aria-hidden="true" /> Back to apps
                </Button>
                <div>
                  <h3 id="selected-app-title" ref={heading} tabIndex={-1} className="font-semibold">{pickedApp.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{pickedApp.summary}</p>
                </div>
                {pickedApp.capabilities.length ? <ul className="divide-y rounded-lg border">
                  {pickedApp.capabilities.map(capability => <li key={capability.key} className="flex flex-wrap items-center justify-between gap-2 p-3">
                    <div className="min-w-0">
                      <p className="break-words text-sm font-medium">{capability.label}</p>
                      <p className="text-xs text-muted-foreground">{scoped ? `${capabilityLabel(pickedApp, capability, allows)} · ${configured(capability.key) === "default" ? "Role default" : "Individual override"}` : unavailable ? "Access unavailable" : "Checking access…"}</p>
                    </div>
                    {person.active && scoped && <Button type="button" size="sm" variant="outline" className="min-h-11" disabled={!!busy}
                      onClick={event => startEdit(capability, event.currentTarget)}>Change access</Button>}
                  </li>)}
                </ul> : <p className="text-xs text-muted-foreground">No individual access switch is available for this app.</p>}
              </section>
            )}
          </section>
        )}
        <Dialog open={!!pending} onOpenChange={open => { if (!open && !busy) setPending(null); }}>
          <DialogContent className="sm:max-w-md" onCloseAutoFocus={event => { event.preventDefault(); editTrigger.current?.focus(); }}>
            <DialogHeader>
              <DialogTitle>{pending?.label}</DialogTitle>
              <DialogDescription>Change this capability for {pending?.staffName} (ID: {pending?.staffKey}). Saving applies this override immediately. Other capabilities and record scopes stay the same.</DialogDescription>
            </DialogHeader>
            {pending?.key === "contracts.generate" && <p className="text-sm text-muted-foreground">Allowing generation may enable issuing or sending via the existing contract workflow.</p>}
            <fieldset disabled={!!busy} className="grid gap-2">
              <legend className="sr-only">Permission override</legend>
              {(["default", "allow", "deny"] as const).map(setting => <label key={setting} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm">
                <input type="radio" name="staff-override" value={setting} checked={draft === setting} onChange={() => setDraft(setting)} />
                {settingLabels[setting]}{setting === "default" && pending ? ` (${roleAllows(pending.key) ? "allowed" : "restricted"})` : ""}
              </label>)}
            </fieldset>
            {pending && notice && <p role="alert" className="text-sm">{notice}</p>}
            <DialogFooter>
              <Button variant="outline" className="min-h-11" disabled={!!busy} onClick={() => setPending(null)}>Cancel</Button>
              <Button className="min-h-11" disabled={!!busy || !pending || draft === pending.current} onClick={() => { if (pending) void change(pending, draft); }}>{busy ? "Saving…" : "Save override"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>}
    </div>
  );
}
