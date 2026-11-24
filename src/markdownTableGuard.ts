import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { ReplaceAroundStep, ReplaceStep } from "@tiptap/pm/transform";

/** Markdown table previews are read-only until rich table edits can round-trip safely. */
export function markdownTableGuard(onRejected: () => void) {
  return Extension.create({
    name: "markdownTableGuard",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          filterTransaction(transaction) {
            if (!transaction.docChanged || transaction.getMeta("preventUpdate"))
              return true;
            for (const step of transaction.steps) {
              if (
                !(step instanceof ReplaceStep) &&
                !(step instanceof ReplaceAroundStep)
              )
                continue;
              let hasTable = false;
              step.slice.content.descendants((node) => {
                if (node.type.name === "table") hasTable = true;
              });
              if (hasTable) {
                onRejected();
                return false;
              }
            }
            return true;
          },
        }),
      ];
    },
  });
}
