import { describe, expect, test } from "bun:test";
import { applyDocChangesToString, type CrdtOp, TextCrdt } from "./textCrdt";

describe("TextCrdt (Sub-line RGA Character CRDT)", () => {
  test("converges on simultaneous same-line insertions at the exact same offset", () => {
    const base = "Hello world";
    const a = new TextCrdt("alice", base);
    const b = new TextCrdt("bob", base);

    // Both Alice and Bob type on the same line at offset 5 simultaneously
    const opsA = a.applyLocalChange(5, 5, " brave");
    const opsB = b.applyLocalChange(5, 5, " new");

    let textA = a.getText();
    let textB = b.getText();
    expect(textA).toBe("Hello brave world");
    expect(textB).toBe("Hello new world");

    const changesForA = a.applyRemoteOps(opsB);
    const changesForB = b.applyRemoteOps(opsA);

    textA = applyDocChangesToString(textA, changesForA);
    textB = applyDocChangesToString(textB, changesForB);

    expect(a.getText()).toBe(b.getText());
    expect(textA).toBe(a.getText());
    expect(textB).toBe(b.getText());
    // Neither word is interleaved mid-word ("bob" > "alice" deterministically)
    expect(a.getText()).toBe("Hello new brave world");
  });

  test("converges on overlapping same-line replacements and deletions", () => {
    const base = "The quick brown fox jumps";
    const a = new TextCrdt("peer-a", base);
    const b = new TextCrdt("peer-b", base);

    // A deletes "quick brown " (4..16), B deletes "brown fox" (10..19) and inserts "red wolf"
    const opsA = a.applyLocalChange(4, 16, "");
    const opsB = b.applyLocalChange(10, 19, "red wolf");

    let docA = a.getText();
    let docB = b.getText();

    docA = applyDocChangesToString(docA, a.applyRemoteOps(opsB));
    docB = applyDocChangesToString(docB, b.applyRemoteOps(opsA));

    expect(a.getText()).toBe(b.getText());
    expect(docA).toBe(a.getText());
    expect(docB).toBe(b.getText());
    expect(a.getText()).toBe("The red wolf jumps");
  });

  test("buffers out-of-order ops and is idempotent under duplicate replays", () => {
    const a = new TextCrdt("alice", "abc");
    const b = new TextCrdt("bob", "abc");

    const op1 = a.applyLocalChange(3, 3, "DEF");
    const op2 = a.applyLocalChange(6, 6, "GHI");
    const op3 = a.applyLocalChange(4, 5, ""); // deletes 'E'

    // Deliver op3, then op2, then op1 (completely reversed!), plus duplicates
    let docB = b.getText();
    docB = applyDocChangesToString(docB, b.applyRemoteOps(op3));
    docB = applyDocChangesToString(docB, b.applyRemoteOps(op2));
    docB = applyDocChangesToString(docB, b.applyRemoteOps(op1));
    // Replay everything again — must be a no-op
    docB = applyDocChangesToString(docB, b.applyRemoteOps([...op1, ...op2, ...op3]));

    expect(b.getText()).toBe("abcDFGHI");
    expect(docB).toBe(a.getText());
  });

  test("converges across 3 concurrent peers with late-joiner snapshot merge", () => {
    const base = "Line 1: alpha\nLine 2: beta";
    const a = new TextCrdt("site-a", base);
    const b = new TextCrdt("site-b", base);

    const opsA1 = a.applyLocalChange(8, 13, "ALPHA!");
    const opsB1 = b.applyLocalChange(22, 26, "BETA!");
    a.applyRemoteOps(opsB1);
    b.applyRemoteOps(opsA1);
    expect(a.getText()).toBe("Line 1: ALPHA!\nLine 2: BETA!");
    expect(b.getText()).toBe(a.getText());

    // Late joiner C starts from base, types offline locally, then merges A's snapshot
    const c = new TextCrdt("site-c", base);
    const opsC1 = c.applyLocalChange(0, 0, "# Title\n");
    const snapA = a.exportSnapshot();

    let docC = c.getText();
    docC = applyDocChangesToString(docC, c.mergeSnapshot(snapA));
    a.applyRemoteOps(opsC1);
    b.applyRemoteOps(opsC1);

    expect(c.getText()).toBe(a.getText());
    expect(b.getText()).toBe(a.getText());
    expect(docC).toBe("# Title\nLine 1: ALPHA!\nLine 2: BETA!");
  });

  test("randomized 3-peer concurrent fuzz test always converges to identical text", () => {
    // Simple deterministic LCG so test is 100% reproducible
    let seed = 0x5eed1234;
    const rand = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };

    const base = "Start line with words.\nSecond line here.";
    const peers = [new TextCrdt("p1", base), new TextCrdt("p2", base), new TextCrdt("p3", base)];
    const docs = [base, base, base];
    const inboxes: CrdtOp[][][] = [[], [], []];

    const alphabet = ["a", "b", " ", "xy", "\n", "123", "!"];

    for (let step = 0; step < 60; step++) {
      const actor = rand(3);
      const len = peers[actor].getLength();
      const from = rand(len + 1);
      const delLen = len > from ? rand(Math.min(4, len - from) + 1) : 0;
      const ins = rand(3) === 0 ? "" : alphabet[rand(alphabet.length)];

      const ops = peers[actor].applyLocalChange(from, from + delLen, ins);
      docs[actor] = applyDocChangesToString(docs[actor], [{ from, to: from + delLen, insert: ins }]);
      expect(docs[actor]).toBe(peers[actor].getText());

      for (let other = 0; other < 3; other++) {
        if (other !== actor) inboxes[other].push(ops);
      }

      // Randomly deliver an out-of-order message to a peer
      const recv = rand(3);
      if (inboxes[recv].length > 0 && rand(2) === 0) {
        const idx = rand(inboxes[recv].length);
        const [batch] = inboxes[recv].splice(idx, 1);
        const changes = peers[recv].applyRemoteOps(batch);
        docs[recv] = applyDocChangesToString(docs[recv], changes);
        expect(docs[recv]).toBe(peers[recv].getText());
      }
    }

    // Flush all remaining messages in shuffled order
    for (let p = 0; p < 3; p++) {
      while (inboxes[p].length > 0) {
        const idx = rand(inboxes[p].length);
        const [batch] = inboxes[p].splice(idx, 1);
        const changes = peers[p].applyRemoteOps(batch);
        docs[p] = applyDocChangesToString(docs[p], changes);
      }
    }

    expect(peers[0].getText()).toBe(peers[1].getText());
    expect(peers[1].getText()).toBe(peers[2].getText());
    expect(docs[0]).toBe(peers[0].getText());
    expect(docs[1]).toBe(peers[1].getText());
    expect(docs[2]).toBe(peers[2].getText());
  });

  test("handles 150KB paste and 500 sequential keystrokes in minimal runs without stack overflow", () => {
    const bigBase = "Line of markdown text with some words.\n".repeat(2500); // ~97.5 KB
    const bigPaste = "Pasted block content.\n".repeat(7000); // ~154 KB (> JS spread limit!)
    const a = new TextCrdt("alice", bigBase);
    const b = new TextCrdt("bob", bigBase);

    expect(a.getRunCount()).toBe(1);

    const t0 = performance.now();
    const pasteOps = a.applyLocalChange(bigBase.length, bigBase.length, bigPaste);
    // 500 sequential keystrokes at the end should coalesce into the same single run!
    for (let i = 0; i < 500; i++) {
      a.applyLocalChange(a.getLength(), a.getLength(), "x");
    }
    const elapsedMs = performance.now() - t0;

    expect(a.getRunCount()).toBeLessThanOrEqual(2);
    expect(a.getLength()).toBe(bigBase.length + bigPaste.length + 500);
    expect(elapsedMs).toBeLessThan(100);

    // Peer receives the 154KB paste op cleanly without stack overflow
    const bChanges = b.applyRemoteOps(pasteOps);
    expect(b.getLength()).toBe(bigBase.length + bigPaste.length);
    expect(bChanges.length).toBe(1);
  });

  test("mergeSnapshot across different baseHash revisions adopts cleanly without duplicating text", () => {
    const rev1 = "Intro\n\n:::trackr-row 4:1 8:2,3:::\n\nTail";
    const rev2 = "Intro\n\n:::trackr-row 4:1 8:3:::\n\nTail";
    const peerA = new TextCrdt("tab-1", rev1);
    const peerB = new TextCrdt("tab-2", rev2);

    const changes = peerB.mergeSnapshot(peerA.exportSnapshot());
    const afterB = applyDocChangesToString(rev2, changes);

    expect(peerB.getText()).toBe(rev1);
    expect(afterB).toBe(rev1);
    expect(peerB.getBaseHash()).toBe(peerA.getBaseHash());
  });
});
