import { useEffect, useState, type CSSProperties } from "react";
import { FileText } from "lucide-react";
import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { readNote } from "./storage";
import { decodeDocument } from "./model";
import { encodeAssetPath } from "./imageMarkdown";

function textOf(node: JSONContent): string {
  if (typeof node.text === "string") return node.text;
  if (node.type === "hardBreak") return " ";
  const separator =
    node.type === "paragraph" || node.type === "heading" ? "" : " ";
  return (node.content || []).map(textOf).filter(Boolean).join(separator);
}
export function previewOf(raw: string, format: string): string {
  if (format === "qingji")
    return Array.from(
      textOf(decodeDocument(raw).content).replace(/\s+/g, " ").trim(),
    )
      .slice(0, 40)
      .join("");
  return Array.from(
    raw
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-+*][ \t]+)/gm, "")
      .replace(/[*_`~]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
  )
    .slice(0, 40)
    .join("");
}
export function usePagePreview(
  root: string,
  folder: string,
  android: boolean,
  filename: string,
  customPreview: string,
): string {
  const [summary, setSummary] = useState(customPreview);
  useEffect(() => {
    if (customPreview || !filename) {
      setSummary(customPreview);
      return;
    }
    let active = true;
    let loading = false;
    let refreshQueued = false;
    const full = folder ? `${folder}/${filename}` : filename;
    const refresh = () => {
      if (!active) return;
      if (loading) {
        refreshQueued = true;
        return;
      }
      loading = true;
      void Promise.resolve()
        .then(() => readNote(android, root, full))
        .then((data) => {
          if (active && !refreshQueued)
            setSummary(
              previewOf(
                data.content,
                filename.endsWith(".qingji") ? "qingji" : "md",
              ),
            );
        })
        .catch(() => {
          if (active && !refreshQueued) setSummary("无法读取页面");
        })
        .finally(() => {
          loading = false;
          if (active && refreshQueued) {
            refreshQueued = false;
            refresh();
          }
        });
    };
    setSummary("");
    refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [root, folder, android, filename, customPreview]);
  return summary;
}
export function pageCards(
  root: string,
  folder: string,
  android: boolean,
  onOpen: (path: string) => void,
) {
  function GridView({ node }: NodeViewProps) {
    const cols = Math.max(1, Math.min(4, Number(node.attrs.columns) || 1));
    return (
      <NodeViewWrapper
        className="page-grid"
        data-columns={cols}
        style={{ "--columns": cols } as CSSProperties}
      >
        <NodeViewContent className="page-grid-items" />
      </NodeViewWrapper>
    );
  }
  function CardView({ node }: NodeViewProps) {
    const filename = String(node.attrs.filename || "");
    const summary = usePagePreview(
      root,
      folder,
      android,
      filename,
      String(node.attrs.preview || ""),
    );
    return (
      <NodeViewWrapper as="div" className="page-card" contentEditable={false}>
        <button onClick={() => onOpen(encodeAssetPath(filename))}>
          <span className="page-icon">
            <FileText size={17} />
          </span>
          <strong>{node.attrs.title || filename}</strong>
          {summary && <small>{summary}</small>}
        </button>
      </NodeViewWrapper>
    );
  }
  const PageCard = Node.create({
    name: "pageCard",
    group: "pageCard",
    atom: true,
    selectable: true,
    addAttributes() {
      return {
        title: { default: "" },
        filename: { default: "" },
        preview: { default: "" },
      };
    },
    parseHTML() {
      return [{ tag: "div[data-page-card]" }];
    },
    renderHTML({ HTMLAttributes }) {
      return [
        "div",
        mergeAttributes(HTMLAttributes, { "data-page-card": "" }),
        HTMLAttributes.title || "页面",
      ];
    },
    renderMarkdown(node) {
      const title = String(node.attrs?.title || "页面").replace(
        /[\[\]\\]/g,
        "\\$&",
      );
      const path = encodeAssetPath(String(node.attrs?.filename || ""));
      return `[${title}](${path})`;
    },
    addNodeView() {
      return ReactNodeViewRenderer(CardView);
    },
  });
  const PageGrid = Node.create({
    name: "pageGrid",
    group: "block",
    content: "pageCard+",
    defining: true,
    addAttributes() {
      return { columns: { default: 1 } };
    },
    parseHTML() {
      return [{ tag: "div[data-page-grid]" }];
    },
    renderHTML({ HTMLAttributes }) {
      return [
        "div",
        mergeAttributes(HTMLAttributes, { "data-page-grid": "" }),
        0,
      ];
    },
    renderMarkdown(node, helpers) {
      return helpers.renderChildren(node.content || [], "\n\n");
    },
    addNodeView() {
      return ReactNodeViewRenderer(GridView);
    },
  });
  return [PageGrid, PageCard];
}
