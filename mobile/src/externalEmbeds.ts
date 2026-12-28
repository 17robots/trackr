// External embed & Web Bookmark card resolver + cached unfurl client for Trackr Mobile.
// Delegates URL/provider matching to packages/shared/mediaEmbeds.ts so `![embed](url)`,
// `![bookmark](url)`, and known video/audio/design URLs render crisp interactive cards on native mobile.

import { authHeaders, vaultApiBase } from "./api";
import type { SavedServer } from "./types";
import {
  resolveExternalEmbedCore,
  type BookmarkUnfurl,
  type ExternalEmbedProvider,
} from "../../packages/shared/mediaEmbeds";

export type MobileEmbedProvider = ExternalEmbedProvider;
export type UnfurlResult = BookmarkUnfurl;

export interface MobileExternalEmbedInfo {
  kind: "video" | "provider" | "bookmark";
  provider: MobileEmbedProvider;
  providerLabel: string;
  sourceUrl: string;
  title: string;
  hasCustomTitle: boolean;
  hostname: string;
  thumbnailUrl?: string;
  accentColor: string;
}

export function resolveMobileExternalEmbed(
  rawUrl: string,
  label = "",
): MobileExternalEmbedInfo | null {
  const res = resolveExternalEmbedCore(rawUrl, label);
  if (!res) return null;
  const info: MobileExternalEmbedInfo = {
    kind: res.mobileKind,
    provider: res.provider,
    providerLabel: res.providerLabel,
    sourceUrl: res.sourceUrl,
    title: res.title,
    hasCustomTitle: res.hasCustomTitle,
    hostname: res.hostname,
    accentColor: res.accentColor,
  };
  if (res.thumbnailUrl !== undefined) {
    info.thumbnailUrl = res.thumbnailUrl;
  }
  return info;
}

// Client-side in-memory cache + inflight dedupe for GET /api/v1/unfurl.
const unfurlCache = new Map<string, UnfurlResult | null>();
const unfurlInflight = new Map<string, Promise<UnfurlResult | null>>();

export function getCachedUnfurl(url: string): UnfurlResult | null | undefined {
  return unfurlCache.get(url);
}

export async function fetchMobileUnfurl(
  server: SavedServer | null | undefined,
  url: string,
): Promise<UnfurlResult | null> {
  if (!server || !url) return null;
  if (unfurlCache.has(url)) return unfurlCache.get(url) ?? null;
  const existing = unfurlInflight.get(url);
  if (existing) return existing;

  const p = (async (): Promise<UnfurlResult | null> => {
    try {
      const base = vaultApiBase(server);
      const res = await fetch(`${base}/api/v1/unfurl?url=${encodeURIComponent(url)}`, {
        method: "GET",
        headers: authHeaders(server.token),
      });
      if (!res.ok) {
        unfurlCache.set(url, null);
        return null;
      }
      const data = (await res.json()) as Partial<UnfurlResult>;
      const result: UnfurlResult = {
        url: typeof data.url === "string" ? data.url : url,
        title: typeof data.title === "string" ? data.title : "",
        description: typeof data.description === "string" ? data.description : "",
        site_name: typeof data.site_name === "string" ? data.site_name : "",
        image: typeof data.image === "string" ? data.image : "",
        favicon: typeof data.favicon === "string" ? data.favicon : "",
      };
      if (unfurlCache.size > 128) {
        const firstKey = unfurlCache.keys().next().value;
        if (firstKey !== undefined) unfurlCache.delete(firstKey);
      }
      unfurlCache.set(url, result);
      return result;
    } catch {
      return null;
    } finally {
      unfurlInflight.delete(url);
    }
  })();

  unfurlInflight.set(url, p);
  return p;
}
