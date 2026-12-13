"use client";

import { Composer } from "@/components/composer/composer";
import { FaxComposer } from "@/components/fax/fax-composer";
import { ModeSwitch, useWorkspaceMode } from "@/components/mode-switch";
import { AppShell } from "@/components/shell/app-shell";

/** Both modes stay mounted, so switching never wipes an unsent email or fax. */
export function Workspace() {
  const [mode, setMode] = useWorkspaceMode();
  const modeSwitch = <ModeSwitch mode={mode} onChange={setMode} />;
  return (
    <AppShell>
      <div hidden={mode !== "email"}><Composer modeSwitch={modeSwitch} /></div>
      <div hidden={mode !== "fax"}><FaxComposer modeSwitch={modeSwitch} active={mode === "fax"} /></div>
    </AppShell>
  );
}
