import { describe, expect, it } from "vitest";
import {
  buildFloatingWindowUrl,
  floatingWindowLabel,
  readFloatingWindowParams,
  resolveSecondaryOpenAction,
} from "./floatingWindow";
import type { Note } from "./types";

describe("floatingWindow helpers", () => {
  it("resolves secondary open action for split vs floating preferences", () => {
    // Preference = split, no right pane -> opens in right split
    expect(resolveSecondaryOpenAction("split", false, "b.qingji", null)).toBe(
      "split",
    );
    // Preference = split, right pane occupied by another note -> 3rd pane auto-floats
    expect(
      resolveSecondaryOpenAction("split", true, "c.qingji", "b.qingji"),
    ).toBe("floating");
    // Preference = split, right pane already showing same note -> keeps split
    expect(
      resolveSecondaryOpenAction("split", true, "b.qingji", "b.qingji"),
    ).toBe("split");
    // Preference = floating -> always opens in floating window
    expect(
      resolveSecondaryOpenAction("floating", false, "b.qingji", null),
    ).toBe("floating");
    expect(
      resolveSecondaryOpenAction("floating", true, "c.qingji", "b.qingji"),
    ).toBe("floating");
  });

  it("generates deterministic Tauri-safe float-* labels", () => {
    const a = floatingWindowLabel("/vault", "notes/hello.qingji");
    const b = floatingWindowLabel("/vault", "notes/hello.qingji");
    const c = floatingWindowLabel("/vault", "notes/other.qingji");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^float-[0-9a-f]{16}$/);
  });

  it("round-trips floating window URL params", () => {
    const note: Note = {
      path: "工作/周报.qingji",
      name: "周报",
      folder: "工作",
      format: "qingji",
    };
    const url = buildFloatingWindowUrl("/Users/test/notes", note);
    const search = url.slice(url.indexOf("?"));
    const parsed = readFloatingWindowParams(search);
    expect(parsed).toEqual({
      root: "/Users/test/notes",
      note,
    });
    expect(readFloatingWindowParams("")).toBeNull();
    expect(readFloatingWindowParams("?floating=0&root=/a&path=b")).toBeNull();
  });
});
