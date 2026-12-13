import { Extension } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyleKit } from "@tiptap/extension-text-style";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { findUnknownMergeTags } from "@/lib/email/merge";

/**
 * Tiptap's schema would otherwise drop the block-level styling Word sends:
 * paragraph spacing, cell shading, table borders, and widths. Only cleaned
 * styles reach this point, because Word HTML goes through cleanWordHtml first.
 */
const PreservedStyle = Extension.create({
  name: "preservedStyle",
  addGlobalAttributes() {
    return [
      {
        types: ["paragraph", "heading", "table", "tableRow", "tableCell", "tableHeader", "image", "bulletList", "orderedList", "listItem"],
        attributes: {
          blockStyle: {
            default: null,
            parseHTML: (element) => {
              // TextAlign owns text-align, and keeping it twice would conflict.
              const style = (element.getAttribute("style") ?? "")
                .split(";")
                .filter((rule) => rule.trim() && !/^\s*text-align\s*:/i.test(rule) && !/^\s*min-width\s*:/i.test(rule))
                .join(";")
                .trim();
              return style || null;
            },
            renderHTML: (attributes) => (attributes.blockStyle ? { style: attributes.blockStyle } : {}),
          },
        },
      },
    ];
  },
});

function mergeTagDecorations(doc: ProseMirrorNode) {
  const decorations: Decoration[] = [];
  doc.descendants((node, position) => {
    if (!node.isTextblock) return true;
    // Whole-block text, so a tag that spans two formats is still found.
    // The placeholder keeps offsets right when an inline image sits in the block.
    const text = node.textBetween(0, node.content.size, undefined, "\ufffc");
    for (const match of text.matchAll(/\{\{[^{}]*\}\}/g)) {
      const start = position + 1 + match.index;
      const unknown = findUnknownMergeTags(match[0]).length > 0;
      decorations.push(
        Decoration.inline(start, start + match[0].length, { class: unknown ? "merge-tag-unknown" : "merge-tag" }),
      );
    }
    return false;
  });
  return DecorationSet.create(doc, decorations);
}

/** Tags stay plain text, which survives copy, paste, and HTML round-trips. This only paints them. */
const MergeTagHighlight = Extension.create({
  name: "mergeTagHighlight",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("mergeTagHighlight"),
        state: {
          init: (_config, { doc }) => mergeTagDecorations(doc),
          apply: (transaction, old) => (transaction.docChanged ? mergeTagDecorations(transaction.doc) : old),
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
      }),
    ];
  },
});

export const buildEditorExtensions = (placeholder: string) => [
  StarterKit.configure({
    heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: true },
  }),
  TextStyleKit,
  TextAlign.configure({ types: ["heading", "paragraph"] }),
  Image.configure({ inline: true, allowBase64: true }),
  TableKit.configure({ table: { resizable: false } }),
  Placeholder.configure({ placeholder }),
  PreservedStyle,
  MergeTagHighlight,
];
