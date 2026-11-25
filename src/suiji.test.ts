// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  composeSuijiContentWithTags,
  computeSuijiTagSummary,
  extractSuijiTags,
  getSuijiTagLevel,
  loadSuijiTagCollection,
  loadSuijiTagLevels,
  mergeSuijiTagStats,
  normalizeFeishuMarkdownLine,
  normalizeSuijiTag,
  saveSuijiTagCollection,
  saveSuijiTagLevels,
  type SuijiDayGroup,
} from "./suiji";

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

  it("normalizes Feishu-style full-width Markdown prefixes", () => {
    expect(normalizeFeishuMarkdownLine("》 这是一段引用")).toBe("> 这是一段引用");
    expect(normalizeFeishuMarkdownLine("》紧贴引用")).toBe("> 紧贴引用");
    expect(normalizeFeishuMarkdownLine("＃＃ 二级标题")).toBe("## 二级标题");
    expect(normalizeFeishuMarkdownLine("【】 完成随记优化")).toBe("- [ ] 完成随记优化");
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
});
