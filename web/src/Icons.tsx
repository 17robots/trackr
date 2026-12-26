import type { JSX } from "@solidjs/web";

export interface IconProps {
  size?: number;
  class?: string;
}

const base = (size = 16, cls?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
  "stroke-linecap": "round" as const,
  "stroke-linejoin": "round" as const,
  "aria-hidden": "true" as const,
  class: cls ? `ui-icon ${cls}` : "ui-icon",
});

export function IconSidebar(p: IconProps) {
  return (
    <svg {...base(p.size, p.class)}>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <line x1="9" y1="3" x2="9" y2="21" />
    </svg>
  );
}

export function IconSearch(p: IconProps) {
  return (
    <svg {...base(p.size, p.class)}>
      <circle cx="11" cy="11" r="7" />
      <line x1="20" y1="20" x2="16.2" y2="16.2" />
    </svg>
  );
}

export function IconPlus(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconChevron(p: IconProps & { open?: boolean }) {
  return (
    <svg
      {...base(p.size ?? 13, p.class)}
      style={{
        transform: p.open ? "rotate(90deg)" : "rotate(0deg)",
        transition: "transform 150ms cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function IconChevronDown(p: IconProps) {
  const size = p.size ?? 11;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 12 12"
      fill="none"
      aria-hidden="true"
      class={p.class ? `ui-dropdown-caret ${p.class}` : "ui-dropdown-caret"}
    >
      <path
        d="M3 4.5 6 7.5 9 4.5"
        stroke="currentColor"
        stroke-width="1.45"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

export function IconLock(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function IconUnlock(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 7.6-1.7" />
    </svg>
  );
}

export function IconZap(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}

export function IconSettings(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

export function IconPlay(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

export function IconPencil(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </svg>
  );
}

export function IconTrash(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

export function IconPaperclip(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
    </svg>
  );
}

export function IconCamera(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

export function IconClock(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15 15" />
    </svg>
  );
}

export function IconSmartphone(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <rect x="6" y="2" width="12" height="20" rx="2" />
      <line x1="12" y1="18" x2="12.01" y2="18" />
    </svg>
  );
}

export function IconLink(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

export function IconMail(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <polyline points="22 6 12 13 2 6" />
    </svg>
  );
}

export function IconCloud(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
    </svg>
  );
}

export function IconScissors(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <line x1="20" y1="4" x2="8.12" y2="15.88" />
      <line x1="14.47" y1="14.48" x2="20" y2="20" />
      <line x1="8.12" y1="8.12" x2="12" y2="12" />
    </svg>
  );
}

export function IconAlertTriangle(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

export function IconKeyboard(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <line x1="6" y1="9" x2="6.01" y2="9" />
      <line x1="10" y1="9" x2="10.01" y2="9" />
      <line x1="14" y1="9" x2="14.01" y2="9" />
      <line x1="18" y1="9" x2="18.01" y2="9" />
      <line x1="8" y1="15" x2="16" y2="15" />
    </svg>
  );
}

export function IconCheckSquare(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <polyline points="8.5 12.5 11 15 16 9.5" />
    </svg>
  );
}

export function IconSquare(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <rect x="3" y="3" width="18" height="18" rx="3" />
    </svg>
  );
}

export function IconPrinter(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <polyline points="6 9 6 2 18 2 18 9" />
      <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </svg>
  );
}

export function IconMusic(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  );
}

export function IconList(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14, p.class)}>
      <line x1="8" y1="6" x2="21" y2="6" />
      <line x1="8" y1="12" x2="21" y2="12" />
      <line x1="8" y1="18" x2="21" y2="18" />
      <line x1="3" y1="6" x2="3.01" y2="6" />
      <line x1="3" y1="12" x2="3.01" y2="12" />
      <line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
  );
}

export function IconGripVertical(p: IconProps) {
  const size = p.size ?? 14;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      class={p.class ? `ui-icon ${p.class}` : "ui-icon"}
    >
      <circle cx="6" cy="4" r="1.15" />
      <circle cx="10" cy="4" r="1.15" />
      <circle cx="6" cy="8" r="1.15" />
      <circle cx="10" cy="8" r="1.15" />
      <circle cx="6" cy="12" r="1.15" />
      <circle cx="10" cy="12" r="1.15" />
    </svg>
  );
}

export function IconArrowUpDown(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <path d="M7 16V4" />
      <path d="M4 7l3-3 3 3" />
      <path d="M17 8v12" />
      <path d="M14 17l3 3 3-3" />
    </svg>
  );
}

export function IconGroup(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <rect x="4" y="4" width="16" height="6" rx="1.5" />
      <rect x="4" y="14" width="16" height="6" rx="1.5" />
    </svg>
  );
}

export function IconFilter(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="6" y1="12" x2="18" y2="12" />
      <line x1="10" y1="18" x2="14" y2="18" />
    </svg>
  );
}

export function IconCalendar(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

export function IconTag(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <line x1="7" y1="7" x2="7.01" y2="7" />
    </svg>
  );
}

export function IconHash(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <line x1="4" y1="9" x2="20" y2="9" />
      <line x1="4" y1="15" x2="20" y2="15" />
      <line x1="10" y1="3" x2="8" y2="21" />
      <line x1="16" y1="3" x2="14" y2="21" />
    </svg>
  );
}

export function IconStar(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  );
}

export function IconFileText(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="8" y1="13" x2="16" y2="13" />
      <line x1="8" y1="17" x2="13" y2="17" />
    </svg>
  );
}

export function IconPhone(p: IconProps) {
  return (
    <svg {...base(p.size ?? 13, p.class)}>
      <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
    </svg>
  );
}

export type UiIconName =
  | "sidebar"
  | "search"
  | "plus"
  | "lock"
  | "unlock"
  | "zap"
  | "settings"
  | "play"
  | "pencil"
  | "trash"
  | "paperclip"
  | "camera"
  | "clock"
  | "smartphone"
  | "link"
  | "mail"
  | "cloud"
  | "scissors"
  | "alert"
  | "keyboard"
  | "check-square"
  | "square"
  | "printer"
  | "music"
  | "list"
  | "grip"
  | "sort"
  | "group"
  | "filter";

const UI_ICON_MAP: Record<UiIconName, (p: IconProps) => JSX.Element> = {
  sidebar: IconSidebar,
  search: IconSearch,
  plus: IconPlus,
  lock: IconLock,
  unlock: IconUnlock,
  zap: IconZap,
  settings: IconSettings,
  play: IconPlay,
  pencil: IconPencil,
  trash: IconTrash,
  paperclip: IconPaperclip,
  camera: IconCamera,
  clock: IconClock,
  smartphone: IconSmartphone,
  link: IconLink,
  mail: IconMail,
  cloud: IconCloud,
  scissors: IconScissors,
  alert: IconAlertTriangle,
  keyboard: IconKeyboard,
  "check-square": IconCheckSquare,
  square: IconSquare,
  printer: IconPrinter,
  music: IconMusic,
  list: IconList,
  grip: IconGripVertical,
  sort: IconArrowUpDown,
  group: IconGroup,
  filter: IconFilter,
};

export function UiIcon(p: IconProps & { name: UiIconName }): JSX.Element {
  const Comp = UI_ICON_MAP[p.name];
  return Comp({ size: p.size, class: p.class });
}

export function renderUiIcon(icon: string, size = 14): JSX.Element {
  const Comp = (UI_ICON_MAP as Record<string, ((p: IconProps) => JSX.Element) | undefined>)[icon];
  return Comp ? Comp({ size }) : icon;
}
