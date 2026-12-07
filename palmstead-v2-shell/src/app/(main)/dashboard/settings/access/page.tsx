import { redirect } from "next/navigation";
// Existing bookmarks still lead to the same access controls.
export default function LegacyAccessSettingsPage(){ redirect("/dashboard/staff-hub/access"); }
