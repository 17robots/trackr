import { describe, expect, it } from "bun:test";
import { mergeNodeProps, mergeText3 } from "./merge3";

describe("mergeText3", () => {
  it("cleanly merges edits to different lines", () => {
    const base = "Line 1\nLine 2\nLine 3\nLine 4\n";
    const ours = "Line 1 (edited locally)\nLine 2\nLine 3\nLine 4\n";
    const theirs = "Line 1\nLine 2\nLine 3\nLine 4 (edited remotely)\n";
    const res = mergeText3(base, ours, theirs);
    expect(res.clean).toBe(true);
    expect(res.text).toBe("Line 1 (edited locally)\nLine 2\nLine 3\nLine 4 (edited remotely)\n");
  });

  it("cleanly merges identical concurrent edits", () => {
    const base = "a\nb\nc\n";
    const ours = "a\nB\nc\n";
    const theirs = "a\nB\nc\n";
    const res = mergeText3(base, ours, theirs);
    expect(res.clean).toBe(true);
    expect(res.text).toBe("a\nB\nc\n");
  });

  it("reports conflict and preserves both sides in annotatedText on same-line edits", () => {
    const base = "Intro\nMiddle\nOutro\n";
    const ours = "Intro\nOurs middle\nOutro\n";
    const theirs = "Intro\nTheirs middle\nOutro\n";
    const res = mergeText3(base, ours, theirs, { ours: "Device A", theirs: "Device B" });
    expect(res.clean).toBe(false);
    expect(res.annotatedText).toContain("<<<<<<< Device A");
    expect(res.annotatedText).toContain("Ours middle");
    expect(res.annotatedText).toContain("Theirs middle");
    expect(res.annotatedText).toContain(">>>>>>> Device B");
  });
});

describe("mergeNodeProps", () => {
  it("merges non-overlapping property updates cleanly", () => {
    const base = { status: "Todo", priority: "Low", owner: "Alex" };
    const ours = { status: "In Progress", priority: "Low", owner: "Alex" };
    const theirs = { status: "Todo", priority: "High", owner: "Alex" };
    const res = mergeNodeProps(base, ours, theirs);
    expect(res.clean).toBe(true);
    expect(res.conflicts).toHaveLength(0);
    expect(res.merged).toEqual({ status: "In Progress", priority: "High", owner: "Alex" });
  });

  it("records conflict when both sides change the same property differently", () => {
    const base = { status: "Todo" };
    const ours = { status: "Done" };
    const theirs = { status: "Blocked" };
    const res = mergeNodeProps(base, ours, theirs, "ours");
    expect(res.clean).toBe(false);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0].key).toBe("status");
    expect(res.merged.status).toBe("Done");
  });
});
