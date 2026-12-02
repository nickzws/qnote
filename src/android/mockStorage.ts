import { encodeDocument, noteFormatFromFilename, noteNameFromFilename } from "../model";
import type { Data, Note } from "../types";

export const MOCK_ANDROID_ROOT = "mock://android-preview";

export function isAndroidWebPreview(): boolean {
  if (typeof window === "undefined") return false;
  if (
    typeof (window as unknown as { __TAURI_INTERNALS__?: unknown })
      .__TAURI_INTERNALS__ !== "undefined"
  ) {
    return false;
  }
  try {
    return new URLSearchParams(window.location.search).get("android") === "1";
  } catch {
    return false;
  }
}

type MockStore = {
  folders: string[];
  files: Record<string, string>;
};

const STORE_KEY = "qingji.android-web-preview.v1";

function createSeedStore(): MockStore {
  const lifeNote = encodeDocument({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "给生活留一点空白" }],
      },
      {
        type: "paragraph",
        content: [
          { type: "text", text: "最近想把日子过得慢一点。" },
          {
            type: "text",
            text: "不是刻意放下所有事情，而是在忙碌的间隙里，给自己留一点可以呼吸的空间。",
            marks: [{ type: "highlight", attrs: { color: "#EBF4EB" } }],
          },
        ],
      },
      {
        type: "heading",
        attrs: { level: 2 },
        content: [{ type: "text", text: "把平常的日子过好" }],
      },
      {
        type: "taskList",
        content: [
          {
            type: "taskItem",
            attrs: { checked: true },
            content: [{ type: "paragraph", content: [{ type: "text", text: "早起去花店挑一束当季的花" }] }],
          },
          {
            type: "taskItem",
            content: [{ type: "paragraph", content: [{ type: "text", text: "带上相机记录散步时遇见的光" }] }],
          },
          {
            type: "taskItem",
            content: [{ type: "paragraph", content: [{ type: "text", text: "留一个没有计划的下午读书或发呆" }] }],
          },
        ],
      },
    ],
  });

  const qaNote = encodeDocument({
    type: "doc",
    content: [
      {
        type: "heading",
        attrs: { level: 1 },
        content: [{ type: "text", text: "计算机网络 · 核心问答" }],
      },
      {
        type: "qaBlock",
        attrs: { question: "TCP 和 UDP 有什么核心区别？", collapsed: false },
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "TCP 面向连接、提供可靠传输与拥塞控制；UDP 无连接、开销小、延迟低，适合音视频与实时通信。",
              },
            ],
          },
        ],
      },
      {
        type: "qaBlock",
        attrs: { question: "HTTP/2 相比 HTTP/1.1 做了哪些优化？", collapsed: true },
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "引入二进制分帧、多路复用、头部压缩（HPACK）以及服务端推送，显著降低队头阻塞。",
              },
            ],
          },
        ],
      },
    ],
  });

  const simpleDoc = (
    title: string,
    paragraph: string,
    tasks?: { text: string; checked: boolean }[],
    subpages?: { title: string; filename: string }[],
  ) =>
    encodeDocument({
      type: "doc",
      content: [
        {
          type: "heading",
          attrs: { level: 1 },
          content: [{ type: "text", text: title }],
        },
        { type: "paragraph", content: [{ type: "text", text: paragraph }] },
        ...(tasks && tasks.length
          ? [
              {
                type: "taskList",
                content: tasks.map((task) => ({
                  type: "taskItem",
                  ...(task.checked ? { attrs: { checked: true } } : {}),
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "text", text: task.text }],
                    },
                  ],
                })),
              },
            ]
          : []),
        ...(subpages && subpages.length
          ? [
              {
                type: "pageGrid",
                attrs: { columns: 1 },
                content: subpages.map((sp) => ({
                  type: "pageCard",
                  attrs: {
                    title: sp.title,
                    filename: sp.filename,
                    preview: "",
                  },
                })),
              },
            ]
          : []),
      ],
    });

  return {
    folders: [
      "生活",
      "工作",
      "闪念",
      "闪念/2026",
      "闪念/2026/2026-11",
      "问答",
    ],
    files: {
      "开始使用.qn": simpleDoc(
        "开始使用 QNote",
        "这是手机端预览库。文件里的每一篇笔记都是一个 .qn 文件，点开即可阅读，也可以在「文档」面板里查看目录、任务、附件与子页面。",
        undefined,
        [{ title: "周末散步路线", filename: "生活/周末散步路线.qn" }],
      ),
      "生活/给生活留一点空白.qn": lifeNote,
      "生活/周末散步路线.qn": simpleDoc(
        "周末散步路线",
        "把喜欢的街道和小店慢慢走一遍。",
        [
          { text: "梧桐街咖啡馆", checked: false },
          { text: "河边旧书店", checked: true },
        ],
      ),
      "工作/项目计划.qn": simpleDoc(
        "项目计划",
        "本周只保留三件真正重要的事。",
        [
          { text: "完善安卓移动端交互细节", checked: false },
          { text: "统一笔记格式为 .qn", checked: true },
        ],
      ),
      "闪念/2026/2026-11/2026-11-25.md":
        "# 2026-11-25\n\n## 16:20\n手机端直接在浏览器 `?android=1` 里热调试，改一行 0.2 秒就能看到效果，太爽了。\n- [ ] 把手机端每个页面都点一遍排查 Bug\n#产品想法\n\n## 11:15\n> 克制不是少做功能，而是让每次打开都没有多余的压迫感。\n#阅读\n",
      "闪念/2026/2026-11/2026-11-24.md":
        "# 2026-11-24\n\n## 20:10\n闪念和问答独立成专属文件夹后，整个目录树清爽了很多。\n#日常\n",
      "问答/计算机网络面试题.qn": qaNote,
    },
  };
}

let memoryStore: MockStore | null = null;

function readStore(): MockStore {
  if (memoryStore) return memoryStore;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockStore;
      if (parsed && Array.isArray(parsed.folders) && parsed.files) {
        memoryStore = parsed;
        return memoryStore;
      }
    }
  } catch {
    // fallback to seed
  }
  memoryStore = createSeedStore();
  return memoryStore;
}

function persistStore(store: MockStore) {
  memoryStore = store;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // ignore quota errors
  }
}

function toNote(path: string): Note {
  const parts = path.split("/");
  const fileName = parts.pop() || path;
  const folder = parts.join("/");
  const format = noteFormatFromFilename(fileName) ?? "md";
  const name = noteNameFromFilename(fileName);
  return { path, name, folder, format };
}

export async function mockListDirectory(
  folder: string,
): Promise<{ folders: string[]; notes: Note[] }> {
  const store = readStore();
  const clean = folder.replace(/^\/+|\/+$/g, "");
  const prefix = clean ? `${clean}/` : "";

  const subFolders = new Set<string>();
  for (const f of store.folders) {
    if (!clean) {
      subFolders.add(f.split("/")[0]);
    } else if (f.startsWith(prefix)) {
      const rest = f.slice(prefix.length);
      if (rest) subFolders.add(`${clean}/${rest.split("/")[0]}`);
    }
  }

  const notes: Note[] = [];
  for (const p of Object.keys(store.files)) {
    const note = toNote(p);
    if (note.folder === clean) {
      notes.push(note);
    }
  }

  return {
    folders: Array.from(subFolders).sort(),
    notes: notes.sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
  };
}

export async function mockListNotes(): Promise<Note[]> {
  const store = readStore();
  return Object.keys(store.files)
    .map(toNote)
    .sort((a, b) => a.path.localeCompare(b.path, "zh-CN"));
}

export async function mockReadNote(path: string): Promise<Data> {
  const store = readStore();
  const clean = path.replace(/^\/+/, "");
  const content = store.files[clean];
  if (content === undefined) {
    throw new Error(`找不到文件：${clean}`);
  }
  return { content, revision: "mock-rev" };
}

export async function mockWriteNote(
  path: string,
  content: string,
): Promise<{ path: string; revision: string }> {
  const store = readStore();
  const clean = path.replace(/^\/+/, "");
  const parts = clean.split("/").slice(0, -1);
  const nextFolders = new Set(store.folders);
  for (let i = 0; i < parts.length; i++) {
    nextFolders.add(parts.slice(0, i + 1).join("/"));
  }
  const next: MockStore = {
    folders: Array.from(nextFolders),
    files: { ...store.files, [clean]: content },
  };
  persistStore(next);
  return { path: clean, revision: `mock-${Date.now()}` };
}

export async function mockCreateDirectory(
  folder: string,
  name: string,
): Promise<{ path: string }> {
  const store = readStore();
  const cleanParent = folder.replace(/^\/+|\/+$/g, "");
  const cleanName = name.trim().replace(/^\/+|\/+$/g, "");
  const target = cleanParent ? `${cleanParent}/${cleanName}` : cleanName;
  const nextFolders = new Set(store.folders);
  nextFolders.add(target);
  persistStore({ ...store, folders: Array.from(nextFolders) });
  return { path: target };
}
