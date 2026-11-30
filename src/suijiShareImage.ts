/**
 * 把一条闪念渲染成适合手机 / 小红书 / 朋友圈分享的极简卡片图（Canvas → PNG dataURL）。
 * 不依赖 DOM 截图，桌面端与移动端 WebView 都能稳定生成。
 */
import { normalizeFeishuMarkdownLine, stripInlineSuijiTags } from "./suiji";

export type SuijiShareThemeId = "paper" | "cream" | "mist" | "midnight";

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
];

type ThemePalette = {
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
      const line = normalizeFeishuMarkdownLine(rawLine).trimEnd();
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
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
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

/** 生成分享图，返回 `data:image/png;base64,...`。 */
export function buildSuijiShareImage(input: SuijiShareInput): string {
  const palette = PALETTES[input.theme ?? "paper"] || PALETTES.paper;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = 900;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前环境不支持生成图片");
  ctx.textBaseline = "top";

  const bodyText = suijiPlainText(input.content) || "（空白闪念）";

  const bodyFontSize = 30;
  const bodyLineHeight = 50;
  ctx.font = `400 ${bodyFontSize}px ${FONT_STACK}`;
  let bodyLines = wrapLines(ctx, bodyText, CONTENT_W);
  const maxBodyLines = 24;
  if (bodyLines.length > maxBodyLines) {
    bodyLines = bodyLines.slice(0, maxBodyLines);
    bodyLines[maxBodyLines - 1] = `${bodyLines[maxBodyLines - 1].slice(0, -1)}…`;
  }

  const tags = input.tags.slice(0, 5);
  const quoteText = input.quote ? suijiPlainText(input.quote) : "";
  ctx.font = `400 20px ${FONT_STACK}`;
  const quoteLines = quoteText
    ? wrapLines(ctx, quoteText, CONTENT_W - 34).slice(0, 3)
    : [];
  const quoteH = quoteText ? quoteLines.length * 32 + 20 + 22 : 0;
  const activeReplies =
    input.includeReplies && input.replies && input.replies.length > 0
      ? input.replies.slice(0, 12)
      : [];

  // 预先测算碎碎念分行高度
  const replyFontSize = 24;
  const replyLineHeight = 38;
  const replyTextWidth = CONTENT_W - 26;
  ctx.font = `400 ${replyFontSize}px ${FONT_STACK}`;
  const laidOutReplies = activeReplies.map((r) => ({
    stamp: formatShortReplyStamp(r.timestamp),
    // 碎碎念现在以 Markdown 保存，分享图沿用正文的纯文本化处理，避免把 ** / ` 等记号画进图片
    lines: wrapLines(
      ctx,
      suijiPlainText(r.content, { stripTags: false }) || r.content.trim(),
      replyTextWidth,
    ).slice(0, 6),
  }));

  // 动态计算高度：紧凑适应内容，保持手机舒适竖屏比例（不再过度拉长留白）
  const headerH = 74;
  const bodyH = bodyLines.length * bodyLineHeight;
  const tagsH = tags.length > 0 ? 54 : 0;
  let repliesH = 0;
  if (laidOutReplies.length > 0) {
    repliesH += 54; // 分隔线 + 「碎碎念」小标题
    for (const item of laidOutReplies) {
      repliesH += 26 + item.lines.length * replyLineHeight + 16;
    }
  }
  const footerH = 68;
  const idealHeight =
    MARGIN * 2 +
    CARD_PAD_Y * 2 +
    headerH +
    quoteH +
    bodyH +
    tagsH +
    repliesH +
    footerH;
  // 短闪念按接近 4:5 / 3:3.5 轻盈卡片（最低 640px），长内容最高 1800px
  const height = Math.max(640, Math.min(1800, idealHeight));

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
  if (quoteText && quoteLines.length > 0) {
    const boxH = quoteLines.length * 32 + 20;
    ctx.fillStyle = palette.tagBg;
    roundRect(ctx, left, y, CONTENT_W, boxH, 12);
    ctx.fill();
    ctx.fillStyle = palette.accent;
    roundRect(ctx, left + 10, y + 10, 3, boxH - 20, 1.5);
    ctx.fill();
    ctx.font = `400 20px ${FONT_STACK}`;
    ctx.fillStyle = palette.muted;
    let quoteY = y + 10;
    for (const quoteLine of quoteLines) {
      if (quoteLine) ctx.fillText(quoteLine, left + 22, quoteY);
      quoteY += 32;
    }
    y += boxH + 22;
  }

  // 5. 闪念正文
  ctx.font = `400 ${bodyFontSize}px ${FONT_STACK}`;
  ctx.fillStyle = palette.ink;
  for (const line of bodyLines) {
    if (!line) {
      y += Math.round(bodyLineHeight * 0.65);
      continue;
    }
    ctx.fillText(line, left, y);
    y += bodyLineHeight;
  }

  // 5. 话题标签（轻盈胶囊）
  if (tags.length > 0) {
    y += 14;
    ctx.font = `500 20px ${FONT_STACK}`;
    let cx = left;
    const chipH = 38;
    for (const tag of tags) {
      const label = `# ${tag}`;
      const w = ctx.measureText(label).width + 26;
      if (cx + w > left + CONTENT_W) break;
      ctx.fillStyle = palette.tagBg;
      roundRect(ctx, cx, y, w, chipH, 19);
      ctx.fill();
      ctx.fillStyle = palette.tagInk;
      ctx.fillText(label, cx + 13, y + 9);
      cx += w + 10;
    }
    y += chipH;
  }

  // 6. 碎碎念区域（仅在有碎碎念且用户开启时绘制）
  if (laidOutReplies.length > 0) {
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
    ctx.fillText(`碎碎念 · ${laidOutReplies.length}`, left, y);
    y += 34;

    const axisX = left + 6;
    const axisStartY = y + 8;
    let lastDotY = axisStartY;

    // 先算底部圆点位置，画贯穿细轴线
    let probeY = y;
    for (let i = 0; i < laidOutReplies.length; i++) {
      lastDotY = probeY + 8;
      probeY += 26 + laidOutReplies[i].lines.length * replyLineHeight + 14;
    }
    if (laidOutReplies.length > 1) {
      ctx.strokeStyle = palette.hairline;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(axisX, axisStartY);
      ctx.lineTo(axisX, lastDotY);
      ctx.stroke();
    }

    for (const item of laidOutReplies) {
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
      y += 26;

      // 碎碎念纯文本
      ctx.font = `400 ${replyFontSize}px ${FONT_STACK}`;
      ctx.fillStyle = palette.replyInk;
      for (const rLine of item.lines) {
        if (!rLine) {
          y += Math.round(replyLineHeight * 0.6);
          continue;
        }
        ctx.fillText(rLine, left + 22, y);
        y += replyLineHeight;
      }
      y += 14;
    }
  }

  // 7. 极简页脚
  const footY = height - MARGIN - CARD_PAD_Y + 6;
  ctx.font = `500 19px ${FONT_STACK}`;
  ctx.fillStyle = palette.footer;
  ctx.fillText("轻记 · 闪念", left, footY);

  const mark = input.date.replace(/-/g, ".");
  const markW = ctx.measureText(mark).width;
  ctx.fillText(mark, left + CONTENT_W - markW, footY);

  return canvas.toDataURL("image/png");
}
