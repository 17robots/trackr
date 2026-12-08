interface IconProps {
  size?: number;
  class?: string;
}

const base = (size = 16) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "1.75",
  "stroke-linecap": "round" as const,
  "stroke-linejoin": "round" as const,
  "aria-hidden": "true" as const,
});

export function IconSidebar(p: IconProps) {
  return (
    <svg {...base(p.size)} class={p.class}>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <line x1="9" y1="3" x2="9" y2="21" />
    </svg>
  );
}

export function IconSearch(p: IconProps) {
  return (
    <svg {...base(p.size)} class={p.class}>
      <circle cx="11" cy="11" r="7" />
      <line x1="20" y1="20" x2="16.2" y2="16.2" />
    </svg>
  );
}

export function IconFolder(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14)} class={p.class}>
      <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </svg>
  );
}

export function IconFile(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14)} class={p.class}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
    </svg>
  );
}

export function IconPlus(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14)} class={p.class}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconChevron(p: IconProps & { open?: boolean }) {
  return (
    <svg
      {...base(p.size ?? 13)}
      class={p.class}
      style={{
        transform: p.open ? "rotate(90deg)" : "rotate(0deg)",
        transition: "transform 150ms cubic-bezier(0.16, 1, 0.3, 1)",
      }}
    >
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function IconCheck(p: IconProps) {
  return (
    <svg {...base(p.size ?? 14)} class={p.class}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}
