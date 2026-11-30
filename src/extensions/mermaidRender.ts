/**
 * 轻量零依赖 Mermaid SVG 渲染器（同时兼容 macOS WKWebView 与 Android WebView，零体积膨胀）。
 * 支持高频语法：
 * 1. flowchart / graph（TD / TB / LR / RL / BT，矩形 []、圆角 ()、菱形 {}、圆形 (())，箭头 --> / -.-> / ==> 及 |标签|）
 * 2. sequenceDiagram（participant、->> / -->> / -> / --> 消息箭头）
 */

function escXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function estimateTextWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    w += ch.charCodeAt(0) > 255 ? 13 : 7.5;
  }
  return Math.max(72, Math.min(220, Math.ceil(w + 28)));
}

type FlowNode = {
  id: string;
  label: string;
  shape: "rect" | "round" | "diamond" | "circle";
};
type FlowEdge = {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
  thick: boolean;
};

function parseNodeToken(raw: string): FlowNode | null {
  const s = raw.trim();
  if (!s) return null;
  const patterns: [RegExp, FlowNode["shape"]][] = [
    [/^([A-Za-z0-9_\-\u4e00-\u9fff]+)\(\((.+)\)\)$/, "circle"],
    [/^([A-Za-z0-9_\-\u4e00-\u9fff]+)\[(.+)\]$/, "rect"],
    [/^([A-Za-z0-9_\-\u4e00-\u9fff]+)\((.+)\)$/, "round"],
    [/^([A-Za-z0-9_\-\u4e00-\u9fff]+)\{(.+)\}$/, "diamond"],
    [/^([A-Za-z0-9_\-\u4e00-\u9fff]+)$/, "rect"],
  ];
  for (const [re, shape] of patterns) {
    const m = s.match(re);
    if (m) {
      const id = m[1].trim();
      const label = (m[2] || m[1]).trim().replace(/^["']|["']$/g, "");
      return { id, label, shape };
    }
  }
  return null;
}

function renderFlowchartSvg(source: string): string | null {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));
  if (lines.length === 0) return null;

  const header = lines[0].match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i);
  if (!header) return null;
  const dir = header[1].toUpperCase();
  const horizontal = dir === "LR" || dir === "RL";

  const nodes = new Map<string, FlowNode>();
  const edges: FlowEdge[] = [];

  const upsertNode = (n: FlowNode) => {
    const existing = nodes.get(n.id);
    if (!existing || (existing.label === existing.id && n.label !== n.id)) {
      nodes.set(n.id, n);
    }
  };

  const edgeRe =
    /^(.+?)\s*(-->|-\.->|==>|---)\s*(?:\|([^|]+)\|\s*)?(.+)$/;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].replace(/;$/, "").trim();
    if (!line || /^(?:subgraph|end|classDef|class|style|click)\b/i.test(line)) {
      continue;
    }
    const m = line.match(edgeRe);
    if (m) {
      const left = parseNodeToken(m[1]);
      const right = parseNodeToken(m[4]);
      if (left && right) {
        upsertNode(left);
        upsertNode(right);
        edges.push({
          from: left.id,
          to: right.id,
          label: (m[3] || "").trim(),
          dashed: m[2] === "-.->",
          thick: m[2] === "==>",
        });
      }
    } else {
      const single = parseNodeToken(line);
      if (single) upsertNode(single);
    }
  }

  if (nodes.size === 0) return null;

  // 拓扑分层（BFS）
  const indeg = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const id of nodes.keys()) {
    indeg.set(id, 0);
    adj.set(id, []);
  }
  for (const e of edges) {
    adj.get(e.from)?.push(e.to);
    indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  }

  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const [id, d] of indeg.entries()) {
    if (d === 0) {
      layer.set(id, 0);
      queue.push(id);
    }
  }
  if (queue.length === 0) {
    const first = Array.from(nodes.keys())[0];
    layer.set(first, 0);
    queue.push(first);
  }
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curL = layer.get(cur) || 0;
    for (const next of adj.get(cur) || []) {
      const nextL = Math.max(layer.get(next) ?? 0, curL + 1);
      if (!layer.has(next) || nextL > (layer.get(next) || 0)) {
        if (nextL <= nodes.size) {
          layer.set(next, nextL);
          queue.push(next);
        }
      }
    }
  }
  for (const id of nodes.keys()) {
    if (!layer.has(id)) layer.set(id, 0);
  }

  const groups = new Map<number, FlowNode[]>();
  for (const n of nodes.values()) {
    const l = layer.get(n.id) || 0;
    const arr = groups.get(l) || [];
    arr.push(n);
    groups.set(l, arr);
  }

  const maxLayer = Math.max(...Array.from(groups.keys()));
  const nodeH = 38;
  const gapMain = horizontal ? 64 : 52;
  const gapCross = horizontal ? 24 : 28;
  const pad = 24;

  type Box = { x: number; y: number; w: number; h: number; node: FlowNode };
  const boxes = new Map<string, Box>();

  let maxWidth = 0;
  let maxHeight = 0;

  if (horizontal) {
    let curX = pad;
    for (let l = 0; l <= maxLayer; l++) {
      const col = groups.get(dir === "RL" ? maxLayer - l : l) || [];
      const colW = Math.max(...col.map((n) => estimateTextWidth(n.label)), 88);
      let curY = pad;
      for (const n of col) {
        const w = estimateTextWidth(n.label);
        boxes.set(n.id, {
          x: curX + (colW - w) / 2,
          y: curY,
          w,
          h: nodeH,
          node: n,
        });
        curY += nodeH + gapCross;
      }
      maxHeight = Math.max(maxHeight, curY - gapCross + pad);
      curX += colW + gapMain;
    }
    maxWidth = curX - gapMain + pad;
  } else {
    let curY = pad;
    for (let l = 0; l <= maxLayer; l++) {
      const row = groups.get(dir === "BT" ? maxLayer - l : l) || [];
      const totalRowW =
        row.reduce((sum, n) => sum + estimateTextWidth(n.label), 0) +
        Math.max(0, row.length - 1) * gapCross;
      maxWidth = Math.max(maxWidth, totalRowW + pad * 2);
      curY += nodeH + gapMain;
    }
    maxHeight = curY - gapMain + pad;

    curY = pad;
    for (let l = 0; l <= maxLayer; l++) {
      const row = groups.get(dir === "BT" ? maxLayer - l : l) || [];
      const totalRowW =
        row.reduce((sum, n) => sum + estimateTextWidth(n.label), 0) +
        Math.max(0, row.length - 1) * gapCross;
      let curX = (maxWidth - totalRowW) / 2;
      for (const n of row) {
        const w = estimateTextWidth(n.label);
        boxes.set(n.id, { x: curX, y: curY, w, h: nodeH, node: n });
        curX += w + gapCross;
      }
      curY += nodeH + gapMain;
    }
  }

  const edgeSvg = edges
    .map((e) => {
      const a = boxes.get(e.from);
      const b = boxes.get(e.to);
      if (!a || !b) return "";
      const x1 = horizontal ? a.x + a.w : a.x + a.w / 2;
      const y1 = horizontal ? a.y + a.h / 2 : a.y + a.h;
      const x2 = horizontal ? b.x : b.x + b.w / 2;
      const y2 = horizontal ? b.y + b.h / 2 : b.y;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const d = horizontal
        ? `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`
        : `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
      const dash = e.dashed ? ` stroke-dasharray="5 4"` : "";
      const sw = e.thick ? "2.4" : "1.6";
      const labelEl = e.label
        ? `<rect x="${mx - estimateTextWidth(e.label) / 2 + 6}" y="${my - 10}" width="${estimateTextWidth(e.label) - 12}" height="20" rx="6" fill="var(--card, #fff)" stroke="var(--border, #e5e7eb)" />` +
          `<text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="11" fill="var(--muted, #6b7280)">${escXml(e.label)}</text>`
        : "";
      return `<path d="${d}" fill="none" stroke="var(--muted, #94a3b8)" stroke-width="${sw}"${dash} marker-end="url(#qj-mm-arrow)" />${labelEl}`;
    })
    .join("");

  const nodeSvg = Array.from(boxes.values())
    .map(({ x, y, w, h, node }) => {
      const cx = x + w / 2;
      const cy = y + h / 2;
      let shapeEl: string;
      if (node.shape === "diamond") {
        const pts = `${cx},${y - 4} ${x + w + 4},${cy} ${cx},${y + h + 4} ${x - 4},${cy}`;
        shapeEl = `<polygon points="${pts}" fill="var(--green-tint, #eff6ff)" stroke="var(--accent, #4f6bed)" stroke-width="1.5" />`;
      } else if (node.shape === "circle") {
        shapeEl = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="var(--card, #fff)" stroke="var(--accent, #4f6bed)" stroke-width="1.5" />`;
      } else {
        const rx = node.shape === "round" ? 12 : 8;
        shapeEl = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="var(--card, #fff)" stroke="var(--green-border, #c7d2fe)" stroke-width="1.5" />`;
      }
      return `${shapeEl}<text x="${cx}" y="${cy + 4.5}" text-anchor="middle" font-size="12.5" font-weight="500" fill="var(--ink, #181a20)">${escXml(node.label)}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(maxWidth)} ${Math.ceil(maxHeight)}" width="100%" style="max-width:${Math.ceil(maxWidth)}px;height:auto;display:block;margin:0 auto"><defs><marker id="qj-mm-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--muted, #94a3b8)" /></marker></defs>${edgeSvg}${nodeSvg}</svg>`;
}

function renderSequenceSvg(source: string): string | null {
  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("%%"));
  if (!/^sequenceDiagram\b/i.test(lines[0] || "")) return null;

  const actors: string[] = [];
  const addActor = (name: string) => {
    const clean = name.trim();
    if (clean && !actors.includes(clean)) actors.push(clean);
  };
  const messages: { from: string; to: string; text: string; dashed: boolean }[] = [];

  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].match(/^(?:participant|actor)\s+(.+?)(?:\s+as\s+(.+))?$/i);
    if (p) {
      addActor(p[2] || p[1]);
      continue;
    }
    const m = lines[i].match(/^(.+?)\s*(->>|-->>|->|-->)\s*(.+?)\s*:\s*(.*)$/);
    if (m) {
      addActor(m[1]);
      addActor(m[3]);
      messages.push({
        from: m[1].trim(),
        to: m[3].trim(),
        text: m[4].trim(),
        dashed: m[2].startsWith("--"),
      });
    }
  }
  if (actors.length === 0) return null;

  const colW = 148;
  const padX = 24;
  const topY = 20;
  const boxH = 34;
  const rowH = 44;
  const width = padX * 2 + actors.length * colW;
  const height = topY + boxH + 28 + Math.max(1, messages.length) * rowH + 24;

  const xOf = (name: string) => padX + actors.indexOf(name) * colW + colW / 2;

  const actorSvg = actors
    .map((a) => {
      const cx = xOf(a);
      const w = Math.min(colW - 18, estimateTextWidth(a));
      return (
        `<line x1="${cx}" y1="${topY + boxH}" x2="${cx}" y2="${height - 16}" stroke="var(--border-strong, #cbd5e1)" stroke-dasharray="4 4" />` +
        `<rect x="${cx - w / 2}" y="${topY}" width="${w}" height="${boxH}" rx="8" fill="var(--card, #fff)" stroke="var(--green-border, #c7d2fe)" stroke-width="1.5" />` +
        `<text x="${cx}" y="${topY + 21}" text-anchor="middle" font-size="12.5" font-weight="600" fill="var(--ink, #181a20)">${escXml(a)}</text>`
      );
    })
    .join("");

  const msgSvg = messages
    .map((m, idx) => {
      const y = topY + boxH + 34 + idx * rowH;
      const x1 = xOf(m.from);
      const x2 = xOf(m.to);
      const mx = (x1 + x2) / 2;
      const dash = m.dashed ? ` stroke-dasharray="5 4"` : "";
      return (
        `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="var(--accent, #4f6bed)" stroke-width="1.6"${dash} marker-end="url(#qj-seq-arrow)" />` +
        `<text x="${mx}" y="${y - 7}" text-anchor="middle" font-size="11.5" fill="var(--ink-soft, #3d4250)">${escXml(m.text)}</text>`
      );
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" style="max-width:${width}px;height:auto;display:block;margin:0 auto"><defs><marker id="qj-seq-arrow" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="var(--accent, #4f6bed)" /></marker></defs>${actorSvg}${msgSvg}</svg>`;
}

export function renderMermaidSvg(source: string): string | null {
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (/^(?:flowchart|graph)\s+/i.test(trimmed)) {
    return renderFlowchartSvg(trimmed);
  }
  if (/^sequenceDiagram\b/i.test(trimmed)) {
    return renderSequenceSvg(trimmed);
  }
  return null;
}
