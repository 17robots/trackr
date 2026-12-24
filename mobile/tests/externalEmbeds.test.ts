import { describe, expect, test } from "bun:test";
import { resolveMobileExternalEmbed } from "../src/externalEmbeds";

describe("mobile external embeds & bookmark resolution", () => {
  test("resolves YouTube URLs to video cards with thumbnail", () => {
    const yt = resolveMobileExternalEmbed("https://youtu.be/dQw4w9WgXcQ?t=42", "embed");
    expect(yt).not.toBeNull();
    expect(yt?.kind).toBe("video");
    expect(yt?.provider).toBe("youtube");
    expect(yt?.thumbnailUrl).toBe("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
    expect(yt?.hasCustomTitle).toBe(false);
  });

  test("preserves custom titles on embed and bookmark directives", () => {
    const bm = resolveMobileExternalEmbed("https://example.com/guide", "bookmark|My Guide");
    expect(bm).not.toBeNull();
    expect(bm?.kind).toBe("bookmark");
    expect(bm?.title).toBe("My Guide");
    expect(bm?.hasCustomTitle).toBe(true);
    expect(bm?.hostname).toBe("example.com");
  });

  test("resolves Spotify, Figma, Loom, and rejects plain image URLs", () => {
    const sp = resolveMobileExternalEmbed("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT");
    expect(sp?.provider).toBe("spotify");
    expect(sp?.kind).toBe("provider");

    const fg = resolveMobileExternalEmbed("https://www.figma.com/design/abc123/Mockup");
    expect(fg?.provider).toBe("figma");

    const img = resolveMobileExternalEmbed("https://example.com/photo.png", "embed");
    expect(img).toBeNull();

    const plainImg = resolveMobileExternalEmbed("https://example.com/photo.png", "Photo");
    expect(plainImg).toBeNull();
  });

  test("rejects unsafe non-http schemes", () => {
    expect(resolveMobileExternalEmbed("javascript:alert(1)", "bookmark")).toBeNull();
    expect(resolveMobileExternalEmbed("file:///etc/passwd", "embed")).toBeNull();
  });
});
