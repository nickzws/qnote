// @vitest-environment jsdom
import { Schema, type Mark } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import {
  POLISH_RULES,
  polishDocument,
  type PolishRuleId,
} from "./documentPolish";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block" },
    heading: {
      content: "inline*",
      group: "block",
      attrs: { level: { default: 1 } },
    },
    text: { group: "inline" },
    hardBreak: { inline: true, group: "inline" },
    image: { inline: true, group: "inline", attrs: { src: { default: "" } } },
    codeBlock: {
      content: "text*",
      group: "block",
      marks: "",
      attrs: { language: { default: "plaintext" } },
    },
    blockquote: { content: "block+", group: "block" },
    bulletList: { content: "listItem+", group: "block" },
    orderedList: {
      content: "listItem+",
      group: "block",
      attrs: { start: { default: 1 } },
    },
    listItem: { content: "paragraph block*" },
    taskList: { content: "taskItem+", group: "block" },
    taskItem: {
      content: "paragraph block*",
      attrs: { checked: { default: false } },
    },
    table: { content: "tableRow+", group: "block" },
    tableRow: { content: "(tableCell | tableHeader)+" },
    tableCell: {
      content: "block+",
      attrs: {
        colspan: { default: 1 },
        rowspan: { default: 1 },
        colwidth: { default: null },
        align: { default: null },
      },
    },
    tableHeader: {
      content: "block+",
      attrs: {
        colspan: { default: 1 },
        rowspan: { default: 1 },
        colwidth: { default: null },
        align: { default: null },
      },
    },
  },
  marks: { code: {}, link: { attrs: { href: { default: "" } } } },
});

const text = (value: string, marks?: Mark[]) => schema.text(value, marks);
const p = (...content: ReturnType<typeof schema.text>[]) =>
  schema.nodes.paragraph.create(null, content);
const doc = (...blocks: ReturnType<typeof p>[]) =>
  schema.nodes.doc.create(null, blocks);
const allRules = POLISH_RULES.map((rule) => rule.id);
const options = (rules: PolishRuleId[] = allRules) => ({
  rules,
  tableFit: "standard" as const,
  availableWidth: 600,
});

describe("polishDocument", () => {
  it("清理行尾空格、制表符与零宽字符，代码块保持原样", () => {
    const input = doc(
      p(text("正文"), text("\u200B隐藏字符"), text("   ")),
      schema.nodes.codeBlock.create(null, text("代码里的\t空格   ")),
    );
    const result = polishDocument(input, schema, options());
    const first = result.doc.child(0).textContent;
    expect(first).toBe("正文隐藏字符");
    expect(result.doc.child(1).textContent).toBe("代码里的\t空格   ");
    expect(result.counts.trailingSpaces).toBeGreaterThan(0);
    expect(result.counts.zeroWidth).toBeGreaterThan(0);
  });

  it("合并连续空段并去掉首尾空段", () => {
    const input = doc(p(), p(), p(text("正文")), p(), p(), p());
    const result = polishDocument(input, schema, options(["emptyParagraphs"]));
    expect(result.doc.childCount).toBe(1);
    expect(result.doc.textContent).toBe("正文");
    expect(result.counts.emptyParagraphs).toBeGreaterThan(0);
  });

  it("任务项首尾空格清理后保持复选框结构", () => {
    const task = schema.nodes.taskItem.create({ checked: false }, [
      p(text("   买咖啡豆   ")),
    ]);
    const input = doc(schema.nodes.taskList.create(null, [task]));
    const result = polishDocument(input, schema, options(["taskSpaces"]));
    expect(result.doc.textContent).toBe("买咖啡豆");
    expect(result.counts.taskSpaces).toBe(1);
    expect(result.doc.child(0).childCount).toBe(1);
  });

  it("表格按内容重算列宽并写入 colwidth", () => {
    const cell = (value: string) =>
      schema.nodes.tableCell.create(null, [p(text(value))]);
    const table = schema.nodes.table.create(null, [
      schema.nodes.tableRow.create(null, [cell("序号"), cell("很长的说明文字内容")]),
    ]);
    const input = doc(table);
    const result = polishDocument(input, schema, options(["tableFit"]));
    expect(result.counts.tableFit).toBe(1);
    const row = result.doc.child(0).child(0);
    const first = row.child(0);
    const second = row.child(1);
    expect(Array.isArray(first.attrs.colwidth)).toBe(true);
    expect(second.attrs.colwidth?.[0]).toBeGreaterThan(
      first.attrs.colwidth?.[0] || 0,
    );
  });

  it("标题与表格前补空行", () => {
    const cell = (value: string) =>
      schema.nodes.tableCell.create(null, [p(text(value))]);
    const table = schema.nodes.table.create(null, [
      schema.nodes.tableRow.create(null, [cell("A")]),
    ]);
    const input = doc(
      p(text("段落")),
      schema.nodes.heading.create({ level: 2 }, [text("标题")]),
      table,
    );
    const result = polishDocument(input, schema, options(["blockSpacing"]));
    expect(result.counts.blockSpacing).toBeGreaterThan(0);
    const names: string[] = [];
    result.doc.forEach((child) =>
      names.push(child.type.name === "paragraph" && !child.textContent ? "empty" : child.type.name),
    );
    expect(names[1]).toBe("empty");
  });

  it("合并连续空格、中文标点全角化与中英文加空格，跳过链接和代码", () => {
    const link = schema.marks.link.create({ href: "https://example.com" });
    const code = schema.marks.code.create();
    const input = doc(
      p(
        text("打开app,然后  点击"),
        text("链接a,b  文本", [link]),
        text("代码  x", [code]),
      ),
    );
    const result = polishDocument(
      input,
      schema,
      options(["collapseSpaces", "punctuation", "cjkSpacing"]),
    );
    expect(result.doc.child(0).textContent).toBe(
      "打开 app，然后 点击链接a,b  文本代码  x",
    );
    expect(result.counts.collapseSpaces).toBeGreaterThan(0);
    expect(result.counts.punctuation).toBeGreaterThan(0);
    expect(result.counts.cjkSpacing).toBeGreaterThan(0);
  });

  it("删除全空行与全空列，数字列右对齐", () => {
    const cell = (value: string) =>
      schema.nodes.tableCell.create(
        null,
        value ? [p(text(value))] : [p()],
      );
    const header = (value: string) =>
      schema.nodes.tableHeader.create(
        null,
        value ? [p(text(value))] : [p()],
      );
    const row = (...cells: ReturnType<typeof cell>[]) =>
      schema.nodes.tableRow.create(null, cells);
    const table = schema.nodes.table.create(null, [
      row(header("名称"), header("数量"), header("")),
      row(cell("苹果"), cell("3"), cell("")),
      row(cell(""), cell(""), cell("")),
      row(cell("香蕉"), cell("5"), cell("")),
    ]);
    const result = polishDocument(doc(table), schema, options(["tableCleanup"]));
    const cleaned = result.doc.child(0);
    expect(cleaned.childCount).toBe(3);
    expect(cleaned.child(1).childCount).toBe(2);
    expect(cleaned.child(1).child(1).attrs.align).toBe("right");
    expect(cleaned.child(2).child(1).attrs.align).toBe("right");
    expect(result.counts.tableCleanup).toBeGreaterThan(0);
  });

  it("整表全空时保留空表，不生成没有行的非法表格节点", () => {
    const cell = () => schema.nodes.tableCell.create(null, [p()]);
    const row = () => schema.nodes.tableRow.create(null, [cell(), cell()]);
    const table = schema.nodes.table.create(null, [row(), row()]);
    const result = polishDocument(doc(table), schema, options(["tableCleanup"]));
    const cleaned = result.doc.child(0);
    expect(cleaned.type.name).toBe("table");
    expect(cleaned.childCount).toBeGreaterThan(0);
    // content: [] 违反 tableRow+，写盘后下次解析会失败
    expect(() => schema.nodeFromJSON(cleaned.toJSON())).not.toThrow();
  });

  it("标题层级不跳级，只向上修正", () => {
    const heading = (level: number, value: string) =>
      schema.nodes.heading.create({ level }, [text(value)]);
    const input = doc(
      heading(1, "一"),
      heading(3, "三"),
      heading(2, "二"),
      heading(4, "四"),
    );
    const result = polishDocument(input, schema, options(["headingLevels"]));
    const levels: number[] = [];
    result.doc.forEach((child) => levels.push(child.attrs.level));
    expect(levels).toEqual([1, 2, 2, 3]);
    expect(result.counts.headingLevels).toBe(2);
  });

  it("有序列表从 1 重新编号", () => {
    const item = (value: string) =>
      schema.nodes.listItem.create(null, [p(text(value))]);
    const input = doc(
      schema.nodes.orderedList.create({ start: 4 }, [item("一"), item("二")]),
    );
    const result = polishDocument(input, schema, options(["orderedRenumber"]));
    expect(result.doc.child(0).attrs.start).toBe(1);
    expect(result.counts.orderedRenumber).toBe(1);
  });

  it("已完成任务移到清单末尾", () => {
    const task = (checked: boolean, value: string) =>
      schema.nodes.taskItem.create({ checked }, [p(text(value))]);
    const input = doc(
      schema.nodes.taskList.create(null, [
        task(true, "已完成"),
        task(false, "待办一"),
        task(false, "待办二"),
      ]),
    );
    const result = polishDocument(input, schema, options(["sortTasks"]));
    const values: string[] = [];
    result.doc.child(0).forEach((child) => values.push(child.textContent));
    expect(values).toEqual(["待办一", "待办二", "已完成"]);
    expect(result.counts.sortTasks).toBeGreaterThan(0);
  });

  it("清理单元格及容器内多余空段落", () => {
    const cell = schema.nodes.tableCell.create(null, [
      p(),
      p(text("内容")),
      p(),
      p(),
    ]);
    const table = schema.nodes.table.create(null, [
      schema.nodes.tableRow.create(null, [cell]),
    ]);
    const result = polishDocument(
      doc(table),
      schema,
      options(["emptyParagraphs"]),
    );
    const cleanedCell = result.doc.child(0).child(0).child(0);
    expect(cleanedCell.childCount).toBe(1);
    expect(cleanedCell.textContent).toBe("内容");
    expect(result.counts.emptyParagraphs).toBe(3);
  });

  it("清理非 JSON 代码块首尾独立中括号行并保留 JSON 数组", () => {
    const bashCode = schema.nodes.codeBlock.create(
      { language: "bash" },
      text("[\nkubectl describe pod POD_NAME\n]"),
    );
    const jsonCode = schema.nodes.codeBlock.create(
      { language: "json" },
      text('[\n  {"a": 1}\n]'),
    );
    const result = polishDocument(
      doc(bashCode, jsonCode),
      schema,
      options(["codeBlockBrackets"]),
    );
    expect(result.doc.child(0).textContent).toBe("kubectl describe pod POD_NAME");
    expect(result.doc.child(1).textContent).toBe('[\n  {"a": 1}\n]');
    expect(result.counts.codeBlockBrackets).toBe(1);
  });

  it("删除块与块之间空行：移除标题、引用、段落之间的所有空段落，并覆盖 blockSpacing", () => {
    const h = schema.nodes.heading.create({ level: 2 }, text("标题"));
    const empty1 = p();
    const quote = schema.nodes.blockquote.create(null, [p(text("引用内容"))]);
    const empty2 = p();
    const body = p(text("正文内容"));

    const result = polishDocument(
      doc(h, empty1, quote, empty2, body),
      schema,
      options(["blockSpacing", "emptyParagraphs", "removeBlockEmptyLines"]),
    );

    expect(result.doc.childCount).toBe(3);
    expect(result.doc.child(0).type.name).toBe("heading");
    expect(result.doc.child(1).type.name).toBe("blockquote");
    expect(result.doc.child(2).type.name).toBe("paragraph");
    expect(result.counts.removeBlockEmptyLines).toBe(2);
    expect(result.counts.blockSpacing).toBeUndefined();
  });
});
