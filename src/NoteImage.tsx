import { useEffect, useState } from "react";
import Image from "@tiptap/extension-image";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { invoke } from "@tauri-apps/api/core";
import { renderImageMarkdown } from "./imageMarkdown";

export function noteImage(root: string, path: string, android: boolean) {
  function View({ node }: NodeViewProps) {
    const source = String(node.attrs.src || "");
    const [image, setImage] = useState("");
    const [error, setError] = useState("");
    useEffect(() => {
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
    }, [source]);
    return (
      <NodeViewWrapper className="note-image">
        {image ? (
          <img src={image} alt={node.attrs.alt || ""} />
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
