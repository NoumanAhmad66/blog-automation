import {
  LayoutDashboard,
  Globe,
  ListChecks,
  ShieldCheck,
  HardDrive,
  Settings,
  Sparkles,
} from "lucide-react";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";

export type AppNavId =
  | "dashboard"
  | "websites"
  | "blog-queue"
  | "qa-review"
  | "google-drive"
  | "settings";

const navItems: { id: AppNavId; title: string; icon: typeof LayoutDashboard }[] = [
  { id: "dashboard", title: "Dashboard", icon: LayoutDashboard },
  { id: "websites", title: "Websites", icon: Globe },
  { id: "blog-queue", title: "Blog Queue", icon: ListChecks },
  { id: "qa-review", title: "QA Review", icon: ShieldCheck },
  { id: "google-drive", title: "Google Drive", icon: HardDrive },
  { id: "settings", title: "Settings", icon: Settings },
];

interface AppSidebarProps {
  activeNav?: AppNavId;
  onNavigate?: (id: AppNavId) => void;
}

export function AppSidebar({
  activeNav = "dashboard",
  onNavigate,
}: AppSidebarProps) {
  return (
    <Sidebar>
      <SidebarHeader>
        <div className="flex items-center gap-2 px-2 py-1.5">
          <div className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Sparkles className="size-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight">
            Blog Automation
          </span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map((item) => (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    isActive={item.id === activeNav}
                    onClick={() => onNavigate?.(item.id)}
                  >
                    <item.icon />
                    <span>{item.title}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
