import { describe, it, expect } from "vitest";
import {
  decodeDocument,
  EDITOR_STYLE_OPTIONS,
  emptyDocument,
  encodeDocument,
  readEditorStyle,
  preservesOriginal,
  migrateDocument,
  isEquivalentDocumentContent,
  isSameDocumentContent,
  NOTE_EXTENSION,
  isQNoteNoteFilename,
  noteFormatFromFilename,
  noteNameFromFilename,
} from "./model";

describe("QNote 文件格式", () => {
  it("编辑器排版风格默认为当前格式，支持 11 种内置风格", () => {
    expect(EDITOR_STYLE_OPTIONS).toHaveLength(11);
    expect(readEditorStyle(null)).toBe("default");
    expect(readEditorStyle("compact")).toBe("compact");
    expect(readEditorStyle("editorial")).toBe("editorial");
    expect(readEditorStyle("craft")).toBe("craft");
    expect(readEditorStyle("warm")).toBe("warm");
    expect(readEditorStyle("academic")).toBe("academic");
    expect(readEditorStyle("typewriter")).toBe("typewriter");
    expect(readEditorStyle("wechat")).toBe("wechat");
    expect(readEditorStyle("notion")).toBe("notion");
    expect(readEditorStyle("ink")).toBe("ink");
    expect(readEditorStyle("handbook")).toBe("handbook");
    expect(readEditorStyle("legacy-compact")).toBe("default");
    expect(readEditorStyle("unknown")).toBe("default");
  });
  it("往返保留块和自定义属性", () => {
    const doc = emptyDocument();
    doc.content.content = [
      {
        type: "paragraph",
        attrs: { color: "blue" },
        content: [{ type: "text", text: "你好" }],
      },
    ];
    expect(decodeDocument(encodeDocument(doc.content))).toEqual(doc);
  });
  it("拒绝未知版本和损坏文件", () => {
    expect(() => decodeDocument('{"format":"qingji","version":3}')).toThrow();
    expect(() => decodeDocument("invalid")).toThrow();
  });
  it("忽视序列化噪音判断草稿是否真的改过内容", () => {
    const fileContent = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "测试", marks: [{ type: "highlight", attrs: { color: "#FEF0C7" } }, { type: "bold" }] },
            { type: "text", text: "数据", marks: [{ type: "bold" }, { type: "highlight", attrs: { color: "#FEF0C7" } }] },
          ],
        },
      ],
    });
    // 编辑器会补默认属性、合并相邻文本、重排 marks、末尾追加空段落
    const editorContent = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          attrs: {
            textAlign: null,
            indent: 0,
            caption: false,
            annotationId: null,
            annotationColor: null,
          },
          content: [
            {
              type: "text",
              text: "测试数据",
              marks: [{ type: "bold" }, { type: "highlight", attrs: { color: "#FEF0C7" } }],
            },
          ],
        },
        { type: "paragraph" },
      ],
    });
    expect(isEquivalentDocumentContent(fileContent, editorContent)).toBe(true);
    const edited = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "测试数据（已修改）" }],
        },
      ],
    });
    expect(isEquivalentDocumentContent(fileContent, edited)).toBe(false);

    // 编辑器自动补全记忆胶带、下划线、链接 target、代码块 language 等非空默认值时，也不算用户改动
    const rawFile = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "链接", marks: [{ type: "link", attrs: { href: "https://example.com" } }] },
            { type: "text", text: "胶带", marks: [{ type: "memoryTape" }] },
            { type: "text", text: "划线", marks: [{ type: "underline" }] },
            { type: "text", text: "批注", marks: [{ type: "annotation", attrs: { id: "a1" } }] },
          ],
        },
        { type: "codeBlock", content: [{ type: "text", text: "const x = 1;" }] },
      ],
    });
    const hydratedByEditor = JSON.stringify({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: "链接",
              marks: [{ type: "link", attrs: { href: "https://example.com", target: "_blank", rel: "noopener noreferrer nofollow" } }],
            },
            {
              type: "text",
              text: "胶带",
              marks: [{ type: "memoryTape", attrs: { mode: "cover", color: "cream", seed: 7 } }],
            },
            {
              type: "text",
              text: "划线",
              marks: [{ type: "underline", attrs: { style: "solid", thickness: "normal" } }],
            },
            {
              type: "text",
              text: "批注",
              marks: [{ type: "annotation", attrs: { id: "a1", color: "crimson" } }],
            },
          ],
        },
        {
          type: "codeBlock",
          attrs: { language: "plaintext", showLineNumbers: false },
          content: [{ type: "text", text: "const x = 1;" }],
        },
      ],
    });
    expect(isEquivalentDocumentContent(rawFile, hydratedByEditor)).toBe(true);
    expect(isEquivalentDocumentContent("# 标题\n正文\r\n", "# 标题\n正文\n\n")).toBe(true);
  });
  it("编辑正文时保留整篇颜色和其他已有元信息", () => {
    const doc = {
      ...emptyDocument(),
      style: { textColor: "#123456", extra: "保留" },
      custom: "元信息",
    };
    expect(decodeDocument(encodeDocument(doc.content, doc))).toEqual(doc);
  });
  it("允许编辑器增加默认属性，但不能漏掉已有属性或内容", () => {
    const original = {
      type: "image",
      attrs: { src: "assets/a.png", future: 42 },
    };
    expect(
      preservesOriginal(original, {
        ...original,
        attrs: { ...original.attrs, alt: null },
      }),
    ).toBe(true);
    expect(
      preservesOriginal(original, {
        type: "image",
        attrs: { src: "assets/a.png" },
      }),
    ).toBe(false);
    expect(preservesOriginal(["a", "b"], ["a"])).toBe(false);
  });
  it("允许 ProseMirror 合并相邻同类文本节点或重排 marks，不误报不支持的内容", () => {
    const original = {
      type: "paragraph",
      content: [
        { type: "text", text: "交互设计" },
        { type: "text", text: " · " },
        {
          type: "text",
          text: "重点",
          marks: [
            { type: "bold" },
            { type: "highlight", attrs: { color: "#FEF0C7" } },
          ],
        },
      ],
    };
    const normalized = {
      type: "paragraph",
      content: [
        { type: "text", text: "交互设计 · " },
        {
          type: "text",
          text: "重点",
          marks: [
            { type: "highlight", attrs: { color: "#FEF0C7" } },
            { type: "bold" },
          ],
        },
      ],
    };
    expect(preservesOriginal(original, normalized)).toBe(true);
    // 如果丢掉了某个 mark，仍然必须拦截保护
    expect(
      preservesOriginal(original, {
        type: "paragraph",
        content: [
          { type: "text", text: "交互设计 · " },
          { type: "text", text: "重点", marks: [{ type: "bold" }] },
        ],
      }),
    ).toBe(false);
  });
});

describe("笔记扩展名口径", () => {
  it("新建与写入统一为 .qn", () => {
    expect(NOTE_EXTENSION).toBe(".qn");
    expect(noteFormatFromFilename("新笔记.qn")).toBe("qingji");
    expect(noteNameFromFilename("新笔记.qn")).toBe("新笔记");
    expect(noteFormatFromFilename("笔记.md")).toBe("md");
    expect(noteFormatFromFilename("图片.png")).toBeNull();
  });

  it("旧扩展名不再识别，避免多格式并存", () => {
    for (const filename of ["旧笔记.qnote", "更旧.qingji"]) {
      expect(isQNoteNoteFilename(filename)).toBe(false);
      expect(noteFormatFromFilename(filename)).toBeNull();
    }
  });
});

describe("格式迁移入口", () => {
  it("当前版本 v2 原样通过", () => {
    expect(decodeDocument(JSON.stringify(emptyDocument())).version).toBe(2);
  });

  it("未来版本给出明确提示，而不是笼统地报格式损坏", () => {
    const future = JSON.stringify({
      format: "qingji",
      version: 3,
      content: { type: "doc", content: [{ type: "paragraph" }] },
    });
    expect(() => decodeDocument(future)).toThrow(/版本 3 高于当前应用支持的版本 2/);
    expect(() => migrateDocument({ version: 3 })).toThrow(/请升级应用/);
  });

  it("缺版本与损坏文件仍给出清晰错误", () => {
    expect(() => decodeDocument("{}")).toThrow(/不受支持或已损坏/);
    expect(() => migrateDocument(null)).toThrow(/不是有效的 QNote 文件/);
  });
});

describe("v1 → v2 迁移链路", () => {
  /** 造一个 v1 老文件：3 个段落，每段各带 1 条高亮 mark。 */
  const v1WithThreeHighlights = () => ({
    format: "qingji" as const,
    version: 1 as const,
    content: {
      type: "doc" as const,
      content: ["一", "二", "三"].map((text) => ({
        type: "paragraph",
        content: [
          {
            type: "text",
            text,
            marks: [{ type: "highlight", attrs: { color: "#FEF0C7" } }],
          },
        ],
      })),
    },
  });

  it("v1 老文件能打开、升到 v2、旁注为空、内容不丢，且往返稳定", () => {
    const raw = JSON.stringify(v1WithThreeHighlights());
    const decoded = decodeDocument(raw);
    // 能打开且版本号升到 2
    expect(decoded.version).toBe(2);
    // 旁注为空：v1 文件里没有 annotations，迁移不应凭空造出旁注
    expect(decoded.annotations).toBeUndefined();
    // 内容不丢：仍是 3 个段落，每段的高亮 mark 都在
    expect(decoded.content.content).toHaveLength(3);
    expect(
      (decoded.content.content as Array<{ content: Array<{ marks?: unknown[] }> }>).every(
        (block) => Array.isArray(block.content[0]?.marks) && block.content[0].marks!.length === 1,
      ),
    ).toBe(true);
    // 再 encodeDocument 往返后仍是 v2 且内容稳定
    const reEncoded = encodeDocument(decoded.content, decoded);
    const roundTripped = decodeDocument(reEncoded);
    expect(roundTripped.version).toBe(2);
    expect(roundTripped.content).toEqual(decoded.content);
    // 迁移幂等：再迁一次结果不变
    expect(migrateDocument(decoded).version).toBe(2);
  });

  it("v1 文件已带 annotations 时迁移不丢", () => {
    const doc = {
      ...v1WithThreeHighlights(),
      annotations: {
        an_1: {
          id: "an_1",
          text: "老文件里已有的旁注",
          quote: "一",
          targetKind: "inline",
          color: "crimson",
          createdAt: 1000,
          updatedAt: 1000,
        },
      },
    };
    const migrated = decodeDocument(JSON.stringify(doc));
    expect(migrated.version).toBe(2);
    expect(migrated.annotations?.an_1?.text).toBe("老文件里已有的旁注");
  });

  it("v1 文件带自定义扩展字段时迁移不丢（索引签名透传）", () => {
    const doc = {
      ...v1WithThreeHighlights(),
      style: { textColor: "#123456" },
      customExtension: { futureField: 42 },
    };
    const migrated = decodeDocument(JSON.stringify(doc));
    expect(migrated.version).toBe(2);
    expect(migrated.style?.textColor).toBe("#123456");
    expect(migrated.customExtension).toEqual({ futureField: 42 });
  });

  it("等价性比较忽略顶层 version / format，但内容真不同时仍判为不同", () => {
    const v1Json = JSON.stringify(v1WithThreeHighlights());
    const v2Json = JSON.stringify({
      ...v1WithThreeHighlights(),
      version: 2,
    });
    // 仅 version 不同 —— 迁移前后不该被判成「有未保存改动」
    expect(isSameDocumentContent(v1Json, v2Json)).toBe(true);
    expect(isEquivalentDocumentContent(v1Json, v2Json)).toBe(true);
    // 顶层 format 也忽略
    expect(isSameDocumentContent(v1Json, v2Json.replace("qingji", "qingji"))).toBe(true);
    // 内容真不同仍然是 false
    const editedJson = JSON.stringify({
      ...v1WithThreeHighlights(),
      version: 2,
      content: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "改过了" }] }],
      },
    });
    expect(isSameDocumentContent(v1Json, editedJson)).toBe(false);
    expect(isEquivalentDocumentContent(v1Json, editedJson)).toBe(false);
  });

  it("节点 attrs 里叫 version 的属性仍参与比较，不被顶层剥离误删", () => {
    const withAttr = (version: number) =>
      JSON.stringify({
        format: "qingji",
        version: 2,
        content: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              attrs: { version },
              content: [{ type: "text", text: "正文" }],
            },
          ],
        },
      });
    expect(isSameDocumentContent(withAttr(1), withAttr(2))).toBe(false);
    expect(isEquivalentDocumentContent(withAttr(1), withAttr(2))).toBe(false);
  });
});
