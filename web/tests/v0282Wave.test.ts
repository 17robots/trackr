import { describe, expect, test } from "bun:test";
import {
  parseSinglePastedUrl,
  parseStandaloneExternalEmbedLine,
  resolveExternalEmbed,
} from "../src/mediaEmbeds";
import {
  findHotkeyConflicts,
  formatHotkeyDisplay,
  loadCustomHotkeys,
  saveCustomHotkeys,
  serializeHotkeyEvent,
} from "../src/hotkeys";
import { loadAppearancePrefs, saveAppearancePrefs } from "../src/workspacePrefs";

describe("External link embeds & bookmarks", () => {
  test("resolves YouTube watch, youtu.be, shorts, and timestamp links to youtube-nocookie iframe", () => {
    const a = resolveExternalEmbed("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s", "embed");
    expect(a?.kind).toBe("iframe");
    expect(a?.provider).toBe("youtube");
    expect(a?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90");

    const b = resolveExternalEmbed("https://youtu.be/dQw4w9WgXcQ?t=45", "embed|Intro");
    expect(b?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=45");
    expect(b?.title).toBe("Intro");

    const c = resolveExternalEmbed("https://youtube.com/shorts/abcDEF12345", "");
    expect(c?.embedUrl).toBe("https://www.youtube-nocookie.com/embed/abcDEF12345");
  });

  test("resolves Vimeo, Spotify, Loom, Figma, CodePen, SoundCloud, and generic web bookmarks", () => {
    expect(resolveExternalEmbed("https://vimeo.com/123456789")?.embedUrl).toBe(
      "https://player.vimeo.com/video/123456789",
    );
    const spTrack = resolveExternalEmbed("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT");
    expect(spTrack?.aspect).toBe("compact");
    expect(spTrack?.embedUrl).toBe("https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT");
    const spList = resolveExternalEmbed("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M");
    expect(spList?.aspect).toBe("tall");

    expect(resolveExternalEmbed("https://www.loom.com/share/abc12345")?.embedUrl).toBe(
      "https://www.loom.com/embed/abc12345",
    );
    expect(resolveExternalEmbed("https://codepen.io/chriscoyier/pen/gfdDu")?.embedUrl).toBe(
      "https://codepen.io/chriscoyier/embed/gfdDu?default-tab=result",
    );
    expect(resolveExternalEmbed("https://www.figma.com/design/abc/MyFile")?.provider).toBe("figma");

    const bm = resolveExternalEmbed("https://example.com/blog/worldbuilding", "bookmark|Worldbuilding Guide");
    expect(bm?.kind).toBe("bookmark");
    expect(bm?.title).toBe("Worldbuilding Guide");
    expect(bm?.hostname).toBe("example.com");
  });

  test("keeps plain markdown links as hyperlinks and embeds only ![]() syntax", () => {
    expect(parseStandaloneExternalEmbedLine("[Watch](https://youtu.be/dQw4w9WgXcQ)")).toBeNull();
    expect(parseStandaloneExternalEmbedLine("https://youtu.be/dQw4w9WgXcQ")).toBeNull();
    const embedded = parseStandaloneExternalEmbedLine("![embed](https://youtu.be/dQw4w9WgXcQ)");
    expect(embedded?.kind).toBe("iframe");
    expect(embedded?.provider).toBe("youtube");
    const bookmarked = parseStandaloneExternalEmbedLine("![bookmark](https://news.ycombinator.com)");
    expect(bookmarked?.kind).toBe("bookmark");
  });

  test("parseSinglePastedUrl accepts single http(s) URLs and rejects prose or unsafe schemes", () => {
    expect(parseSinglePastedUrl("https://youtu.be/dQw4w9WgXcQ")).toBe("https://youtu.be/dQw4w9WgXcQ");
    expect(parseSinglePastedUrl("check https://youtu.be/dQw4w9WgXcQ")).toBeNull();
    expect(parseSinglePastedUrl("javascript:alert(1)")).toBeNull();
  });
});

describe("Rebindable hotkeys & appearance preferences", () => {
  test("serializes modifier combos, formats glyphs, detects conflicts, and persists custom hotkeys", () => {
    const combo = serializeHotkeyEvent({
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: true,
      key: "S",
      code: "KeyS",
    } as KeyboardEvent);
    expect(combo).toBe("Mod+Shift+S");
    expect(formatHotkeyDisplay("Mod+Shift+\\", true)).toBe("⌘⇧\\");
    expect(formatHotkeyDisplay("Mod+Shift+\\", false)).toBe("Ctrl+Shift+\\");

    const conflicts = findHotkeyConflicts({ splitView: "Mod+O" });
    expect(conflicts.get("Mod+O")).toEqual(["quickOpen", "splitView"]);

    const store = new Map<string, string>();
    const origLS = globalThis.localStorage;
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    };
    try {
      saveCustomHotkeys({ splitView: "Alt+2" });
      expect(loadCustomHotkeys()).toEqual({ splitView: "Alt+2" });
      saveCustomHotkeys({});
      expect(loadCustomHotkeys()).toEqual({});

      saveAppearancePrefs({
        editorFont: "serif",
        lineHeight: "airy",
        customCssEnabled: true,
        customCss: ".page-title-input { font-weight: 700; }",
      });
      expect(loadAppearancePrefs()).toEqual({
        editorFont: "serif",
        lineHeight: "airy",
        customCssEnabled: true,
        customCss: ".page-title-input { font-weight: 700; }",
      });
    } finally {
      (globalThis as Record<string, unknown>).localStorage = origLS;
    }
  });
});
