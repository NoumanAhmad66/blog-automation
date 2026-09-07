import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";

export interface AppHeaderPrimaryAction {
  label: string;
  onClick: () => void;
}

interface AppHeaderProps {
  title?: string;
  primaryAction?: AppHeaderPrimaryAction;
}

export function AppHeader({ title = "Dashboard", primaryAction }: AppHeaderProps) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4">
      <SidebarTrigger />
      <Separator orientation="vertical" className="h-5" />
      <h1 className="text-sm font-semibold">{title}</h1>
      {primaryAction && (
        <div className="ml-auto">
          <Button size="sm" onClick={primaryAction.onClick}>
            <Plus />
            {primaryAction.label}
          </Button>
        </div>
      )}
    </header>
  );
}
