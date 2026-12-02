// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();
const isTauriMock = vi.fn(() => false);
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  isTauri: () => isTauriMock(),
}));

const listNotesMock = vi.fn(async (..._args: unknown[]) => []);
const readNoteMock = vi.fn();
const writeAndroidNoteMock = vi.fn();
const createAndroidDirectoryMock = vi.fn();
vi.mock("./storage", () => ({
  listNotes: (...args: unknown[]) => listNotesMock(...args),
  readNote: (...args: unknown[]) => readNoteMock(...args),
  writeAndroidNote: (...args: unknown[]) => writeAndroidNoteMock(...args),
  createAndroidDirectory: (...args: unknown[]) =>
    createAndroidDirectoryMock(...args),
  invalidateNoteCache: vi.fn(),
  invalidateLibraryCache: vi.fn(),
}));

import {
  composeSuijiContentWithTags,
  computeSuijiTagSummary,
  ensureSuijiRootFolder,
  extractSuijiTags,
  getSuijiTagLevel,
  loadAllSuijiDays,
  loadSuijiTagCollection,
  loadSuijiTagLevels,
  mergeSuijiTagStats,
  normalizeFullWidthMarkdownLine,
  normalizeSuijiTag,
  parseSuijiMarkdown,
  saveSuijiDay,
  saveSuijiTagCollection,
  saveSuijiTagLevels,
  serializeSuijiDay,
  type SuijiDayGroup,
} from "./suiji";
import { paginateShareFlow, suijiPlainText } from "./suijiShareImage";

describe("Suiji tag collection and aggregation summary", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
      },
    });
  });

  it("normalizes and persists custom tag collection per root", () => {
    expect(normalizeSuijiTag("##妈妈今天打我了！")).toBe("妈妈今天打我了");
    saveSuijiTagCollection("/vault", [
      "#妈妈今天打我了",
      "日常",
      "妈妈今天打我了",
      "   ",
    ]);
    expect(loadSuijiTagCollection("/vault")).toEqual([
      "妈妈今天打我了",
      "日常",
    ]);
    expect(loadSuijiTagCollection("/other")).toEqual([]);
  });

  it("merges saved 0-count tags with entry counts sorted descending", () => {
    const days: SuijiDayGroup[] = [
      {
        date: "2026-11-24",
        fileName: "2026-11-24.md",
        filePath: "随记/2026/2026-11/2026-11-24.md",
        entries: [
          {
            id: "1",
            date: "2026-11-24",
            time: "15:40",
            content: "午睡起晚了\n#妈妈今天打我了 #日常",
            tags: ["妈妈今天打我了", "日常"],
            hasTodo: false,
            hasImage: false,
            filePath: "随记/2026/2026-11/2026-11-24.md",
          },
          {
            id: "2",
            date: "2026-11-24",
            time: "16:00",
            content: "买橘子被念叨\n#妈妈今天打我了",
            tags: ["妈妈今天打我了"],
            hasTodo: false,
            hasImage: false,
            filePath: "随记/2026/2026-11/2026-11-24.md",
          },
        ],
      },
    ];

    const stats = mergeSuijiTagStats(days, ["待整理", "妈妈今天打我了"]);
    expect(stats).toEqual([
      { tag: "妈妈今天打我了", count: 2 },
      { tag: "日常", count: 1 },
      { tag: "待整理", count: 0 },
    ]);
  });

  it("computes tag aggregation summary with count, span, and latest time", () => {
    const days: SuijiDayGroup[] = [
      {
        date: "2026-11-24",
        fileName: "2026-11-24.md",
        filePath: "随记/2026/2026-11/2026-11-24.md",
        entries: [
          {
            id: "1",
            date: "2026-11-24",
            time: "15:40",
            content: "今天又挨了一巴掌",
            tags: ["妈妈今天打我了"],
            hasTodo: false,
            hasImage: false,
            filePath: "随记/2026/2026-11/2026-11-24.md",
          },
        ],
      },
      {
        date: "2026-09-10",
        fileName: "2026-09-10.md",
        filePath: "随记/2026/2026-09/2026-09-10.md",
        entries: [
          {
            id: "2",
            date: "2026-09-10",
            time: "19:05",
            content: "没穿秋裤",
            tags: ["妈妈今天打我了"],
            hasTodo: false,
            hasImage: false,
            filePath: "随记/2026/2026-09/2026-09-10.md",
          },
        ],
      },
    ];

    const now = new Date(2026, 10, 24, 16, 0, 0); // 2026-11-24
    const summary = computeSuijiTagSummary(days, "妈妈今天打我了", now);
    expect(summary.count).toBe(2);
    expect(summary.spanLabel).toBe("跨越 2026年9月 – 11月");
    expect(summary.latestLabel).toBe("最近一次 今天 15:40");

    const empty = computeSuijiTagSummary(days, "不存在的标签", now);
    expect(empty.count).toBe(0);
    expect(empty.spanLabel).toBe("尚未记录");
  });

  it("composes quick-recorded content with preselected tag cleanly", () => {
    expect(
      composeSuijiContentWithTags("刚把碗放水池里没马上洗", ["妈妈今天打我了"]),
    ).toBe("刚把碗放水池里没马上洗\n#妈妈今天打我了");
  });

  it("persists tag color levels (frequent/normal/rare) per root", () => {
    expect(getSuijiTagLevel(loadSuijiTagLevels("/vault"), "工作")).toBe("normal");
    saveSuijiTagLevels("/vault", { 工作: "frequent", 归档: "rare" });
    const loaded = loadSuijiTagLevels("/vault");
    expect(getSuijiTagLevel(loaded, "工作")).toBe("frequent");
    expect(getSuijiTagLevel(loaded, "归档")).toBe("rare");
    expect(getSuijiTagLevel(loaded, "其他")).toBe("normal");
    expect(loadSuijiTagLevels("/other")).toEqual({});
  });

  it("normalizes full-width full-width Markdown prefixes", () => {
    expect(normalizeFullWidthMarkdownLine("》 这是一段引用")).toBe("> 这是一段引用");
    expect(normalizeFullWidthMarkdownLine("》紧贴引用")).toBe("> 紧贴引用");
    expect(normalizeFullWidthMarkdownLine("＃＃ 二级标题")).toBe("## 二级标题");
    expect(normalizeFullWidthMarkdownLine("【】 完成随记优化")).toBe("- [ ] 完成随记优化");
  });

  it("ignores headings and fenced code blocks when extracting tags", () => {
    const md = [
      "# 这是标题",
      "## 二级标题",
      "```python",
      "#not_a_tag",
      "```",
      "正文内容 #灵感",
    ].join("\n");
    expect(extractSuijiTags(md)).toEqual(["灵感"]);
  });

  it("parses and serializes flat 碎碎念 replies cleanly without nesting", () => {
    const raw = [
      "# 2026-11-27",
      "",
      "## 15:47",
      "我不明白人和人应该怎么相处",
      "#思考",
      "",
      "### ↳ 2026-11-27 16:10",
      "今天觉得边界感比讨好更重要。",
      "",
      "### ↳ 2026-12-02 22:30",
      "过了一周回头看，真诚表达需求反而轻松很多。",
      "",
    ].join("\n");

    const parsed = parseSuijiMarkdown("2026-11-27", "随记/2026/2026-11/2026-11-27.md", raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].content).toBe("我不明白人和人应该怎么相处\n#思考");
    expect(parsed[0].replies).toHaveLength(2);
    expect(parsed[0].replies?.[0]).toMatchObject({
      timestamp: "2026-11-27 16:10",
      content: "今天觉得边界感比讨好更重要。",
    });
    expect(parsed[0].replies?.[1]).toMatchObject({
      timestamp: "2026-12-02 22:30",
      content: "过了一周回头看，真诚表达需求反而轻松很多。",
    });

    const roundtrip = serializeSuijiDay("2026-11-27", parsed);
    expect(roundtrip).toContain("### ↳ 2026-11-27 16:10\n今天觉得边界感比讨好更重要。");
    expect(roundtrip).toContain("### ↳ 2026-12-02 22:30\n过了一周回头看，真诚表达需求反而轻松很多。");
  });

  it("round-trips Markdown formatting inside 碎碎念 replies", () => {
    const replyMarkdown = [
      "## 小标题",
      "",
      "**加粗** 和 `inline code`，还有 ~~删除线~~",
      "",
      "- 第一项",
      "- 第二项",
      "",
      "```js",
      "const a = 1;",
      "```",
    ].join("\n");
    const raw = [
      "# 2026-12-01",
      "",
      "## 09:10",
      "主闪念内容",
      "",
      "### ↳ 2026-12-01 09:20",
      replyMarkdown,
      "",
      "### ↳ 2026-12-01 10:05",
      "> 引用里也有 **格式**",
      "",
    ].join("\n");

    const parsed = parseSuijiMarkdown(
      "2026-12-01",
      "闪念/2026/2026-12/2026-12-01.md",
      raw,
    );
    expect(parsed[0].replies).toHaveLength(2);
    expect(parsed[0].replies?.[0].content).toBe(replyMarkdown);
    expect(parsed[0].replies?.[1].content).toBe("> 引用里也有 **格式**");

    const again = parseSuijiMarkdown(
      "2026-12-01",
      "闪念/2026/2026-12/2026-12-01.md",
      serializeSuijiDay("2026-12-01", parsed),
    );
    expect(again[0].replies?.map((r) => r.content)).toEqual(
      parsed[0].replies?.map((r) => r.content),
    );
  });

  it("分享图把碎碎念 Markdown 还原为纯文本，同时保留 #话题 原文", () => {
    expect(
      suijiPlainText("## 小标题\n**加粗** 和 `code`\n#灵感", {
        stripTags: false,
      }),
    ).toBe("小标题\n加粗 和 code\n#灵感");
  });

  it("长图分页按高度装页，且不丢任何一行", () => {
    // 空内容不分页
    expect(paginateShareFlow([], 1000, 0)).toEqual([]);

    // 一页装得下就只分一页
    expect(
      paginateShareFlow(
        [{ height: 50 }, { height: 50 }, { height: 50 }],
        1000,
        300,
      ),
    ).toEqual([3]);

    // 200 行 × 50px：每页都要扣 300px 固定高度，每页装 14 行
    const counts = paginateShareFlow(
      Array.from({ length: 200 }, () => ({ height: 50 })),
      1000,
      300,
    );
    expect(counts.slice(0, -1).every((n) => n === 14)).toBe(true);
    expect(counts[counts.length - 1]).toBe(4);
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(200);

    // 首页额外扣掉引文高度
    expect(
      paginateShareFlow(
        Array.from({ length: 20 }, () => ({ height: 50 })),
        1000,
        300,
        150,
      ),
    ).toEqual([11, 9]);

    // 区块首项只在当页计一次额外高度，换页后重新计入
    const withSection = [
      { height: 50 },
      { height: 150, sectionExtra: 100 },
    ];
    expect(paginateShareFlow(withSection, 300, 0)).toEqual([2]);
    expect(paginateShareFlow(withSection, 290, 0)).toEqual([1, 1]);

    // 单个单元超过整页预算时也独占一页，保证内容不被丢弃
    expect(
      paginateShareFlow(
        [{ height: 3000 }, { height: 50 }, { height: 50 }],
        1000,
        0,
      ),
    ).toEqual([1, 2]);
  });

  it("碎碎念置顶标记可以解析并原样序列化", () => {
    const raw = [
      "# 2026-12-01",
      "",
      "## 09:00",
      "正文",
      "",
      "### ↳ 2026-12-01 10:00",
      "普通碎碎念",
      "",
      "### ↳ [pin] 2026-12-01 11:00",
      "置顶碎碎念",
    ].join("\n");
    const parsed = parseSuijiMarkdown(
      "2026-12-01",
      "闪念/2026/2026-12/2026-12-01.md",
      raw,
    );
    expect(parsed[0].replies?.[0].pinned).toBeUndefined();
    expect(parsed[0].replies?.[1].pinned).toBe(true);

    const serialized = serializeSuijiDay("2026-12-01", parsed);
    expect(serialized).toContain("### ↳ [pin] 2026-12-01 11:00");
    const again = parseSuijiMarkdown(
      "2026-12-01",
      "闪念/2026/2026-12/2026-12-01.md",
      serialized,
    );
    expect(again[0].replies?.[1].pinned).toBe(true);
  });

  it("auto-recreates deleted 随记 folder on load and retries on save", async () => {
    isTauriMock.mockReturnValue(true);
    invokeMock.mockReset();
    listNotesMock.mockReset();
    readNoteMock.mockReset();
    createAndroidDirectoryMock.mockReset();
    writeAndroidNoteMock.mockReset();

    // 1. Desktop: 加载时若「闪念」目录已被删除（无任何闪念笔记），自动补建「闪念」
    listNotesMock.mockResolvedValueOnce([]);
    invokeMock.mockResolvedValue(undefined);
    const loaded = await loadAllSuijiDays(false, "/vault");
    expect(loaded).toEqual([]);
    expect(invokeMock).toHaveBeenCalledWith("create_directory", {
      root: "/vault",
      folder: "",
      name: "闪念",
    });

    // 2. Android: ensureSuijiRootFolder 自动补建「闪念」
    await ensureSuijiRootFolder(true, "content://tree");
    expect(createAndroidDirectoryMock).toHaveBeenCalledWith(
      "content://tree",
      "",
      "闪念",
    );

    // 3. Desktop: 保存途中若原文件/目录被删除导致 save_note 首次失败，自动重建目录并重试成功
    invokeMock.mockReset();
    readNoteMock.mockReset();
    let saveAttempts = 0;
    readNoteMock
      .mockResolvedValueOnce({ content: "", revision: "stale-rev" })
      .mockRejectedValueOnce(new Error("not found"))
      .mockResolvedValueOnce({ content: "", revision: "fresh-rev" });
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === "save_note") {
        saveAttempts += 1;
        if (saveAttempts === 1) throw new Error("目录不存在");
        return "saved";
      }
      return undefined;
    });

    await saveSuijiDay(false, "/vault", "2026-11-28", [
      {
        id: "e1",
        date: "2026-11-28",
        time: "20:15",
        content: "删除文件夹后继续写闪念",
        tags: [],
        hasTodo: false,
        hasImage: false,
        filePath: "闪念/2026/2026-11/2026-11-28.md",
      },
    ]);
    expect(saveAttempts).toBe(2);
    expect(invokeMock).toHaveBeenCalledWith("create_note", {
      root: "/vault",
      folder: "闪念/2026/2026-11",
      name: "2026-11-28",
      format: "md",
    });

    isTauriMock.mockReturnValue(false);
  });
});
