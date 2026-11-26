// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { formatDailyNoteTarget } from "./libraryViews";
import type { Note } from "./types";

const todayKey = formatDailyNoteTarget(new Date()).dateKey;
const monthlyPath = "Diary/2026/2026-11.md";

vi.mock("./storage", () => ({
  listNotes: vi.fn(async (): Promise<Note[]> => [
    {
      path: monthlyPath,
      name: "2026-11",
      folder: "Diary/2026",
      format: "md",
    },
    {
      path: "Diary/2026/202611/2026-11-10.qingji",
      name: "2026-11-10",
      folder: "Diary/2026/202611",
      format: "qingji",
    },
  ]),
  readNote: vi.fn(async (_android: boolean, _root: string, path: string) => {
    if (path === monthlyPath) {
      return {
        content: [
          "# 2026-11-10",
          "",
          "- [ ] 月中任务",
          "",
          `# ${todayKey}`,
          "",
          "- [x] 今日已完成",
        ].join("\n"),
        revision: "monthly-revision",
      };
    }
    return { content: "{}", revision: "legacy-revision" };
  }),
}));

vi.mock("./suiji", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./suiji")>();
  return {
    ...actual,
    loadAllSuijiDays: vi.fn(async () => []),
  };
});

import { CalendarPane } from "./components/CalendarPane";

it("按月文件展开为多个日期，并在打开时定位到当天标题", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const onOpenNote = vi.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <CalendarPane
        root="/tmp/library"
        android={false}
        onOpenNote={onOpenNote}
        onOpenOrCreateDaily={async () => {}}
      />,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });

  const tiles = Array.from(
    container.querySelectorAll<HTMLButtonElement>(".pen-day-tile"),
  );
  const noteTile = tiles.find((tile) =>
    (tile.getAttribute("aria-label") || "").includes("笔记"),
  );
  expect(noteTile).toBeTruthy();
  expect(noteTile!.getAttribute("aria-label")).toContain("1 篇");
  expect(container.textContent).toContain("11月10日");
  const today = new Date();
  expect(container.textContent).toContain(
    `${today.getMonth() + 1}月${today.getDate()}日`,
  );

  await act(async () => {
    noteTile!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(onOpenNote).toHaveBeenCalledWith(
    expect.objectContaining({ path: monthlyPath, name: todayKey }),
    todayKey,
  );

  const taskTile = tiles.find((tile) =>
    (tile.getAttribute("aria-label") || "").includes("任务"),
  );
  expect(taskTile).toBeTruthy();
  expect(taskTile!.getAttribute("aria-label")).toContain("1 项");

  await act(async () => {
    root.unmount();
  });
  container.remove();
});
