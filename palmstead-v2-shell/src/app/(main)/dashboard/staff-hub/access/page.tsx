import { AccessSettings } from "../../settings/access/_components/access-settings";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowLeft } from "lucide-react";

export default function StaffHubApplicationAccessPage(){
  return <div className="flex min-w-0 flex-col gap-4">
    <Link href="/dashboard/staff-hub" className="inline-flex min-h-11 w-fit items-center gap-2 rounded-md text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring"><ArrowLeft size={15} aria-hidden="true"/>Staff Hub</Link>
    <AccessSettings/>
  </div>;
}
