/**
 * 把一条闪念渲染成适合手机 / 小红书 / 朋友圈分享的极简卡片图（Canvas → PNG dataURL）。
 * 不依赖 DOM 截图，桌面端与移动端 WebView 都能稳定生成。
 *
 * 长内容策略：正文与碎碎念不再截断，内容有多长就排多长，直接生成一张长图。
 * 只有单张高度超过安全上限（750×16000，约一万字）时才按内容分页，
 * 页脚标注 n/N，避免移动端 WebView 生成超大位图失败。
 */
import { normalizeFullWidthMarkdownLine, stripInlineSuijiTags } from "./suiji";

export type SuijiShareThemeId =
  | "paper"
  | "cream"
  | "mist"
  | "midnight"
  | "x-dark"
  | "x-light"
  | "x-dim"
  | "x-warm";

export type SuijiShareThemeOption = {
  id: SuijiShareThemeId;
  label: string;
  swatch: string;
};

export const SUIJI_SHARE_THEMES: SuijiShareThemeOption[] = [
  { id: "paper", label: "素白", swatch: "#FFFFFF" },
  { id: "cream", label: "米纸", swatch: "#FAF5EC" },
  { id: "mist", label: "柔雾", swatch: "#EBF2FD" },
  { id: "midnight", label: "暗夜", swatch: "#1B1E26" },
  { id: "x-dark", label: "黑", swatch: "#000000" },
  { id: "x-light", label: "白", swatch: "#FFFFFF" },
  { id: "x-dim", label: "夜蓝", swatch: "#15202B" },
  { id: "x-warm", label: "暖纸", swatch: "#FBF9F5" },
];

type ThemePalette = {
  layout?: "card" | "twitter";
  bg: string;
  bgEnd?: string;
  card: string;
  cardBorder: string;
  shadow: string;
  ink: string;
  replyInk: string;
  muted: string;
  accent: string;
  hairline: string;
  tagBg: string;
  tagInk: string;
  footer: string;
};

const PALETTES: Record<SuijiShareThemeId, ThemePalette> = {
  paper: {
    bg: "#F6F7F9",
    card: "#FFFFFF",
    cardBorder: "#EAEDF2",
    shadow: "rgba(15, 23, 42, 0.06)",
    ink: "#1D2432",
    replyInk: "#434C5E",
    muted: "#8C95A6",
    accent: "#3B6CF5",
    hairline: "#EEF1F6",
    tagBg: "#F2F5FA",
    tagInk: "#4A5975",
    footer: "#AEB6C4",
  },
  cream: {
    bg: "#F3ECE1",
    card: "#FDFBF7",
    cardBorder: "#EAE0D0",
    shadow: "rgba(74, 56, 32, 0.07)",
    ink: "#2F261D",
    replyInk: "#594B3C",
    muted: "#9A8B78",
    accent: "#B87A3D",
    hairline: "#EFE7DB",
    tagBg: "#F5EDE1",
    tagInk: "#7B5E3F",
    footer: "#B4A593",
  },
  mist: {
    bg: "#E6EFFC",
    bgEnd: "#F4EDF9",
    card: "rgba(255, 255, 255, 0.94)",
    cardBorder: "rgba(255, 255, 255, 0.85)",
    shadow: "rgba(38, 66, 132, 0.09)",
    ink: "#1B2336",
    replyInk: "#445069",
    muted: "#808DA6",
    accent: "#3B6CF5",
    hairline: "#EDF1F8",
    tagBg: "#EEF3FF",
    tagInk: "#2E56C7",
    footer: "#9CA8BE",
  },
  midnight: {
    bg: "#12151C",
    card: "#1B1F29",
    cardBorder: "#2A303E",
    shadow: "rgba(0, 0, 0, 0.36)",
    ink: "#ECEFF5",
    replyInk: "#C3CBD8",
    muted: "#7D8799",
    accent: "#7AA2FF",
    hairline: "#272D3B",
    tagBg: "#252B38",
    tagInk: "#A8B8D8",
    footer: "#5F687A",
  },
  "x-dark": {
    layout: "twitter",
    bg: "#000000",
    card: "#000000",
    cardBorder: "#2F3336",
    shadow: "transparent",
    ink: "#E7E9EA",
    replyInk: "#D6D9DB",
    muted: "#71767B",
    accent: "#1D9BF0",
    hairline: "#2F3336",
    tagBg: "#16181C",
    tagInk: "#1D9BF0",
    footer: "#71767B",
  },
  "x-light": {
    layout: "twitter",
    bg: "#FFFFFF",
    card: "#FFFFFF",
    cardBorder: "#EFF3F4",
    shadow: "transparent",
    ink: "#0F1419",
    replyInk: "#272C30",
    muted: "#536471",
    accent: "#1D9BF0",
    hairline: "#EFF3F4",
    tagBg: "#F7F9F9",
    tagInk: "#1D9BF0",
    footer: "#536471",
  },
  "x-dim": {
    layout: "twitter",
    bg: "#15202B",
    card: "#15202B",
    cardBorder: "#38444D",
    shadow: "transparent",
    ink: "#F7F9F9",
    replyInk: "#E1E8ED",
    muted: "#8B98A5",
    accent: "#1D9BF0",
    hairline: "#38444D",
    tagBg: "#1E2732",
    tagInk: "#1D9BF0",
    footer: "#8B98A5",
  },
  "x-warm": {
    layout: "twitter",
    bg: "#FBF9F5",
    card: "#FBF9F5",
    cardBorder: "#E8E2D6",
    shadow: "transparent",
    ink: "#1E1B18",
    replyInk: "#3D3730",
    muted: "#78716C",
    accent: "#1D9BF0",
    hairline: "#E8E2D6",
    tagBg: "#F3EFE7",
    tagInk: "#1D9BF0",
    footer: "#78716C",
  },
};

// 750px 宽（手机 2x 高清竖屏标准），轻巧精致、适合小红书 3:4 与朋友圈阅读
const WIDTH = 750;
const MARGIN = 34;
const CARD_PAD_X = 48;
const CARD_PAD_Y = 46;
const CARD_W = WIDTH - MARGIN * 2;
const CONTENT_W = CARD_W - CARD_PAD_X * 2;

const FONT_STACK =
  '"PingFang SC", "Noto Sans SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

/**
 * 单张长图高度上限。750 × 16000 ≈ 1200 万像素，
 * 桌面 WebKit 与 Android WebView 都能稳定完成编码；超过则按内容分页。
 */
// 单张最高 6800px，避免部分安卓 WebView / 移动 GPU 纹理上限导致 toDataURL 返回空图
export const SUIJI_SHARE_MAX_PAGE_HEIGHT = 6800;

/** 卡片风格（paper/cream/mist/midnight）的排版尺寸 */
const CARD = {
  bodySize: 30,
  bodyLineHeight: 50,
  quoteSize: 20,
  quoteLineHeight: 32,
  quotePadY: 20,
  quoteGap: 22,
  /** 引用只做摘要，避免被引用的长文挤占整页 */
  quoteMaxLines: 6,
  replySize: 24,
  replyLineHeight: 38,
  replyStampH: 26,
  replyGap: 14,
  replySectionH: 82,
  headerH: 74,
  footerH: 68,
  tagGapTop: 14,
  tagChipH: 38,
  tagRowGap: 10,
};

/** 推特/X 风格（x-*）的排版尺寸 */
const TWITTER = {
  padX: 48,
  padY: 44,
  bodySize: 33,
  bodyLineHeight: 52,
  quoteSize: 22,
  quoteLineHeight: 34,
  quotePadY: 32,
  quoteGap: 24,
  quoteMaxLines: 6,
  replySize: 25,
  replyLineHeight: 40,
  replyStampH: 30,
  replyGap: 18,
  replySectionH: 44,
  headerH: 88,
  footerH: 48,
  tagGapTop: 14,
  tagLineHeight: 34,
};

/**
 * 去掉 Markdown 记号，得到适合阅读/复制的纯文本。
 * 闪念正文会把 `#话题` 交给标签胶囊展示，默认剥离；碎碎念不挂标签，需要保留原文。
 */
export function suijiPlainText(
  content: string,
  options: { stripTags?: boolean } = {},
): string {
  const stripTags = options.stripTags ?? true;
  return content
    .split(/\r?\n/)
    .map((rawLine) => {
      const line = normalizeFullWidthMarkdownLine(rawLine).trimEnd();
      if (!line.trim()) return "";
      if (/^(?:---+|\*\*\*+|___+)$/.test(line.trim())) return "";
      const todo = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/);
      if (todo) {
        return `${todo[1].toLowerCase() === "x" ? "✓" : "○"} ${todo[2]}`;
      }
      const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
      if (bullet) return `· ${bullet[1]}`;
      return line
        .replace(/^\s*#{1,6}\s+/, "")
        .replace(/^\s*>\s?/, "")
        .replace(/\*\*|__|~~|==|`/g, "")
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1");
    })
    .map((line) => (stripTags ? stripInlineSuijiTags(line) : line).trim())
    .filter((line, idx, arr) => line !== "" || (idx > 0 && idx < arr.length - 1))
    .join("\n")
    .trim();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const safeW = Math.max(0, w);
  const safeH = Math.max(0, h);
  const radius = Math.max(0, Math.min(r, safeW / 2, safeH / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + safeW - radius, y);
  ctx.quadraticCurveTo(x + safeW, y, x + safeW, y + radius);
  ctx.lineTo(x + safeW, y + safeH - radius);
  ctx.quadraticCurveTo(x + safeW, y + safeH, x + safeW - radius, y + safeH);
  ctx.lineTo(x + radius, y + safeH);
  ctx.quadraticCurveTo(x, y + safeH, x, y + safeH - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const out: string[] = [];
  for (const rawParagraph of text.split("\n")) {
    if (!rawParagraph) {
      out.push("");
      continue;
    }
    const bullet = rawParagraph.match(/^([·•])\s+/);
    const marker = bullet ? `${bullet[1]} ` : "";
    const indent = bullet ? "   " : "";
    const paragraph = bullet
      ? rawParagraph.slice(bullet[0].length)
      : rawParagraph;

    let line = marker;
    let lastBreak = -1;
    const isWordChar = (c: string) => /[A-Za-z0-9]/.test(c);
    for (const char of paragraph) {
      const next = line + char;
      if (ctx.measureText(next).width > maxWidth && line !== marker) {
        if (isWordChar(char) && isWordChar(line[line.length - 1] ?? "")) {
          let wordStart = line.length;
          while (wordStart > 0 && isWordChar(line[wordStart - 1]))
            wordStart--;
          if (wordStart > 0) {
            out.push(line.slice(0, wordStart).trimEnd());
            line = indent + line.slice(wordStart) + char;
            lastBreak = -1;
            continue;
          }
        }
        if (lastBreak > 0 && line.length - lastBreak <= 2) {
          out.push(line.slice(0, lastBreak).trimEnd());
          line = indent + line.slice(lastBreak).trimStart() + char;
        } else {
          out.push(line.trimEnd());
          line = indent + char;
        }
        lastBreak = -1;
      } else {
        line = next;
        if (char === " " || /[，。；：、！？,.;:!?]/.test(char)) {
          lastBreak = line.length;
        }
      }
    }
    if (line.trim()) out.push(line.trimEnd());
  }
  return out;
}

function formatDateLabel(date: string): string {
  const [y, m, d] = date.split("-");
  return `${Number(y)}年${Number(m)}月${Number(d)}日`;
}

function formatShortReplyStamp(ts: string): string {
  // YYYY-MM-DD HH:mm -> MM-DD HH:mm
  return ts.length >= 16 ? ts.slice(5, 16) : ts;
}

type TagCell = { label: string; x: number; w: number };

/** 把标签按可用宽度折成多行，避免标签多时被静默丢掉。 */
function layoutTagCells(
  ctx: CanvasRenderingContext2D,
  labels: string[],
  maxWidth: number,
  gap: number,
  padWidth: number,
): TagCell[][] {
  const rows: TagCell[][] = [];
  let row: TagCell[] = [];
  let x = 0;
  for (const label of labels) {
    const w = ctx.measureText(label).width + padWidth;
    if (row.length > 0 && x + w > maxWidth) {
      rows.push(row);
      row = [];
      x = 0;
    }
    row.push({ label, x, w });
    x += w + gap;
  }
  if (row.length > 0) rows.push(row);
  return rows;
}

/** 长图分页的最小单元：height 是自身高度，sectionExtra 是区块首项额外占用的高度。 */
export type ShareFlowItem = { height: number; sectionExtra?: number };

/**
 * 按页预算把内容单元贪心装页，返回每页装下的单元个数（顺序与入参一致）。
 * - 每页先扣掉固定外框 fixedHeight，首页再额外扣 firstPageExtra（如引文）；
 * - sectionExtra 只在「本页还没出现过该区块」时计入，保证每页的碎碎念标题只出现一次；
 * - 单个单元比整页预算还高时也会独占一页，任何内容都不会被丢弃。
 */
export function paginateShareFlow(
  items: ShareFlowItem[],
  pageBudget: number,
  fixedHeight: number,
  firstPageExtra = 0,
): number[] {
  const counts: number[] = [];
  let index = 0;
  let firstPage = true;
  while (index < items.length) {
    let used = fixedHeight + (firstPage ? firstPageExtra : 0);
    let sectionStarted = false;
    let count = 0;
    while (index + count < items.length) {
      const item = items[index + count];
      const extra =
        item.sectionExtra && !sectionStarted ? item.sectionExtra : 0;
      if (count > 0 && used + extra + item.height > pageBudget) break;
      used += extra + item.height;
      if (item.sectionExtra) sectionStarted = true;
      count += 1;
    }
    counts.push(count);
    index += count;
    firstPage = false;
  }
  return counts;
}

/**
 * 正文/碎碎念区块的精确高度：空行按行高的固定比例收缩，
 * 与绘制时的实际推进保持一致，分页预算才不会算多。
 */
function linesBlockHeight(
  lines: string[],
  lineHeight: number,
  blankRatio: number,
): number {
  const blank = Math.round(lineHeight * blankRatio);
  let height = 0;
  for (const line of lines) height += line ? lineHeight : blank;
  return height;
}

export type SuijiShareReply = {
  timestamp: string;
  content: string;
};

export type SuijiShareInput = {
  date: string;
  time: string;
  content: string;
  tags: string[];
  theme?: SuijiShareThemeId;
  replies?: SuijiShareReply[];
  includeReplies?: boolean;
  /** 单条碎碎念分享时，附带所属闪念的正文引用 */
  quote?: string;
};

type ReplyLayout = { stamp: string; lines: string[] };

type CardPage = {
  bodyLines: string[];
  quoteLines: string[];
  tags: string[];
  replies: ReplyLayout[];
  pageIndex: number;
  pageTotal: number;
};

type TwitterPage = {
  bodyLines: string[];
  quoteLines: string[];
  tags: string[];
  replies: ReplyLayout[];
  pageIndex: number;
  pageTotal: number;
};

function takeExcerpt(lines: string[], maxLines: number): string[] {
  if (lines.length <= maxLines) return lines;
  const next = lines.slice(0, maxLines);
  next[next.length - 1] = `${next[next.length - 1].slice(0, -1)}…`;
  return next;
}

/* ---------------- 卡片风格：排版与分页 ---------------- */

function layoutCardPages(
  ctx: CanvasRenderingContext2D,
  input: SuijiShareInput,
): CardPage[] {
  const bodyText = suijiPlainText(input.content) || "（空白闪念）";
  ctx.font = `400 ${CARD.bodySize}px ${FONT_STACK}`;
  const bodyLines = wrapLines(ctx, bodyText, CONTENT_W);

  const quoteText = input.quote ? suijiPlainText(input.quote) : "";
  ctx.font = `400 ${CARD.quoteSize}px ${FONT_STACK}`;
  const quoteLines = quoteText
    ? takeExcerpt(
        wrapLines(ctx, quoteText, CONTENT_W - 34),
        CARD.quoteMaxLines,
      )
    : [];

  const activeReplies =
    input.includeReplies && input.replies && input.replies.length > 0
      ? input.replies
      : [];
  const replyTextWidth = CONTENT_W - 26;
  ctx.font = `400 ${CARD.replySize}px ${FONT_STACK}`;
  const replyBlocks: ReplyLayout[] = activeReplies.map((r) => ({
    stamp: formatShortReplyStamp(r.timestamp),
    // 碎碎念现在以 Markdown 保存，分享图沿用正文的纯文本化处理，避免把 ** / ` 等记号画进图片
    lines: wrapLines(
      ctx,
      suijiPlainText(r.content, { stripTags: false }) || r.content.trim(),
      replyTextWidth,
    ),
  }));

  const tags = input.tags.slice(0, 10);
  const fixed =
    MARGIN * 2 + CARD_PAD_Y * 2 + CARD.headerH + CARD.footerH;
  const budget = SUIJI_SHARE_MAX_PAGE_HEIGHT;

  // 正文逐行、碎碎念逐条排进同一条内容流，按页预算切分
  const blankLineH = Math.round(CARD.bodyLineHeight * 0.65);
  const flow: ShareFlowItem[] = [
    ...bodyLines.map((line) => ({
      height: line ? CARD.bodyLineHeight : blankLineH,
    })),
    ...replyBlocks.map((block) => ({
      height:
        CARD.replyStampH +
        block.lines.length * CARD.replyLineHeight +
        CARD.replyGap,
      sectionExtra: CARD.replySectionH,
    })),
  ];
  const quoteH =
    quoteLines.length > 0
      ? quoteLines.length * CARD.quoteLineHeight +
        CARD.quotePadY +
        CARD.quoteGap
      : 0;
  const pageCounts = paginateShareFlow(flow, budget, fixed, quoteH);

  const pages: CardPage[] = [];
  let lineIndex = 0;
  let replyIndex = 0;
  for (const count of pageCounts) {
    const takeBody = Math.min(count, bodyLines.length - lineIndex);
    const takeReplies = count - takeBody;
    pages.push({
      bodyLines: bodyLines.slice(lineIndex, lineIndex + takeBody),
      quoteLines: pages.length === 0 ? quoteLines : [],
      tags: [],
      replies: replyBlocks.slice(replyIndex, replyIndex + takeReplies),
      pageIndex: 1,
      pageTotal: 1,
    });
    lineIndex += takeBody;
    replyIndex += takeReplies;
  }

  // 兜底：理论上正文至少一行，这里避免极端输入导致空页崩溃
  if (pages.length === 0) {
    pages.push({
      bodyLines: ["（空白闪念）"],
      quoteLines,
      tags: [],
      replies: [],
      pageIndex: 1,
      pageTotal: 1,
    });
  }

  // 标签贴在最后一页；放不下就单独补一页，避免撑破版面
  if (tags.length > 0) {
    const last = pages[pages.length - 1];
    ctx.font = `500 20px ${FONT_STACK}`;
    const chipsRows = layoutTagCells(
      ctx,
      tags.map((tag) => `# ${tag}`),
      CONTENT_W,
      10,
      26,
    ).length;
    const tagsH =
      CARD.tagGapTop +
      chipsRows * CARD.tagChipH +
      Math.max(0, chipsRows - 1) * CARD.tagRowGap;
    if (cardPageHeight(last) + tagsH > budget) {
      pages.push({
        bodyLines: [],
        quoteLines: [],
        tags,
        replies: [],
        pageIndex: 1,
        pageTotal: 1,
      });
    } else {
      last.tags = tags;
    }
  }

  const total = pages.length;
  return pages.map((page, idx) => ({
    ...page,
    pageIndex: idx + 1,
    pageTotal: total,
  }));
}

function cardPageHeight(page: CardPage): number {
  const bodyH = linesBlockHeight(
    page.bodyLines,
    CARD.bodyLineHeight,
    0.65,
  );
  const quoteH =
    page.quoteLines.length > 0
      ? page.quoteLines.length * CARD.quoteLineHeight +
        CARD.quotePadY +
        CARD.quoteGap
      : 0;
  let repliesH = 0;
  if (page.replies.length > 0) {
    repliesH += CARD.replySectionH;
    for (const item of page.replies) {
      repliesH +=
        CARD.replyStampH + item.lines.length * CARD.replyLineHeight + CARD.replyGap;
    }
  }
  return (
    MARGIN * 2 +
    CARD_PAD_Y * 2 +
    CARD.headerH +
    quoteH +
    bodyH +
    repliesH +
    CARD.footerH
  );
}

/** 卡片风格单页绘制 */
function drawCardPage(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  input: SuijiShareInput,
  palette: ThemePalette,
  page: CardPage,
): string {
  const bodyH = linesBlockHeight(
    page.bodyLines,
    CARD.bodyLineHeight,
    0.65,
  );
  const quoteH =
    page.quoteLines.length > 0
      ? page.quoteLines.length * CARD.quoteLineHeight +
        CARD.quotePadY +
        CARD.quoteGap
      : 0;
  let repliesH = 0;
  if (page.replies.length > 0) {
    repliesH += CARD.replySectionH;
    for (const item of page.replies) {
      repliesH +=
        CARD.replyStampH + item.lines.length * CARD.replyLineHeight + CARD.replyGap;
    }
  }

  ctx.font = `500 20px ${FONT_STACK}`;
  const tagRows = layoutTagCells(
    ctx,
    page.tags.map((tag) => `# ${tag}`),
    CONTENT_W,
    10,
    26,
  );
  const tagsH =
    tagRows.length > 0
      ? CARD.tagGapTop +
        tagRows.length * CARD.tagChipH +
        Math.max(0, tagRows.length - 1) * CARD.tagRowGap
      : 0;

  const idealHeight =
    MARGIN * 2 +
    CARD_PAD_Y * 2 +
    CARD.headerH +
    quoteH +
    bodyH +
    tagsH +
    repliesH +
    CARD.footerH;
  // 高度完全跟着内容走：短内容是一张紧凑卡片，长内容撑成长图
  const height = Math.max(1, Math.round(idealHeight));

  canvas.height = height;
  ctx.textBaseline = "top";

  // 1. 外层画布背景
  if (palette.bgEnd) {
    const grad = ctx.createLinearGradient(0, 0, WIDTH, height);
    grad.addColorStop(0, palette.bg);
    grad.addColorStop(1, palette.bgEnd);
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = palette.bg;
  }
  ctx.fillRect(0, 0, WIDTH, height);

  // 2. 主卡片容器
  const cardH = height - MARGIN * 2;
  ctx.save();
  ctx.shadowColor = palette.shadow;
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  ctx.fillStyle = palette.card;
  roundRect(ctx, MARGIN, MARGIN, CARD_W, cardH, 26);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = palette.cardBorder;
  ctx.lineWidth = 1.5;
  roundRect(ctx, MARGIN, MARGIN, CARD_W, cardH, 26);
  ctx.stroke();

  const left = MARGIN + CARD_PAD_X;
  let y = MARGIN + CARD_PAD_Y;

  // 3. 顶部时间与轻盈标识
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(left + 5, y + 12, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `500 22px ${FONT_STACK}`;
  ctx.fillStyle = palette.muted;
  ctx.fillText(
    `${formatDateLabel(input.date)} · ${input.time}`,
    left + 20,
    y,
  );

  y += 46;
  ctx.strokeStyle = palette.hairline;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(left + CONTENT_W, y);
  ctx.stroke();
  y += 28;

  // 4. 单条碎碎念分享：先画所属闪念的正文引用
  if (page.quoteLines.length > 0) {
    const boxH = page.quoteLines.length * CARD.quoteLineHeight + CARD.quotePadY;
    ctx.fillStyle = palette.tagBg;
    roundRect(ctx, left, y, CONTENT_W, boxH, 12);
    ctx.fill();
    ctx.fillStyle = palette.accent;
    roundRect(ctx, left + 10, y + 10, 3, boxH - 20, 1.5);
    ctx.fill();
    ctx.font = `400 ${CARD.quoteSize}px ${FONT_STACK}`;
    ctx.fillStyle = palette.muted;
    let quoteY = y + 10;
    for (const quoteLine of page.quoteLines) {
      if (quoteLine) ctx.fillText(quoteLine, left + 22, quoteY);
      quoteY += CARD.quoteLineHeight;
    }
    y += boxH + CARD.quoteGap;
  }

  // 5. 闪念正文
  ctx.font = `400 ${CARD.bodySize}px ${FONT_STACK}`;
  ctx.fillStyle = palette.ink;
  for (const line of page.bodyLines) {
    if (!line) {
      y += Math.round(CARD.bodyLineHeight * 0.65);
      continue;
    }
    ctx.fillText(line, left, y);
    y += CARD.bodyLineHeight;
  }

  // 6. 话题标签（轻盈胶囊，多行自动折行）
  if (tagRows.length > 0) {
    y += CARD.tagGapTop;
    ctx.font = `500 20px ${FONT_STACK}`;
    for (let rowIdx = 0; rowIdx < tagRows.length; rowIdx++) {
      const row = tagRows[rowIdx];
      const rowY = y + rowIdx * (CARD.tagChipH + CARD.tagRowGap);
      for (const cell of row) {
        ctx.fillStyle = palette.tagBg;
        roundRect(ctx, left + cell.x, rowY, cell.w, CARD.tagChipH, 19);
        ctx.fill();
        ctx.fillStyle = palette.tagInk;
        ctx.fillText(cell.label, left + cell.x + 13, rowY + 9);
      }
    }
    y +=
      tagRows.length * CARD.tagChipH +
      Math.max(0, tagRows.length - 1) * CARD.tagRowGap;
  }

  // 7. 碎碎念区域（仅在有碎碎念且用户开启时绘制）
  if (page.replies.length > 0) {
    y += 26;
    ctx.strokeStyle = palette.hairline;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + CONTENT_W, y);
    ctx.stroke();
    y += 22;

    ctx.font = `600 20px ${FONT_STACK}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(`碎碎念 · ${page.replies.length}`, left, y);
    y += 34;

    const axisX = left + 6;
    const axisStartY = y + 8;
    let lastDotY = axisStartY;

    // 先算底部圆点位置，画贯穿细轴线
    let probeY = y;
    for (const item of page.replies) {
      lastDotY = probeY + 8;
      probeY +=
        CARD.replyStampH + item.lines.length * CARD.replyLineHeight + CARD.replyGap;
    }
    if (page.replies.length > 1) {
      ctx.strokeStyle = palette.hairline;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(axisX, axisStartY);
      ctx.lineTo(axisX, lastDotY);
      ctx.stroke();
    }

    for (const item of page.replies) {
      // 小圆点
      ctx.fillStyle = palette.card;
      ctx.beginPath();
      ctx.arc(axisX, y + 9, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2;
      ctx.stroke();

      // 时间戳
      ctx.font = `500 18px ${FONT_STACK}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(item.stamp, left + 22, y);
      y += CARD.replyStampH;

      // 碎碎念纯文本
      ctx.font = `400 ${CARD.replySize}px ${FONT_STACK}`;
      ctx.fillStyle = palette.replyInk;
      for (const rLine of item.lines) {
        if (!rLine) {
          y += Math.round(CARD.replyLineHeight * 0.6);
          continue;
        }
        ctx.fillText(rLine, left + 22, y);
        y += CARD.replyLineHeight;
      }
      y += CARD.replyGap;
    }
  }

  // 8. 极简页脚
  const footY = height - MARGIN - CARD_PAD_Y + 6;
  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.fillStyle = palette.footer;
  const footLabel =
    page.pageTotal > 1
      ? `QNote · 闪念 · ${page.pageIndex}/${page.pageTotal}`
      : "QNote · 闪念";
  ctx.fillText(footLabel, left, footY);

  const mark = input.date.replace(/-/g, ".");
  const markW = ctx.measureText(mark).width;
  ctx.fillText(mark, left + CONTENT_W - markW, footY);

  return canvas.toDataURL("image/png");
}

/* ---------------- 推特/X 风格：排版与分页 ---------------- */

function layoutTwitterPages(
  ctx: CanvasRenderingContext2D,
  input: SuijiShareInput,
): TwitterPage[] {
  const contentW = WIDTH - TWITTER.padX * 2;
  const bodyText = suijiPlainText(input.content) || "（空白闪念）";
  ctx.font = `400 ${TWITTER.bodySize}px ${FONT_STACK}`;
  const bodyLines = wrapLines(ctx, bodyText, contentW);

  const quoteText = input.quote ? suijiPlainText(input.quote) : "";
  ctx.font = `400 ${TWITTER.quoteSize}px ${FONT_STACK}`;
  const quoteLines = quoteText
    ? takeExcerpt(
        wrapLines(ctx, quoteText, contentW - 40),
        TWITTER.quoteMaxLines,
      )
    : [];

  const activeReplies =
    input.includeReplies && input.replies && input.replies.length > 0
      ? input.replies
      : [];
  const replyTextWidth = contentW - 34;
  ctx.font = `400 ${TWITTER.replySize}px ${FONT_STACK}`;
  const replyBlocks: ReplyLayout[] = activeReplies.map((r) => ({
    stamp: formatShortReplyStamp(r.timestamp),
    lines: wrapLines(
      ctx,
      suijiPlainText(r.content, { stripTags: false }) || r.content.trim(),
      replyTextWidth,
    ),
  }));

  const tags = input.tags.slice(0, 10);
  const fixed = TWITTER.padY * 2 + TWITTER.headerH + TWITTER.footerH;
  const budget = SUIJI_SHARE_MAX_PAGE_HEIGHT;

  const blankLineH = Math.round(TWITTER.bodyLineHeight * 0.6);
  const flow: ShareFlowItem[] = [
    ...bodyLines.map((line) => ({
      height: line ? TWITTER.bodyLineHeight : blankLineH,
    })),
    ...replyBlocks.map((block) => ({
      height:
        TWITTER.replyStampH +
        block.lines.length * TWITTER.replyLineHeight +
        TWITTER.replyGap,
      sectionExtra: TWITTER.replySectionH,
    })),
  ];
  const quoteH =
    quoteLines.length > 0
      ? quoteLines.length * TWITTER.quoteLineHeight +
        TWITTER.quotePadY +
        TWITTER.quoteGap
      : 0;
  const pageCounts = paginateShareFlow(flow, budget, fixed, quoteH);

  const pages: TwitterPage[] = [];
  let lineIndex = 0;
  let replyIndex = 0;
  for (const count of pageCounts) {
    const takeBody = Math.min(count, bodyLines.length - lineIndex);
    const takeReplies = count - takeBody;
    pages.push({
      bodyLines: bodyLines.slice(lineIndex, lineIndex + takeBody),
      quoteLines: pages.length === 0 ? quoteLines : [],
      tags: [],
      replies: replyBlocks.slice(replyIndex, replyIndex + takeReplies),
      pageIndex: 1,
      pageTotal: 1,
    });
    lineIndex += takeBody;
    replyIndex += takeReplies;
  }

  // 兜底：理论上正文至少一行，这里避免极端输入导致空页崩溃
  if (pages.length === 0) {
    pages.push({
      bodyLines: ["（空白闪念）"],
      quoteLines,
      tags: [],
      replies: [],
      pageIndex: 1,
      pageTotal: 1,
    });
  }

  if (tags.length > 0) {
    const last = pages[pages.length - 1];
    ctx.font = `400 24px ${FONT_STACK}`;
    const tagRows = layoutTagCells(
      ctx,
      tags.map((tag) => `#${tag}`),
      contentW,
      16,
      0,
    ).length;
    const tagsH = TWITTER.tagGapTop + tagRows * TWITTER.tagLineHeight;
    if (twitterPageHeight(last) + tagsH > budget) {
      pages.push({
        bodyLines: [],
        quoteLines: [],
        tags,
        replies: [],
        pageIndex: 1,
        pageTotal: 1,
      });
    } else {
      last.tags = tags;
    }
  }

  const total = pages.length;
  return pages.map((page, idx) => ({
    ...page,
    pageIndex: idx + 1,
    pageTotal: total,
  }));
}

function twitterPageHeight(page: TwitterPage): number {
  const bodyH = linesBlockHeight(
    page.bodyLines,
    TWITTER.bodyLineHeight,
    0.6,
  );
  const quoteH =
    page.quoteLines.length > 0
      ? page.quoteLines.length * TWITTER.quoteLineHeight +
        TWITTER.quotePadY +
        TWITTER.quoteGap
      : 0;
  let repliesH = 0;
  if (page.replies.length > 0) {
    repliesH += TWITTER.replySectionH;
    for (const item of page.replies) {
      repliesH +=
        TWITTER.replyStampH +
        item.lines.length * TWITTER.replyLineHeight +
        TWITTER.replyGap;
    }
  }
  return (
    TWITTER.padY * 2 +
    TWITTER.headerH +
    quoteH +
    bodyH +
    repliesH +
    TWITTER.footerH
  );
}

/** 推特/X 风格无外框全幅卡片渲染 */
function drawTwitterPage(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  input: SuijiShareInput,
  palette: ThemePalette,
  page: TwitterPage,
): string {
  const padX = TWITTER.padX;
  const padY = TWITTER.padY;
  const contentW = WIDTH - padX * 2;
  const bodyH = linesBlockHeight(
    page.bodyLines,
    TWITTER.bodyLineHeight,
    0.6,
  );
  const quoteH =
    page.quoteLines.length > 0
      ? page.quoteLines.length * TWITTER.quoteLineHeight +
        TWITTER.quotePadY +
        TWITTER.quoteGap
      : 0;
  let repliesH = 0;
  if (page.replies.length > 0) {
    repliesH += TWITTER.replySectionH;
    for (const item of page.replies) {
      repliesH +=
        TWITTER.replyStampH +
        item.lines.length * TWITTER.replyLineHeight +
        TWITTER.replyGap;
    }
  }

  ctx.font = `400 24px ${FONT_STACK}`;
  const tagRows = layoutTagCells(
    ctx,
    page.tags.map((tag) => `#${tag}`),
    contentW,
    16,
    0,
  );
  const tagsH =
    tagRows.length > 0
      ? TWITTER.tagGapTop + tagRows.length * TWITTER.tagLineHeight
      : 0;

  const idealHeight =
    padY * 2 +
    TWITTER.headerH +
    bodyH +
    quoteH +
    tagsH +
    repliesH +
    TWITTER.footerH;
  // 高度完全跟着内容走，不再有默认最小高度
  const height = Math.max(1, Math.round(idealHeight));

  canvas.height = height;
  ctx.textBaseline = "top";

  // 全幅纯色背景（无外圈边距与阴影）
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, WIDTH, height);

  const left = padX;
  let y = padY;

  // 1. 顶部作者栏（头像 + 名称 + 蓝标 + @handle + 右侧 QNote 标识）
  const avatarR = 28;
  const avatarCx = left + avatarR;
  const avatarCy = y + avatarR;
  const avatarGrad = ctx.createLinearGradient(
    left,
    y,
    left + avatarR * 2,
    y + avatarR * 2,
  );
  avatarGrad.addColorStop(0, "#3B6CF5");
  avatarGrad.addColorStop(1, "#1D9BF0");
  ctx.fillStyle = avatarGrad;
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `700 26px ${FONT_STACK}`;
  ctx.fillStyle = "#FFFFFF";
  const glyphW = ctx.measureText("轻").width;
  ctx.fillText("轻", avatarCx - glyphW / 2, avatarCy - 14);

  const nameX = left + avatarR * 2 + 16;
  const nameText = "QNote";
  ctx.font = `700 27px ${FONT_STACK}`;
  ctx.fillStyle = palette.ink;
  ctx.fillText(nameText, nameX, y + 2);
  const nameW = ctx.measureText(nameText).width;

  // 蓝标认证徽章
  const badgeCx = nameX + nameW + 18;
  const badgeCy = y + 16;
  ctx.fillStyle = palette.accent;
  ctx.beginPath();
  ctx.arc(badgeCx, badgeCy, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#FFFFFF";
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(badgeCx - 4.5, badgeCy + 0.5);
  ctx.lineTo(badgeCx - 1.2, badgeCy + 3.8);
  ctx.lineTo(badgeCx + 5, badgeCy - 3.5);
  ctx.stroke();

  ctx.font = `400 21px ${FONT_STACK}`;
  ctx.fillStyle = palette.muted;
  ctx.fillText("@QNote · 闪念", nameX, y + 34);

  // 右上角极简标识
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillStyle = palette.muted;
  const markText = "✦";
  const markTextW = ctx.measureText(markText).width;
  ctx.fillText(markText, left + contentW - markTextW, y + 10);

  y += TWITTER.headerH;

  // 2. 闪念正文
  ctx.font = `400 ${TWITTER.bodySize}px ${FONT_STACK}`;
  ctx.fillStyle = palette.ink;
  for (const line of page.bodyLines) {
    if (!line) {
      y += Math.round(TWITTER.bodyLineHeight * 0.6);
      continue;
    }
    ctx.fillText(line, left, y);
    y += TWITTER.bodyLineHeight;
  }

  // 3. 话题标签（推特风蓝色 #话题，多行自动折行）
  if (tagRows.length > 0) {
    y += TWITTER.tagGapTop;
    ctx.font = `400 24px ${FONT_STACK}`;
    ctx.fillStyle = palette.accent;
    for (let rowIdx = 0; rowIdx < tagRows.length; rowIdx++) {
      const rowY = y + rowIdx * TWITTER.tagLineHeight;
      for (const cell of tagRows[rowIdx]) {
        ctx.fillText(cell.label, left + cell.x, rowY);
      }
    }
    y += tagRows.length * TWITTER.tagLineHeight;
  }

  // 4. 引用原闪念（单条碎碎念分享时，推特 Quote Post 边框风格）
  if (page.quoteLines.length > 0) {
    y += 16;
    const boxH =
      page.quoteLines.length * TWITTER.quoteLineHeight + TWITTER.quotePadY;
    ctx.strokeStyle = palette.hairline;
    ctx.lineWidth = 1.5;
    roundRect(ctx, left, y, contentW, boxH, 16);
    ctx.stroke();

    ctx.font = `400 ${TWITTER.quoteSize}px ${FONT_STACK}`;
    ctx.fillStyle = palette.muted;
    let quoteY = y + 16;
    for (const quoteLine of page.quoteLines) {
      if (quoteLine) ctx.fillText(quoteLine, left + 20, quoteY);
      quoteY += TWITTER.quoteLineHeight;
    }
    y += boxH + 8;
  }

  // 5. 碎碎念串（Thread 风格）
  if (page.replies.length > 0) {
    y += 22;
    ctx.strokeStyle = palette.hairline;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + contentW, y);
    ctx.stroke();
    y += 22;

    const axisX = left + 8;
    const axisStartY = y + 10;
    let lastDotY = axisStartY;
    let probeY = y;
    for (const item of page.replies) {
      lastDotY = probeY + 10;
      probeY +=
        TWITTER.replyStampH +
        item.lines.length * TWITTER.replyLineHeight +
        TWITTER.replyGap;
    }
    if (page.replies.length > 1) {
      ctx.strokeStyle = palette.hairline;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(axisX, axisStartY);
      ctx.lineTo(axisX, lastDotY);
      ctx.stroke();
    }

    for (const item of page.replies) {
      ctx.fillStyle = palette.bg;
      ctx.beginPath();
      ctx.arc(axisX, y + 10, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.font = `500 19px ${FONT_STACK}`;
      ctx.fillStyle = palette.muted;
      ctx.fillText(item.stamp, left + 26, y);
      y += TWITTER.replyStampH;

      ctx.font = `400 ${TWITTER.replySize}px ${FONT_STACK}`;
      ctx.fillStyle = palette.replyInk;
      for (const rLine of item.lines) {
        if (!rLine) {
          y += Math.round(TWITTER.replyLineHeight * 0.6);
          continue;
        }
        ctx.fillText(rLine, left + 26, y);
        y += TWITTER.replyLineHeight;
      }
      y += TWITTER.replyGap;
    }
  }

  // 6. 极简时间戳页脚（无点赞/评论/转发栏）
  const footY = height - padY - 22;
  ctx.font = `400 20px ${FONT_STACK}`;
  ctx.fillStyle = palette.footer;
  const footLabel = `${input.time} · ${formatDateLabel(input.date)}${
    page.pageTotal > 1 ? ` · ${page.pageIndex}/${page.pageTotal}` : ""
  }`;
  ctx.fillText(footLabel, left, footY);

  return canvas.toDataURL("image/png");
}

/**
 * 生成分享图，返回按顺序排列的 PNG dataURL 列表。
 * 常规长度就是一张长图；超长内容才会拆成多张（页脚带 n/N）。
 */
export function buildSuijiShareImages(input: SuijiShareInput): string[] {
  const palette = PALETTES[input.theme ?? "paper"] || PALETTES.paper;
  const measureCanvas = document.createElement("canvas");
  measureCanvas.width = WIDTH;
  measureCanvas.height = 900;
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) throw new Error("当前环境不支持生成图片");
  measureCtx.textBaseline = "top";

  const renderPage = (draw: (c: HTMLCanvasElement, cx: CanvasRenderingContext2D) => string) => {
    const pageCanvas = document.createElement("canvas");
    pageCanvas.width = WIDTH;
    pageCanvas.height = 900;
    const pageCtx = pageCanvas.getContext("2d");
    if (!pageCtx) throw new Error("当前环境不支持生成图片");
    pageCtx.textBaseline = "top";
    const url = draw(pageCanvas, pageCtx);
    if (!url || !url.startsWith("data:image/png;base64,") || url.length <= 64) {
      throw new Error("分享图生成结果为空");
    }
    return url;
  };

  if (palette.layout === "twitter") {
    return layoutTwitterPages(measureCtx, input).map((page) =>
      renderPage((c, cx) => drawTwitterPage(c, cx, input, palette, page)),
    );
  }
  return layoutCardPages(measureCtx, input).map((page) =>
    renderPage((c, cx) => drawCardPage(c, cx, input, palette, page)),
  );
}

/** 兼容旧调用：只取第一张。 */
export function buildSuijiShareImage(input: SuijiShareInput): string {
  return buildSuijiShareImages(input)[0];
}
