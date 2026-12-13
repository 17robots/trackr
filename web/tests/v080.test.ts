import { describe, expect, test } from "bun:test";
import { isNativeMobileApp, parseNativeDeepLink } from "../src/app/nativeBridge";

describe("v0.8.0 native mobile bridge & deep links", () => {
  test("detects non-native browser environment cleanly", () => {
    expect(isNativeMobileApp()).toBe(false);
  });

  test("parses trackr:// deep links for daily, search, and capture", () => {
    expect(parseNativeDeepLink("trackr://daily")).toEqual({ kind: "daily" });
    expect(parseNativeDeepLink("trackr://search/")).toEqual({ kind: "search" });
    expect(
      parseNativeDeepLink(
        "trackr://capture?title=Buy+Milk&url=https%3A%2F%2Fexample.com&body=Organic",
      ),
    ).toEqual({
      kind: "capture",
      title: "Buy Milk",
      body: "Source: https://example.com\n\nOrganic",
    });
    expect(parseNativeDeepLink("https://example.com/foo")).toBeNull();
  });
});
