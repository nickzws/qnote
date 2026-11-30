import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { CreditCard, Link2, PanelRight } from "lucide-react";
import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { readNote } from "./storage";
import { decodeDocument, isQingjiNoteFilename } from "./model";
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
                isQingjiNoteFilename(filename) ? "qingji" : "md",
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
  options?: {
    onOpenInRight?: (path: string) => void;
    onConvertToLink?: (pos: number, title: string, filename: string) => void;
    /** 重命名子页面文件并同步引用；未提供时只更新显示标题。 */
    onRenamePage?: (filename: string, newTitle: string) => Promise<boolean>;
  },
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
  function CardView({ node, editor, getPos }: NodeViewProps) {
    const filename = String(node.attrs.filename || "");
    const title = String(node.attrs.title || filename);
    const summary = usePagePreview(
      root,
      folder,
      android,
      filename,
      String(node.attrs.preview || ""),
    );
    const encoded = encodeAssetPath(filename);
    const canConvert = Boolean(options?.onConvertToLink && editor?.isEditable);
    const canOpenRight = Boolean(options?.onOpenInRight && !android);
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(title);
    const [saving, setSaving] = useState(false);
    const cancelRef = useRef(false);

    useEffect(() => {
      if (!editing) setDraft(title);
    }, [title, editing]);

    const openPage = (event?: ReactMouseEvent) => {
      if (event?.altKey && options?.onOpenInRight && !android) {
        options.onOpenInRight(encoded);
        return;
      }
      onOpen(encoded);
    };

    const startEdit = (event: ReactMouseEvent) => {
      event.stopPropagation();
      if (!editor?.isEditable || saving) return;
      setDraft(title);
      setEditing(true);
    };

    const commitTitle = async () => {
      const next = draft.trim();
      setEditing(false);
      if (!next || next === title) {
        setDraft(title);
        return;
      }
      const pos = typeof getPos === "function" ? getPos() : undefined;
      if (typeof pos !== "number" || !editor) {
        setDraft(title);
        return;
      }
      setSaving(true);
      try {
        if (options?.onRenamePage) {
          const renamed = await options.onRenamePage(filename, next);
          if (!renamed) setDraft(title);
        } else {
          editor.view.dispatch(
            editor.state.tr.setNodeMarkup(pos, undefined, {
              ...node.attrs,
              title: next,
            }),
          );
        }
      } catch {
        setDraft(title);
      } finally {
        setSaving(false);
      }
    };

    return (
      <NodeViewWrapper as="div" className="page-card" contentEditable={false}>
        <div
          className={"page-card-row" + (saving ? " is-saving" : "")}
          onClick={(event) => openPage(event)}
        >
          <button
            type="button"
            className="page-card-open"
            aria-label={`打开子页面 ${title}`}
            title="打开子页面"
            onClick={(event) => {
              event.stopPropagation();
              openPage(event);
            }}
          >
            <CreditCard size={18} />
          </button>

          <div className="page-card-body">
            {editing ? (
              <input
                className="page-card-edit"
                value={draft}
                autoFocus
                aria-label="子页面标题"
                onClick={(event) => event.stopPropagation()}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={() => {
                  if (cancelRef.current) {
                    cancelRef.current = false;
                    return;
                  }
                  void commitTitle();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    cancelRef.current = true;
                    setDraft(title);
                    setEditing(false);
                    event.currentTarget.blur();
                  }
                }}
              />
            ) : (
              <button
                type="button"
                className="page-card-title"
                title="点击修改标题"
                onClick={startEdit}
              >
                {title}
              </button>
            )}
            {!editing && summary && (
              <button
                type="button"
                className="page-card-summary"
                title="打开子页面"
                onClick={(event) => {
                  event.stopPropagation();
                  openPage(event);
                }}
              >
                {summary}
              </button>
            )}
          </div>

          {(canOpenRight || canConvert) && (
            <div
              className="page-card-actions"
              onClick={(event) => event.stopPropagation()}
            >
              {canOpenRight && (
                <button
                  type="button"
                  className="page-card-action-btn"
                  title="在右边栏打开（⌥+点击）"
                  aria-label="在右边栏打开"
                  onClick={() => options?.onOpenInRight?.(encoded)}
                >
                  <PanelRight size={13} />
                </button>
              )}
              {canConvert && (
                <button
                  type="button"
                  className="page-card-action-btn"
                  title="切换为行内链接"
                  aria-label="切换为行内链接"
                  onClick={() => {
                    const pos =
                      typeof getPos === "function" ? getPos() : undefined;
                    if (typeof pos === "number") {
                      options?.onConvertToLink?.(pos, title, filename);
                    }
                  }}
                >
                  <Link2 size={13} />
                </button>
              )}
            </div>
          )}
        </div>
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
