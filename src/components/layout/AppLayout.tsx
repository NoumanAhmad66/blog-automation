import type { ReactNode } from "react";

import { AppHeader, type AppHeaderPrimaryAction } from "@/components/layout/AppHeader";
import { AppSidebar, type AppNavId } from "@/components/layout/AppSidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";

interface AppLayoutProps {
  children: ReactNode;
  headerTitle?: string;
  primaryAction?: AppHeaderPrimaryAction;
  activeNav?: AppNavId;
  onNavigate?: (id: AppNavId) => void;
}

export function AppLayout({
  children,
  headerTitle,
  primaryAction,
  activeNav,
  onNavigate,
}: AppLayoutProps) {
  return (
    <SidebarProvider className="h-svh overflow-hidden">
      <AppSidebar activeNav={activeNav} onNavigate={onNavigate} />
      <SidebarInset className="min-h-0">
        <AppHeader title={headerTitle} primaryAction={primaryAction} />
        <div className="min-h-0 flex-1 overflow-auto p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
