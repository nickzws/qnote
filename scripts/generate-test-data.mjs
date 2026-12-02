#!/usr/bin/env node
/**
 * 生成QNote完整测试数据：
 * - TestData/ 下三个文件夹，每个文件夹 6 篇不同字数的富文本 .qn 笔记
 * - 随记/ 三个月闪念（2026-09 ~ 2026-11）
 * - Tasks/ 三个月任务库
 * - 每日笔记/ 日历用日记
 * - TestData/assets 本地图片
 * - TestData/.qingji-test-meta.json 标签 / 收藏导入清单
 *
 * 正文优先抓取中文维基百科条目（CC BY-SA 4.0），失败时使用本地兜底文本。
 * 用法：node scripts/generate-test-data.mjs [--force]
 */

import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import crypto from "node:crypto";

const LIBRARY_ROOT =
  process.env.QINGJI_LIBRARY_ROOT ||
  path.join(os.homedir(), "Desktop", "demo");
const TEST_DIR = path.join(LIBRARY_ROOT, "TestData");
const CACHE_DIR = "/tmp/qingji-testdata-cache";
const TODAY = "2026-11-28";
const FORCE = process.argv.includes("--force");

const POOL_TAGS = [
  "计算机科学",
  "产品设计",
  "商业研究",
  "技术笔记",
  "阅读",
  "方法论",
  "数据分析",
  "项目管理",
  "复盘",
  "灵感",
];

const SUIJI_TAGS = [
  "阅读",
  "技术",
  "产品",
  "设计",
  "商业",
  "研究",
  "日常",
  "复盘",
  "灵感",
  "健康",
];

const FOLDERS = [
  {
    id: "01-计算机科学",
    label: "计算机科学",
    palette: [
      [11, 59, 111],
      [30, 136, 168],
      [123, 211, 199],
    ],
    notes: [
      {
        title: "计算机科学导论",
        lengthLabel: "3000字",
        target: 3000,
        articles: ["计算机科学", "算法"],
      },
      {
        title: "数据结构与编程语言",
        lengthLabel: "5000字",
        target: 5000,
        articles: ["数据结构", "编程语言", "程序设计"],
      },
      {
        title: "操作系统、网络与数据库",
        lengthLabel: "1万字",
        target: 10000,
        articles: ["操作系统", "计算机网络", "数据库", "关系数据库"],
      },
      {
        title: "分布式系统与计算机体系结构",
        lengthLabel: "1.5万字",
        target: 15000,
        articles: [
          "分布式计算",
          "云计算",
          "计算机体系结构",
          "微处理器",
          "并发计算",
        ],
      },
      {
        title: "人工智能与机器学习",
        lengthLabel: "2万字",
        target: 20000,
        articles: [
          "人工智能",
          "机器学习",
          "深度学习",
          "计算机视觉",
          "自然语言处理",
          "信息论",
        ],
      },
      {
        title: "软件工程与计算理论",
        lengthLabel: "3万字",
        target: 30000,
        articles: [
          "软件工程",
          "编译器",
          "密码学",
          "区块链",
          "图灵机",
          "计算复杂性理论",
          "形式语言",
          "计算机图形学",
          "人机交互",
          "软件测试",
          "计算机",
          "互联网",
          "信息技术",
          "软件",
        ],
      },
    ],
  },
  {
    id: "02-产品与设计",
    label: "产品与设计",
    palette: [
      [122, 45, 72],
      [214, 116, 92],
      [246, 206, 157],
    ],
    notes: [
      {
        title: "产品管理基础",
        lengthLabel: "3000字",
        target: 3000,
        articles: ["产品管理", "产品设计", "用户体验"],
      },
      {
        title: "交互设计与用户研究",
        lengthLabel: "5000字",
        target: 5000,
        articles: ["交互设计", "使用者經驗", "原型"],
      },
      {
        title: "设计思维与信息架构",
        lengthLabel: "1万字",
        target: 10000,
        articles: ["设计思考", "信息架构", "可用性", "需求分析"],
      },
      {
        title: "视觉设计与字体排印",
        lengthLabel: "1.5万字",
        target: 15000,
        articles: [
          "工业设计",
          "平面设计",
          "视觉传达设计",
          "字体排印学",
          "颜色理论",
          "排版",
          "艺术指导",
        ],
      },
      {
        title: "设计系统与界面设计",
        lengthLabel: "2万字",
        target: 20000,
        articles: [
          "设计语言",
          "用户界面",
          "网页设计",
          "信息可视化",
          "栅格设计",
          "扁平化设计",
          "无障碍",
          "概念设计",
        ],
      },
      {
        title: "品牌、服务设计与创新",
        lengthLabel: "3万字",
        target: 30000,
        articles: [
          "品牌",
          "服务设计",
          "敏捷软件开发",
          "精益创业",
          "创新",
          "用户体验设计",
          "用户界面设计",
          "设计",
          "广告",
          "项目管理",
        ],
      },
    ],
  },
  {
    id: "03-商业与研究",
    label: "商业与研究",
    palette: [
      [25, 78, 64],
      [64, 145, 108],
      [214, 188, 116],
    ],
    notes: [
      {
        title: "经济学基础",
        lengthLabel: "3000字",
        target: 3000,
        articles: ["经济学", "微观经济学"],
      },
      {
        title: "市场营销与品牌",
        lengthLabel: "5000字",
        target: 5000,
        articles: ["市场营销", "品牌管理", "市场细分"],
      },
      {
        title: "企业战略与组织管理",
        lengthLabel: "1万字",
        target: 10000,
        articles: ["宏观经济学", "战略管理", "组织行为学", "人力资源管理"],
      },
      {
        title: "统计、数据与研究方法",
        lengthLabel: "1.5万字",
        target: 15000,
        articles: ["统计学", "数据分析", "计量经济学", "科学方法", "市场调研"],
      },
      {
        title: "商业模式与创业",
        lengthLabel: "2万字",
        target: 20000,
        articles: [
          "商业模式",
          "创业",
          "商业计划",
          "电子商务",
          "数字化转型",
          "平台经济",
          "定价策略",
          "客户关系管理",
        ],
      },
      {
        title: "供应链、财务与产业分析",
        lengthLabel: "3万字",
        target: 30000,
        articles: [
          "供应链管理",
          "财务管理",
          "会计学",
          "风险管理",
          "公司治理",
          "博弈论",
          "运筹学",
          "产业组织理论",
          "行为经济学",
          "可持续发展",
          "消费者行为",
          "金融",
          "投资",
          "管理学",
          "市场",
        ],
      },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* 基础工具                                                           */
/* ------------------------------------------------------------------ */

function sha1(value) {
  return crypto.createHash("sha1").update(value).digest("hex");
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(list, rng) {
  return list[Math.floor(rng() * list.length) % list.length];
}

function countCJK(text) {
  return (text.match(/[\u3400-\u9fff]/g) || []).length;
}

function splitSentences(text) {
  const sentences = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if ("。！？".includes(text[i])) {
      const sentence = text.slice(start, i + 1).trim();
      if (sentence) sentences.push(sentence);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) sentences.push(tail);
  return sentences;
}

function splitClauses(text) {
  const clauses = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if ("。！？；".includes(text[i])) {
      const clause = text.slice(start, i + 1).trim();
      if (clause) clauses.push(clause);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) clauses.push(tail);
  return clauses;
}

function cutAtSentence(text, max) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max);
  const index = Math.max(
    slice.lastIndexOf("。"),
    slice.lastIndexOf("！"),
    slice.lastIndexOf("？"),
    slice.lastIndexOf("；"),
  );
  if (index >= Math.max(30, Math.floor(max * 0.55))) {
    return slice.slice(0, index + 1);
  }
  return slice;
}

function countText(node) {
  if (!node) return 0;
  if (typeof node.text === "string") return node.text.length;
  if (node.type === "mathFormula" || node.type === "mathBlock") return 0;
  let total = 0;
  if (node.type === "qaBlock") total += String(node.attrs?.question || "").length;
  if (node.type === "toggleBlock") total += String(node.attrs?.title || "").length;
  if (node.type === "pageCard") total += String(node.attrs?.title || "").length;
  if (Array.isArray(node.content)) {
    for (const child of node.content) total += countText(child);
  }
  return total;
}

function docTextLength(blocks) {
  return blocks.reduce((sum, block) => sum + countText(block), 0);
}

function plainText(block) {
  if (!block) return "";
  if (typeof block.text === "string") return block.text;
  if (!Array.isArray(block.content)) return "";
  return block.content.map(plainText).join("");
}

function isPlainParagraph(block) {
  return (
    block?.type === "paragraph" &&
    Array.isArray(block.content) &&
    block.content.every((child) => child.type === "text")
  );
}

/* ------------------------------------------------------------------ */
/* ProseMirror JSON 构造器                                             */
/* ------------------------------------------------------------------ */

function textNode(text, marks) {
  return {
    type: "text",
    text,
    ...(marks && marks.length ? { marks } : {}),
  };
}

function paragraph(content, attrs) {
  const normalized =
    typeof content === "string" ? [textNode(content)] : content || [];
  return {
    type: "paragraph",
    ...(attrs ? { attrs } : {}),
    ...(normalized.length ? { content: normalized } : {}),
  };
}

function heading(level, text) {
  return {
    type: "heading",
    attrs: { level },
    content: [textNode(text)],
  };
}

function bulletList(items) {
  return {
    type: "bulletList",
    content: items.map((item) => {
      const record =
        typeof item === "string" ? { text: item } : { ...item };
      const content = [
        paragraph(
          Array.isArray(record.content)
            ? record.content
            : [textNode(record.text || "")],
        ),
      ];
      if (record.children?.length) {
        content.push({
          type: "bulletList",
          content: record.children.map((child) => ({
            type: "listItem",
            content: [paragraph(child)],
          })),
        });
      }
      return { type: "listItem", content };
    }),
  };
}

function orderedList(items, start = 1) {
  return {
    type: "orderedList",
    attrs: { start },
    content: items.map((item) => ({
      type: "listItem",
      content: [paragraph(item)],
    })),
  };
}

function taskItem(record) {
  return {
    type: "taskItem",
    attrs: {
      checked: Boolean(record.checked),
      ...(record.startDate ? { startDate: record.startDate } : {}),
      ...(record.dueDate ? { dueDate: record.dueDate } : {}),
    },
    content: [paragraph(record.text)],
  };
}

function taskList(items) {
  return { type: "taskList", content: items.map(taskItem) };
}

function blockquote(text) {
  return {
    type: "blockquote",
    content: [paragraph(text)],
  };
}

function codeBlock(code, language, showLineNumbers = false) {
  return {
    type: "codeBlock",
    attrs: { language, showLineNumbers },
    content: code ? [{ type: "text", text: code }] : [],
  };
}

function table(rows) {
  return {
    type: "table",
    content: rows.map((cells, rowIndex) => ({
      type: "tableRow",
      content: cells.map((cell) => ({
        type: rowIndex === 0 ? "tableHeader" : "tableCell",
        content: [
          paragraph(
            typeof cell === "string"
              ? [textNode(cell, rowIndex === 0 ? [{ type: "bold" }] : undefined)]
              : cell,
          ),
        ],
      })),
    })),
  };
}

function callout(kind, blocks) {
  return {
    type: "callout",
    attrs: { kind },
    content: blocks,
  };
}

function toggleBlock(title, blocks, collapsed = false) {
  return {
    type: "toggleBlock",
    attrs: { title, collapsed },
    content: blocks,
  };
}

function qaBlock(question, answerBlocks, collapsed = false) {
  return {
    type: "qaBlock",
    attrs: { question, questionDoc: null, collapsed },
    content: answerBlocks,
  };
}

function image(src, alt, title) {
  return {
    type: "image",
    attrs: { src, alt, title },
  };
}

function imageGrid(images, columns = 2) {
  return {
    type: "imageGrid",
    attrs: { columns },
    content: images,
  };
}

function mathFormula(latex) {
  return { type: "mathFormula", attrs: { latex } };
}

function mathBlock(latex) {
  return { type: "mathBlock", attrs: { latex } };
}

function horizontalRule() {
  return { type: "horizontalRule" };
}

function pageGrid(cards, columns = 2) {
  return {
    type: "pageGrid",
    attrs: { columns },
    content: cards.map((card) => ({
      type: "pageCard",
      attrs: {
        title: card.title,
        filename: card.filename,
        preview: card.preview || "",
      },
    })),
  };
}

/* ------------------------------------------------------------------ */
/* 正文样式装饰                                                        */
/* ------------------------------------------------------------------ */

const MARK_FACTORIES = [
  () => [{ type: "bold" }],
  () => [{ type: "italic" }],
  () => [{ type: "strike" }],
  () => [
    {
      type: "underline",
      attrs: { style: "wavy", thickness: "normal", color: "#D97706" },
    },
  ],
  () => [
    {
      type: "underline",
      attrs: { style: "solid", thickness: "bold", color: "#2563EB" },
    },
  ],
  () => [{ type: "highlight", attrs: { color: "#FEF0C7" } }],
  () => [{ type: "highlight", attrs: { color: "#E3F2FD" } }],
  () => [{ type: "textStyle", attrs: { color: "#B42318" } }],
  () => [{ type: "textStyle", attrs: { color: "#175CD3" } }],
];

function trimSpan(text, start, end) {
  const trimChars = /[\s，。；：、！？（）「」“”《》,.;:!?()"']/;
  while (start < end && trimChars.test(text[start])) start += 1;
  while (end > start && trimChars.test(text[end - 1])) end -= 1;
  return [start, end];
}

function decorateParagraph(raw, rng) {
  const text = String(raw || "").trim();
  if (text.length < 40) return paragraph(text);

  const spans = [];
  const clauses = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if ("。！？；".includes(text[i])) {
      const [from, to] = trimSpan(text, start, i);
      if (to - from >= 8 && to - from <= 32) clauses.push([from, to]);
      start = i + 1;
    }
  }
  if (start < text.length) {
    const [from, to] = trimSpan(text, start, text.length);
    if (to - from >= 8 && to - from <= 32) clauses.push([from, to]);
  }

  const count = text.length > 180 && rng() > 0.45 ? 2 : 1;
  const shuffled = clauses.sort(() => rng() - 0.5).slice(0, count);
  for (const [from, to] of shuffled) {
    const marks = pick(MARK_FACTORIES, rng)();
    spans.push({ start: from, end: to, marks });
  }

  // 少量英文术语用行内代码呈现
  if (rng() > 0.86) {
    const token = /[A-Za-z][A-Za-z0-9_.-]{3,14}/.exec(text);
    if (token) {
      const from = token.index;
      const to = from + token[0].length;
      if (!spans.some((span) => from < span.end && to > span.start)) {
        spans.push({ start: from, end: to, marks: [{ type: "code" }] });
      }
    }
  }

  spans.sort((a, b) => a.start - b.start);
  const content = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    if (span.start > cursor) {
      content.push(textNode(text.slice(cursor, span.start)));
    }
    content.push(textNode(text.slice(span.start, span.end), span.marks));
    cursor = span.end;
  }
  if (cursor < text.length) content.push(textNode(text.slice(cursor)));

  const attrs = {};
  if (rng() > 0.94) attrs.textAlign = "center";
  else if (rng() > 0.92) attrs.indent = 1;
  return paragraph(content, Object.keys(attrs).length ? attrs : undefined);
}

/* ------------------------------------------------------------------ */
/* 维基百科抓取                                                        */
/* ------------------------------------------------------------------ */

function decodeEntities(raw) {
  return raw
    .replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, code) =>
      String.fromCodePoint(parseInt(code, 16)),
    )
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function cleanWikiHtml(raw) {
  return decodeEntities(
    raw
      .replace(/<sup[\s\S]*?<\/sup>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<span class="mw-editsection"[\s\S]*?<\/span>/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/\[(?:\d+|注\s*\d*|註\s*\d*|需要解释)\]/g, ""),
  )
    .replace(
      /（(?:英语|英語|日语|日語|德语|德語|法语|法語|俄语|俄語|拉丁语|拉丁語|意大利语|義大利語|西班牙语|西班牙語)[：:][^）]*）/g,
      "",
    )
    .replace(
      /\((?:英语|英語|日语|日語|德语|德語|法语|法語|俄语|俄語|拉丁语|拉丁語|意大利语|義大利語|西班牙语|西班牙語)[^)]*\)/g,
      "",
    )
    .replace(/[ \t\u00a0]+/g, " ")
    .trim();
}

function splitLongParagraph(text, max = 300) {
  const sentences = splitSentences(text);
  const chunks = [];
  let current = "";
  for (const sentence of sentences) {
    if (current && (current + sentence).length > max) {
      chunks.push(current);
      current = sentence;
    } else {
      current += sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter((chunk) => countCJK(chunk) >= 18);
}

async function fetchArticle(title) {
  await fs.mkdir(CACHE_DIR, { recursive: true });
  const cacheFile = path.join(CACHE_DIR, `${sha1(title)}.json`);
  try {
    const cached = JSON.parse(await fs.readFile(cacheFile, "utf8"));
    if (Array.isArray(cached.paragraphs) && cached.paragraphs.length) {
      return cached;
    }
  } catch {
    // 无缓存
  }

  const url = `https://zh.wikipedia.org/wiki/${encodeURIComponent(title)}`;
  let html = "";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent":
            "QingjiTestData/1.0 (local offline test data; contact: local)",
        },
        redirect: "follow",
        signal: AbortSignal.timeout(20000),
      });
      if (response.status === 429) {
        await sleep(6000 * (attempt + 1));
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      html = await response.text();
      break;
    } catch (error) {
      if (attempt === 2) {
        console.warn(`  ! 抓取失败：${title}（${error.message}）`);
      } else {
        await sleep(1500 * (attempt + 1));
      }
    }
  }

  if (!html) {
    return { title, url, paragraphs: [] };
  }

  const resolvedTitle =
    /<h1[^>]*id="firstHeading"[^>]*>([\s\S]*?)<\/h1>/i
      .exec(html)?.[1]
      ?.replace(/<[^>]+>/g, "")
      .trim() ||
    /<title>([^<]*)<\/title>/i.exec(html)?.[1]?.split(" - ")[0]?.trim() ||
    title;

  const body = html.split('class="mw-parser-output"')[1] || html;
  const rawParagraphs = [...body.matchAll(/<p>([\s\S]*?)<\/p>/gi)].map(
    (match) => cleanWikiHtml(match[1]),
  );

  const paragraphs = [];
  const seen = new Set();
  for (const raw of rawParagraphs) {
    if (!raw || raw.length < 50) continue;
    if (countCJK(raw) < 18) continue;
    if (/维基百科|本条目|参考文献|外部链接|参见|编辑|检索自/.test(raw)) {
      continue;
    }
    for (const chunk of splitLongParagraph(raw)) {
      if (seen.has(chunk)) continue;
      seen.add(chunk);
      paragraphs.push(chunk);
    }
    if (paragraphs.length >= 24) break;
  }

  const article = { title: resolvedTitle, url, paragraphs };
  try {
    await fs.writeFile(cacheFile, JSON.stringify(article), "utf8");
  } catch {
    // 缓存失败不影响生成
  }
  return article;
}

async function fetchFolderArticles(folder) {
  const backupTitles = {
    "01-计算机科学": [
      "计算机安全",
      "数据科学",
      "多媒体",
      "计算机程序",
      "计算机工程",
      "软件架构",
      "操作系统史",
      "数据库管理系统",
      "编程范式",
      "函数式编程",
      "面向对象程序设计",
      "计算机硬件",
      "嵌入式系统",
      "并行计算",
      "网络安全",
      "信息检索",
      "推荐系统",
      "数据挖掘",
      "大数据",
      "物联网",
      "边缘计算",
      "量子计算",
    ],
    "02-产品与设计": [
      "视觉设计",
      "产品生命周期管理",
      "设计史",
      "人机工程学",
      "认知心理学",
      "传播学",
      "符号学",
      "美学",
      "艺术",
      "摄影",
      "字体",
      "标志",
      "包装设计",
      "室内设计",
      "建筑学",
      "产品经理",
      "软件设计",
      "软件架构",
      "项目管理",
      "需求工程",
      "视觉艺术",
      "图形设计",
      "设计研究",
      "用户界面",
      "工业设计史",
      "设计心理学",
      "版式设计",
      "展示设计",
    ],
    "03-商业与研究": [
      "经济学史",
      "金融学",
      "运营管理",
      "战略",
      "产业经济学",
      "国际经济学",
      "发展经济学",
      "制度经济学",
      "公共经济学",
      "劳动经济学",
      "货币经济学",
      "财政学",
      "审计学",
      "成本会计",
      "管理会计",
      "财务报表分析",
      "消费者心理学",
      "组织理论",
      "领导力",
      "企业文化",
      "创新管理",
      "竞争战略",
      "价值链",
      "物流",
      "采购",
      "库存管理",
      "生产管理",
      "质量管理",
      "六西格玛",
      "商业分析",
      "数据挖掘",
      "回归分析",
      "抽样调查",
      "实验设计",
      "定价",
      "促销",
      "渠道",
      "零售",
      "平台经济",
      "网络效应",
      "风险投资",
      "私募股权",
      "首次公开募股",
      "公司金融",
      "资本结构",
      "兼并与收购",
      "企业估值",
      "机制设计",
      "信息经济学",
      "企业社会责任",
      "ESG",
      "营销渠道",
      "公司财务",
      "并购",
      "收购",
      "定价策略",
      "价格",
      "客户关系管理",
      "供应链金融",
      "国际贸易",
      "消费者保护",
      "广告学",
      "市场研究",
      "中小企业",
      "家族企业",
      "数字化转型",
      "服务营销",
      "体验经济",
      "共享经济",
      "长尾理论",
      "蓝海战略",
      "竞争优势",
      "核心竞争力",
      "商业生态",
      "众筹",
      "孵化器",
    ],
  };
  const titles = [
    ...new Set([
      ...folder.notes.flatMap((note) => note.articles),
      ...(backupTitles[folder.id] || []),
    ]),
  ];
  const map = new Map();
  console.log(`\n[${folder.id}] 抓取 ${titles.length} 个条目…`);
  for (let i = 0; i < titles.length; i += 1) {
    const title = titles[i];
    process.stdout.write(`  ${i + 1}/${titles.length} ${title}\r`);
    const article = await fetchArticle(title);
    map.set(title, article);
    if (i < titles.length - 1) await sleep(700);
  }
  const total = [...map.values()].reduce(
    (sum, article) =>
      sum + article.paragraphs.reduce((s, p) => s + p.length, 0),
    0,
  );
  console.log(
    `  ${folder.id} 抓取完成，可用正文约 ${total.toLocaleString()} 字`,
  );
  return map;
}

/* ------------------------------------------------------------------ */
/* 本地兜底与补充文本                                                  */
/* ------------------------------------------------------------------ */

const FALLBACK_ANGLES = [
  (topic) =>
    `从概念史的角度看，${topic}并不是一个孤立形成的术语。它在不同学科与不同阶段的讨论中不断被重新界定，因而在阅读相关材料时，先确认作者使用的定义，往往比急于比较结论更重要。`,
  (topic) =>
    `${topic}的讨论通常包含三个层次：描述现象、解释机制与给出规范建议。三者的问题意识并不相同，如果混在一起谈，很容易把事实判断与价值判断当成同一件事。`,
  (topic) =>
    `在方法层面，${topic}强调可复核的证据链。研究者需要说明资料从哪里来、经过怎样的筛选、在什么条件下成立，并尽量把反例与边界条件一并呈现。`,
  (topic) =>
    `${topic}的实践价值往往取决于约束条件。资源、时间、组织能力与制度环境发生变化时，同一条经验可能得出相反结论，因此“在什么情况下有效”比“是否有效”更值得追问。`,
  (topic) =>
    `如果把${topic}放回真实场景，会发现它并不是一套固定流程，而是一组帮助团队对齐判断的工具。工具本身不产生答案，重要的是让分歧暴露出来，并形成可以继续验证的假设。`,
  (topic) =>
    `围绕${topic}的常见误区，是把复杂问题压缩成单一指标。指标可以降低沟通成本，但也会改变行为；当指标被当作目标时，原本有效的方法可能迅速失效。`,
  (topic) =>
    `${topic}的研究还提示我们关注沉默的证据。那些没有进入样本、没有被记录或被排除在统计口径之外的现象，往往决定了结论能否推广到更大的范围。`,
  (topic) =>
    `在教学中，${topic}通常先给出一个简化模型，再逐步引入现实约束。这种由简入繁的路径有助于建立直觉，但也需要提醒学习者：模型的价值在于解释力，而不在于它看起来多么完整。`,
  (topic) =>
    `${topic}与相邻领域的交叉，常常发生在方法迁移的过程中。一个领域成熟的实验设计、测量方式或分析框架，进入另一个领域后可能产生新的问题，也可能带来意料之外的发现。`,
  (topic) =>
    `复盘${topic}时，可以把结论拆成“已经验证”“仍有争议”“尚未回答”三类。这样的分类不会让问题更快结束，却能避免把暂定的共识误当成最终答案。`,
];

function fallbackParagraph(topic, index) {
  return FALLBACK_ANGLES[index % FALLBACK_ANGLES.length](topic);
}

/* ------------------------------------------------------------------ */
/* 格式化区块素材                                                      */
/* ------------------------------------------------------------------ */

const CODE_SNIPPETS = {
  "01-计算机科学": [
    {
      language: "typescript",
      code: `// 二分查找：在有序数组中定位目标值
function binarySearch(nums: number[], target: number): number {
  let left = 0;
  let right = nums.length - 1;
  while (left <= right) {
    const mid = left + ((right - left) >> 1);
    if (nums[mid] === target) return mid;
    if (nums[mid] < target) left = mid + 1;
    else right = mid - 1;
  }
  return -1;
}`,
    },
    {
      language: "sql",
      code: `-- 查询最近 30 天活跃用户的分层分布
SELECT
  CASE
    WHEN login_days >= 20 THEN '高活跃'
    WHEN login_days >= 7 THEN '中活跃'
    ELSE '低活跃'
  END AS activity_level,
  COUNT(*) AS users
FROM user_activity
WHERE stat_date >= DATE('now', '-30 day')
GROUP BY activity_level
ORDER BY users DESC;`,
    },
    {
      language: "python",
      code: `import statistics

def summarize(samples: list[float]) -> dict[str, float]:
    return {
        "count": len(samples),
        "mean": statistics.fmean(samples),
        "median": statistics.median(samples),
        "stdev": statistics.pstdev(samples),
    }`,
    },
    {
      language: "bash",
      code: `# 查看端口占用并定位进程
lsof -nP -iTCP:1420 -sTCP:LISTEN
ps -p "$(lsof -tiTCP:1420 -sTCP:LISTEN)" -o pid,command`,
    },
  ],
  "02-产品与设计": [
    {
      language: "json",
      code: `{
  "color": {
    "brand": { "value": "#2563EB" },
    "surface": { "value": "#F8FAFC" },
    "text": { "value": "#0F172A" }
  },
  "spacing": { "sm": "8px", "md": "16px", "lg": "24px" },
  "radius": { "card": "12px", "button": "8px" }
}`,
    },
    {
      language: "css",
      code: `.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: var(--space-md);
  align-items: start;
}

.card-grid > .card {
  border-radius: var(--radius-card);
  background: var(--color-surface);
}`,
    },
    {
      language: "sql",
      code: `-- 可用性测试：按任务统计完成率与平均耗时
SELECT
  task_name,
  COUNT(*) AS attempts,
  AVG(CASE WHEN success = 1 THEN 1.0 ELSE 0 END) AS success_rate,
  AVG(duration_seconds) AS avg_seconds
FROM usability_sessions
GROUP BY task_name
ORDER BY success_rate ASC;`,
    },
    {
      language: "typescript",
      code: `type Breakpoint = "mobile" | "tablet" | "desktop";

const breakpoints: Record<Breakpoint, number> = {
  mobile: 0,
  tablet: 768,
  desktop: 1200,
};

export function isDesktop(width: number): boolean {
  return width >= breakpoints.desktop;
}`,
    },
  ],
  "03-商业与研究": [
    {
      language: "sql",
      code: `-- 市场漏斗：曝光 -> 访问 -> 留资 -> 成交
WITH funnel AS (
  SELECT
    channel,
    SUM(impressions) AS impressions,
    SUM(visits) AS visits,
    SUM(leads) AS leads,
    SUM(orders) AS orders
  FROM marketing_daily
  WHERE stat_date BETWEEN '2026-09-01' AND '2026-11-30'
  GROUP BY channel
)
SELECT
  channel,
  ROUND(orders * 1.0 / NULLIF(visits, 0), 4) AS visit_to_order
FROM funnel
ORDER BY visit_to_order DESC;`,
    },
    {
      language: "python",
      code: `import pandas as pd

df = pd.read_csv("sales.csv", parse_dates=["date"])
monthly = (
    df.groupby(df["date"].dt.to_period("M"))
      .agg(revenue=("amount", "sum"), orders=("order_id", "nunique"))
      .reset_index()
)
monthly["avg_order_value"] = monthly["revenue"] / monthly["orders"]`,
    },
    {
      language: "json",
      code: `{
  "assumptions": {
    "growth_rate": 0.12,
    "gross_margin": 0.45,
    "discount_rate": 0.09
  },
  "scenarios": ["base", "upside", "downside"],
  "sensitivity": ["growth_rate", "gross_margin"]
}`,
    },
    {
      language: "bash",
      code: `# 统计 CSV 中的记录数与缺失值
wc -l sales.csv
python3 - <<'PY'
import pandas as pd
df = pd.read_csv("sales.csv")
print(df.isna().sum().sort_values(ascending=False).head())
PY`,
    },
  ],
};

const MATH_BLOCKS = {
  "01-计算机科学": [
    "T(n) = O(n\\log n)",
    "P(\\text{正确}) = \\prod_{i=1}^{n} p_i",
    "H(X) = -\\sum_{i=1}^{n} p(x_i)\\log p(x_i)",
  ],
  "02-产品与设计": [
    "\\text{NPS} = \\text{推荐者比例} - \\text{贬损者比例}",
    "\\text{任务完成率} = \\frac{\\text{成功完成人数}}{\\text{参与测试人数}}",
    "\\text{可用性} = \\frac{\\text{效率} \\times \\text{有效性}}{\\text{学习成本}}",
  ],
  "03-商业与研究": [
    "\\text{CAGR} = \\left(\\frac{V_t}{V_0}\\right)^{\\frac{1}{t}} - 1",
    "\\sigma = \\sqrt{\\frac{1}{N}\\sum_{i=1}^{N}(x_i-\\mu)^2}",
    "\\text{ROI} = \\frac{\\text{收益} - \\text{成本}}{\\text{成本}}",
  ],
};

const QUOTES = [
  "阅读不是记住结论，而是理解结论成立的条件。",
  "真正有用的模型，不是解释一切，而是明确自己解释不了什么。",
  "把复杂问题说清楚，往往比给出一个漂亮答案更难。",
  "数据不会自动产生洞见，先有问题，才有观察。",
  "好的设计让正确的动作变得自然，让错误的动作变得困难。",
  "方法的边界，往往比方法本身更值得记录。",
  "复盘的目的不是证明自己正确，而是减少下一次的盲目。",
  "当指标变成目标，它就不再是一个好的指标。",
  "长期主义不是等待，而是在正确的约束下持续迭代。",
  "写作是一种思考方式：说不清楚，通常意味着还没有想清楚。",
];

const REFLECTIONS = [
  "这段定义把边界说得很清楚，提醒我先确认评价标准，再讨论方案优劣。",
  "放回具体场景里看，很多争论并不是对错之争，而是约束条件不同。",
  "如果只记结论，很容易忽略前提；把前提一并记下，复盘时才有价值。",
  "今天读到的一个反例，比正面案例更能说明方法的适用范围。",
  "把概念、方法和证据分开记录之后，思路明显清楚了很多。",
  "这条材料适合放进下周的分享里，先记下关键词和出处。",
  "与其追求一次性想明白，不如先留下可以继续验证的假设。",
  "真正难的不是理解方法，而是在压力下仍然按方法做事。",
  "把这段内容和手头的项目对照，发现问题的定义还需要再收窄。",
  "读到这里意识到，自己之前的判断可能把相关性当成了因果。",
];

const LIFE_NOTES = [
  "早上把本周日程重新排了一遍，删掉两个不必要的会议，留出整块时间写作。 #日常 #复盘",
  "午后散步二十分钟，回来之后把昨天卡住的段落重写了一遍，效率反而更高。 #健康 #灵感",
  "把桌面和下载目录清理了一遍，顺手归档了三份旧项目资料。 #日常",
  "晚上做了 30 分钟力量训练，心率比上周稳定，睡眠也好了些。 #健康",
  "给下周的评审列了三个必须回答的问题，其他内容先不展开。 #复盘 #产品",
  "把最近读到的论文按主题重新分组，发现其中两篇的结论其实互相矛盾。 #阅读 #研究",
  "试着用一页纸讲清楚当前项目，写到第三遍才把真正的目标逼出来。 #产品 #复盘",
  "今天没有安排新的输入，只把旧笔记里的待办清掉了一半。 #日常 #复盘",
  "和同事讨论方案时，先复述了一遍对方的约束条件，分歧立刻少了一半。 #产品 #灵感",
  "把手机调成灰度模式试了一天，注意力确实更容易回到手头的事情上。 #日常 #健康",
  "整理了一份常用命令清单，放在随手能打开的位置。 #技术 #日常",
  "晚上读了一篇关于城市更新的报道，记下几个可以复用的研究框架。 #阅读 #研究",
  "把本周的支出记完，发现订阅类开销比预想的高，决定先停掉两个。 #日常",
  "给下个月的阅读列了一个短清单，只留五本，避免又一次贪多。 #阅读 #复盘",
  "今天的关键词是“收窄”：把需求从三页压到一页，讨论明显更聚焦。 #产品 #复盘",
  "临睡前把明天要做的三件事写下来，早上起来不再需要重新做决定。 #日常 #复盘",
  "把一个旧项目的目录结构重新整理了一遍，删掉了大量重复文件。 #技术 #日常",
  "午后下了一阵雨，索性留在家里把积压的播客听完。 #日常 #灵感",
  "试着把会议纪要写成“结论—依据—待办”三段，回看时清楚很多。 #复盘 #产品",
  "今天拒绝了一个看起来很紧急、但并不重要的需求，晚上反而更踏实。 #产品 #复盘",
  "把最近三个月的照片按项目归档，顺手删掉了重复截图。 #日常",
  "读完一章之后立刻写三句话总结，比只划线记得牢。 #阅读 #复盘",
  "给团队分享了一个小工具，讨论的重点从“要不要用”变成了“怎么用”。 #技术 #产品",
  "傍晚去河边走了一圈，回来把明天要发的版本说明改短了一半。 #健康 #产品",
  "把“稍后处理”清单清空，发现真正需要做的只有三件。 #复盘 #日常",
  "今天刻意没有打开数据看板，先把手头的用户访谈整理完。 #研究 #产品",
  "把一份长文档拆成三个小页面之后，修改起来轻松很多。 #设计 #复盘",
  "给自己设了一个 45 分钟的专注计时，期间只做一件事，效果不错。 #日常 #健康",
  "复盘时发现，最近两次延期都发生在需求确认阶段，问题不在执行。 #复盘 #项目管理",
  "把常用设计变量集中到一个文件里，改主题色终于不用全局搜索了。 #设计 #技术",
];

/* ------------------------------------------------------------------ */
/* 时间与任务素材                                                      */
/* ------------------------------------------------------------------ */

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dateKeyOf(date) {
  return date.toISOString().slice(0, 10);
}

function buildTaskDates(index, baseDate = "2026-09-08") {
  const mod = index % 5;
  if (mod === 0) {
    return { startDate: addDays(baseDate, 2), dueDate: addDays(baseDate, 6) };
  }
  if (mod === 1) {
    return { startDate: null, dueDate: addDays(baseDate, 9) };
  }
  if (mod === 2) {
    return { startDate: addDays(baseDate, 4), dueDate: null };
  }
  if (mod === 3) {
    return { startDate: addDays(baseDate, 1), dueDate: null };
  }
  return { startDate: null, dueDate: null };
}

function noteTasks(articleTitle, index) {
  const titles = [
    `梳理《${articleTitle}》的核心概念与边界`,
    `把《${articleTitle}》的方法整理成一页笔记`,
    `针对《${articleTitle}》写一段 200 字摘要`,
  ];
  return titles.map((text, itemIndex) => {
    const dates = buildTaskDates(index + itemIndex);
    return {
      text,
      checked: (index + itemIndex) % 6 === 0,
      ...dates,
    };
  });
}

/* ------------------------------------------------------------------ */
/* 笔记构建                                                            */
/* ------------------------------------------------------------------ */

function selectArticles(note, articleMap, usedTitles) {
  const selected = [];
  for (const title of note.articles) {
    const article = articleMap.get(title);
    if (!article || article.paragraphs.length === 0) continue;
    if (usedTitles.has(article.title)) continue;
    selected.push(article);
    usedTitles.add(article.title);
  }
  return selected;
}

function availableChars(articles) {
  return articles.reduce(
    (sum, article) =>
      sum + article.paragraphs.reduce((s, p) => s + p.length, 0),
    0,
  );
}

function buildFormatBlock(kind, article, context, rng) {
  const { folderId, assetPrefix, noteIndex, formatIndex } = context;
  const sentences = article.paragraphs
    .flatMap((p) => splitSentences(p))
    .filter((s) => s.length >= 24 && s.length <= 90);
  const clauses = article.paragraphs
    .flatMap((p) => splitClauses(p))
    .map((s) => s.replace(/[。；]$/, "").trim())
    .filter((s) => s.length >= 12 && s.length <= 56);

  switch (kind) {
    case "bullets": {
      const items = clauses.slice(0, 3);
      while (items.length < 3) items.push(fallbackParagraph(article.title, items.length));
      return bulletList(items);
    }
    case "nested": {
      const items = clauses.slice(0, 2);
      while (items.length < 2) items.push(fallbackParagraph(article.title, items.length));
      return bulletList([
        {
          text: `概念层：${items[0]}`,
          children: [
            clauses[2] || fallbackParagraph(article.title, 3),
            clauses[3] || fallbackParagraph(article.title, 4),
          ],
        },
        {
          text: `实践层：${items[1]}`,
          children: [clauses[4] || fallbackParagraph(article.title, 5)],
        },
      ]);
    }
    case "table": {
      const cell = (index, fallback) =>
        clauses[index] || fallbackParagraph(article.title, index + fallback);
      return table([
        ["维度", "核心问题", "实践提示"],
        ["概念边界", cell(0, 0), cell(1, 1)],
        ["方法体系", cell(2, 2), cell(3, 3)],
        ["适用场景", cell(4, 4), cell(5, 5)],
      ]);
    }
    case "callout": {
      const kinds = ["note", "tip", "important", "warning", "caution"];
      const kind = kinds[formatIndex % kinds.length];
      const body =
        sentences[formatIndex % Math.max(1, sentences.length)] ||
        fallbackParagraph(article.title, formatIndex);
      return callout(kind, [
        paragraph(`阅读提示：${body}`),
        bulletList([
          clauses[0] || fallbackParagraph(article.title, 6),
          clauses[1] || fallbackParagraph(article.title, 7),
        ]),
      ]);
    }
    case "quote":
      return blockquote(QUOTES[formatIndex % QUOTES.length]);
    case "tasks":
      return taskList(noteTasks(article.title, noteIndex + formatIndex));
    case "code": {
      const snippets = CODE_SNIPPETS[folderId] || CODE_SNIPPETS["01-计算机科学"];
      const snippet = snippets[formatIndex % snippets.length];
      return codeBlock(snippet.code, snippet.language, true);
    }
    case "qa":
      return qaBlock(
        `如何理解《${article.title}》的核心命题？`,
        [
          paragraph(
            `理解《${article.title}》，可以先区分它的概念边界、方法假设与适用场景，再讨论具体结论。`,
          ),
          bulletList([
            clauses[0] || fallbackParagraph(article.title, 8),
            clauses[1] || fallbackParagraph(article.title, 9),
            clauses[2] || fallbackParagraph(article.title, 10),
          ]),
        ],
        formatIndex % 3 === 0,
      );
    case "toggle":
      return toggleBlock(
        `延伸：${article.title}的三个追问`,
        [
          paragraph(
            `第一个追问是概念是否被清晰界定；第二个追问是证据链是否可以被复核；第三个追问是结论在什么条件下会失效。`,
          ),
          bulletList([
            clauses[3] || fallbackParagraph(article.title, 11),
            clauses[4] || fallbackParagraph(article.title, 12),
          ]),
        ],
        formatIndex % 2 === 0,
      );
    case "heading3": {
      const labels = ["核心概念", "方法与实践", "局限与争议", "延伸阅读"];
      return heading(3, `${article.title} · ${labels[formatIndex % labels.length]}`);
    }
    case "image": {
      const file = `${assetPrefix}/cover-0${(noteIndex % 4) + 1}.png`;
      return [
        image(file, `${article.title} 主题示意图`, `${article.title} 主题示意图`),
        paragraph(`图 ${formatIndex + 1}：${article.title}主题示意图（本地测试图片）`, {
          caption: true,
        }),
      ];
    }
    case "imageGrid": {
      const first = `${assetPrefix}/diagram-0${(noteIndex % 2) + 1}.png`;
      const second = `${assetPrefix}/chart-0${(noteIndex % 2) + 1}.png`;
      return [
        imageGrid(
          [
            image(first, "结构示意图", "结构示意图"),
            image(second, "数据示意图", "数据示意图"),
          ],
          2,
        ),
        paragraph("图：左为结构示意，右为数据示意（本地测试图片）", {
          caption: true,
          textAlign: "center",
        }),
      ];
    }
    case "math": {
      const pool = MATH_BLOCKS[folderId] || MATH_BLOCKS["01-计算机科学"];
      return mathBlock(pool[formatIndex % pool.length]);
    }
    case "hr":
      return horizontalRule();
    default:
      return null;
  }
}

const FORMAT_PLAN = [
  "bullets",
  "table",
  "callout",
  "quote",
  "tasks",
  "code",
  "qa",
  "toggle",
  "heading3",
  "image",
  "math",
  "nested",
  "hr",
  "imageGrid",
];

function prepareArticleParagraphs(article) {
  return article.paragraphs
    .map((p) => p.trim())
    .filter((p) => p.length >= 60)
    .map((p) => (p.length > 420 ? cutAtSentence(p, 420) : p));
}

function buildCoverageBlocks(context) {
  const snippet =
    (CODE_SNIPPETS[context.folderId] || CODE_SNIPPETS["01-计算机科学"])[0];
  return [
    heading(2, "样式与结构示例"),
    paragraph([
      textNode("这一段集中演示"),
      textNode("加粗", [{ type: "bold" }]),
      textNode("、"),
      textNode("斜体", [{ type: "italic" }]),
      textNode("、"),
      textNode("删除线", [{ type: "strike" }]),
      textNode("、"),
      textNode("行内代码", [{ type: "code" }]),
      textNode("、"),
      textNode("波浪划线", [
        {
          type: "underline",
          attrs: { style: "wavy", thickness: "normal", color: "#D97706" },
        },
      ]),
      textNode("、"),
      textNode("加粗下划线", [
        {
          type: "underline",
          attrs: { style: "solid", thickness: "bold", color: "#2563EB" },
        },
      ]),
      textNode("、"),
      textNode("高亮", [{ type: "highlight", attrs: { color: "#FEF0C7" } }]),
      textNode("、"),
      textNode("彩色文字", [{ type: "textStyle", attrs: { color: "#B42318" } }]),
      textNode("与"),
      textNode("外部链接", [
        { type: "link", attrs: { href: "https://zh.wikipedia.org" } },
      ]),
      textNode("。"),
    ]),
    bulletList([
      "无序列表：用于并列的概念与要点",
      {
        text: "嵌套列表：用于展开子项",
        children: ["第一层子项", "第二层子项"],
      },
    ]),
    orderedList(["有序列表：第一步", "有序列表：第二步", "有序列表：第三步"]),
    taskList([
      {
        text: "任务列表：带开始与截止日期",
        checked: false,
        startDate: "2026-11-24",
        dueDate: "2026-11-29",
      },
      { text: "任务列表：已完成状态", checked: true },
    ]),
    blockquote("引用块：阅读不是记住结论，而是理解结论成立的条件。"),
    table([
      ["样式", "用途", "示例"],
      ["段落", "正文与说明", "普通段落"],
      ["列表", "并列与步骤", "无序 / 有序 / 任务"],
      ["表格", "结构化对照", "三行三列"],
    ]),
    callout("tip", [
      paragraph("提示块：用于补充背景、阅读建议或需要强调的结论。"),
    ]),
    toggleBlock(
      "折叠块：点击展开",
      [
        paragraph("折叠内容可以承载较长的补充说明，不打断正文节奏。"),
        bulletList(["折叠内的列表项一", "折叠内的列表项二"]),
      ],
      false,
    ),
    qaBlock(
      "问答块：如何理解这个主题的边界？",
      [
        paragraph("先界定概念，再说明方法假设，最后讨论结论在什么条件下失效。"),
        bulletList(["概念边界", "证据链", "适用条件"]),
      ],
      false,
    ),
    codeBlock(snippet.code, snippet.language, true),
    image(`${context.assetPrefix}/grid-01.png`, "测试图片", "测试图片"),
    paragraph("图：本地图片与图注样式示例。", {
      caption: true,
      textAlign: "center",
    }),
    imageGrid(
      [
        image(`${context.assetPrefix}/diagram-01.png`, "结构示意图", "结构示意图"),
        image(`${context.assetPrefix}/chart-01.png`, "数据示意图", "数据示意图"),
      ],
      2,
    ),
    paragraph([
      textNode("行内公式："),
      mathFormula("E = mc^2"),
      textNode("；块级公式见下。"),
    ]),
    mathBlock(
      (MATH_BLOCKS[context.folderId] || MATH_BLOCKS["01-计算机科学"])[0],
    ),
    horizontalRule(),
    paragraph("这一段演示居中对齐。", { textAlign: "center" }),
    paragraph("这一段演示首行缩进。", { indent: 1 }),
    paragraph([
      textNode("第一行"),
      { type: "hardBreak" },
      textNode("第二行（手动换行）"),
    ]),
  ];
}

function buildNoteDocument(note, articles, context, rng) {
  const blocks = [];
  let total = 0;
  const hardCap = Math.round(note.target * 1.04);
  const budget = Math.max(1600, note.target - 560);

  const add = (block) => {
    const length = countText(block);
    if (total + length > hardCap) return false;
    blocks.push(block);
    total += length;
    return true;
  };

  const addParagraphText = (text) => {
    const remaining = hardCap - total;
    if (remaining < 40) return false;
    const finalText =
      text.length > remaining ? cutAtSentence(text, remaining) : text;
    if (finalText.length < 40) return false;
    const block = decorateParagraph(finalText, rng);
    blocks.push(block);
    total += countText(block);
    return true;
  };

  add(heading(1, note.title));
  add(
    paragraph(
      [
        textNode("本文是QNote的测试数据，主题为「"),
        textNode(note.title, [{ type: "bold" }]),
        textNode("」。正文整理自公开百科条目，用于验证长文档、富文本样式与目录结构；"),
        textNode("字数目标为 " + note.lengthLabel + "。", [
          { type: "highlight", attrs: { color: "#FEF0C7" } },
        ]),
      ],
      { textAlign: "center" },
    ),
  );
  add(
    callout("note", [
      paragraph(
        "阅读建议：先浏览标题目录，再关注加粗、划线与高亮标记的关键句；文末附有资料来源与相关页面卡片。",
      ),
    ]),
  );
  add(
    paragraph([
      textNode("复杂度与规模的关系可以写作 "),
      mathFormula("O(n\\log n)"),
      textNode("，它提醒我们在讨论性能时同时关注输入规模与常数项。"),
    ]),
  );
  for (const block of buildCoverageBlocks(context)) add(block);

  let formatIndex = context.noteIndex * 3;
  let paragraphCount = 0;

  outer: for (const article of articles) {
    if (total >= budget) break;
    const paragraphs = prepareArticleParagraphs(article);
    if (paragraphs.length === 0) continue;

    add(heading(2, article.title));
    add(
      paragraph([
        textNode(`${article.title}是本节的核心主题。以下内容围绕其概念、方法与边界展开，`),
        textNode("并以可复核的资料为依据。", [
          {
            type: "underline",
            attrs: { style: "solid", thickness: "normal", color: "#2563EB" },
          },
        ]),
      ]),
    );

    for (let i = 0; i < paragraphs.length; i += 1) {
      if (total >= budget) break outer;
      if (!addParagraphText(paragraphs[i])) break outer;
      paragraphCount += 1;

      if (paragraphCount % 2 === 1) {
        const kind = FORMAT_PLAN[formatIndex % FORMAT_PLAN.length];
        formatIndex += 1;
        const block = buildFormatBlock(kind, article, {
          ...context,
          formatIndex,
        }, rng);
        if (block) {
          if (Array.isArray(block)) {
            for (const item of block) add(item);
          } else {
            add(block);
          }
        }
      }
      if (paragraphCount % 7 === 3) {
        add(heading(3, `${article.title} · 延伸讨论`));
      }
    }
  }

  // 如果抓取内容不足，用兜底段落补齐
  let fillerIndex = 0;
  while (total < budget - 120) {
    const text = fallbackParagraph(note.title, fillerIndex);
    if (!addParagraphText(text)) break;
    fillerIndex += 1;
    if (fillerIndex > 400) break;
  }

  const refsIndex = blocks.length;
  add(heading(2, "参考与延伸"));
  add(
    paragraph(
      "本文内容整理自维基百科公开条目，遵循 CC BY-SA 4.0 许可；仅用于本地功能测试，不构成正式引用。",
    ),
  );
  const seenRefs = new Set();
  const refItems = [];
  for (const article of articles) {
    if (!article.paragraphs.length || seenRefs.has(article.title)) continue;
    seenRefs.add(article.title);
    refItems.push([
      textNode(article.title),
      textNode(" · "),
      textNode("维基百科", [
        { type: "link", attrs: { href: article.url } },
      ]),
    ]);
    if (refItems.length >= 8) break;
  }
  if (refItems.length === 0) {
    refItems.push([textNode("本地兜底文本（离线生成）")]);
  }
  add({
    type: "bulletList",
    content: refItems.map((content) => ({
      type: "listItem",
      content: [paragraph(content)],
    })),
  });

  const cards = context.siblings
    .filter((item) => item.filename !== context.selfFilename)
    .slice(0, 3)
    .map((item) => ({ title: item.title, filename: item.filename }));
  if (cards.length > 0) {
    add(pageGrid(cards, 2));
  }

  // 如果仍不足，在参考区之前补一段
  if (total < note.target * 0.998) {
    const before = blocks.splice(refsIndex);
    blocks.push(...before);
    let guard = 0;
    while (total < note.target * 0.998 && guard < 120) {
      const text = fallbackParagraph(note.title, fillerIndex + guard);
      blocks.splice(refsIndex, 0, paragraph(text));
      total += text.length;
      guard += 1;
    }
  }

  // 超出目标时，从尾部段落逐个裁剪
  let excess = total - note.target;
  const tolerance = Math.max(12, Math.round(note.target * 0.005));
  for (let i = blocks.length - 1; i >= 0 && excess > tolerance; i -= 1) {
    const block = blocks[i];
    if (block.type !== "paragraph" || !isPlainParagraph(block)) continue;
    const text = plainText(block);
    if (!text) continue;
    if (text.length <= excess + 30) {
      blocks.splice(i, 1);
      excess -= text.length;
      continue;
    }
    const keep = Math.max(20, text.length - excess);
    const cut = cutAtSentence(text, keep);
    block.content = [textNode(cut)];
    excess -= text.length - cut.length;
  }
  // 极端情况下删除末尾非结构性区块
  while (excess > tolerance) {
    let removed = false;
    for (let i = blocks.length - 1; i >= 0; i -= 1) {
      const type = blocks[i].type;
      if (type === "heading" || type === "pageGrid") continue;
      excess -= countText(blocks[i]);
      blocks.splice(i, 1);
      removed = true;
      break;
    }
    if (!removed) break;
  }

  const actual = docTextLength(blocks);
  return { blocks, actual };
}

/* ------------------------------------------------------------------ */
/* PNG 生成                                                            */
/* ------------------------------------------------------------------ */

let crcTable;
function makeCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
}

function crc32(buffer) {
  if (!crcTable) crcTable = makeCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function encodePng(width, height, pixelFn) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixelFn(x, y);
      const offset = rowStart + 1 + x * 3;
      raw[offset] = Math.max(0, Math.min(255, Math.round(r)));
      raw[offset + 1] = Math.max(0, Math.min(255, Math.round(g)));
      raw[offset + 2] = Math.max(0, Math.min(255, Math.round(b)));
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function blend(base, overlay, alpha) {
  return [
    base[0] * (1 - alpha) + overlay[0] * alpha,
    base[1] * (1 - alpha) + overlay[1] * alpha,
    base[2] * (1 - alpha) + overlay[2] * alpha,
  ];
}

function coverPixel(palette) {
  const [deep, mid, light] = palette;
  return (x, y) => {
    const t = y / 900;
    let color =
      t < 0.55
        ? blend(deep, mid, t / 0.55)
        : blend(mid, light, (t - 0.55) / 0.45);
    const cx = 1180;
    const cy = 300;
    const d = Math.hypot(x - cx, y - cy);
    if (d < 260) color = blend(color, light, 0.35 * (1 - d / 260));
    const cx2 = 360;
    const cy2 = 620;
    const d2 = Math.hypot(x - cx2, y - cy2);
    if (d2 < 180) color = blend(color, [255, 255, 255], 0.18 * (1 - d2 / 180));
    if ((x + y) % 97 < 2) color = blend(color, [255, 255, 255], 0.06);
    return color;
  };
}

function diagramPixel(palette, seed) {
  const [, mid, light] = palette;
  const rng = mulberry32(seed);
  const circles = Array.from({ length: 9 }, () => ({
    x: 120 + rng() * 960,
    y: 100 + rng() * 600,
    r: 40 + rng() * 110,
  }));
  return (x, y) => {
    let color = [248, 250, 252];
    for (let i = 0; i < circles.length; i += 1) {
      const c = circles[i];
      const d = Math.hypot(x - c.x, y - c.y);
      if (d < c.r) {
        color = blend(color, i % 2 ? mid : light, 0.5 * (1 - d / c.r));
      }
    }
    // 连接线
    for (let i = 0; i < circles.length - 1; i += 1) {
      const a = circles[i];
      const b = circles[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const cross = Math.abs((x - a.x) * dy - (y - a.y) * dx) / len;
      const along = ((x - a.x) * dx + (y - a.y) * dy) / (len * len);
      if (cross < 2 && along >= 0 && along <= 1) {
        color = blend(color, mid, 0.4);
      }
    }
    return color;
  };
}

function chartPixel(palette, seed) {
  const [deep, mid, light] = palette;
  const rng = mulberry32(seed);
  const bars = Array.from({ length: 12 }, () => 60 + rng() * 520);
  return (x, y) => {
    let color = [250, 250, 249];
    // 网格
    if (x % 100 === 0 || y % 100 === 0) color = blend(color, [226, 232, 240], 0.8);
    const index = Math.floor((x - 80) / 90);
    if (index >= 0 && index < bars.length) {
      const left = 80 + index * 90;
      if (x >= left && x <= left + 54) {
        const top = 720 - bars[index];
        if (y >= top && y <= 720) {
          color = blend(y < top + 30 ? light : mid, deep, 0.8);
        }
      }
    }
    if (y > 720) color = blend(color, mid, 0.25);
    return color;
  };
}

function gridPixel(palette, seed) {
  const [deep, mid, light] = palette;
  const rng = mulberry32(seed);
  const tiles = Array.from({ length: 16 }, () => rng());
  return (x, y) => {
    const col = Math.floor(x / 200);
    const row = Math.floor(y / 200);
    const index = (row * 4 + col) % tiles.length;
    const base =
      index % 3 === 0 ? deep : index % 3 === 1 ? mid : light;
    const edge = x % 200 < 8 || y % 200 < 8;
    return edge ? blend(base, [255, 255, 255], 0.55) : blend(base, [255, 255, 255], 0.12 * tiles[index]);
  };
}

async function writeFolderImages(folder) {
  const dir = path.join(TEST_DIR, folder.id, "assets");
  await fs.mkdir(dir, { recursive: true });
  const palette = folder.palette;
  const files = [
    ["cover-01.png", 1600, 900, coverPixel(palette)],
    ["cover-02.png", 1600, 900, coverPixel([palette[2], palette[1], palette[0]])],
    ["cover-03.png", 1600, 900, coverPixel([palette[1], palette[0], palette[2]])],
    ["cover-04.png", 1600, 900, coverPixel([palette[0], palette[2], palette[1]])],
    ["diagram-01.png", 1200, 800, diagramPixel(palette, 11)],
    ["diagram-02.png", 1200, 800, diagramPixel(palette, 27)],
    ["chart-01.png", 1200, 800, chartPixel(palette, 31)],
    ["chart-02.png", 1200, 800, chartPixel(palette, 47)],
    ["grid-01.png", 1000, 1000, gridPixel(palette, 59)],
  ];
  for (const [name, width, height, pixel] of files) {
    await fs.writeFile(path.join(dir, name), encodePng(width, height, pixel));
  }
}

/* ------------------------------------------------------------------ */
/* 闪念 / 任务 / 每日笔记                                               */
/* ------------------------------------------------------------------ */

function dateRange(startKey, endKey) {
  const dates = [];
  const start = new Date(`${startKey}T00:00:00Z`);
  const end = new Date(`${endKey}T00:00:00Z`);
  for (
    let date = start;
    date.getTime() <= end.getTime();
    date = new Date(date.getTime() + 86400000)
  ) {
    dates.push(dateKeyOf(date));
  }
  return dates;
}

function weekdayOf(dateKey) {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay();
}

function sentencePool(articleMap) {
  const pool = [];
  for (const article of articleMap.values()) {
    for (const paragraph of article.paragraphs) {
      for (const sentence of splitSentences(paragraph)) {
        const clean = sentence.replace(/#/g, "").trim();
        if (clean.length >= 28 && clean.length <= 110) {
          pool.push({
            text: clean,
            title: article.title,
            folderId: article.folderId || "01-计算机科学",
          });
        }
      }
    }
  }
  return pool;
}

const SUIJI_READING_TEMPLATES = [
  (title, text) => `读《${title}》时记下：${text}`,
  (title, text) => `在《${title}》里看到一段：${text}`,
  (title, text) => `今天翻到《${title}》的材料：${text}`,
  (title, text) => `记一条来自《${title}》的线索：${text}`,
];

function makeSuijiEntry(dateKey, time, index, pool, rng, usedTitles) {
  const topicTagMap = {
    "01-计算机科学": ["技术", "阅读", "复盘", "灵感"],
    "02-产品与设计": ["产品", "设计", "灵感", "复盘"],
    "03-商业与研究": ["商业", "研究", "阅读", "复盘"],
  };
  const useLifeNote = rng() > 0.58;
  let content;
  if (useLifeNote) {
    content = LIFE_NOTES[index % LIFE_NOTES.length];
  } else {
    let item = null;
    for (let attempt = 0; attempt < 16 && pool.length > 0; attempt += 1) {
      const candidate = pool[(index * 37 + attempt * 17) % pool.length];
      if (!candidate) continue;
      if (usedTitles.has(candidate.title) && usedTitles.size < 5) continue;
      item = candidate;
      break;
    }
    if (!item) item = pool[index % pool.length];
    usedTitles.add(item.title);
    const tags = topicTagMap[item.folderId] || topicTagMap["01-计算机科学"];
    const tag = tags[index % tags.length];
    const reflection = REFLECTIONS[index % REFLECTIONS.length];
    const template =
      SUIJI_READING_TEMPLATES[index % SUIJI_READING_TEMPLATES.length];
    content = `${template(item.title, item.text)}\n${reflection}\n#${tag} #${tags[(index + 1) % tags.length]}`;
  }

  if (rng() > 0.74) {
    const todoTemplates = [
      "把这条线索整理进本周的阅读笔记",
      "查一下相关原始资料，确认定义与出处",
      "下次项目评审时拿这个框架对照一遍",
      "把这段结论改写成三条可执行的检查项",
      "找两个反例，看看结论的边界在哪里",
    ];
    content += `\n- [ ] ${todoTemplates[index % todoTemplates.length]}`;
  }

  let reply = null;
  if (rng() > 0.8) {
    const replies = [
      "晚上重新看了一遍，发现自己把相关性当成了因果，明天再核对一次。",
      "和同事聊过之后，问题其实出在需求定义，不在方案本身。",
      "把这段读给非本专业的朋友听，对方的第一反应反而更有启发。",
      "找到了原始论文，结论比二手转述保守得多。",
      "把这条记进下周的复盘清单，等有数据后再判断。",
    ];
    const replyHour = Math.min(23, Number(time.slice(0, 2)) + 3);
    const replyTime = `${String(replyHour).padStart(2, "0")}:${time.slice(3)}`;
    reply = {
      timestamp: `${dateKey} ${replyTime}`,
      content: replies[index % replies.length],
    };
  }

  return {
    date: dateKey,
    time,
    content,
    tags: extractHashtags(content),
    todo: /(?:^|\n)\s*[-*+]\s+\[[ xX]\]\s+/.test(content),
    reply,
  };
}

function extractHashtags(content) {
  const tags = new Set();
  const re = /(?:^|[\s，。；、])#([^\s#`[\]()<>，。；、！？：:"']+)/g;
  let match;
  while ((match = re.exec(content)) !== null) tags.add(match[1]);
  return [...tags];
}

function renderSuijiDay(entries) {
  const lines = [`# ${entries[0].date}`, ""];
  for (const entry of entries) {
    lines.push(`## ${entry.time}`, entry.content, "");
    if (entry.reply) {
      lines.push(
        `### ↳ ${entry.reply.timestamp}`,
        entry.reply.content,
        "",
      );
    }
  }
  return lines.join("\n");
}

async function generateSuiji(articleMap) {
  const root = path.join(LIBRARY_ROOT, "随记", "2026");
  const pool = sentencePool(articleMap);
  const times = [
    "07:40",
    "08:20",
    "09:35",
    "10:15",
    "11:50",
    "13:20",
    "14:45",
    "16:10",
    "17:35",
    "19:20",
    "21:05",
    "22:30",
  ];
  let entryCount = 0;
  let dayCount = 0;
  const dates = dateRange("2026-09-01", TODAY);
  for (let dayIndex = 0; dayIndex < dates.length; dayIndex += 1) {
    const dateKey = dates[dayIndex];
    const weekday = weekdayOf(dateKey);
    // 周末减少记录，保留一些空白日，方便观察日历差异
    if (weekday === 0 && dayIndex % 2 === 0) continue;
    if (dayIndex % 9 === 4) continue;
    const rng = mulberry32(dayIndex * 977 + 13);
    const count = weekday === 0 ? 1 + (dayIndex % 2) : 2 + (dayIndex % 3);
    const selectedTimes = [];
    for (let i = 0; i < count; i += 1) {
      const time = times[(dayIndex * 3 + i * 4) % times.length];
      if (!selectedTimes.includes(time)) selectedTimes.push(time);
    }
    selectedTimes.sort();
    const usedTitles = new Set();
    const entries = selectedTimes.map((time, index) =>
      makeSuijiEntry(
        dateKey,
        time,
        dayIndex * 5 + index,
        pool,
        rng,
        usedTitles,
      ),
    );
    const filePath = path.join(
      root,
      `2026-${dateKey.slice(5, 7)}`,
      `${dateKey}.md`,
    );
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, renderSuijiDay(entries) + "\n", "utf8");
    entryCount += entries.length;
    dayCount += 1;
  }
  return { dayCount, entryCount };
}

function taskLine(task) {
  const box = task.checked ? "x" : " ";
  const tagPart = task.tags?.length
    ? " " + task.tags.map((tag) => `#${tag}`).join(" ")
    : "";
  const datePart = [
    task.startDate ? `@start ${task.startDate}` : "",
    task.dueDate ? `@due ${task.dueDate}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return `- [${box}] ${task.text}${tagPart}${datePart ? " " + datePart : ""}`;
}

function taskGroups(month) {
  if (month === "2026-09") {
    return [
      {
        title: "工作与项目",
        tasks: [
          { text: "整理 Q3 项目复盘材料，补齐关键指标口径", tags: ["工作", "复盘"], dueDate: "2026-09-04 18:00", checked: true },
          { text: "完成新版首页信息架构评审", tags: ["产品", "评审"], startDate: "2026-09-02", dueDate: "2026-09-05", checked: true },
          { text: "与数据团队核对用户分层定义", tags: ["数据", "工作"], startDate: "2026-09-07", dueDate: "2026-09-09", checked: true },
          { text: "输出 9 月产品路线图初稿", tags: ["产品", "文档"], dueDate: "2026-09-11", checked: false },
          { text: "组织一次跨部门需求澄清会", tags: ["会议", "产品"], startDate: "2026-09-14 10:00", dueDate: "2026-09-14 11:30", checked: true },
          { text: "完成客户访谈提纲与招募名单", tags: ["研究", "工作"], dueDate: "2026-09-18", checked: true },
        ],
      },
      {
        title: "学习与阅读",
        tasks: [
          { text: "读完《设计心理学》第 1-3 章", tags: ["阅读", "学习"], dueDate: "2026-09-08", checked: true },
          { text: "整理算法复杂度分析的课堂笔记", tags: ["学习", "技术"], startDate: "2026-09-09", dueDate: "2026-09-12", checked: true },
          { text: "完成一门数据分析课程的第二章练习", tags: ["学习", "数据"], startDate: "2026-09-15", dueDate: "2026-09-20", checked: false },
          { text: "写一篇 800 字读书笔记", tags: ["阅读", "写作"], dueDate: "2026-09-26", checked: false },
        ],
      },
      {
        title: "生活与健康",
        tasks: [
          { text: "预约年度体检", tags: ["健康", "生活"], dueDate: "2026-09-03", checked: true },
          { text: "每周三次有氧训练", tags: ["健康"], startDate: "2026-09-01", dueDate: "2026-09-30", checked: true },
          { text: "整理书房与旧文件", tags: ["生活"], dueDate: "2026-09-21", checked: false },
          { text: "给家里换一盆绿植", tags: ["生活"], dueDate: "2026-09-27", checked: true },
        ],
      },
    ];
  }
  if (month === "2026-10") {
    return [
      {
        title: "工作与项目",
        tasks: [
          { text: "发布 2.3 版本并完成灰度观察", tags: ["工作", "发布"], startDate: "2026-10-08 09:30", dueDate: "2026-10-10 18:00", checked: true },
          { text: "整理灰度期间的用户反馈", tags: ["产品", "数据"], dueDate: "2026-10-12", checked: true },
          { text: "完成第四季度 OKR 对齐", tags: ["工作", "复盘"], startDate: "2026-10-13", dueDate: "2026-10-15", checked: true },
          { text: "撰写竞品分析报告", tags: ["研究", "文档"], dueDate: "2026-10-20", checked: false },
          { text: "准备行业峰会的分享材料", tags: ["工作", "演讲"], startDate: "2026-10-19", dueDate: "2026-10-23", checked: true },
          { text: "和财务核对项目预算", tags: ["财务", "工作"], dueDate: "2026-10-28 15:00", checked: false },
        ],
      },
      {
        title: "学习与阅读",
        tasks: [
          { text: "完成《统计学》第 4-6 章习题", tags: ["学习", "数据"], dueDate: "2026-10-11", checked: true },
          { text: "整理一次设计系统分享的提纲", tags: ["设计", "学习"], startDate: "2026-10-14", dueDate: "2026-10-17", checked: true },
          { text: "阅读三篇关于用户留存的论文", tags: ["阅读", "研究"], dueDate: "2026-10-25", checked: false },
          { text: "把课程笔记迁移到QNote", tags: ["学习", "复盘"], dueDate: "2026-10-30", checked: false },
        ],
      },
      {
        title: "生活与健康",
        tasks: [
          { text: "安排一次周末短途旅行", tags: ["生活", "旅行"], startDate: "2026-10-16", dueDate: "2026-10-18", checked: true },
          { text: "完成第二次体能评估", tags: ["健康"], dueDate: "2026-10-22", checked: true },
          { text: "给父母买换季衣物", tags: ["家庭", "生活"], dueDate: "2026-10-24", checked: false },
          { text: "整理秋季衣橱", tags: ["生活"], dueDate: "2026-10-31", checked: true },
        ],
      },
    ];
  }
  return [
    {
      title: "逾期与今日",
      tasks: [
        { text: "补齐 11 月项目周报的指标说明", tags: ["工作", "文档"], dueDate: "2026-11-15", checked: false },
        { text: "回复合作方的合同修改意见", tags: ["工作", "沟通"], dueDate: "2026-11-20 17:00", checked: false },
        { text: "完成用户访谈的第三轮编码", tags: ["研究", "数据"], dueDate: "2026-11-25", checked: false },
        { text: "提交本月报销单", tags: ["财务", "生活"], dueDate: "2026-11-26", checked: false },
        { text: "确认下周评审会的议程与材料", tags: ["会议", "产品"], dueDate: "2026-11-28 10:30", checked: false },
        { text: "完成 11 月复盘初稿", tags: ["复盘", "工作"], dueDate: "2026-11-28 18:00", checked: false },
        { text: "给团队同步本周风险项", tags: ["工作", "沟通"], dueDate: "2026-11-28 20:00", checked: false },
      ],
    },
    {
      title: "进行中",
      tasks: [
        { text: "推进 2027 年度规划的需求收集", tags: ["工作", "规划"], startDate: "2026-11-10", dueDate: "2026-12-15", checked: false },
        { text: "重构笔记搜索的索引流程", tags: ["技术", "项目"], startDate: "2026-11-18", dueDate: "2026-12-08", checked: false },
        { text: "设计系统第二批组件迁移", tags: ["设计", "项目"], startDate: "2026-11-20", dueDate: "2026-12-20", checked: false },
        { text: "持续更新行业研究资料库", tags: ["研究", "阅读"], startDate: "2026-11-01", dueDate: "2026-12-31", checked: false },
      ],
    },
    {
      title: "计划中",
      tasks: [
        { text: "准备 12 月产品发布会演示脚本", tags: ["产品", "演讲"], startDate: "2026-12-01 09:00", dueDate: "2026-12-05 18:00", checked: false },
        { text: "完成年度阅读清单回顾", tags: ["阅读", "复盘"], dueDate: "2026-12-12", checked: false },
        { text: "预约春节前的家庭旅行", tags: ["家庭", "旅行"], startDate: "2026-12-15", dueDate: "2027-01-10", checked: false },
        { text: "完成一门统计建模课程的结课项目", tags: ["学习", "数据"], startDate: "2026-12-05", dueDate: "2026-12-28", checked: false },
      ],
    },
    {
      title: "无日期与日常",
      tasks: [
        { text: "整理灵感收件箱", tags: ["灵感", "复盘"], checked: false },
        { text: "备份今年的照片与项目文件", tags: ["生活", "技术"], checked: false },
        { text: "给常用的快捷键做一张速查表", tags: ["学习", "技术"], checked: false },
        { text: "整理一份可持续的晨间流程", tags: ["健康", "生活"], checked: false },
        { text: "把旧笔记本里的书摘录入归档", tags: ["阅读", "整理"], checked: false },
        { text: "检查订阅服务并取消不常用项", tags: ["财务", "生活"], checked: true },
        { text: "清理下载目录与重复附件", tags: ["整理", "技术"], checked: true },
      ],
    },
    {
      title: "已完成",
      tasks: [
        { text: "完成 11 月版本发布检查清单", tags: ["工作", "发布"], dueDate: "2026-11-06", checked: true },
        { text: "整理第三季度用户反馈", tags: ["产品", "复盘"], dueDate: "2026-11-08", checked: true },
        { text: "完成一次半程马拉松训练", tags: ["健康"], dueDate: "2026-11-09", checked: true },
        { text: "交付品牌视觉规范初稿", tags: ["设计", "文档"], dueDate: "2026-11-12", checked: true },
        { text: "完成年度保险续费", tags: ["财务", "生活"], dueDate: "2026-11-18", checked: true },
        { text: "读完《思考，快与慢》", tags: ["阅读"], dueDate: "2026-11-22", checked: true },
        { text: "完成团队一对一沟通", tags: ["工作", "沟通"], dueDate: "2026-11-24", checked: true },
        { text: "整理 11 月照片与素材", tags: ["生活", "整理"], dueDate: "2026-11-27", checked: true },
      ],
    },
  ];
}

async function generateTasks() {
  const dir = path.join(LIBRARY_ROOT, "Tasks");
  await fs.mkdir(dir, { recursive: true });
  const months = ["2026-09", "2026-10", "2026-11"];
  let taskCount = 0;
  for (const month of months) {
    const groups = taskGroups(month);
    const lines = [`# ${month} 任务`, ""];
    for (const group of groups) {
      lines.push(`## ${group.title}`, "");
      for (const task of group.tasks) {
        lines.push(taskLine(task));
        taskCount += 1;
      }
      lines.push("");
    }
    await fs.writeFile(path.join(dir, `${month}.md`), lines.join("\n"), "utf8");
  }
  return taskCount;
}

function dailyTasksFor(dateKey, index, rng) {
  const pool = [
    { text: "整理今日会议要点并同步给相关同事", tags: ["工作"] },
    { text: "推进一件最重要的事，其他任务延后", tags: ["工作", "复盘"] },
    { text: "阅读 30 分钟并记录三条要点", tags: ["阅读", "学习"] },
    { text: "完成 20 分钟有氧或力量训练", tags: ["健康"] },
    { text: "清理收件箱与桌面", tags: ["整理", "生活"] },
    { text: "写一段当天的工作复盘", tags: ["复盘"] },
    { text: "联系一位久未沟通的朋友", tags: ["生活", "家庭"] },
    { text: "核对一项数据口径并记录来源", tags: ["数据", "工作"] },
    { text: "把灵感收件箱里的内容归类", tags: ["灵感", "整理"] },
    { text: "准备明天要用的材料", tags: ["工作", "计划"] },
  ];
  const count = 2 + (index % 2);
  const chosen = [];
  for (let i = 0; i < count; i += 1) {
    const item = pool[(index * 3 + i * 2) % pool.length];
    if (!chosen.some((task) => task.text === item.text)) chosen.push(item);
  }
  return chosen.map((item, i) => ({
    text: item.text,
    tags: item.tags,
    checked: dateKey < TODAY ? (index + i) % 4 !== 0 : false,
  }));
}

const DAILY_OPENINGS = [
  "今天把注意力放在少数几件真正重要的事情上。",
  "今天刻意留出了两段不被打断的时间。",
  "今天先从最难的一件事开始，其余任务顺延。",
  "今天把会议压缩到最短，把整块时间还给深度工作。",
  "今天在输入和输出之间做了更明确的切换。",
  "今天先确认目标，再决定具体做什么。",
  "今天的节奏比平时慢一些，但完成度更高。",
  "今天把待办清单删掉了一半，只留下真正重要的。",
];

function renderDailyNote(dateKey, index, articleMap) {
  const weekday = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"][
    weekdayOf(dateKey)
  ];
  const pool = sentencePool(articleMap);
  const source = pool[(index * 7) % Math.max(1, pool.length)];
  const tasks = dailyTasksFor(dateKey, index, mulberry32(index + 7));
  const blocks = [
    heading(1, `${dateKey} ${weekday}`),
    heading(2, "今日聚焦 · Top 3"),
    taskList(tasks),
    heading(2, "记录与复盘"),
    paragraph(
      `${DAILY_OPENINGS[index % DAILY_OPENINGS.length]}${source ? `读《${source.title}》时看到：${source.text}` : "在阅读与整理之间保持了一点留白。"}`,
    ),
    paragraph(
      REFLECTIONS[index % REFLECTIONS.length],
      index % 4 === 0 ? { textAlign: "center" } : undefined,
    ),
  ];
  if (index % 5 === 0) {
    blocks.push(blockquote(QUOTES[index % QUOTES.length]));
  }
  if (index % 7 === 0) {
    blocks.push(
      callout("tip", [
        paragraph("明天的第一件事：先确认目标，再打开消息列表。"),
      ]),
    );
  }
  return { type: "doc", content: blocks };
}

async function generateDailyNotes(articleMap) {
  const dir = path.join(LIBRARY_ROOT, "每日笔记");
  await fs.mkdir(dir, { recursive: true });
  const dates = dateRange("2026-09-01", TODAY);
  let count = 0;
  for (let index = 0; index < dates.length; index += 1) {
    const dateKey = dates[index];
    const weekday = weekdayOf(dateKey);
    if (weekday === 0) continue;
    if (weekday === 6 && index % 3 === 0) continue;
    const doc = renderDailyNote(dateKey, index, articleMap);
    await writeQn(path.join(dir, `${dateKey}.qn`), doc.content);
    count += 1;
  }
  return count;
}

/* ------------------------------------------------------------------ */
/* 文件写入与索引                                                      */
/* ------------------------------------------------------------------ */

async function writeQn(filePath, blocks) {
  const document = {
    format: "qingji",
    version: 1,
    content: { type: "doc", content: blocks },
  };
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(
    filePath,
    JSON.stringify(document, null, 2) + "\n",
    "utf8",
  );
}

function noteFileName(note, index) {
  return `${String(index + 1).padStart(2, "0")}-${note.title}（${note.lengthLabel}）.qn`;
}

async function generateFileNotes(folder, articleMap) {
  const folderDir = path.join(TEST_DIR, folder.id);
  await fs.mkdir(folderDir, { recursive: true });
  await writeFolderImages(folder);

  const usedTitles = new Set();
  const noteFiles = folder.notes.map((note, index) => ({
    title: note.title,
    filename: noteFileName(note, index),
  }));

  // 先按题目分配主条目，再按字数缺口从大到小补充备用条目，
  // 避免短笔记过早吃掉长笔记需要的正文。
  const selections = folder.notes.map((note) =>
    selectArticles(note, articleMap, usedTitles),
  );
  const backupCandidates = [...articleMap.values()].filter(
    (article) => article.paragraphs.length > 0,
  );
  const goals = folder.notes.map((note) => {
    const multiplier =
      note.target <= 5000
        ? 1.6
        : note.target <= 10000
          ? 1.45
          : note.target <= 15000
            ? 1.3
            : note.target <= 20000
              ? 1.2
              : 1.1;
    return Math.round(note.target * multiplier + 1600);
  });
  const needy = folder.notes
    .map((note, index) => ({
      index,
      ratio: (goals[index] - availableChars(selections[index])) / note.target,
    }))
    .filter((item) => item.ratio > 0)
    .sort((a, b) => b.ratio - a.ratio);
  let backupIndex = 0;
  let progressed = true;
  while (progressed && backupIndex < backupCandidates.length) {
    progressed = false;
    for (const item of needy) {
      const current = availableChars(selections[item.index]);
      if (current >= goals[item.index]) continue;
      while (
        backupIndex < backupCandidates.length &&
        usedTitles.has(backupCandidates[backupIndex].title)
      ) {
        backupIndex += 1;
      }
      if (backupIndex >= backupCandidates.length) break;
      const candidate = backupCandidates[backupIndex];
      backupIndex += 1;
      selections[item.index].push(candidate);
      usedTitles.add(candidate.title);
      progressed = true;
    }
  }

  const results = [];
  for (let index = 0; index < folder.notes.length; index += 1) {
    const note = folder.notes[index];
    const articles = selections[index];
    const rng = mulberry32(1000 + index * 97 + folder.id.length * 13);
    const context = {
      folderId: folder.id,
      assetPrefix: "assets",
      noteIndex: index,
      selfFilename: note.filename || noteFiles[index].filename,
      siblings: noteFiles,
    };
    const { blocks, actual } = buildNoteDocument(note, articles, context, rng);
    const filePath = path.join(folderDir, noteFiles[index].filename);
    await writeQn(filePath, blocks);
    results.push({
      folder: folder.id,
      file: noteFiles[index].filename,
      target: note.target,
      actual,
      diff: actual - note.target,
      blocks: blocks.length,
    });
    console.log(
      `  ${folder.id} / ${noteFiles[index].filename}：目标 ${note.target}，实际 ${actual}（${actual - note.target >= 0 ? "+" : ""}${actual - note.target}）`,
    );
  }
  return results;
}

async function generateIndex(folderNoteFiles) {
  const allCards = folderNoteFiles.flatMap((folder) =>
    folder.slice(0, 2).map((item) => ({
      title: `${folder[0]?.folderLabel || ""} · ${item.title}`.replace(/^ · /, ""),
      filename: `${item.folderId}/${item.filename}`,
    })),
  );
  const blocks = [
    heading(1, "TestData 测试数据索引"),
    paragraph([
      textNode("这是QNote的完整测试数据库，覆盖"),
      textNode("长文档、富文本、闪念、任务、日历与标签", [
        { type: "bold" },
      ]),
      textNode("等场景。文件数据位于 TestData 下的三个主题文件夹中。"),
    ]),
    callout("important", [
      paragraph(
        "注意：闪念、任务与每日笔记使用应用固定目录（随记/、Tasks/、每日笔记/），因此它们位于笔记库根目录，而不是 TestData 内部；这样才能被对应页面识别。",
      ),
    ]),
    heading(2, "文件数据"),
    table([
      ["文件夹", "篇数", "字数档位"],
      ["01-计算机科学", "6", "3000 / 5000 / 1万 / 1.5万 / 2万 / 3万"],
      ["02-产品与设计", "6", "3000 / 5000 / 1万 / 1.5万 / 2万 / 3万"],
      ["03-商业与研究", "6", "3000 / 5000 / 1万 / 1.5万 / 2万 / 3万"],
    ]),
    heading(2, "快速入口"),
    pageGrid(allCards.slice(0, 6), 2),
    heading(2, "测试清单"),
    taskList([
      { text: "打开 3 万字笔记，检查目录与滚动性能", checked: false, dueDate: "2026-11-29" },
      { text: "逐项检查加粗、划线、高亮、表格、代码块与问答块", checked: false, dueDate: "2026-11-30" },
      { text: "在闪念页筛选 9-11 月记录", checked: false, dueDate: "2026-12-01" },
      { text: "在任务页检查逾期、今天、进行中与计划中分组", checked: false, dueDate: "2026-12-02" },
    ]),
    heading(2, "标签与收藏"),
    paragraph(
      "在「设置 → 关于」的 DEV 区域点击「导入 TestData 标签与收藏」，即可把 TestData/.qingji-test-meta.json 中的 10 个标签与收藏写入当前笔记库。",
    ),
    paragraph(
      "数据生成日期：2026-11-28。正文来源：中文维基百科公开条目（CC BY-SA 4.0），仅用于本地测试。",
      { caption: true },
    ),
  ];
  await writeQn(path.join(TEST_DIR, "00-TestData-索引.qn"), blocks);
  return docTextLength(blocks);
}

function buildMeta(fileNotes, folderNoteFiles) {
  const fileTags = {
    "00-TestData-索引.qn": ["灵感", "复盘"],
  };
  const favorites = [
    {
      path: "00-TestData-索引.qn",
      name: "00-TestData-索引",
      folder: "",
      format: "qingji",
    },
  ];

  for (const item of fileNotes) {
    const { folderId, filename, index } = item;
    if (folderId === "01-计算机科学") {
      const tags = ["计算机科学", "技术笔记"];
      if (index % 2 === 0) tags.push("阅读");
      if (index === 2) tags.push("方法论");
      if (index === 3) tags.push("项目管理");
      if (index === 4) tags.push("数据分析");
      if (index === 5) tags.push("复盘");
      fileTags[`${folderId}/${filename}`] = tags;
    } else if (folderId === "02-产品与设计") {
      const tags = ["产品设计"];
      if (index === 1) tags.push("阅读");
      if (index === 2) tags.push("方法论");
      if (index === 4) tags.push("灵感");
      if (index === 5) tags.push("项目管理");
      if (index === 3) tags.push("技术笔记");
      fileTags[`${folderId}/${filename}`] = tags;
    } else {
      const tags = ["商业研究"];
      if (index === 1) tags.push("阅读");
      if (index === 3) tags.push("数据分析");
      if (index === 4) tags.push("项目管理");
      if (index === 5) tags.push("方法论");
      fileTags[`${folderId}/${filename}`] = tags;
    }
  }

  for (const folder of folderNoteFiles) {
    const preferred = folder[Math.min(2, folder.length - 1)];
    if (!preferred) continue;
    favorites.push({
      path: `${preferred.folderId}/${preferred.filename}`,
      name: preferred.filename.replace(/\.qn$/, ""),
      folder: preferred.folderId,
      format: "qingji",
    });
  }
  const longNote = fileNotes.find(
    (item) => item.folderId === "03-商业与研究" && item.index === 5,
  );
  if (longNote) {
    favorites.push({
      path: `${longNote.folderId}/${longNote.filename}`,
      name: longNote.filename.replace(/\.qn$/, ""),
      folder: longNote.folderId,
      format: "qingji",
    });
  }

  return {
    base: "TestData",
    generatedAt: new Date().toISOString(),
    today: TODAY,
    note: "在应用「设置 → 关于」的 DEV 区域导入标签与收藏；路径相对 TestData 目录。",
    poolTags: POOL_TAGS,
    fileTags,
    favorites,
  };
}

/* ------------------------------------------------------------------ */
/* 主流程                                                              */
/* ------------------------------------------------------------------ */

async function main() {
  console.log(`笔记库根目录：${LIBRARY_ROOT}`);
  try {
    await fs.access(TEST_DIR);
    if (!FORCE) {
      console.error(
        `\nTestData 已存在：${TEST_DIR}\n如需重新生成，请加 --force（会覆盖 TestData 目录）。`,
      );
      process.exit(1);
    }
    await fs.rm(TEST_DIR, { recursive: true, force: true });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await fs.mkdir(TEST_DIR, { recursive: true });

  const fileNotes = [];
  const allFileNotes = [];
  const folderNoteFiles = [];
  let mergedArticles = new Map();

  for (const folder of FOLDERS) {
    const articleMap = await fetchFolderArticles(folder);
    for (const value of articleMap.values()) value.folderId = folder.id;
    for (const [key, value] of articleMap) mergedArticles.set(key, value);
    const results = await generateFileNotes(folder, articleMap);
    fileNotes.push(...results);
    const files = folder.notes.map((note, index) => ({
      folderId: folder.id,
      folderLabel: folder.label,
      title: note.title,
      filename: noteFileName(note, index),
      index,
    }));
    allFileNotes.push(...files);
    folderNoteFiles.push(files);
  }

  const indexLength = await generateIndex(folderNoteFiles);
  console.log(`  索引页：${indexLength} 字`);

  const suiji = await generateSuiji(mergedArticles);
  console.log(
    `随记：${suiji.dayCount} 天，${suiji.entryCount} 条闪念`,
  );

  const taskCount = await generateTasks();
  console.log(`任务库：${taskCount} 条任务`);

  const dailyCount = await generateDailyNotes(mergedArticles);
  console.log(`每日笔记：${dailyCount} 篇`);

  const meta = buildMeta(allFileNotes, folderNoteFiles);
  meta.stats = {
    fileNotes: fileNotes.length,
    index: 1,
    suijiDays: suiji.dayCount,
    suijiEntries: suiji.entryCount,
    tasks: taskCount,
    dailyNotes: dailyCount,
  };
  await fs.writeFile(
    path.join(TEST_DIR, ".qingji-test-meta.json"),
    JSON.stringify(meta, null, 2) + "\n",
    "utf8",
  );

  console.log("\n生成结果：");
  for (const item of fileNotes) {
    const ratio = ((item.actual / item.target) * 100).toFixed(1);
    console.log(
      `  ${item.folder}/${item.file}  ${item.actual} 字（目标 ${item.target}，${ratio}%）`,
    );
  }
  console.log(`\n完成：${TEST_DIR}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
