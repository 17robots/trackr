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
