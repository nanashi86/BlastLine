"use client";

import { Monitor, Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { EmailDocument } from "@/lib/email/document";
import { cn } from "@/lib/utils";
import { api } from "./api";

interface Sample { firstName: string; lastName: string; company: string; email?: string }
interface Rendered { subject: string; html: string; text: string }

export function PreviewDialog({ open, onOpenChange, subject, document, senderName, senderEmail, sample, defaultTestTo, sandbox, senderBlocked, onSendError }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subject: string;
  document: EmailDocument;
  senderName: string;
  senderEmail: string;
  sample: Sample;
  defaultTestTo: string;
  sandbox: boolean;
  senderBlocked: boolean;
  onSendError: (message: string) => void;
}) {
  const [rendered, setRendered] = useState<Rendered | null>(null);
  const [view, setView] = useState<"desktop" | "phone" | "text">("desktop");
  const [testTo, setTestTo] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [sending, setSending] = useState(false);
  const recipient = { firstName: sample.firstName, lastName: sample.lastName, company: sample.company };

  useEffect(() => {
    if (!open) return;
    setRendered(null);
    setMessage(null);
    setTestTo((current) => current || defaultTestTo);
    api<Rendered>("/api/preview", { subject, document, recipient })
      .then(setRendered)
      .catch((cause: Error) => setMessage({ tone: "error", text: cause.message }));
    // Rendered once per opening, from the draft as it stood.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const sendTest = async () => {
    setSending(true);
    setMessage(null);
    try {
      const result = await api<{ delivered: boolean }>("/api/test-send", { to: testTo, subject, senderName, senderEmail, document, recipient });
      setMessage({ tone: "ok", text: result.delivered ? `Test sent to ${testTo}.` : "Test accepted by the mock sender. No email was delivered." });
    } catch (cause) {
      const text = cause instanceof Error ? cause.message : "The test did not send.";
      setMessage({ tone: "error", text });
      onSendError(text);
    } finally {
      setSending(false);
    }
  };

  const views = [
    { id: "desktop", label: "Desktop", icon: <Monitor /> },
    { id: "phone", label: "Phone", icon: <Smartphone /> },
    { id: "text", label: "Plain text", icon: null },
  ] as const;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[calc(100dvh-24px)] max-w-[860px]">
        <div className="border-b border-line px-5 py-3.5 pr-14">
          <DialogTitle className="truncate">{rendered?.subject || "Preview"}</DialogTitle>
          <p className="truncate text-sm text-muted">
            As {[sample.firstName, sample.lastName].filter(Boolean).join(" ") || "a recipient"} will see it, with personalization and footer.
          </p>
        </div>
        <div className="flex gap-1 border-b border-line px-5 py-2">
          {views.map(({ id, label, icon }) => (
            <Button key={id} size="sm" variant={view === id ? "primary" : "ghost"} aria-pressed={view === id} onClick={() => setView(id)}>
              {icon}{label}
            </Button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-auto bg-canvas p-3 sm:p-4">
          {rendered && view !== "text" && (
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={rendered.html}
              className={cn("mx-auto h-full min-h-[360px] w-full bg-white", view === "phone" && "max-w-[375px]")}
            />
          )}
          {rendered && view === "text" && (
            <pre className="mx-auto min-h-full max-w-[640px] whitespace-pre-wrap bg-white p-5 font-sans text-sm">{rendered.text}</pre>
          )}
        </div>
        <form
          className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            void sendTest();
          }}
        >
          <Input aria-label="Send a test to" type="email" className="w-full sm:w-64" placeholder={sandbox ? "Your Resend account email" : "you@company.com"} value={testTo} onChange={(e) => setTestTo(e.target.value)} />
          <Button type="submit" disabled={sending || !testTo || senderBlocked}>{sending ? "Sending" : "Send test"}</Button>
          {senderBlocked && <p className="text-sm text-danger">Turn on Resend Sandbox next to From email first.</p>}
          {message && (
            <p role="status" className={cn("text-sm", message.tone === "ok" ? "text-success" : "text-danger")}>{message.text}</p>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
