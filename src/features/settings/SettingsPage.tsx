import { useState } from "react";
import { ShieldCheck } from "lucide-react";

import { AiWorkflowSection } from "@/features/settings/AiWorkflowSection";
import { ProviderKeyCard } from "@/features/settings/ProviderKeyCard";

export function SettingsPage() {
  const [openAiKeyConfigured, setOpenAiKeyConfigured] = useState(false);
  const [anthropicKeyConfigured, setAnthropicKeyConfigured] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-semibold">Settings</h2>
        <p className="text-sm text-muted-foreground">
          Manage the API keys this app uses to generate and review blogs.
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-lg border bg-card px-4 py-3">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <div className="flex flex-col gap-0.5">
          <p className="text-sm font-medium">Your keys stay on this device</p>
          <p className="text-sm text-muted-foreground">
            API keys are stored securely in the Windows Credential Manager,
            never in this app's database or files. Note that a ChatGPT Pro
            or Claude Pro subscription does not include API usage — API
            access is billed separately through each provider's developer
            platform.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ProviderKeyCard
          provider="openai"
          name="OpenAI"
          description="Used to generate blog drafts with GPT models."
          onKeyStatusChange={setOpenAiKeyConfigured}
        />
        <ProviderKeyCard
          provider="anthropic"
          name="Anthropic"
          description="Used to generate and review blogs with Claude models."
          onKeyStatusChange={setAnthropicKeyConfigured}
        />
      </div>

      <AiWorkflowSection
        openAiKeyConfigured={openAiKeyConfigured}
        anthropicKeyConfigured={anthropicKeyConfigured}
      />
    </div>
  );
}
