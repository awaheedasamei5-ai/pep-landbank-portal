"use client";

import * as React from "react";

import { defaultFilter } from "cmdk";
import { useRouter } from "next/navigation";

import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import type { NavMainItem } from "@/navigation/sidebar/sidebar-items";
import { sidebarItems } from "@/navigation/sidebar/sidebar-items";
import { filterNavigation, useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useLeads } from "@/webnext/features/pipeline/hooks/useLeads";
import { useAllLeads } from "@/webnext/features/payments/hooks/useLogPayment";
import { matchClients } from "@/lib/palmstead/client-search";
import { announceDashboardNavigation } from "@/lib/palmstead/route-feedback";

type SearchItem = {
  id: string;
  group: string;
  label: string;
  url: string;
  icon?: NavMainItem["icon"];
  disabled?: boolean;
  newTab?: boolean;
};

const sidebarGroupLabels = new Set(sidebarItems.flatMap((group) => (group.label ? [group.label] : [])));

function getSubItemGroup(groupLabel: string | undefined, itemTitle: string) {
  return sidebarGroupLabels.has(itemTitle) ? (groupLabel ?? "Other") : itemTitle;
}

function makeSearchItems(groups: ReturnType<typeof filterNavigation>): SearchItem[] { return groups.flatMap((group) =>
  group.items.flatMap((item) => {
    if (item.subItems) {
      return item.subItems.map((sub) => ({
        id: sub.id,
        group: getSubItemGroup(group.label, item.title),
        label: sub.title,
        url: sub.url,
        icon: item.icon,
        disabled: sub.disabled,
        newTab: sub.newTab,
      }));
    }
    return [
      {
        id: item.id,
        group: group.label ?? "Other",
        label: item.title,
        url: item.url,
        icon: item.icon,
        disabled: item.disabled,
        newTab: item.newTab,
      },
    ];
  }),
); }

function getAvailableItems(items: SearchItem[]) {
  return items.filter((item) => !item.disabled && !item.url.includes("coming-soon"));
}

function groupBy(items: SearchItem[]) {
  const groups = [...new Set(items.map((item) => item.group))];
  return groups.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  }));
}

export function SearchDialog() {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const router = useRouter();

  // One-touch/global-search ask (2026-10-08): "Search Abdul / Search
  // client / Search plot / Search payment... immediately navigate to the
  // correct record." Scoped to leads for now (the one record type with a
  // real detail route, /dashboard/pipeline/[id]) -- reuses the exact same
  // own-vs-company-wide hooks Pipeline's own list screen already uses,
  // not a new search endpoint.
  const profile = useAuthStore((s) => s.profile);
  const isManager = profile?.role === "manager";
  const profileKey = profile?.key;
  const navigationAccess = useNavigationAccess(profileKey, isManager);
  const searchItems = React.useMemo(
    () => makeSearchItems(filterNavigation(sidebarItems, navigationAccess.data, isManager)),
    [navigationAccess.data, isManager],
  );
  const lookingForClient = open && query.trim().length >= 2;
  const mine = useLeads(lookingForClient && !isManager);
  const master = useAllLeads(lookingForClient && isManager);
  const clientSearch = isManager ? master : mine;
  const leads = clientSearch.data;

  const matchedLeads = React.useMemo(() => matchClients(leads ?? [], query), [leads, query]);

  React.useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "j" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const fromHome = () => setOpen(true);
    document.addEventListener("keydown", down);
    window.addEventListener("palmstead:open-global-search", fromHome);
    return () => {
      document.removeEventListener("keydown", down);
      window.removeEventListener("palmstead:open-global-search", fromHome);
    };
  }, []);

  const handleOpenChange = (value: boolean) => {
    setOpen(value);
    if (!value) setQuery("");
  };

  const handleSelect = (item: SearchItem) => {
    if (item.disabled) return;
    handleOpenChange(false);
    if (item.newTab) {
      window.open(item.url, "_blank", "noopener,noreferrer");
    } else {
      announceDashboardNavigation(item.url);
      router.push(item.url);
    }
  };

  const renderGroups = (items: SearchItem[]) =>
    groupBy(items).map(({ group, items: groupItems }, index) => (
      <React.Fragment key={group}>
        {index > 0 && <CommandSeparator />}
        <CommandGroup heading={group}>
          {groupItems.map((item) => (
            <CommandItem
              disabled={item.disabled}
              key={`${group}-${item.id}`}
              value={`${item.group} ${item.label}`}
              onSelect={() => handleSelect(item)}
            >
              <span className="flex min-w-0 items-center gap-2">
                {item.icon && <item.icon />}
                <span className="truncate">{item.label}</span>
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      </React.Fragment>
    ));

  return (
    <>
      <Button
        onClick={() => handleOpenChange(true)}
        aria-label="Search"
        data-dashboard-header-search
        variant="link"
        className="size-8 px-0! font-normal text-muted-foreground hover:no-underline sm:w-auto"
      >
        <Search data-icon="inline-start" />
        <span data-dashboard-header-search-detail className="hidden sm:inline">Search</span>
        <kbd data-dashboard-header-search-detail className="hidden h-5 select-none items-center gap-1 rounded border bg-muted px-1.5 font-medium text-[10px] sm:inline-flex">
          <span className="text-xs">⌘</span>J
        </kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={handleOpenChange}>
        <Command filter={(value, search, keywords) =>
          value.startsWith("client-") ? 1 : defaultFilter(value, search, keywords)
        }>
          <CommandInput placeholder="Search dashboards, clients, and more…" value={query} onValueChange={setQuery} />
          <CommandList>
            <CommandEmpty>{lookingForClient && clientSearch.isFetching
              ? "Searching clients…"
              : lookingForClient && clientSearch.isError
                ? "Could not load clients. Reopen search to retry."
                : "No results found."}</CommandEmpty>
            {matchedLeads.length > 0 && (
              <>
                <CommandGroup heading="Clients">
                  {matchedLeads.map((lead) => (
                    <CommandItem
                      key={lead.id}
                      value={`client-${lead.id}`}
                      onSelect={() => {
                        handleOpenChange(false);
                        const href = `/dashboard/pipeline/${lead.id}`;
                        announceDashboardNavigation(href);
                        router.push(href);
                      }}
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate font-medium">{lead.name}</span>
                        <span className="truncate text-muted-foreground text-xs">{lead.contact}</span>
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
                <CommandSeparator />
              </>
            )}
            {renderGroups(getAvailableItems(searchItems))}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}


