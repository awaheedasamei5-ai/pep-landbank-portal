import type { ReactNode } from "react";
import { ClientDatabaseAccess } from "./_components/client-database-access";

export default function Layout({ children }: { children: ReactNode }) {
  return <ClientDatabaseAccess>{children}</ClientDatabaseAccess>;
}
