import { decodeDocument, encodeDocument, type QNoteDocument } from "./model";

/**
 * 冲突合并：以「块」为单位做 LCS 对齐，而不是逐字符自动合并。
 *
 * - .md：按空行切块；
 * - .qn：按顶层 ProseMirror 节点切块，保留原始 JSON 结构。
 *
 * 不重叠的改动会自动合并；同一位置双方都改了则标记为冲突，
 * 默认两份都保留（本地在前），由用户在预览里删改后再写回。
 */
export type MergeStats = {
  common: number;
  localOnly: number;
  remoteOnly: number;
  conflicts: number;
  total: number;
};

export type MergeResult = {
  content: string;
  stats: MergeStats;
};

type Block = { key: string };

function splitMarkdown(text: string): Block[] {
  return text
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => ({ key: block }));
}

/** 读走 decodeDocument：解析失败（含版本校验不过）时返回 null，与旧行为一致。 */
function splitQNote(
  text: string,
): { blocks: Block[]; file: QNoteDocument } | null {
  try {
    const parsed = decodeDocument(text);
    const nodes = parsed.content.content;
    if (!Array.isArray(nodes)) return null;
    return {
      blocks: nodes.map((node) => ({ key: JSON.stringify(node) })),
      file: parsed,
    };
  } catch {
    return null;
  }
}

function lcsMatrix(a: string[], b: string[]): number[][] {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp: number[][] = Array.from({ length: rows }, () =>
    new Array<number>(cols).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  return dp;
}

/** 合并两组块，返回合并后的块序列与统计。 */
export function mergeBlocks(
  local: Block[],
  remote: Block[],
): { keys: string[]; stats: MergeStats } {
  const a = local.map((b) => b.key);
  const b = remote.map((r) => r.key);
  const dp = lcsMatrix(a, b);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  let common = 0;
  let localOnly = 0;
  let remoteOnly = 0;
  let conflicts = 0;

  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push(a[i]);
      common++;
      i++;
      j++;
      continue;
    }
    // 找下一个可对齐的共同块
    let nextI = i;
    let nextJ = j;
    let best = -1;
    for (let x = i; x < a.length; x++) {
      for (let y = j; y < b.length; y++) {
        if (a[x] === b[y]) {
          const score = dp[x][y];
          if (score > best) {
            best = score;
            nextI = x;
            nextJ = y;
          }
        }
      }
    }
    if (best < 0) {
      // 后面没有可对齐的块：剩余部分整段收尾
      nextI = a.length;
      nextJ = b.length;
    }
    const localGap = a.slice(i, nextI);
    const remoteGap = b.slice(j, nextJ);
    if (localGap.length > 0) localOnly += localGap.length;
    if (remoteGap.length > 0) remoteOnly += remoteGap.length;
    if (localGap.length > 0 && remoteGap.length > 0) {
      conflicts++;
      out.push(...localGap, ...remoteGap);
    } else {
      out.push(...localGap, ...remoteGap);
    }
    i = nextI;
    j = nextJ;
    // 找不到共同块时直接收尾，避免死循环
    if (best < 0) break;
  }
  return {
    keys: out,
    stats: {
      common,
      localOnly,
      remoteOnly,
      conflicts,
      total: out.length,
    },
  };
}

export function mergeConflictContent(
  localContent: string,
  remoteContent: string,
  format: string,
): MergeResult {
  if (format === "qingji") {
    const local = splitQNote(localContent);
    const remote = splitQNote(remoteContent);
    if (local && remote) {
      const { keys, stats } = mergeBlocks(local.blocks, remote.blocks);
      const docNode = local.file.content;
      const mergedContent = {
        ...docNode,
        content: keys.map((key) => JSON.parse(key)),
      };
      // 写走 encodeDocument：版本号统一为 CURRENT_DOCUMENT_VERSION，
      // 避免 local 是 v1、remote 是 v2 时合并结果版本倒退成「混血文件」。
      return {
        content: encodeDocument(mergedContent, local.file),
        stats,
      };
    }
  }
  const { keys, stats } = mergeBlocks(
    splitMarkdown(localContent),
    splitMarkdown(remoteContent),
  );
  return { content: keys.join("\n\n") + "\n", stats };
}
