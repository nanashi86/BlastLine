"use client";

import { AlignCenter, AlignLeft, AlignRight, Check, ImagePlus, Plus, Trash2 } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { noteLinkColor, type EmailDocument } from "@/lib/email/document";
import { cn } from "@/lib/utils";
import { imageFromTransfer, readImageFile, type PickedImage } from "./image-file";

export type BlockId = "header" | "hero" | "body" | "cta" | "footer";

interface BlockProps {
  document: EmailDocument;
  update: (patch: Partial<EmailDocument>) => void;
  selected: boolean;
  onSelect: () => void;
}

const IMAGE_TYPES = "image/png,image/jpeg,image/gif";

/** Turns the optional sections on and off. The body and footer are always part of the email. */
export function SectionBar({ document, update, onEnable, children }: {
  document: EmailDocument;
  update: (patch: Partial<EmailDocument>) => void;
  onEnable: (block: BlockId) => void;
  /** Sits at the right end of the bar. */
  children?: ReactNode;
}) {
  const toggles = [
    { id: "header" as const, label: "Header", on: document.header.enabled, set: (enabled: boolean) => update({ header: { ...document.header, enabled } }) },
    { id: "hero" as const, label: "Hero image", on: document.hero.enabled, set: (enabled: boolean) => update({ hero: { ...document.hero, enabled } }) },
    { id: "cta" as const, label: "Button", on: document.cta.enabled, set: (enabled: boolean) => update({ cta: { ...document.cta, enabled } }) },
  ];
  return (
    <div className="flex flex-wrap items-center gap-1.5 py-2.5">
      <span className="mr-1 text-sm text-muted">Sections</span>
      {toggles.map(({ id, label, on, set }) => (
        <button
          key={id}
          type="button"
          aria-pressed={on}
          onClick={() => {
            set(!on);
            if (!on) onEnable(id);
          }}
          className={cn(
            "flex h-7 items-center gap-1 rounded-md border px-2.5 text-[13px] [&_svg]:size-3.5",
            on ? "border-brand-muted bg-brand-soft font-medium text-ink" : "border-line bg-surface text-muted hover:text-ink",
          )}
        >
          {on ? <Check aria-hidden /> : <Plus aria-hidden />}
          {label}
        </button>
      ))}
      {children && <div className="ml-auto">{children}</div>}
    </div>
  );
}

function Block({ label, selected, onSelect, settings, children }: {
  label: string;
  selected: boolean;
  onSelect: () => void;
  settings: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={label} onMouseDownCapture={onSelect} onFocusCapture={onSelect}>
      <div className={cn("relative", selected && "outline outline-2 -outline-offset-2 outline-brand")}>{children}</div>
      {selected && <div className="grid gap-2 border-y border-line bg-canvas p-3">{settings}</div>}
    </section>
  );
}

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[96px_1fr] items-center gap-2 text-sm text-muted">
      {label}
      {children}
    </label>
  );
}

function ColorSetting({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Setting label={label}>
      <span className="flex items-center gap-2">
        <input type="color" aria-label={`${label} picker`} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-line bg-surface p-0.5" />
        <Input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="h-8 w-28" />
      </span>
    </Setting>
  );
}

/** A drop and paste target. Clicking it focuses it, so Ctrl+V lands here. */
function ImageDrop({ name, onPick, className, children }: {
  name: string;
  onPick: (image: PickedImage) => void;
  className?: string;
  children: ReactNode;
}) {
  const [over, setOver] = useState(false);
  const receive = async (transfer: DataTransfer) => {
    const image = await imageFromTransfer(transfer);
    if (image) onPick(image);
  };
  return (
    <div
      role="group"
      aria-label={name}
      tabIndex={0}
      onDragOver={(event: DragEvent) => { event.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(event: DragEvent) => { event.preventDefault(); setOver(false); void receive(event.dataTransfer); }}
      onPaste={(event: ClipboardEvent) => { event.preventDefault(); void receive(event.clipboardData); }}
      className={cn("cursor-pointer", over && "outline outline-2 -outline-offset-2 outline-brand", className)}
    >
      {children}
    </div>
  );
}

function ChooseImage({ label, onPick }: { label: string; onPick: (image: PickedImage) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button size="sm" onClick={() => input.current?.click()}>{label}</Button>
      <input
        ref={input}
        type="file"
        hidden
        aria-label={`${label} file`}
        accept={IMAGE_TYPES}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onPick(await readImageFile(file));
        }}
      />
    </>
  );
}

export function HeaderBlock({ document, update, selected, onSelect }: BlockProps) {
  const { header } = document;
  if (!header.enabled) return null;
  const set = (patch: Partial<EmailDocument["header"]>) => update({ header: { ...header, ...patch } });
  return (
    <Block
      label="Header"
      selected={selected}
      onSelect={onSelect}
      settings={
        <>
          <Setting label="Organization">
            <Input value={header.logoAlt} onChange={(e) => set({ logoAlt: e.target.value })} className="h-8" />
          </Setting>
          <div className="grid grid-cols-[96px_1fr] items-center gap-2 text-sm text-muted">
            Logo
            <span className="flex flex-wrap items-center gap-2">
              <ChooseImage label={header.logoSrc ? "Replace logo" : "Choose logo"} onPick={({ src }) => set({ logoSrc: src })} />
              Or drop or paste it on the banner.
            </span>
          </div>
          {header.logoSrc && (
            <Setting label="Logo width">
              <span className="flex items-center gap-2">
                <input type="range" aria-label="Logo width" min={60} max={400} value={header.logoWidth} onChange={(e) => set({ logoWidth: Number(e.target.value) })} className="w-40 accent-brand" />
                <span className="text-[13px]">{header.logoWidth}px</span>
                <Button size="sm" variant="ghost" onClick={() => set({ logoSrc: "" })}>Remove logo</Button>
              </span>
            </Setting>
          )}
          <ColorSetting label="Banner color" value={header.bannerColor} onChange={(bannerColor) => set({ bannerColor })} />
        </>
      }
    >
      <textarea
        aria-label="Pre-header text"
        rows={1}
        placeholder="Pre-header text"
        value={header.preheader}
        onChange={(e) => set({ preheader: e.target.value })}
        className="auto-grow block w-full resize-none bg-transparent px-6 py-2.5 text-center text-xs leading-snug text-muted outline-none"
      />
      <div className="px-6 py-5" style={{ backgroundColor: header.bannerColor }}>
        <ImageDrop name="Logo" onPick={({ src }) => set({ logoSrc: src })} className="block max-w-full text-left">
          {header.logoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={header.logoSrc} alt={header.logoAlt} style={{ width: header.logoWidth }} className="max-w-full" />
          ) : (
            <span className="flex items-center gap-2 rounded border border-dashed border-white/50 px-3 py-2 text-sm text-white">
              <ImagePlus className="size-4" /> Add {header.logoAlt} logo
            </span>
          )}
        </ImageDrop>
      </div>
    </Block>
  );
}

export function HeroBlock({ document, update, selected, onSelect }: BlockProps) {
  const { hero } = document;
  if (!hero.enabled) return null;
  const set = (patch: Partial<EmailDocument["hero"]>) => update({ hero: { ...hero, ...patch } });
  return (
    <Block
      label="Hero image"
      selected={selected}
      onSelect={onSelect}
      settings={
        <>
          <div className="grid grid-cols-[96px_1fr] items-center gap-2 text-sm text-muted">
            Image
            <span className="flex flex-wrap items-center gap-2">
              <ChooseImage label={hero.imageSrc ? "Replace image" : "Choose image"} onPick={({ src, width }) => set({ imageSrc: src, width })} />
              {hero.imageSrc && <Button size="sm" variant="ghost" onClick={() => set({ imageSrc: "" })}>Remove</Button>}
            </span>
          </div>
          <Setting label="Description">
            <Input aria-label="Hero image description" placeholder="Optional. Helps people who can't see images." value={hero.alt} onChange={(e) => set({ alt: e.target.value })} className="h-8" />
          </Setting>
          <Setting label="Link">
            <Input aria-label="Hero image link" placeholder="Optional" value={hero.linkUrl} onChange={(e) => set({ linkUrl: e.target.value })} className="h-8" />
          </Setting>
        </>
      }
    >
      <ImageDrop name="Hero image" onPick={({ src, width }) => set({ imageSrc: src, width })} className="block w-full">
        {hero.imageSrc ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={hero.imageSrc} alt={hero.alt} className="mx-auto block" style={{ width: "100%", maxWidth: hero.width }} />
        ) : (
          <span className="flex h-36 flex-col items-center justify-center gap-1 bg-canvas px-4 text-center text-sm text-muted">
            <ImagePlus className="size-5" />
            <span>Drop the bulletin graphic here, or click here and paste it</span>
          </span>
        )}
      </ImageDrop>
    </Block>
  );
}

const ALIGNMENTS = [
  { value: "left", label: "Align left", icon: AlignLeft },
  { value: "center", label: "Align center", icon: AlignCenter },
  { value: "right", label: "Align right", icon: AlignRight },
] as const;

export function CtaBlock({ document, update, selected, onSelect }: BlockProps) {
  const { cta } = document;
  if (!cta.enabled) return null;
  const set = (patch: Partial<EmailDocument["cta"]>) => update({ cta: { ...cta, ...patch } });
  return (
    <Block
      label="Button"
      selected={selected}
      onSelect={onSelect}
      settings={
        <>
          <Setting label="Button text">
            <Input placeholder="What the button says" value={cta.text} onChange={(e) => set({ text: e.target.value })} className="h-8" />
          </Setting>
          <Setting label="Link">
            <Input aria-label="Button link" placeholder="https://" value={cta.url} onChange={(e) => set({ url: e.target.value })} className="h-8" />
          </Setting>
          <ColorSetting label="Button color" value={cta.backgroundColor} onChange={(backgroundColor) => set({ backgroundColor })} />
          <ColorSetting label="Text color" value={cta.textColor} onChange={(textColor) => set({ textColor })} />
          <div className="grid grid-cols-[96px_1fr] items-center gap-2 text-sm text-muted">
            Alignment
            <span className="flex gap-0.5">
              {ALIGNMENTS.map(({ value, label, icon: Icon }) => (
                <Button key={value} size="icon" aria-label={label} aria-pressed={cta.align === value} variant={cta.align === value ? "primary" : "ghost"} onClick={() => set({ align: value })}>
                  <Icon />
                </Button>
              ))}
            </span>
          </div>
        </>
      }
    >
      <div className="flex px-6 pb-6 pt-2" style={{ justifyContent: { left: "flex-start", center: "center", right: "flex-end" }[cta.align] }}>
        <input
          aria-label="Button text"
          placeholder="Button text"
          value={cta.text}
          onChange={(e) => set({ text: e.target.value })}
          className="auto-grow max-w-full rounded-md px-7 py-3.5 text-center text-base font-bold outline-none"
          style={{ backgroundColor: cta.backgroundColor, color: cta.textColor, fontFamily: "Arial, Helvetica, sans-serif" }}
        />
      </div>
    </Block>
  );
}

export function FooterBlock({ document, update, selected, onSelect, postalAddressSet, noteEditor }: BlockProps & {
  postalAddressSet: boolean;
  /** The rich-text closing note. Built by the Composer, which owns the editors. */
  noteEditor: ReactNode;
}) {
  const { footer } = document;
  const set = (patch: Partial<EmailDocument["footer"]>) => update({ footer: { ...footer, ...patch } });
  const setLink = (index: number, patch: Partial<EmailDocument["footer"]["socialLinks"][number]>) =>
    set({ socialLinks: footer.socialLinks.map((link, i) => (i === index ? { ...link, ...patch } : link)) });
  const year = new Date().getFullYear();
  return (
    <Block
      label="Footer"
      selected={selected}
      onSelect={onSelect}
      settings={
        <>
          <ColorSetting label="Note background" value={footer.noteBackground} onChange={(noteBackground) => set({ noteBackground })} />
          <ColorSetting label="Note text" value={footer.noteTextColor} onChange={(noteTextColor) => set({ noteTextColor })} />
          <Setting label="Organization">
            <Input aria-label="Footer organization" value={footer.orgName} onChange={(e) => set({ orgName: e.target.value })} className="h-8" />
          </Setting>
          <Setting label="Address">
            <Input aria-label="Footer address" placeholder={postalAddressSet ? "Uses your default address" : "Street, city, state, ZIP"} value={footer.address} onChange={(e) => set({ address: e.target.value })} className="h-8" />
          </Setting>
          <div className="grid gap-1.5">
            <span className="text-sm text-muted">Social links. Links left blank stay out of the email.</span>
            {footer.socialLinks.map((link, index) => (
              <div key={index} className="grid grid-cols-[96px_1fr_auto] items-center gap-2">
                <Input aria-label={`Social link ${index + 1} name`} value={link.label} onChange={(e) => setLink(index, { label: e.target.value })} className="h-8" />
                <Input aria-label={`${link.label || "Social"} link`} placeholder="https://" value={link.url} onChange={(e) => setLink(index, { url: e.target.value })} className="h-8" />
                <Button size="icon" variant="ghost" aria-label={`Remove ${link.label || "link"}`} onClick={() => set({ socialLinks: footer.socialLinks.filter((_, i) => i !== index) })}><Trash2 /></Button>
              </div>
            ))}
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => set({ socialLinks: [...footer.socialLinks, { label: "", url: "" }] })}><Plus /> Add a link</Button>
          </div>
        </>
      }
    >
      <div
        style={{
          backgroundColor: footer.noteBackground,
          color: footer.noteTextColor,
          ["--note-link" as string]: noteLinkColor(footer.noteBackground),
        }}
      >
        {noteEditor}
      </div>
      <button
        type="button"
        aria-label="Edit footer"
        onClick={onSelect}
        className="block w-full border-t border-line px-6 py-5 text-center text-xs leading-relaxed text-[#6b7280]"
        style={{ fontFamily: "Arial, Helvetica, sans-serif" }}
      >
        {footer.socialLinks.some((link) => link.label && link.url) && (
          <span className="mb-1 block underline">{footer.socialLinks.filter((link) => link.label && link.url).map((link) => link.label).join("  |  ")}</span>
        )}
        {footer.orgName && <span className="block">© {year} {footer.orgName}. All rights reserved.</span>}
        {footer.address && <span className="block">{footer.address}</span>}
        <span className="block">Don't want these emails? <u>Unsubscribe</u>.</span>
      </button>
    </Block>
  );
}
