"use client";

import { FolderOpen, Save, SaveAll, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/components/composer/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { EmailDocument } from "@/lib/email/document";
import type { FaxTemplateContent } from "@/lib/fax/document";

export interface SavedTemplate {
  id: string;
  name: string;
  mode: "email" | "fax";
  subject: string;
  builtIn: boolean;
  document?: EmailDocument;
  fax?: FaxTemplateContent;
}

export function TemplateManager({ mode, disabled, onLoad, onBlank, currentContent }: {
  mode: "email" | "fax";
  disabled?: boolean;
  onLoad: (template: SavedTemplate) => void;
  onBlank?: () => void;
  /** What Save Current as Template stores. */
  currentContent: () => { subject: string; document?: EmailDocument; fax?: FaxTemplateContent };
}) {
  const [open, setOpen] = useState(false);
  const [templates, setTemplates] = useState<SavedTemplate[]>([]);
  const [name, setName] = useState("");
  const [loaded, setLoaded] = useState<{ id: string; name: string; builtIn: boolean } | null>(null);
  /** A replace or delete waiting for a yes, so nothing is overwritten by a stray click. */
  const [pending, setPending] = useState<{ id: string; action: "replace" | "delete" } | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const data = await api<{ templates: SavedTemplate[] }>(`/api/templates?mode=${mode}`);
    setTemplates(data.templates);
  }, [mode]);

  useEffect(() => {
    if (open) {
      setMessage(null);
      setPending(null);
      refresh().catch((cause: Error) => setMessage({ ok: false, text: cause.message }));
    }
  }, [open, refresh]);

  const fail = (cause: unknown) => setMessage({ ok: false, text: cause instanceof Error ? cause.message : "The template was not saved." });

  const trimmed = name.trim();
  const sameName = templates.find((template) => !template.builtIn && template.name.toLowerCase() === trimmed.toLowerCase());

  const saveNew = async () => {
    try {
      const { id } = await api<{ id: string }>("/api/templates", { mode, name: trimmed, ...currentContent() });
      setLoaded({ id, name: trimmed, builtIn: false });
      setName("");
      setMessage({ ok: true, text: `Saved ${trimmed}.` });
      await refresh();
    } catch (cause) {
      fail(cause);
    }
  };

  const replace = async (template: SavedTemplate) => {
    setPending(null);
    try {
      await api("/api/templates", { mode, id: template.id, name: template.name, ...currentContent() });
      setLoaded({ id: template.id, name: template.name, builtIn: false });
      setName("");
      setMessage({ ok: true, text: `Replaced ${template.name} with what's on screen.` });
      await refresh();
    } catch (cause) {
      fail(cause);
    }
  };

  const remove = async (template: SavedTemplate) => {
    setPending(null);
    const response = await fetch(`/api/templates?id=${encodeURIComponent(template.id)}`, { method: "DELETE" });
    if (response.ok) {
      if (loaded?.id === template.id) setLoaded(null);
      setMessage({ ok: true, text: `Deleted ${template.name}.` });
      await refresh();
    }
  };

  const current = loaded && !loaded.builtIn ? templates.find((template) => template.id === loaded.id) : undefined;

  return (
    <>
      <Button size="sm" variant="ghost" className="max-w-full justify-start" disabled={disabled} onClick={() => setOpen(true)}>
        <FolderOpen /> <span className="truncate">{loaded?.name || "Load or save a template"}</span>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg gap-4 p-5">
          <div className="grid gap-0.5 pr-8">
            <DialogTitle>{mode === "email" ? "Email templates" : "Fax templates"}</DialogTitle>
            <DialogDescription>Save your current {mode === "email" ? "email" : "fax"} setup, or load one to start from.</DialogDescription>
          </div>
          {current && (
            <div className="flex flex-wrap items-center gap-2 rounded-md bg-canvas px-3 py-2.5">
              <p className="min-w-0 flex-1 text-sm">Editing <strong className="font-semibold">{current.name}</strong></p>
              {pending?.id === current.id && pending.action === "replace" ? (
                <>
                  <span className="text-[13px] text-muted">Replace it with what&apos;s on screen?</span>
                  <Button size="sm" variant="ghost" onClick={() => setPending(null)}>Cancel</Button>
                  <Button size="sm" variant="primary" onClick={() => void replace(current)}>Replace</Button>
                </>
              ) : (
                <Button size="sm" variant="primary" onClick={() => setPending({ id: current.id, action: "replace" })}><SaveAll /> Save changes</Button>
              )}
            </div>
          )}
          <form
            className="grid gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (!sameName) void saveNew();
            }}
          >
            <div className="flex gap-2">
              <Input aria-label="Template name" placeholder={current ? "Or save as a new template" : "Template name"} value={name} onChange={(e) => setName(e.target.value)} />
              <Button type="submit" variant={current ? undefined : "primary"} disabled={!trimmed || Boolean(sameName)}><Save /> Save as new</Button>
            </div>
            {sameName && (
              <p className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
                You already have a template named {sameName.name}.
                <button type="button" className="text-link underline" onClick={() => void replace(sameName)}>Replace it</button>
                or pick another name.
              </p>
            )}
          </form>
          {message && <p role="status" className={message.ok ? "text-sm text-success" : "text-sm text-danger"}>{message.text}</p>}
          <div>
            <h3 className="mb-1 text-sm font-semibold">Load Template</h3>
            <ul className="grid max-h-[46dvh] overflow-auto">
              {onBlank && (
                <li className="flex items-center justify-between gap-2 border-b border-line py-2 text-sm">
                  <span>Start blank</span>
                  <Button size="sm" onClick={() => { onBlank(); setLoaded(null); setOpen(false); }}>Load</Button>
                </li>
              )}
              {templates.map((template) => {
                const asking = pending?.id === template.id ? pending.action : null;
                return (
                  <li key={template.id} className="flex min-h-[54px] items-center gap-2 border-b border-line py-2 text-sm last:border-0">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium" title={template.name}>{template.name}{loaded?.id === template.id && <span className="ml-1.5 text-[13px] font-normal text-muted">(open now)</span>}</p>
                      <p className="truncate text-[13px] text-muted">
                        {asking === "replace" ? "Replace this template with what's on screen?" : asking === "delete" ? "Delete this template? This can't be undone." : `${template.subject || "No subject"}${template.builtIn ? ". Built in." : ""}`}
                      </p>
                    </div>
                    {asking ? (
                      <>
                        <Button size="sm" variant="ghost" onClick={() => setPending(null)}>Cancel</Button>
                        <Button size="sm" variant={asking === "delete" ? "danger" : "primary"} onClick={() => void (asking === "delete" ? remove(template) : replace(template))}>
                          {asking === "delete" ? "Delete" : "Replace"}
                        </Button>
                      </>
                    ) : (
                      <>
                        {!template.builtIn && (
                          <>
                            <Button size="icon" variant="ghost" aria-label={`Replace ${template.name} with what's on screen`} title="Replace with what's on screen" onClick={() => setPending({ id: template.id, action: "replace" })}><SaveAll /></Button>
                            <Button size="icon" variant="ghost" aria-label={`Delete ${template.name}`} title="Delete" onClick={() => setPending({ id: template.id, action: "delete" })}><Trash2 /></Button>
                          </>
                        )}
                        <Button size="sm" onClick={() => { onLoad(template); setLoaded({ id: template.id, name: template.name, builtIn: template.builtIn }); setOpen(false); }}>Load</Button>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
