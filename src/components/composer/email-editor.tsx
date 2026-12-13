"use client";

import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import {
  AlignCenter, AlignLeft, AlignRight, Bold, ChevronDown, Columns3, Eraser, Highlighter, ImagePlus, IndentDecrease, IndentIncrease, Italic, Link2, List, ListOrdered, Palette, Redo2, Rows3, Table2, TableCellsSplit, Trash2, Underline, Undo2,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem } from "@/components/ui/menu";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Select } from "@/components/ui/select";
import { EMAIL_FONTS, fixFontFamilies, matchFont } from "@/lib/email/fonts";
import { shiftIndent } from "@/lib/email/indent";
import { MERGE_TAGS } from "@/lib/email/merge";
import { cn } from "@/lib/utils";
import { cleanWordHtml, looksLikeWordHtml } from "@/lib/word-paste";
import { buildEditorExtensions } from "./editor-extensions";
import { CountdownButton } from "./countdown-button";
import { SymbolPicker } from "./symbol-picker";
import { hostEmbeddedImages, readImageFile } from "./image-file";

const insertImage = async (editor: Editor, file: File) => {
  const { src, width } = await readImageFile(file);
  editor.chain().focus().setImage({ src, width }).run();
};

function ToolButton({ label, active, onClick, disabled, children }: {
  label: string; active?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "grid size-7 place-items-center rounded text-ink hover:bg-canvas disabled:opacity-35 [&_svg]:size-4",
        active && "bg-brand-soft hover:bg-brand-soft",
      )}
    >
      {children}
    </button>
  );
}

const DEFAULT_FONT = "__default";
const INDENTABLE = new Set(["paragraph", "heading"]);

/** Works on every selected block, including text pasted with a Word indent. */
function moveBlocks(editor: Editor, direction: 1 | -1) {
  if (editor.isActive("listItem")) {
    const chain = editor.chain().focus();
    (direction === 1 ? chain.sinkListItem("listItem") : chain.liftListItem("listItem")).run();
    return;
  }
  editor.chain().focus().command(({ tr, state }) => {
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, position) => {
      if (!INDENTABLE.has(node.type.name)) return true;
      tr.setNodeMarkup(position, undefined, { ...node.attrs, blockStyle: shiftIndent(node.attrs.blockStyle, direction) });
      return false;
    });
    return true;
  }).run();
}

/**
 * Replaces the table around the cursor with the text from its cells, in reading order.
 * Word often lays pages out with invisible tables, which traps text in a column.
 */
export function unwrapTable(editor: Editor) {
  return editor.chain().focus().command(({ tr, state }) => {
    const { $from } = state.selection;
    for (let depth = $from.depth; depth > 0; depth -= 1) {
      const node = $from.node(depth);
      if (node.type.name !== "table") continue;
      const blocks: ProseMirrorNode[] = [];
      node.descendants((child) => {
        if (child.type.name !== "tableCell" && child.type.name !== "tableHeader") return true;
        // Empty cells were spacing, so they go.
        child.forEach((block) => { if (block.textContent.trim() || block.type.name === "image" || block.childCount > 0) blocks.push(block); });
        return false;
      });
      if (blocks.length === 0) blocks.push(state.schema.nodes.paragraph.create());
      tr.replaceWith($from.before(depth), $from.after(depth), blocks);
      return true;
    }
    return false;
  }).run();
}

/** Clears text styling and the block styling pasted from Word, such as indents and spacing. */
function clearFormatting(editor: Editor) {
  editor.chain().focus().unsetAllMarks().command(({ tr, state }) => {
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, position) => {
      if (!INDENTABLE.has(node.type.name)) return true;
      if (node.attrs.blockStyle) tr.setNodeMarkup(position, undefined, { ...node.attrs, blockStyle: null });
      return false;
    });
    return true;
  }).run();
}

const ALIGNMENTS = [
  { value: "left", label: "Align left", icon: AlignLeft },
  { value: "center", label: "Align center", icon: AlignCenter },
  { value: "right", label: "Align right", icon: AlignRight },
] as const;

const menuButton = (open: boolean) => cn("flex h-7 items-center gap-0.5 rounded px-1 text-ink hover:bg-canvas [&_svg]:size-4", open && "bg-canvas");

/** One button that shows the current alignment and opens the three choices. */
function AlignMenu({ editor, current }: { editor: Editor; current: "left" | "center" | "right" }) {
  const Icon = ALIGNMENTS.find((item) => item.value === current)?.icon ?? AlignLeft;
  return (
    <Menu
      trigger={({ open, toggle }) => (
        <button type="button" aria-label="Alignment" title="Alignment" aria-expanded={open} onMouseDown={(event) => event.preventDefault()} onClick={toggle} className={menuButton(open)}>
          <Icon /><ChevronDown aria-hidden className="!size-3 text-muted" />
        </button>
      )}
    >
      {(close) => ALIGNMENTS.map(({ value, label, icon: ItemIcon }) => (
        <MenuItem key={value} active={current === value} onSelect={() => { editor.chain().focus().setTextAlign(value).run(); close(); }}>
          <ItemIcon /> {label}
        </MenuItem>
      ))}
    </Menu>
  );
}

const Divider = () => <span aria-hidden className="mx-px h-5 w-px bg-line" />;

function ColorTool({ label, onPick, children }: { label: string; onPick: (color: string) => void; children: ReactNode }) {
  return (
    <label title={label} className="relative grid size-8 cursor-pointer place-items-center rounded text-ink hover:bg-canvas [&_svg]:size-4">
      {children}
      <input
        type="color"
        aria-label={label}
        className="absolute inset-0 cursor-pointer opacity-0"
        onChange={(event) => onPick(event.target.value)}
      />
    </label>
  );
}

function Toolbar({ editor, compact, onNotice }: { editor: Editor; compact?: boolean; onNotice: (message: string) => void }) {
  const imageInput = useRef<HTMLInputElement>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");

  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      underline: e.isActive("underline"),
      bullet: e.isActive("bulletList"),
      ordered: e.isActive("orderedList"),
      left: e.isActive({ textAlign: "left" }),
      center: e.isActive({ textAlign: "center" }),
      right: e.isActive({ textAlign: "right" }),
      font: matchFont(e.getAttributes("textStyle").fontFamily),
      link: e.isActive("link"),
      table: e.isActive("table"),
      block: e.isActive("heading", { level: 1 }) ? "h1"
        : e.isActive("heading", { level: 2 }) ? "h2"
        : e.isActive("heading", { level: 3 }) ? "h3" : "p",
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();

  const setBlock = (value: string) => {
    if (value === "p") chain().setParagraph().run();
    else chain().setHeading({ level: Number(value[1]) as 1 | 2 | 3 }).run();
  };

  const applyLink = () => {
    const url = linkUrl.trim();
    if (!url) chain().extendMarkRange("link").unsetLink().run();
    else chain().extendMarkRange("link").setLink({ href: /^(https?:|mailto:|\{\{)/.test(url) ? url : `https://${url}` }).run();
    setLinkOpen(false);
  };

  return (
    <div className={cn("z-20 border-y border-line bg-surface", !compact && "lg:sticky lg:top-[92px]")}>
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-px px-2 py-1">
        {!compact && <Select
          label="Text style"
          value={state.block}
          onChange={setBlock}
          className="mr-0.5 h-7 w-[74px] border-transparent px-1 hover:bg-canvas"
          options={[
            { value: "p", label: "Paragraph" },
            { value: "h1", label: "Title" },
            { value: "h2", label: "Heading" },
            { value: "h3", label: "Subheading" },
          ]}
        />}
        {!compact && <Select
          label="Font"
          value={state.font}
          placeholder="Font"
          onChange={(value) => (value === DEFAULT_FONT ? chain().unsetFontFamily().run() : chain().setFontFamily(value).run())}
          className="mr-0.5 h-7 w-[70px] border-transparent px-1 hover:bg-canvas"
          options={[
            { value: DEFAULT_FONT, label: "Default" },
            ...EMAIL_FONTS.map((font) => ({ value: font.stack, label: <span style={{ fontFamily: font.stack }}>{font.label}</span> })),
          ]}
        />}
        <ToolButton label="Bold" active={state.bold} onClick={() => chain().toggleBold().run()}><Bold /></ToolButton>
        <ToolButton label="Italic" active={state.italic} onClick={() => chain().toggleItalic().run()}><Italic /></ToolButton>
        <ToolButton label="Underline" active={state.underline} onClick={() => chain().toggleUnderline().run()}><Underline /></ToolButton>
        <ColorTool label="Text color" onPick={(color) => chain().setColor(color).run()}><Palette /></ColorTool>
        <ColorTool label="Highlight color" onPick={(color) => chain().setBackgroundColor(color).run()}><Highlighter /></ColorTool>
        {compact && <ToolButton label="Clear formatting" onClick={() => clearFormatting(editor)}><Eraser /></ToolButton>}
        <Divider />
        <AlignMenu editor={editor} current={state.center ? "center" : state.right ? "right" : "left"} />
        {!compact && <>
        <ToolButton label="Decrease indent" onClick={() => moveBlocks(editor, -1)}><IndentDecrease /></ToolButton>
        <ToolButton label="Increase indent" onClick={() => moveBlocks(editor, 1)}><IndentIncrease /></ToolButton>
        <Menu
          trigger={({ open, toggle }) => (
            <button type="button" aria-label="Lists" title="Lists" aria-expanded={open} onMouseDown={(event) => event.preventDefault()} onClick={toggle} className={cn(menuButton(open), (state.bullet || state.ordered) && "bg-brand-soft")}>
              {state.ordered ? <ListOrdered /> : <List />}<ChevronDown aria-hidden className="!size-3 text-muted" />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuItem active={state.bullet} onSelect={() => { chain().toggleBulletList().run(); close(); }}><List /> Bulleted list</MenuItem>
              <MenuItem active={state.ordered} onSelect={() => { chain().toggleOrderedList().run(); close(); }}><ListOrdered /> Numbered list</MenuItem>
            </>
          )}
        </Menu>
        <Divider />
        </>}
        <ToolButton
          label="Link"
          active={state.link}
          onClick={() => {
            setLinkUrl(editor.getAttributes("link").href ?? "");
            setLinkOpen(true);
          }}
        >
          <Link2 />
        </ToolButton>
        {!compact && (
          <Menu
            trigger={({ open, toggle }) => (
              <button type="button" aria-label="Table" title="Table" aria-expanded={open} onMouseDown={(event) => event.preventDefault()} onClick={toggle} className={menuButton(open)}>
                <Table2 /><ChevronDown aria-hidden className="!size-3 text-muted" />
              </button>
            )}
          >
            {(close) => {
              const run = (action: () => void) => () => { action(); close(); };
              return (
                !state.table ? (
                  <MenuItem onSelect={run(() => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: false }).run())}><Table2 /> Add table</MenuItem>
                ) : <>
                  <MenuItem onSelect={run(() => unwrapTable(editor))}><TableCellsSplit /> Remove table, keep text</MenuItem>
                  <div className="my-1 border-t border-line" />
                  <MenuItem onSelect={run(() => chain().addRowAfter().run())}><Rows3 /> Add row below</MenuItem>
                  <MenuItem onSelect={run(() => chain().addColumnAfter().run())}><Columns3 /> Add column right</MenuItem>
                  <div className="my-1 border-t border-line" />
                  <MenuItem onSelect={run(() => chain().deleteRow().run())}><Rows3 /> Delete this row</MenuItem>
                  <MenuItem onSelect={run(() => chain().deleteColumn().run())}><Columns3 /> Delete this column</MenuItem>
                  <MenuItem onSelect={run(() => chain().deleteTable().run())}><Trash2 /> Delete table and its text</MenuItem>
                </>
              );
            }}
          </Menu>
        )}
        {!compact && <SymbolPicker onInsert={(symbol) => chain().insertContent(symbol).run()} buttonClassName={(open) => cn("grid size-7 place-items-center rounded text-ink hover:bg-canvas [&_svg]:size-4", open && "bg-canvas")} />}
        <Divider />
        <ToolButton label="Undo" disabled={!state.canUndo} onClick={() => chain().undo().run()}><Undo2 /></ToolButton>
        <ToolButton label="Redo" disabled={!state.canRedo} onClick={() => chain().redo().run()}><Redo2 /></ToolButton>
        {!compact && <ToolButton label="Clear formatting" onClick={() => clearFormatting(editor)}><Eraser /></ToolButton>}
      </div>
      {!compact && <div className="flex flex-wrap items-center gap-1.5 border-t border-line px-3 py-1">
        <span className="text-[13px] text-muted" title="Inserts a tag at your cursor, like {{FirstName}}. It fills in with each person's details when sent.">Personalize</span>
        {MERGE_TAGS.map(({ tag, label }) => (
          <button
            key={tag}
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => chain().insertContent(`{{${tag}}}`).scrollIntoView().run()}
            className="rounded bg-canvas px-1.5 py-0.5 text-[13px] font-medium hover:bg-line"
          >
            {label}
          </button>
        ))}
        <CountdownButton onInsert={(tag) => chain().insertContent(tag).scrollIntoView().run()} />
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => imageInput.current?.click()}
          className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-[13px] font-medium hover:bg-canvas [&_svg]:size-3.5"
        >
          <ImagePlus /> Upload &amp; Insert Image
        </button>
      </div>}
      <input
        ref={imageInput}
        type="file"
        accept="image/png,image/jpeg,image/gif"
        hidden
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) await insertImage(editor, file).catch((cause: Error) => onNotice(cause.message));
        }}
      />
      <Dialog open={linkOpen} onOpenChange={setLinkOpen}>
        <DialogContent className="max-w-sm gap-3 p-5">
          <DialogTitle>Add a link</DialogTitle>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              applyLink();
            }}
          >
            <Input aria-label="Link address" autoFocus placeholder="https://" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} />
            <div className="flex justify-end"><Button variant="primary" type="submit">{linkUrl ? "Apply link" : "Remove link"}</Button></div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function EmailEditor({ initialHtml, onChange, onReady, onNotice, compact, showToolbar = true, placeholder, label = "Email body", editable = true }: {
  initialHtml: string;
  onChange: (html: string) => void;
  onReady?: (editor: Editor) => void;
  onNotice: (message: string) => void;
  /** The small version: text formatting and links only. */
  compact?: boolean;
  showToolbar?: boolean;
  placeholder?: string;
  label?: string;
  editable?: boolean;
}) {
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;

  const editor = useEditor({
    extensions: buildEditorExtensions(placeholder ?? "Write your email, or paste it straight from Word."),
    content: fixFontFamilies(initialHtml),
    immediatelyRender: false,
    editorProps: {
      attributes: { class: compact ? "email-canvas note-canvas" : "email-canvas", "aria-label": label },
      handlePaste(view, event) {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const html = clipboard.getData("text/html");
        if (html && looksLikeWordHtml(html)) {
          event.preventDefault();
          const cleaned = cleanWordHtml(html, clipboard.getData("text/rtf"), new DOMParser());
          const target = (view.dom as HTMLElement & { editor?: Editor }).editor;
          // Word images move to hosted addresses first, so drafts and templates stay small.
          void hostEmbeddedImages(cleaned.html).then((hosted) => {
            target?.commands.insertContent(fixFontFamilies(hosted), { parseOptions: { preserveWhitespace: false } });
          });
          if (cleaned.missingImages > 0) {
            noticeRef.current(
              `${cleaned.missingImages} image${cleaned.missingImages === 1 ? "" : "s"} could not be pasted. Word sent an unsupported format. Save as PNG and use Add image.`,
            );
          }
          return true;
        }
        const image = Array.from(clipboard.files).find((file) => file.type.startsWith("image/"));
        if (image && !html) {
          event.preventDefault();
          const current = (view.dom as HTMLElement & { editor?: Editor }).editor;
          if (current) void insertImage(current, image).catch((cause: Error) => noticeRef.current(cause.message));
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  });

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (editor) onReady?.(editor);
    // onReady only needs to fire once per editor instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  return (
    <div>
      {editor && showToolbar && editable && <Toolbar editor={editor} compact={compact} onNotice={onNotice} />}
      <EditorContent editor={editor} />
    </div>
  );
}
