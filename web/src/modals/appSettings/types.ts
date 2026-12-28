export type SettingsCategoryId =
  | "general"
  | "vaults"
  | "integrations"
  | "publish"
  | "sync"
  | "data"
  | "about";

export type ShowItemFn = (cat: SettingsCategoryId, keywords: string) => boolean;
