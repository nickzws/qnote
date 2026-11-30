import { useEffect, useState } from "react";
import Image from "@tiptap/extension-image";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { invoke } from "@tauri-apps/api/core";
import { renderImageMarkdown } from "./imageMarkdown";
import { isInlineDataImageSrc, isRemoteImageSrc } from "./markdownPaste";

export function noteImage(root: string, path: string, android: boolean) {
  function View({ node }: NodeViewProps) {
    const source = String(node.attrs.src || "");
    const directSrc =
      isRemoteImageSrc(source) || isInlineDataImageSrc(source) ? source : "";
    const [image, setImage] = useState(directSrc);
    const [error, setError] = useState("");
    useEffect(() => {
      if (directSrc) {
        setImage(directSrc);
        setError("");
        return;
      }
      let active = true;
      setImage("");
      setError("");
      const read = android
        ? invoke<{ data: string }>("plugin:notes-saf|read_asset", {
            root,
            path,
            asset: source,
          }).then((v) => v.data)
        : invoke<string>("read_asset", { root, path, asset: source });
      void read
        .then((value) => {
          if (active) setImage(value);
        })
        .catch(() => {
          if (active) setError("图片无法读取");
        });
      return () => {
        active = false;
      };
    }, [source, directSrc]);
    return (
      <NodeViewWrapper className="note-image">
        {image && !error ? (
          <img
            src={image}
            alt={node.attrs.alt || ""}
            onError={() => setError("图片无法读取")}
          />
        ) : (
          <span className="hint">{error || "图片加载中…"}</span>
        )}
      </NodeViewWrapper>
    );
  }
  return Image.extend({
    renderMarkdown: renderImageMarkdown,
    addNodeView() {
      return ReactNodeViewRenderer(View);
    },
  });
}
