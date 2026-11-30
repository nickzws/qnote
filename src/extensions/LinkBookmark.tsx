import { useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { ExternalLink, Globe, Pencil, Check, Trash2 } from "lucide-react";

function extractHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function LinkBookmarkView({
  node,
  updateAttributes,
  editor,
  deleteNode,
}: NodeViewProps) {
  const editable = editor.isEditable;
  const url = String(node.attrs.url || "");
  const title = String(node.attrs.title || "");
  const description = String(node.attrs.description || "");
  const hostname = extractHostname(url);

  const [editing, setEditing] = useState(!url);
  const [draftUrl, setDraftUrl] = useState(url);
  const [draftTitle, setDraftTitle] = useState(title);
  const [draftDesc, setDraftDesc] = useState(description);

  const saveEdit = () => {
    const cleanUrl = draftUrl.trim();
    if (!cleanUrl) return;
    const normalizedUrl = /^https?:\/\//i.test(cleanUrl)
      ? cleanUrl
      : `https://${cleanUrl}`;
    updateAttributes({
      url: normalizedUrl,
      title: draftTitle.trim() || extractHostname(normalizedUrl),
      description: draftDesc.trim(),
    });
    setEditing(false);
  };

  if (editing && editable) {
    return (
      <NodeViewWrapper className="qj-bookmark-card is-editing" data-link-bookmark="">
        <div className="qj-bookmark-form" contentEditable={false}>
          <input
            type="url"
            className="qj-bookmark-input"
            placeholder="粘贴网址，如 https://example.com"
            value={draftUrl}
            autoFocus
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") saveEdit();
            }}
            onChange={(e) => setDraftUrl(e.target.value)}
          />
          <input
            type="text"
            className="qj-bookmark-input"
            placeholder="卡片标题（可选，默认显示域名）"
            value={draftTitle}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") saveEdit();
            }}
            onChange={(e) => setDraftTitle(e.target.value)}
          />
          <input
            type="text"
            className="qj-bookmark-input"
            placeholder="简短备注或摘要（可选）"
            value={draftDesc}
            onMouseDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") saveEdit();
            }}
            onChange={(e) => setDraftDesc(e.target.value)}
          />
          <div className="qj-bookmark-form-actions">
            <button
              type="button"
              className="qj-bookmark-save-btn"
              disabled={!draftUrl.trim()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={saveEdit}
            >
              <Check size={13} />
              <span>完成</span>
            </button>
            <button
              type="button"
              className="qj-bookmark-cancel-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => (url ? setEditing(false) : deleteNode())}
            >
              取消
            </button>
          </div>
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper className="qj-bookmark-card" data-link-bookmark="">
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="qj-bookmark-link"
        contentEditable={false}
      >
        <span className="qj-bookmark-icon" aria-hidden="true">
          <Globe size={16} />
        </span>
        <span className="qj-bookmark-copy">
          <strong className="qj-bookmark-title">{title || hostname || url}</strong>
          {description && (
            <span className="qj-bookmark-desc">{description}</span>
          )}
          <span className="qj-bookmark-url">
            <span>{hostname}</span>
            <ExternalLink size={11} />
          </span>
        </span>
      </a>
      {editable && (
        <div className="qj-bookmark-actions" contentEditable={false}>
          <button
            type="button"
            className="qj-bookmark-action-btn"
            title="编辑网址卡片"
            aria-label="编辑网址卡片"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setDraftUrl(url);
              setDraftTitle(title);
              setDraftDesc(description);
              setEditing(true);
            }}
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            className="qj-bookmark-action-btn is-danger"
            title="删除网址卡片"
            aria-label="删除网址卡片"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => deleteNode()}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
    </NodeViewWrapper>
  );
}

export const LinkBookmark = Node.create({
  name: "linkBookmark",
  group: "block",
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      url: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-url") || "",
        renderHTML: (attrs) => ({ "data-url": attrs.url || "" }),
      },
      title: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-title") || "",
        renderHTML: (attrs) => ({ "data-title": attrs.title || "" }),
      },
      description: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-description") || "",
        renderHTML: (attrs) => ({
          "data-description": attrs.description || "",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-link-bookmark]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-link-bookmark": "",
        class: "qj-bookmark-card",
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LinkBookmarkView);
  },

  renderMarkdown(node) {
    const url = String(node.attrs?.url || "").trim();
    const title = String(node.attrs?.title || "").trim() || extractHostname(url);
    if (!url) return "";
    return `[${title}](${url})`;
  },
});
