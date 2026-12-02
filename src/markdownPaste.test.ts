// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor, type JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Code from "@tiptap/extension-code";
import { Color, TextStyle } from "@tiptap/extension-text-style";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import { Callout } from "./Callout";
import { QABlock, renderQuestionInlineMarkdown } from "./QABlock";
import { Highlight } from "./extensions/Highlight";
import { Underline } from "./extensions/Underline";
import { QingjiCodeBlock } from "./extensions/QingjiCodeBlock";
import { mathBlock, mathFormula } from "./extensions/MathFormula";
import { ToggleBlock } from "./extensions/ToggleBlock";
import { noteImage } from "./NoteImage";
import {
  buildWikiLinkResolver,
  collectRemoteImageUrls,
  handleSmartMarkdownPaste,
  isCodeEditorOrPlainHtml,
  looksLikeMarkdown,
  markNextPastePlainText,
  parseExternalMarkdownForEditor,
  preprocessExternalMarkdown,
  replaceImageSrcInEditor,
  shouldParseClipboardAsMarkdown,
  stripYamlFrontmatter,
} from "./markdownPaste";
import type { Note } from "./types";

const InlineCode = Code.extend({ excludes: "" });

function createQingjiTestEditor() {
  return new Editor({
    element: document.createElement("div"),
    extensions: [
      StarterKit.configure({
        underline: false,
        link: { openOnClick: false },
        codeBlock: false,
        code: false,
      }),
      TextStyle,
      Color,
      Highlight,
      Underline,
      InlineCode,
      QingjiCodeBlock,
      mathFormula(),
      mathBlock(),
      Markdown,
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Callout,
      QABlock,
      ToggleBlock,
      noteImage("/tmp", "test.qn", false),
    ],
    content: { type: "doc", content: [{ type: "paragraph" }] },
  });
}

function createSuijiTestEditor() {
  return new Editor({
    element: document.createElement("div"),
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3, 4] } }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Markdown,
    ],
    content: "",
    contentType: "markdown",
  });
}

function makeClipboardEvent(plain: string, html = ""): ClipboardEvent {
  let prevented = false;
  return {
    clipboardData: {
      items: [],
      getData: (type: string) => {
        if (type === "text/plain") return plain;
        if (type === "text/html") return html;
        return "";
      },
    },
    preventDefault() {
      prevented = true;
    },
    get defaultPrevented() {
      return prevented;
    },
  } as unknown as ClipboardEvent;
}

describe("外部 Markdown 智能粘贴", () => {
  it("准确区分纯文本 Markdown、VS Code 混合剪贴板、网页富文本与普通文字", () => {
    // Pure Markdown
    expect(shouldParseClipboardAsMarkdown("# 标题\n\n- 列表项", "")).toBe(true);
    // Plain prose without Markdown
    expect(shouldParseClipboardAsMarkdown("今天天气不错，价格 $100 到 $200。", "")).toBe(
      false,
    );
    expect(looksLikeMarkdown("file_name_with_underscores")).toBe(false);

    // VS Code syntax-highlighted HTML + Markdown plain text
    const vsCodeHtml =
      "<meta charset='utf-8'><div style=\"color:#d4d4d4;background-color:#1e1e1e;font-family:Menlo\"><span># 架构设计</span><br><span>**核心目标**</span></div>";
    expect(isCodeEditorOrPlainHtml(vsCodeHtml)).toBe(true);
    expect(shouldParseClipboardAsMarkdown("# 架构设计\n**核心目标**", vsCodeHtml)).toBe(
      true,
    );

    // Real web page rich HTML should NOT be hijacked by Markdown parser
    const webHtml = "<h1>网页标题</h1><p>这是一段<strong>加粗</strong>文字。</p>";
    expect(isCodeEditorOrPlainHtml(webHtml)).toBe(false);
    expect(shouldParseClipboardAsMarkdown("网页标题\n这是一段加粗文字。", webHtml)).toBe(
      false,
    );
  });

  it("剥离合法 YAML Frontmatter，但保留正文水平分隔线", () => {
    const withFm = "---\ntitle: 测试笔记\ntags:\n  - AI\ncreated: 2026-01-01\n---\n\n# 正文标题\n\n内容";
    expect(stripYamlFrontmatter(withFm)).toBe("# 正文标题\n\n内容");

    const normalHr = "第一段\n\n---\n\n第二段";
    expect(stripYamlFrontmatter(normalHr)).toBe(normalHr);
  });

  it("完整解析 AI 对话样本：标题、中文标点加粗、代码块任意语言、表格、行内与块级公式", () => {
    const editor = createQingjiTestEditor();
    const aiSample = [
      "## 核心结论",
      "",
      "**结论：**这套方案支持**“无缝粘贴”**，且价格 $100 到 $200 不会被误判。",
      "",
      "行内公式 \\(E = mc^2\\) 与 $a^2 + b^2 = c^2$。",
      "",
      "\\[",
      "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}",
      "\\]",
      "",
      "```yaml",
      "name: qingji",
      "version: 1",
      "```",
      "",
      "| 项目 | 状态 |",
      "| --- | --- |",
      "| 公式 | 完成 |",
    ].join("\n");

    const nodes = parseExternalMarkdownForEditor(editor, aiSample);
    expect(nodes).not.toBeNull();
    editor.commands.insertContent(nodes!);
    const json = editor.getJSON();
    const types = (json.content || []).map((n) => n.type);

    expect(types).toContain("heading");
    expect(types).toContain("mathBlock");
    expect(types).toContain("codeBlock");
    expect(types).toContain("table");

    // Verify arbitrary code language preserved
    const codeNode = (json.content || []).find((n) => n.type === "codeBlock");
    expect(codeNode?.attrs?.language).toBe("yaml");

    // Verify mathBlock content
    const mathBlockNode = (json.content || []).find((n) => n.type === "mathBlock");
    expect(mathBlockNode?.attrs?.latex).toContain("\\sum_{i=1}^{n}");

    // Verify inline math parsed while currency stays plain text
    const serialized = JSON.stringify(json);
    expect(serialized).toContain('"type":"mathFormula"');
    expect(serialized).toContain("$100 到 $200");
    // Verify CJK punctuation adjacent bold parsed as bold mark
    expect(serialized).toContain('"text":"结论："');
    expect(serialized).toContain('"type":"bold"');

    editor.destroy();
  });

  it("完整解析 Obsidian 样本：Callout 别名、高亮 ==text==、下划线 <u>、折叠块 <details>、双链与图片嵌入", () => {
    const editor = createQingjiTestEditor();
    const library: Note[] = [
      { path: "设计文档.qn", name: "设计文档", folder: "", format: "qingji" },
    ];
    const resolveWikiLink = buildWikiLinkResolver("", library);

    const obsidianSample = [
      "---",
      "aliases: [demo]",
      "---",
      "",
      "> [!info] 背景说明",
      "> 这是 ==重点高亮== 与 <u>下划线文本</u>。",
      "> - 子列表项 A",
      "",
      "<details>",
      "<summary>展开细节</summary>",
      "",
      "折叠块内部的段落内容。",
      "</details>",
      "",
      "参考 [[设计文档|架构设计]] 和 [[不存在的笔记]]，以及 ![[diagram.png]]。",
    ].join("\n");

    const nodes = parseExternalMarkdownForEditor(editor, obsidianSample, {
      resolveWikiLink,
    });
    expect(nodes).not.toBeNull();
    editor.commands.insertContent(nodes!);
    const json = editor.getJSON();
    const types = (json.content || []).map((n) => n.type);

    expect(types).toContain("callout");
    expect(types).toContain("toggleBlock");

    const callout = (json.content || []).find((n) => n.type === "callout");
    expect(callout?.attrs?.kind).toBe("note");
    // Callout now supports nested bulletList inside block+
    expect((callout?.content || []).some((n) => n.type === "bulletList")).toBe(
      true,
    );

    const toggle = (json.content || []).find((n) => n.type === "toggleBlock") as
      | { content?: { content?: { text?: string }[] }[] }
      | undefined;
    // 折叠块标题现在就是首段
    const toggleTitle = (toggle?.content?.[0]?.content || [])
      .map((n) => n.text || "")
      .join("");
    expect(toggleTitle).toBe("展开细节");

    const serialized = JSON.stringify(json);
    expect(serialized).toContain('"type":"highlight"');
    expect(serialized).toContain('"type":"underline"');
    // Existing wikilink -> internal link; missing wikilink -> clean plain text (no [[ ]])
    expect(serialized).toContain("设计文档.qn");
    expect(serialized).toContain("架构设计");
    expect(serialized).toContain("不存在的笔记");
    expect(serialized).not.toContain("[[不存在的笔记]]");
    // Image embed converted to image node
    expect(serialized).toContain('"src":"diagram.png"');

    editor.destroy();
  });

  it("代码块内与 Cmd+Shift+V 纯文本粘贴时不触发 Markdown 转换", () => {
    const editor = createQingjiTestEditor();
    editor.commands.setContent({
      type: "doc",
      content: [{ type: "codeBlock", attrs: { language: "markdown" } }],
    });
    editor.commands.focus("start");

    const ev1 = makeClipboardEvent("# 不应该变成标题");
    expect(handleSmartMarkdownPaste(editor, ev1)).toBe(false);

    // Move back to paragraph, test Mod+Shift+V escape hatch
    editor.commands.setContent({ type: "doc", content: [{ type: "paragraph" }] });
    editor.commands.focus("start");
    markNextPastePlainText();
    const ev2 = makeClipboardEvent("# 强制纯文本");
    expect(handleSmartMarkdownPaste(editor, ev2)).toBe(false);

    editor.destroy();
  });

  it("随记编辑器粘贴复杂 Markdown 时自动优雅降级不报错", () => {
    const suiji = createSuijiTestEditor();
    const md = [
      "> [!warning]",
      "> 注意事项",
      "",
      "<details>",
      "<summary>更多</summary>",
      "细节文本",
      "</details>",
      "",
      "| 列1 | 列2 |",
      "| --- | --- |",
      "| A | B |",
    ].join("\n");

    const ev = makeClipboardEvent(md);
    expect(handleSmartMarkdownPaste(suiji, ev)).toBe(true);
    const text = suiji.getText();
    expect(text).toContain("注意事项");
    expect(text).toContain("细节文本");
    expect(text).toContain("A | B");
    suiji.destroy();
  });

  it("收集外链图片 URL 并在本地化完成后静默替换 src", () => {
    const editor = createQingjiTestEditor();
    const nodes: JSONContent[] = [
      {
        type: "image",
        attrs: { src: "https://example.com/pic.png", alt: "示例" },
      },
      {
        type: "image",
        attrs: { src: "assets/local.png", alt: "本地" },
      },
    ];
    expect(collectRemoteImageUrls(nodes)).toEqual([
      "https://example.com/pic.png",
    ]);

    editor.commands.setContent({ type: "doc", content: nodes });
    expect(
      replaceImageSrcInEditor(
        editor,
        "https://example.com/pic.png",
        "assets/pic.png",
      ),
    ).toBe(true);
    expect(JSON.stringify(editor.getJSON())).toContain("assets/pic.png");
    expect(JSON.stringify(editor.getJSON())).not.toContain(
      "https://example.com/pic.png",
    );
    editor.destroy();
  });

  it("预处理不破坏代码块内部的双链或公式语法", () => {
    const raw = "```\n[[保留原样]] 和 \\(x+1\\)\n```";
    expect(preprocessExternalMarkdown(raw)).toBe(raw);
  });

  it("在问答块（QABlock）的空回答区粘贴标准 Markdown 时完整保留首行标题与所有块级格式", () => {
    const editor = createQingjiTestEditor();
    editor.commands.setContent({
      type: "doc",
      content: [
        {
          type: "qaBlock",
          attrs: { question: "什么是 **GMP**？", collapsed: false },
          content: [{ type: "paragraph" }],
        },
      ],
    });
    // Put cursor inside the empty paragraph of qaBlock
    editor.commands.focus(2);

    const md = [
      "# 核心概念",
      "",
      "## 调度模型",
      "",
      "- **G**：协程",
      "- **M**：线程",
      "",
      "```go",
      "go func() {}()",
      "```",
    ].join("\n");

    const ev = makeClipboardEvent(md);
    expect(handleSmartMarkdownPaste(editor, ev)).toBe(true);

    const json = editor.getJSON() as JSONContent;
    const qa = json.content?.[0];
    expect(qa?.type).toBe("qaBlock");
    const childTypes = (qa?.content || []).map((n) => n.type);
    expect(childTypes).toContain("heading");
    expect(childTypes).toContain("bulletList");
    expect(childTypes).toContain("codeBlock");
    const headings = (qa?.content || []).filter((n) => n.type === "heading");
    expect(headings.map((h) => h.attrs?.level)).toEqual([1, 2]);

    // Question inline Markdown renders bold, inline code, and KaTeX formula
    const qHtml = renderQuestionInlineMarkdown("什么是 **GMP** 和 `chan` 以及 $O(1)$？");
    expect(qHtml).toContain("<strong>GMP</strong>");
    expect(qHtml).toContain("<code>chan</code>");
    expect(qHtml).toContain("math-formula-inline");

    editor.destroy();
  });
});
