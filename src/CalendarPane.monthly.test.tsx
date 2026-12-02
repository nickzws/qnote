// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { encodeDocument } from "./model";
import { formatDailyNoteTarget } from "./libraryViews";
import type { Note } from "./types";

const todayKey = formatDailyNoteTarget(new Date()).dateKey;
const dailyPath = `每日笔记/${todayKey}.qn`;

vi.mock("./storage", () => ({
  listNotes: vi.fn(async (): Promise<Note[]> => [
    {
      path: dailyPath,
      name: todayKey,
      folder: "每日笔记",
      format: "qingji",
    },
    {
      path: "工作项目/项目计划.qn",
      name: "项目计划",
      folder: "工作项目",
      format: "qingji",
    },
  ]),
  readNote: vi.fn(async (_android: boolean, _root: string, path: string) => {
    if (path === dailyPath) {
      return {
        content: encodeDocument({
          type: "doc",
          content: [
            {
              type: "heading",
              attrs: { level: 2 },
              content: [{ type: "text", text: "今日聚焦 · Top 3" }],
            },
            {
              type: "taskList",
              content: [
                {
                  type: "taskItem",
                  attrs: { checked: true },
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "text", text: "完成日历 Daily Hub 改版" }],
                    },
                  ],
                },
                {
                  type: "taskItem",
                  attrs: { checked: false },
                  content: [
                    {
                      type: "paragraph",
                      content: [{ type: "text", text: "整理本周复盘笔记" }],
                    },
                  ],
                },
              ],
            },
          ],
        }),
        revision: "daily-rev-1",
      };
    }
    return {
      content: encodeDocument({
        type: "doc",
        content: [
          {
            type: "taskList",
            content: [
              {
                type: "taskItem",
                attrs: { checked: false, dueDate: todayKey },
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "评审产品原型" }],
                  },
                ],
              },
            ],
          },
        ],
      }),
      revision: "proj-rev-1",
    };
  }),
  writeAndroidNote: vi.fn(async () => {}),
}));

vi.mock("./suiji", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./suiji")>();
  return {
    ...actual,
    loadAllSuijiDays: vi.fn(async () => [
      {
        date: todayKey,
        fileName: `${todayKey}.md`,
        filePath: `Suiji/${todayKey}.md`,
        entries: [
          {
            id: `${todayKey}-0900`,
            date: todayKey,
            time: "09:00",
            content: "开会聊了下周的排期 #工作",
            tags: ["工作"],
            hasTodo: false,
            hasImage: false,
            filePath: `Suiji/${todayKey}.md`,
          },
        ],
      },
    ]),
  };
});

import { CalendarPane } from "./components/CalendarPane";
import { CalendarTimeline } from "./components/CalendarTimeline";

it("Daily Hub 展示当日任务（含跨笔记聚合）、每日笔记预览与点击打开", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const onOpenNote = vi.fn();
  const onOpenOrCreateDaily = vi.fn(async () => {});
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <CalendarPane
        root="/tmp/library"
        android={false}
        onOpenNote={onOpenNote}
        onOpenOrCreateDaily={onOpenOrCreateDaily}
      />,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });

  // Daily Hub header & tasks aggregated from daily note + project note
  expect(container.textContent).toContain("今天 · Daily Hub");
  expect(container.textContent).toContain("当日任务 (3)");
  expect(container.textContent).toContain("完成日历 Daily Hub 改版");
  expect(container.textContent).toContain("评审产品原型");
  expect(container.textContent).toContain("项目计划");
  // Daily note preview card
  expect(container.textContent).toContain(`每日笔记 · ${todayKey}`);
  expect(container.textContent).toContain("今日聚焦 · Top 3");

  // Clicking daily note card opens the daily note
  const dailyCard = container.querySelector<HTMLElement>(".qj-hub-daily-card");
  expect(dailyCard).toBeTruthy();
  await act(async () => {
    dailyCard!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(onOpenOrCreateDaily).toHaveBeenCalledWith(
    expect.any(Date),
    expect.objectContaining({ path: dailyPath }),
  );

  await act(async () => {
    root.unmount();
  });
  container.remove();
});

it("当天有闪念时展示「当日闪念」卡片并支持一键汇总进每日笔记", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const onGenerateDailyReport = vi.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <CalendarPane
        root="/tmp/library"
        android={false}
        onOpenNote={() => {}}
        onOpenOrCreateDaily={async () => {}}
        onGenerateDailyReport={onGenerateDailyReport}
      />,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
  });

  expect(container.textContent).toContain("当日闪念 (1)");
  const reportButton = Array.from(
    container.querySelectorAll<HTMLButtonElement>("button"),
  ).find((button) => (button.textContent || "").includes("汇总进每日笔记"));
  expect(reportButton).toBeTruthy();

  await act(async () => {
    reportButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

  expect(onGenerateDailyReport).toHaveBeenCalledWith(todayKey, [
    { heading: "当日闪念汇总", items: ["开会聊了下周的排期"] },
  ]);

  await act(async () => {
    root.unmount();
  });
  container.remove();
});

it("左栏月历展示本月日程概览并支持点击切换日期与打开年度热力图弹窗", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  const onJump = vi.fn();
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(
      <CalendarTimeline
        days={[]}
        events={[
          {
            href: "",
            uid: "ev-1",
            title: "产品设计评审",
            start: `${todayKey}T10:00`,
            end: `${todayKey}T11:00`,
            ics: "",
          },
        ]}
        activeDate={todayKey}
        onJump={onJump}
      />,
    );
  });

  expect(container.textContent).toContain("本月日程概览");
  expect(container.textContent).toContain("产品设计评审");

  // Open year heatmap modal via flame icon
  const flameBtn = container.querySelector<HTMLButtonElement>(
    'button[aria-label="年度热力图"]',
  );
  expect(flameBtn).toBeTruthy();
  await act(async () => {
    flameBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(container.querySelector('[role="dialog"][aria-label="年度热力图"]')).toBeTruthy();

  await act(async () => {
    root.unmount();
  });
  container.remove();
});

it("日程支持颜色对齐、跨天连续横条、时间范围切换、点击编辑且不含生成会议笔记", async () => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;

  const [ty, tm, td] = todayKey.split("-").map(Number);
  const inTwoDays = formatDailyNoteTarget(new Date(ty, tm - 1, td + 2)).dateKey;
  const spanStart = `${ty}-${String(tm).padStart(2, "0")}-01`;
  const spanEndExclusive = `${ty}-${String(tm).padStart(2, "0")}-04`;

  const testEvents = [
    {
      href: "",
      uid: "ev-birthday",
      title: "妈妈生日",
      start: `${todayKey}T10:00`,
      end: `${todayKey}T11:00`,
      ics: "",
    },
    {
      href: "",
      uid: "ev-upcoming",
      title: "项目里程碑",
      start: `${inTwoDays}T14:00`,
      end: `${inTwoDays}T15:00`,
      ics: "",
      color: "#16805B",
    },
    {
      href: "",
      uid: "ev-trip",
      title: "海岛度假",
      start: spanStart,
      end: spanEndExclusive,
      allDay: true,
      ics: "",
    },
  ];
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, String(v));
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal("localStorage", mockStorage);
  store.set(
    "qingji.calendar-local-events.v1:/tmp/library-cal-test",
    JSON.stringify(testEvents),
  );

  const timelineEl = document.createElement("div");
  document.body.appendChild(timelineEl);
  const timelineRoot = createRoot(timelineEl);
  await act(async () => {
    timelineRoot.render(
      <CalendarTimeline
        days={[]}
        events={testEvents}
        activeDate={todayKey}
        onJump={() => {}}
      />,
    );
  });

  // 跨 3 天日程在左栏月历中渲染为连续横条
  const spanBars = timelineEl.querySelectorAll<HTMLButtonElement>(
    ".qj-cal-mini-span-bar",
  );
  expect(spanBars.length).toBeGreaterThanOrEqual(1);
  expect(spanBars[0].getAttribute("title")).toBe("海岛度假");

  // 本月日程概览中的「妈妈生日」圆点为绯红 rgb(200, 62, 107)
  const overviewItems = Array.from(
    timelineEl.querySelectorAll<HTMLButtonElement>(".qj-cal-overview-item"),
  );
  const bdayOverview = overviewItems.find((b) =>
    (b.textContent || "").includes("妈妈生日"),
  );
  expect(bdayOverview).toBeTruthy();
  const overviewDotColor =
    bdayOverview!.querySelector<HTMLElement>(".qj-cal-overview-dot")!.style
      .background;
  expect(overviewDotColor).toBe("rgb(200, 62, 107)");

  // 右栏 CalendarPane：颜色与左栏完全对齐，无「生成会议笔记」，支持切换范围与点击修改
  const paneEl = document.createElement("div");
  document.body.appendChild(paneEl);
  const paneRoot = createRoot(paneEl);
  await act(async () => {
    paneRoot.render(
      <CalendarPane
        root="/tmp/library-cal-test"
        android={false}
        onOpenNote={() => {}}
        onOpenOrCreateDaily={async () => {}}
      />,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });

  expect(paneEl.textContent).toContain("妈妈生日");
  expect(paneEl.textContent).not.toContain("生成会议笔记");
  // 月初时跨天日程也会落在「当天」，这里按行定位，避免取到别的日程颜色
  const bdayRow = Array.from(
    paneEl.querySelectorAll<HTMLElement>(".qj-hub-event-row"),
  ).find((row) => (row.textContent || "").includes("妈妈生日"));
  expect(bdayRow).toBeTruthy();
  const bdayAccent = bdayRow!.querySelector<HTMLElement>(
    ".qj-hub-event-accent",
  );
  expect(bdayAccent?.style.background).toBe("rgb(200, 62, 107)");

  // 默认「当天」不显示后天的「项目里程碑」，切到「近3天」后出现
  expect(paneEl.textContent).not.toContain("项目里程碑");
  const tab3d = Array.from(
    paneEl.querySelectorAll<HTMLButtonElement>(".qj-hub-range-tab"),
  ).find((b) => b.textContent === "近3天");
  expect(tab3d).toBeTruthy();
  await act(async () => {
    tab3d!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  expect(paneEl.textContent).toContain("项目里程碑");

  // 点击日程行弹出编辑对话框并支持修改保存
  const eventRow = paneEl.querySelector<HTMLElement>(".qj-hub-event-row");
  expect(eventRow).toBeTruthy();
  await act(async () => {
    eventRow!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  const dialog = paneEl.querySelector('[role="dialog"][aria-label="编辑日程"]');
  expect(dialog).toBeTruthy();

  await act(async () => {
    timelineRoot.unmount();
    paneRoot.unmount();
  });
  timelineEl.remove();
  paneEl.remove();
  vi.unstubAllGlobals();
});
