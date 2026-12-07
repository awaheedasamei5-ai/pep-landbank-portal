"use client";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAnnouncementBadge } from "@/app/(main)/dashboard/announcements/_components/use-announcement-badge";

export function AnnouncementsBell() {
  const profile=useAuthStore(s=>s.profile);
  const isManager=profile?.role==="manager";
  const access=useNavigationAccess(profile?.active ? profile.key : undefined,isManager);
  const canView=profile?.active===true && (isManager || (access.isSuccess && !access.isPaused && access.data?.["announcements.view"]===true));
  const unread=useAnnouncementBadge(canView ? profile?.key : undefined,profile?.role);
  if(!canView)return null;
  return <Button asChild variant="ghost" size="icon" className="relative">
    <Link href="/dashboard/announcements" aria-label={unread ? `Announcements, ${unread} unread` : "Announcements"}>
      <Bell aria-hidden="true" />
      {unread!==undefined && unread>0 && <span aria-hidden="true" className="-top-0.5 -right-0.5 absolute flex size-4 items-center justify-center rounded-full bg-destructive text-[10px] text-destructive-foreground">
        {unread>9 ? "9+" : unread}
      </span>}
    </Link>
  </Button>;
}
