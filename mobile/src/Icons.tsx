import React from "react";
import Svg, { Circle, Line, Path, Polygon, Polyline, Rect } from "react-native-svg";

export interface IconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

function baseProps(p: IconProps, defaultSize = 18) {
  return {
    width: p.size ?? defaultSize,
    height: p.size ?? defaultSize,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: p.color ?? "#f1f1f3",
    strokeWidth: p.strokeWidth ?? 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
}

export function IconMenu(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="4" y1="6" x2="20" y2="6" />
      <Line x1="4" y1="12" x2="20" y2="12" />
      <Line x1="4" y1="18" x2="20" y2="18" />
    </Svg>
  );
}

export function IconSidebar(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="3" />
      <Line x1="9" y1="3" x2="9" y2="21" />
    </Svg>
  );
}

export function IconSearch(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="11" cy="11" r="7" />
      <Line x1="20" y1="20" x2="16.2" y2="16.2" />
    </Svg>
  );
}

export function IconPlus(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="12" y1="5" x2="12" y2="19" />
      <Line x1="5" y1="12" x2="19" y2="12" />
    </Svg>
  );
}

export function IconMinus(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="5" y1="12" x2="19" y2="12" />
    </Svg>
  );
}

export function IconCheck(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polyline points="20 6 9 17 4 12" />
    </Svg>
  );
}

export function IconCheckSquare(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="4" />
      <Polyline points="8.5 12.5 11 15 16 9.5" />
    </Svg>
  );
}

export function IconSquare(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="4" />
    </Svg>
  );
}

export function IconFile(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <Polyline points="14 2 14 8 20 8" />
    </Svg>
  );
}

export function IconFileText(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <Polyline points="14 2 14 8 20 8" />
      <Line x1="8" y1="13" x2="16" y2="13" />
      <Line x1="8" y1="17" x2="13" y2="17" />
    </Svg>
  );
}

export function IconFolder(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </Svg>
  );
}

export function IconDatabase(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M4 6c0 1.66 3.58 3 8 3s8-1.34 8-3-3.58-3-8-3-8 1.34-8 3z" />
      <Path d="M4 6v12c0 1.66 3.58 3 8 3s8-1.34 8-3V6" />
      <Path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
    </Svg>
  );
}

export function IconTable(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Line x1="3" y1="9" x2="21" y2="9" />
      <Line x1="3" y1="15" x2="21" y2="15" />
      <Line x1="9" y1="9" x2="9" y2="21" />
    </Svg>
  );
}

export function IconLayoutGrid(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="7" height="7" rx="1.5" />
      <Rect x="14" y="3" width="7" height="7" rx="1.5" />
      <Rect x="3" y="14" width="7" height="7" rx="1.5" />
      <Rect x="14" y="14" width="7" height="7" rx="1.5" />
    </Svg>
  );
}

export function IconColumns(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Line x1="9" y1="3" x2="9" y2="21" />
      <Line x1="15" y1="3" x2="15" y2="21" />
    </Svg>
  );
}

export function IconList(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="8" y1="6" x2="21" y2="6" />
      <Line x1="8" y1="12" x2="21" y2="12" />
      <Line x1="8" y1="18" x2="21" y2="18" />
      <Circle cx="4" cy="6" r="1" />
      <Circle cx="4" cy="12" r="1" />
      <Circle cx="4" cy="18" r="1" />
    </Svg>
  );
}

export function IconCalendar(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="4" width="18" height="18" rx="2" />
      <Line x1="16" y1="2" x2="16" y2="6" />
      <Line x1="8" y1="2" x2="8" y2="6" />
      <Line x1="3" y1="10" x2="21" y2="10" />
    </Svg>
  );
}

export function IconSettings(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="12" r="3" />
      <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </Svg>
  );
}

export function IconServer(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="2" y="3" width="20" height="7" rx="2" />
      <Rect x="2" y="14" width="20" height="7" rx="2" />
      <Line x1="6" y1="6.5" x2="6.01" y2="6.5" />
      <Line x1="6" y1="17.5" x2="6.01" y2="17.5" />
    </Svg>
  );
}

export function IconSun(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="12" r="4" />
      <Line x1="12" y1="2" x2="12" y2="4" />
      <Line x1="12" y1="20" x2="12" y2="22" />
      <Line x1="4.93" y1="4.93" x2="6.34" y2="6.34" />
      <Line x1="17.66" y1="17.66" x2="19.07" y2="19.07" />
      <Line x1="2" y1="12" x2="4" y2="12" />
      <Line x1="20" y1="12" x2="22" y2="12" />
      <Line x1="6.34" y1="17.66" x2="4.93" y2="19.07" />
      <Line x1="19.07" y1="4.93" x2="17.66" y2="6.34" />
    </Svg>
  );
}

export function IconMoon(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </Svg>
  );
}

export function IconChevronRight(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="9 18 15 12 9 6" />
    </Svg>
  );
}

export function IconChevronDown(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="6 9 12 15 18 9" />
    </Svg>
  );
}

export function IconArrowLeft(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="19" y1="12" x2="5" y2="12" />
      <Polyline points="12 19 5 12 12 5" />
    </Svg>
  );
}

export function IconTrash(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polyline points="3 6 5 6 21 6" />
      <Path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <Line x1="10" y1="11" x2="10" y2="17" />
      <Line x1="14" y1="11" x2="14" y2="17" />
      <Path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </Svg>
  );
}

export function IconEdit(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </Svg>
  );
}

export function IconEye(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <Circle cx="12" cy="12" r="3" />
    </Svg>
  );
}

export function IconShare(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="18" cy="5" r="3" />
      <Circle cx="6" cy="12" r="3" />
      <Circle cx="18" cy="19" r="3" />
      <Line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
      <Line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </Svg>
  );
}

export function IconZap(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </Svg>
  );
}

export function IconLock(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="4" y="11" width="16" height="10" rx="2" />
      <Path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  );
}

export function IconX(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="18" y1="6" x2="6" y2="18" />
      <Line x1="6" y1="6" x2="18" y2="18" />
    </Svg>
  );
}

export function IconCamera(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <Circle cx="12" cy="13" r="4" />
    </Svg>
  );
}

export function IconImage(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Circle cx="8.5" cy="8.5" r="1.5" />
      <Polyline points="21 15 16 10 5 21" />
    </Svg>
  );
}

export function IconTag(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <Line x1="7" y1="7" x2="7.01" y2="7" />
    </Svg>
  );
}

export function IconStar(p: IconProps & { filled?: boolean }) {
  return (
    <Svg
      width={p.size ?? 18}
      height={p.size ?? 18}
      viewBox="0 0 24 24"
      fill={p.filled ? p.color ?? "#fbbf24" : "none"}
      stroke={p.color ?? "#f1f1f3"}
      strokeWidth={p.strokeWidth ?? 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </Svg>
  );
}

export function IconRefresh(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polyline points="23 4 23 10 17 10" />
      <Path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </Svg>
  );
}

export function IconCopy(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="9" y="9" width="13" height="13" rx="2" />
      <Path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Svg>
  );
}

export function IconQrCode(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="7" height="7" rx="1" />
      <Rect x="14" y="3" width="7" height="7" rx="1" />
      <Rect x="3" y="14" width="7" height="7" rx="1" />
      <Line x1="14" y1="14" x2="14" y2="21" />
      <Line x1="14" y1="14" x2="21" y2="14" />
      <Line x1="21" y1="18" x2="21" y2="21" />
      <Line x1="18" y1="21" x2="21" y2="21" />
    </Svg>
  );
}

export function IconLink(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <Path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </Svg>
  );
}

export function IconRestore(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polyline points="1 4 1 10 7 10" />
      <Path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
    </Svg>
  );
}

export function IconMoreVertical(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="5" r="1.2" />
      <Circle cx="12" cy="12" r="1.2" />
      <Circle cx="12" cy="19" r="1.2" />
    </Svg>
  );
}

export function IconSliders(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="4" y1="21" x2="4" y2="14" />
      <Line x1="4" y1="10" x2="4" y2="3" />
      <Line x1="12" y1="21" x2="12" y2="12" />
      <Line x1="12" y1="8" x2="12" y2="3" />
      <Line x1="20" y1="21" x2="20" y2="16" />
      <Line x1="20" y1="12" x2="20" y2="3" />
      <Line x1="1" y1="14" x2="7" y2="14" />
      <Line x1="9" y1="8" x2="15" y2="8" />
      <Line x1="17" y1="16" x2="23" y2="16" />
    </Svg>
  );
}

export function IconCode(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polyline points="16 18 22 12 16 6" />
      <Polyline points="8 6 2 12 8 18" />
    </Svg>
  );
}

export function IconHash(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="4" y1="9" x2="20" y2="9" />
      <Line x1="4" y1="15" x2="20" y2="15" />
      <Line x1="10" y1="3" x2="8" y2="21" />
      <Line x1="16" y1="3" x2="14" y2="21" />
    </Svg>
  );
}

export function IconLogout(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <Polyline points="16 17 21 12 16 7" />
      <Line x1="21" y1="12" x2="9" y2="12" />
    </Svg>
  );
}

export function IconWifiOff(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="1" y1="1" x2="23" y2="23" />
      <Path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55" />
      <Path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39" />
      <Path d="M10.71 5.05A16 16 0 0 1 22.58 9" />
      <Path d="M1.42 9a15.91 15.91 0 0 1 4.7-2.88" />
      <Path d="M8.53 16.11a6 6 0 0 1 6.95 0" />
      <Line x1="12" y1="20" x2="12.01" y2="20" />
    </Svg>
  );
}

export function IconAlertCircle(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="12" r="10" />
      <Line x1="12" y1="8" x2="12" y2="12" />
      <Line x1="12" y1="16" x2="12.01" y2="16" />
    </Svg>
  );
}

export function IconChevronLeft(p: IconProps) {
  return (
    <Svg {...baseProps(p, 16)}>
      <Polyline points="15 18 9 12 15 6" />
    </Svg>
  );
}

export function IconMoreHorizontal(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="5" cy="12" r="1.4" fill={p.color ?? "#f1f1f3"} stroke="none" />
      <Circle cx="12" cy="12" r="1.4" fill={p.color ?? "#f1f1f3"} stroke="none" />
      <Circle cx="19" cy="12" r="1.4" fill={p.color ?? "#f1f1f3"} stroke="none" />
    </Svg>
  );
}

export function IconChevronsUpDown(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="7 15 12 20 17 15" />
      <Polyline points="7 9 12 4 17 9" />
    </Svg>
  );
}

export function IconPagesNav(p: IconProps) {
  return (
    <Svg {...baseProps(p, 19)}>
      <Line x1="4" y1="6.5" x2="20" y2="6.5" />
      <Line x1="4" y1="12" x2="20" y2="12" />
      <Line x1="4" y1="17.5" x2="15" y2="17.5" />
    </Svg>
  );
}

export function IconDailyNav(p: IconProps) {
  return (
    <Svg {...baseProps(p, 19)}>
      <Rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <Line x1="8" y1="3" x2="8" y2="6.5" />
      <Line x1="16" y1="3" x2="16" y2="6.5" />
      <Line x1="3.5" y1="10" x2="20.5" y2="10" />
      <Circle cx="12" cy="15" r="1.4" fill={p.color ?? "#f1f1f3"} stroke="none" />
    </Svg>
  );
}

export function IconClock(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="12" cy="12" r="9" />
      <Polyline points="12 7 12 12 15.5 14" />
    </Svg>
  );
}

export function IconArrowUpDown(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="7 15 4 18 1 15" />
      <Line x1="4" y1="6" x2="4" y2="18" />
      <Polyline points="17 9 20 6 23 9" />
      <Line x1="20" y1="6" x2="20" y2="18" />
    </Svg>
  );
}

export function IconExternalLink(p: IconProps) {
  return (
    <Svg {...baseProps(p, 16)}>
      <Path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <Polyline points="15 3 21 3 21 9" />
      <Line x1="10" y1="14" x2="21" y2="3" />
    </Svg>
  );
}

export function IconFeed(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="4" width="18" height="6.5" rx="1.5" />
      <Rect x="3" y="13.5" width="18" height="6.5" rx="1.5" />
    </Svg>
  );
}

export function IconFolderPlus(p: IconProps) {
  return (
    <Svg {...baseProps(p, 16)}>
      <Path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
      <Line x1="12" y1="11" x2="12" y2="17" />
      <Line x1="9" y1="14" x2="15" y2="14" />
    </Svg>
  );
}

export function IconFilter(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </Svg>
  );
}

export function IconPlay(p: IconProps & { filled?: boolean }) {
  return (
    <Svg
      width={p.size ?? 15}
      height={p.size ?? 15}
      viewBox="0 0 24 24"
      fill={p.filled ? p.color ?? "#f1f1f3" : "none"}
      stroke={p.color ?? "#f1f1f3"}
      strokeWidth={p.strokeWidth ?? 1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Polygon points="6 4 20 12 6 20 6 4" />
    </Svg>
  );
}

export function IconDownload(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <Polyline points="7 10 12 15 17 10" />
      <Line x1="12" y1="15" x2="12" y2="3" />
    </Svg>
  );
}

export function IconLayout(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Line x1="3" y1="9" x2="21" y2="9" />
    </Svg>
  );
}

export function IconSplit(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Line x1="10" y1="3" x2="10" y2="21" />
    </Svg>
  );
}

export function IconTimeline(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Line x1="3" y1="6" x2="14" y2="6" strokeWidth={2.4} />
      <Line x1="8" y1="12" x2="21" y2="12" strokeWidth={2.4} />
      <Line x1="5" y1="18" x2="17" y2="18" strokeWidth={2.4} />
    </Svg>
  );
}

export function IconChronicle(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Line x1="7" y1="3" x2="7" y2="21" />
      <Circle cx="7" cy="6" r="2" />
      <Circle cx="7" cy="12" r="2" />
      <Circle cx="7" cy="18" r="2" />
      <Line x1="12" y1="6" x2="20" y2="6" />
      <Line x1="12" y1="12" x2="20" y2="12" />
      <Line x1="12" y1="18" x2="18" y2="18" />
    </Svg>
  );
}

export function IconMapPin(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
      <Circle cx="12" cy="10" r="3" />
    </Svg>
  );
}

export function IconMatrix(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Line x1="3" y1="9" x2="21" y2="9" />
      <Line x1="3" y1="15" x2="21" y2="15" />
      <Line x1="9" y1="3" x2="9" y2="21" />
      <Line x1="15" y1="3" x2="15" y2="21" />
    </Svg>
  );
}

export function IconTree(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="6" cy="5" r="2" />
      <Circle cx="18" cy="12" r="2" />
      <Circle cx="18" cy="19" r="2" />
      <Path d="M6 7v12h10" />
      <Line x1="6" y1="12" x2="16" y2="12" />
    </Svg>
  );
}

export function IconGraph(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="6" cy="6" r="2.5" />
      <Circle cx="18" cy="7" r="2.5" />
      <Circle cx="12" cy="18" r="2.5" />
      <Line x1="8.2" y1="6.8" x2="15.5" y2="6.8" />
      <Line x1="7.2" y1="8.2" x2="10.8" y2="15.8" />
      <Line x1="16.8" y1="9.2" x2="13.2" y2="15.8" />
    </Svg>
  );
}

export function IconHeatmap(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="4.5" height="4.5" rx="1" />
      <Rect x="9.75" y="3" width="4.5" height="4.5" rx="1" fill={p.color ?? "#f1f1f3"} fillOpacity="0.45" />
      <Rect x="16.5" y="3" width="4.5" height="4.5" rx="1" />
      <Rect x="3" y="9.75" width="4.5" height="4.5" rx="1" fill={p.color ?? "#f1f1f3"} fillOpacity="0.3" />
      <Rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1" fill={p.color ?? "#f1f1f3"} fillOpacity="0.85" />
      <Rect x="16.5" y="9.75" width="4.5" height="4.5" rx="1" fill={p.color ?? "#f1f1f3"} fillOpacity="0.5" />
      <Rect x="3" y="16.5" width="4.5" height="4.5" rx="1" />
      <Rect x="9.75" y="16.5" width="4.5" height="4.5" rx="1" />
      <Rect x="16.5" y="16.5" width="4.5" height="4.5" rx="1" fill={p.color ?? "#f1f1f3"} fillOpacity="0.7" />
    </Svg>
  );
}

export function IconTracker(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="12" cy="12" r="9" />
      <Polyline points="8.5 12.5 11 15 16 9.5" />
    </Svg>
  );
}

export function IconChart(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Line x1="18" y1="20" x2="18" y2="10" />
      <Line x1="12" y1="20" x2="12" y2="4" />
      <Line x1="6" y1="20" x2="6" y2="14" />
    </Svg>
  );
}

export function IconLayers(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polygon points="12 2 2 7 12 12 22 7 12 2" />
      <Polyline points="2 17 12 22 22 17" />
      <Polyline points="2 12 12 17 22 12" />
    </Svg>
  );
}

export function IconUpload(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <Polyline points="17 8 12 3 7 8" />
      <Line x1="12" y1="3" x2="12" y2="15" />
    </Svg>
  );
}

export function IconShield(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </Svg>
  );
}

export function IconMove(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="17 1 21 5 17 9" />
      <Path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <Polyline points="7 23 3 19 7 15" />
      <Path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </Svg>
  );
}

export function IconCanvas(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="7" height="6" rx="1.5" />
      <Rect x="14" y="15" width="7" height="6" rx="1.5" />
      <Path d="M10 6h4a2 2 0 0 1 2 2v7" />
    </Svg>
  );
}

export function IconGlobe(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="12" cy="12" r="9.5" />
      <Line x1="2.5" y1="12" x2="21.5" y2="12" />
      <Path d="M12 2.5a14.5 14.5 0 0 1 4 9.5 14.5 14.5 0 0 1-4 9.5 14.5 14.5 0 0 1-4-9.5 14.5 14.5 0 0 1 4-9.5z" />
    </Svg>
  );
}

export function IconMaximize(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="15 3 21 3 21 9" />
      <Polyline points="9 21 3 21 3 15" />
      <Line x1="21" y1="3" x2="14" y2="10" />
      <Line x1="3" y1="21" x2="10" y2="14" />
    </Svg>
  );
}

export function IconMinimize(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="4 14 10 14 10 20" />
      <Polyline points="20 10 14 10 14 4" />
      <Line x1="14" y1="10" x2="21" y2="3" />
      <Line x1="3" y1="21" x2="10" y2="14" />
    </Svg>
  );
}
