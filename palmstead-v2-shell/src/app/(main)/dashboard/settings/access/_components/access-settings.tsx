"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Search, ShieldCheck } from "lucide-react";
import { ManagementSettingsConsole, ManagementSettingsHeading, managementConsoleStyles, MANAGEMENT_SETTINGS_CONSOLE } from "../../_components/management-settings-console";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { accessDirectory, accessGroups, appBadge, capabilityLabel, supportedKeys } from "./access-directory";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { requireSupabase } from "@/lib/supabase.client";

type Staff = { agent_key: string; name: string; role: string; department: string | null; active: boolean };
type Permission = { key: string; label: string; description: string | null };
type Override = { staff_key: string; permission_key: string; granted: boolean; granted_at: string | null };
type RoleDefault = { role: string; permission_key: string };
type Setting = "allow" | "deny" | "default";
const settingLabels = { allow: "Allow", deny: "Restrict", default: "Use role default" } as const;
export function AccessSettings() {
  const [authorized, setAuthorized] = useState(false);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [roleDefaults, setRoleDefaults] = useState<RoleDefault[]>([]);
  const [selected, setSelected] = useState("");
  const [group, setGroup] = useState("All");
  const [query, setQuery] = useState("");
  const [pending, setPending] = useState<{ key: string; label: string; current: Setting } | null>(null);
  const editTrigger = useRef<HTMLButtonElement | null>(null);
  const [draft, setDraft] = useState<Setting>("default");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    const client = requireSupabase();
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
    const [people, defs, values, defaults] = await Promise.all([
      client.from("profiles").select("agent_key,name,role,department,active").order("name"),
      client.from("permissions").select("key,label,description").in("key", supportedKeys).order("key"),
      client.from("staff_permission_overrides").select("staff_key,permission_key,granted,granted_at"),
      client.from("role_permissions").select("role,permission_key"),
    ]);
    if (people.error || defs.error || values.error || defaults.error) {
      throw new Error("Access settings could not be loaded. Please retry.");
    }
    setStaff((people.data ?? []) as Staff[]);
    if (defs.data?.length !== supportedKeys.length) {
      throw new Error("App access controls are not ready. Please retry later.");
    }
    setAuthorized(true);
    setPermissions((defs.data ?? []) as Permission[]);
    setOverrides((values.data ?? []) as Override[]);
    setRoleDefaults((defaults.data ?? []) as RoleDefault[]);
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

  const person = staff.find((entry) => entry.agent_key === selected);

  const roleAllows = (key: string) => !!person && roleDefaults.some(entry => entry.role === person.role && entry.permission_key === key);
  const configured = (key: string): Setting => {
    const override = overrides.find(entry => entry.staff_key === person?.agent_key && entry.permission_key === key);
    return override ? (override.granted ? "allow" : "deny") : "default";
  };
  const allows = (key: string) => configured(key) === "allow" || (configured(key) === "default" && roleAllows(key));
  const search = query.trim().toLocaleLowerCase();
  const results = accessDirectory.filter(app => (group === "All" || group === app.group) &&
    (!search || [app.title, app.summary, ...app.capabilities.map(item => item.label)].some(value => value.toLocaleLowerCase().includes(search))));

  async function change(key: string, setting: Setting) {
    if (!person?.active || person.role === "manager" || busy) return;
    setBusy(key);
    setNotice("");
    try {
      const client = requireSupabase();
      const { error } =
        setting === "default"
          ? await client.rpc("clear_permission_override", { p_staff_key: person.agent_key, p_permission_key: key })
          : await client.rpc("set_permission_override", {
              p_staff_key: person.agent_key,
              p_permission_key: key,
              p_granted: setting === "allow",
            });
      if (error) setNotice("This access change was not saved. Please retry.");
      else {
        setPending(null);
        try {
          await load();
          setNotice("Access change saved and recorded in the audit log.");
        } catch {
          setAuthorized(false);
          setNotice("The change was saved, but the access list could not refresh. Reload before making another change.");
        }
      }
    } catch {
      setNotice("Could not confirm whether the change was saved. Reload and check before trying again.");
      setAuthorized(false);
      setPending(null);
    } finally {
      setBusy("");
    }
  }

  const showConsole = MANAGEMENT_SETTINGS_CONSOLE && authorized && !loading;
  return (
    <div className={showConsole ? managementConsoleStyles.workspace : undefined}>
      <div className={showConsole ? managementConsoleStyles.columns : undefined}>
        {showConsole && <ManagementSettingsConsole current="apps" navigationPaused={!!busy || !!pending} />}
        <div className={`mx-auto w-full min-w-0 max-w-5xl space-y-5 pb-8 ${showConsole ? managementConsoleStyles.pane : ""}`}>
          {showConsole && <ManagementSettingsHeading current="apps" />}
      <header className={`rounded-xl border bg-muted/35 p-4 sm:p-6 ${showConsole ? managementConsoleStyles.legacyTitle : ""}`}>
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground"><ShieldCheck className="size-4" aria-hidden="true" /> PALMSTEAD · MANAGEMENT</div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Staff access</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Review who can use each app or capability. Existing role and record rules stay in place unless an available override is deliberately changed.</p>
      </header>
      {loading && <p role="status" className="text-sm text-muted-foreground">Loading access settings…</p>}
      {notice && !pending && <p role={authorized ? "status" : "alert"} className="text-sm">{notice}</p>}
      {authorized && <>
        <section aria-labelledby="access-guide" className="rounded-xl border">
          <div className="space-y-1 px-4 pt-4 sm:px-5">
            <h2 id="access-guide" className="font-semibold">Access levels</h2>
            <p className="text-sm text-muted-foreground">Shown only for areas with paired controls. Other apps show exactly which controls exist today.</p>
          </div>
          <dl className="grid gap-3 px-4 py-4 sm:grid-cols-3 sm:px-5">
            <div><dt className="text-sm font-medium">No access</dt><dd className="text-xs text-muted-foreground">The listed area’s view permission is restricted.</dd></div>
            <div><dt className="text-sm font-medium">View only</dt><dd className="text-xs text-muted-foreground">Can view authorized records, without the listed manage permission.</dd></div>
            <div><dt className="text-sm font-medium">Full operational access</dt><dd className="text-xs text-muted-foreground">Can view and manage within existing scope. Not a separate approval or admin grant.</dd></div>
          </dl>
        </section>
        <section aria-label="App directory filters" className={`grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-3 sm:p-5 ${showConsole ? managementConsoleStyles.filters : ""}`}>
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="access-staff" className="text-sm font-medium">Staff member</label>
            <Select value={selected} onValueChange={setSelected} disabled={!!busy || !!pending}>
              <SelectTrigger id="access-staff" className="min-h-11 w-full"><SelectValue placeholder="Choose staff to see access" /></SelectTrigger>
              <SelectContent><SelectGroup>{staff.filter(entry => entry.role !== "manager").map(entry => (
                <SelectItem key={entry.agent_key} value={entry.agent_key}>{entry.name}{entry.department ? ` · ${entry.department}` : ""}{entry.active ? "" : " · Inactive"}</SelectItem>
              ))}</SelectGroup></SelectContent>
            </Select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="access-search" className="text-sm font-medium">Find an app or capability</label>
            <div className="relative"><Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden="true" /><Input id="access-search" className="h-11 pl-9" value={query} onChange={event => setQuery(event.target.value)} placeholder="e.g. Site Visit" /></div>
          </div>
          <div className="min-w-0 space-y-1.5">
            <label htmlFor="access-area" className="text-sm font-medium">App group</label>
            <Select value={group} onValueChange={setGroup}>
              <SelectTrigger id="access-area" className="min-h-11 w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{["All", ...accessGroups].map(area => <SelectItem key={area} value={area}>{area === "All" ? "All groups" : area}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-3" role="status">
            {results.length} of {accessDirectory.length} apps and areas{person ? ` · ${person.name} · ${person.active ? person.role : "Inactive account; overrides read only"}` : " · Choose a staff member before editing."}
          </p>
        </section>
        {results.length === 0 && <p className="rounded-xl border p-4 text-sm">No apps match these filters.</p>}
        {accessGroups.map(area => {
          const apps = results.filter(app => app.group === area);
          if (!apps.length) return null;
          return <section key={area} aria-label={area} className={`overflow-hidden rounded-xl border bg-card ${showConsole ? managementConsoleStyles.group : ""}`}>
            <h2 className="border-b bg-muted/35 px-4 py-3 text-sm font-semibold sm:px-5">{area}</h2>
            <ul className="divide-y">{apps.map(app => (
              <li key={app.id} className="min-w-0 space-y-2 px-4 py-3 sm:px-5">
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h3 className="font-medium">{app.title}</h3>
                  <Badge variant="outline" className="max-w-full whitespace-normal">
                    {app.coverage === "paired" && (!person || !person.active) ? "Paired controls" : appBadge(app, allows)}
                  </Badge>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">{app.summary}</p>
                {app.capabilities.length > 0 && <ul className="divide-y rounded-md border">
                  {app.capabilities.map(capability => {
                    const current = configured(capability.key);
                    const canSet = person?.active && !busy;
                    const description = permissions.find(permission => permission.key === capability.key)?.description;
                    return <li key={capability.key} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                      <div className="min-w-0 py-1">
                        <p className="text-sm">{capability.label}</p>
                        {person?.active && <p className="text-xs text-muted-foreground">{capabilityLabel(app, capability, allows)} · {current === "default" ? "Role default" : "Individual override"}</p>}
                        {capability.key === "contracts.generate" && <p className="text-xs text-muted-foreground">This is the existing grant. The workflow may issue or send a contract; the pilot will separate those actions.</p>}
                      </div>
                      {canSet && <Button type="button" size="sm" variant="outline" className="min-h-11"
                        aria-label={`Change ${capability.label}`}
                        onClick={event => { editTrigger.current = event.currentTarget; setPending({ key: capability.key, label: capability.label, current }); setDraft(current); setNotice(""); }}>
                        Change
                      </Button>}
                      {description && search && <p className="basis-full text-xs text-muted-foreground">{description}</p>}
                    </li>;
                  })}
                </ul>}
              </li>
            ))}</ul>
          </section>;
        })}
        <Dialog open={!!pending} onOpenChange={open => { if (!open && !busy) setPending(null); }}>
          <DialogContent className="sm:max-w-md" onCloseAutoFocus={event => { event.preventDefault(); editTrigger.current?.focus(); }}>
            <DialogHeader>
              <DialogTitle>{pending?.label}</DialogTitle>
              <DialogDescription>Change this capability for {person?.name}. Saving applies this override immediately. Other capabilities and record scopes stay the same.</DialogDescription>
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
              <Button className="min-h-11" disabled={!!busy || !pending || draft === pending.current} onClick={() => { if (pending) void change(pending.key, draft); }}>{busy ? "Saving…" : "Save override"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>}
        </div>
      </div>
    </div>
  );
}
