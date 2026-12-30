import React, { memo } from "react";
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

export const IconSidebar = memo(function IconSidebar(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="3" />
      <Line x1="9" y1="3" x2="9" y2="21" />
    </Svg>
  );
});

export const IconSearch = memo(function IconSearch(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="11" cy="11" r="7" />
      <Line x1="20" y1="20" x2="16.2" y2="16.2" />
    </Svg>
  );
});

export const IconPlus = memo(function IconPlus(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M12 5v14M5 12h14" />
    </Svg>
  );
});

export const IconMinus = memo(function IconMinus(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Line x1="5" y1="12" x2="19" y2="12" />
    </Svg>
  );
});

export const IconCheck = memo(function IconCheck(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polyline points="20 6 9 17 4 12" />
    </Svg>
  );
});

export const IconCheckSquare = memo(function IconCheckSquare(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="4" />
      <Polyline points="8.5 12.5 11 15 16 9.5" />
    </Svg>
  );
});

export const IconSquare = memo(function IconSquare(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="4" />
    </Svg>
  );
});

export const IconFile = memo(function IconFile(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6" />
    </Svg>
  );
});

export const IconFileText = memo(function IconFileText(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5" />
    </Svg>
  );
});

export const IconFolder = memo(function IconFolder(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
    </Svg>
  );
});

export const IconDatabase = memo(function IconDatabase(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M4 6c0 1.66 3.58 3 8 3s8-1.34 8-3-3.58-3-8-3-8 1.34-8 3zM4 6v12c0 1.66 3.58 3 8 3s8-1.34 8-3V6M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
    </Svg>
  );
});

export const IconTable = memo(function IconTable(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Path d="M3 9h18M3 15h18M9 9v12" />
    </Svg>
  );
});

export const IconLayoutGrid = memo(function IconLayoutGrid(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="7" height="7" rx="1.5" />
      <Rect x="14" y="3" width="7" height="7" rx="1.5" />
      <Rect x="3" y="14" width="7" height="7" rx="1.5" />
      <Rect x="14" y="14" width="7" height="7" rx="1.5" />
    </Svg>
  );
});

export const IconColumns = memo(function IconColumns(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Path d="M9 3v18M15 3v18" />
    </Svg>
  );
});

export const IconList = memo(function IconList(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M8 6h13M8 12h13M8 18h13" />
      <Circle cx="4" cy="6" r="1" />
      <Circle cx="4" cy="12" r="1" />
      <Circle cx="4" cy="18" r="1" />
    </Svg>
  );
});

export const IconCalendar = memo(function IconCalendar(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="4" width="18" height="18" rx="2" />
      <Path d="M16 2v4M8 2v4M3 10h18" />
    </Svg>
  );
});

export const IconSettings = memo(function IconSettings(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="12" r="3" />
      <Path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </Svg>
  );
});

export const IconServer = memo(function IconServer(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="2" y="3" width="20" height="7" rx="2" />
      <Rect x="2" y="14" width="20" height="7" rx="2" />
      <Path d="M6 6.5h.01M6 17.5h.01" />
    </Svg>
  );
});

export const IconSun = memo(function IconSun(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="12" r="4" />
      <Path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </Svg>
  );
});

export const IconChevronRight = memo(function IconChevronRight(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="9 18 15 12 9 6" />
    </Svg>
  );
});

export const IconChevronDown = memo(function IconChevronDown(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="6 9 12 15 18 9" />
    </Svg>
  );
});

export const IconArrowLeft = memo(function IconArrowLeft(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M19 12H5M12 19l-7-7 7-7" />
    </Svg>
  );
});

export const IconTrash = memo(function IconTrash(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </Svg>
  );
});

export const IconEdit = memo(function IconEdit(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
    </Svg>
  );
});

export const IconEye = memo(function IconEye(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <Circle cx="12" cy="12" r="3" />
    </Svg>
  );
});

export const IconShare = memo(function IconShare(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="18" cy="5" r="3" />
      <Circle cx="6" cy="12" r="3" />
      <Circle cx="18" cy="19" r="3" />
      <Path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" />
    </Svg>
  );
});

export const IconZap = memo(function IconZap(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </Svg>
  );
});

export const IconLock = memo(function IconLock(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="4" y="11" width="16" height="10" rx="2" />
      <Path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </Svg>
  );
});

export const IconX = memo(function IconX(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M18 6L6 18M6 6l12 12" />
    </Svg>
  );
});

export const IconCamera = memo(function IconCamera(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <Circle cx="12" cy="13" r="4" />
    </Svg>
  );
});

export const IconImage = memo(function IconImage(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Circle cx="8.5" cy="8.5" r="1.5" />
      <Polyline points="21 15 16 10 5 21" />
    </Svg>
  );
});

export const IconTag = memo(function IconTag(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01" />
    </Svg>
  );
});

export const IconStar = memo(function IconStar(p: IconProps & { filled?: boolean }) {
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
});

export const IconRefresh = memo(function IconRefresh(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M23 4v6h-6M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
    </Svg>
  );
});

export const IconCopy = memo(function IconCopy(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="9" y="9" width="13" height="13" rx="2" />
      <Path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </Svg>
  );
});

export const IconQrCode = memo(function IconQrCode(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Rect x="3" y="3" width="7" height="7" rx="1" />
      <Rect x="14" y="3" width="7" height="7" rx="1" />
      <Rect x="3" y="14" width="7" height="7" rx="1" />
      <Path d="M14 14v7M14 14h7M21 18v3M18 21h3" />
    </Svg>
  );
});

export const IconLink = memo(function IconLink(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </Svg>
  );
});

export const IconRestore = memo(function IconRestore(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M1 4v6h6M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
    </Svg>
  );
});

export const IconSliders = memo(function IconSliders(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
    </Svg>
  );
});

export const IconCode = memo(function IconCode(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M16 18l6-6-6-6M8 6l-6 6 6 6" />
    </Svg>
  );
});

export const IconHash = memo(function IconHash(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M4 9h16M4 15h16M10 3L8 21M16 3l-2 18" />
    </Svg>
  );
});

export const IconLogout = memo(function IconLogout(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </Svg>
  );
});

export const IconAlertCircle = memo(function IconAlertCircle(p: IconProps) {
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="12" r="10" />
      <Path d="M12 8v4M12 16h.01" />
    </Svg>
  );
});

export const IconChevronLeft = memo(function IconChevronLeft(p: IconProps) {
  return (
    <Svg {...baseProps(p, 16)}>
      <Polyline points="15 18 9 12 15 6" />
    </Svg>
  );
});

export const IconMoreHorizontal = memo(function IconMoreHorizontal(p: IconProps) {
  const fill = p.color ?? "#f1f1f3";
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="5" cy="12" r="1.4" fill={fill} stroke="none" />
      <Circle cx="12" cy="12" r="1.4" fill={fill} stroke="none" />
      <Circle cx="19" cy="12" r="1.4" fill={fill} stroke="none" />
    </Svg>
  );
});

export const IconChevronsUpDown = memo(function IconChevronsUpDown(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M7 15l5 5 5-5M7 9l5-5 5 5" />
    </Svg>
  );
});

export const IconPagesNav = memo(function IconPagesNav(p: IconProps) {
  return (
    <Svg {...baseProps(p, 19)}>
      <Path d="M4 6.5h16M4 12h16M4 17.5h11" />
    </Svg>
  );
});

export const IconDailyNav = memo(function IconDailyNav(p: IconProps) {
  return (
    <Svg {...baseProps(p, 19)}>
      <Rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
      <Path d="M8 3v3.5M16 3v3.5M3.5 10h17" />
      <Circle cx="12" cy="15" r="1.4" fill={p.color ?? "#f1f1f3"} stroke="none" />
    </Svg>
  );
});

export const IconClock = memo(function IconClock(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="12" cy="12" r="9" />
      <Polyline points="12 7 12 12 15.5 14" />
    </Svg>
  );
});

export const IconArrowUpDown = memo(function IconArrowUpDown(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M7 15l-3 3-3-3M4 6v12M17 9l3-3 3 3M20 6v12" />
    </Svg>
  );
});

export const IconExternalLink = memo(function IconExternalLink(p: IconProps) {
  return (
    <Svg {...baseProps(p, 16)}>
      <Path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3" />
    </Svg>
  );
});

export const IconFeed = memo(function IconFeed(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="4" width="18" height="6.5" rx="1.5" />
      <Rect x="3" y="13.5" width="18" height="6.5" rx="1.5" />
    </Svg>
  );
});

export const IconFolderPlus = memo(function IconFolderPlus(p: IconProps) {
  return (
    <Svg {...baseProps(p, 16)}>
      <Path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2zM12 11v6M9 14h6" />
    </Svg>
  );
});

export const IconFilter = memo(function IconFilter(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </Svg>
  );
});

export const IconPlay = memo(function IconPlay(p: IconProps & { filled?: boolean }) {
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
});

export const IconDownload = memo(function IconDownload(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
    </Svg>
  );
});

export const IconLayout = memo(function IconLayout(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Line x1="3" y1="9" x2="21" y2="9" />
    </Svg>
  );
});

export const IconSplit = memo(function IconSplit(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Line x1="10" y1="3" x2="10" y2="21" />
    </Svg>
  );
});

export const IconTimeline = memo(function IconTimeline(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M3 6h11M8 12h13M5 18h12" strokeWidth={2.4} />
    </Svg>
  );
});

export const IconChronicle = memo(function IconChronicle(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M7 3v18M12 6h8M12 12h8M12 18h6" />
      <Circle cx="7" cy="6" r="2" />
      <Circle cx="7" cy="12" r="2" />
      <Circle cx="7" cy="18" r="2" />
    </Svg>
  );
});

export const IconMapPin = memo(function IconMapPin(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
      <Circle cx="12" cy="10" r="3" />
    </Svg>
  );
});

export const IconMatrix = memo(function IconMatrix(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="18" height="18" rx="2" />
      <Path d="M3 9h18M3 15h18M9 3v18M15 3v18" />
    </Svg>
  );
});

export const IconTree = memo(function IconTree(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="6" cy="5" r="2" />
      <Circle cx="18" cy="12" r="2" />
      <Circle cx="18" cy="19" r="2" />
      <Path d="M6 7v12h10M6 12h10" />
    </Svg>
  );
});

export const IconGraph = memo(function IconGraph(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="6" cy="6" r="2.5" />
      <Circle cx="18" cy="7" r="2.5" />
      <Circle cx="12" cy="18" r="2.5" />
      <Path d="M8.2 6.8h7.3M7.2 8.2l3.6 7.6M16.8 9.2l-3.6 6.6" />
    </Svg>
  );
});

export const IconHeatmap = memo(function IconHeatmap(p: IconProps) {
  const fill = p.color ?? "#f1f1f3";
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="4.5" height="4.5" rx="1" />
      <Rect x="9.75" y="3" width="4.5" height="4.5" rx="1" fill={fill} fillOpacity="0.45" />
      <Rect x="16.5" y="3" width="4.5" height="4.5" rx="1" />
      <Rect x="3" y="9.75" width="4.5" height="4.5" rx="1" fill={fill} fillOpacity="0.3" />
      <Rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1" fill={fill} fillOpacity="0.85" />
      <Rect x="16.5" y="9.75" width="4.5" height="4.5" rx="1" fill={fill} fillOpacity="0.5" />
      <Rect x="3" y="16.5" width="4.5" height="4.5" rx="1" />
      <Rect x="9.75" y="16.5" width="4.5" height="4.5" rx="1" />
      <Rect x="16.5" y="16.5" width="4.5" height="4.5" rx="1" fill={fill} fillOpacity="0.7" />
    </Svg>
  );
});

export const IconTracker = memo(function IconTracker(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="12" cy="12" r="9" />
      <Polyline points="8.5 12.5 11 15 16 9.5" />
    </Svg>
  );
});

export const IconChart = memo(function IconChart(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M18 20V10M12 20V4M6 20v-6" />
    </Svg>
  );
});

export const IconLayers = memo(function IconLayers(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polygon points="12 2 2 7 12 12 22 7 12 2" />
      <Path d="M2 17l10 5 10-5M2 12l10 5 10-5" />
    </Svg>
  );
});

export const IconUpload = memo(function IconUpload(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
    </Svg>
  );
});

export const IconShield = memo(function IconShield(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </Svg>
  );
});

export const IconMove = memo(function IconMove(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3" />
    </Svg>
  );
});

export const IconCanvas = memo(function IconCanvas(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="3" y="3" width="7" height="6" rx="1.5" />
      <Rect x="14" y="15" width="7" height="6" rx="1.5" />
      <Path d="M10 6h4a2 2 0 0 1 2 2v7" />
    </Svg>
  );
});

export const IconGlobe = memo(function IconGlobe(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Circle cx="12" cy="12" r="9.5" />
      <Path d="M2.5 12h19M12 2.5a14.5 14.5 0 0 1 4 9.5 14.5 14.5 0 0 1-4 9.5 14.5 14.5 0 0 1-4-9.5 14.5 14.5 0 0 1 4-9.5z" />
    </Svg>
  );
});

export const IconMaximize = memo(function IconMaximize(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
    </Svg>
  );
});

export const IconBell = memo(function IconBell(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />
    </Svg>
  );
});

export const IconMinimize = memo(function IconMinimize(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
    </Svg>
  );
});

export const IconInspector = memo(function IconInspector(p: IconProps) {
  const fill = p.color ?? "#f1f1f3";
  return (
    <Svg {...baseProps(p)}>
      <Circle cx="12" cy="12" r="9" />
      <Line x1="12" y1="11" x2="12" y2="16" />
      <Circle cx="12" cy="8" r="1" fill={fill} stroke="none" />
    </Svg>
  );
});

export const IconType = memo(function IconType(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="4 7 4 4 20 4 20 7" />
      <Line x1="9" y1="20" x2="15" y2="20" />
      <Line x1="12" y1="4" x2="12" y2="20" />
    </Svg>
  );
});

export const IconDollarSign = memo(function IconDollarSign(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Line x1="12" y1="2" x2="12" y2="22" />
      <Path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
    </Svg>
  );
});

export const IconPercent = memo(function IconPercent(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Line x1="19" y1="5" x2="5" y2="19" />
      <Circle cx="6.5" cy="6.5" r="2.5" />
      <Circle cx="17.5" cy="17.5" r="2.5" />
    </Svg>
  );
});

export const IconMail = memo(function IconMail(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Rect x="2" y="4" width="20" height="16" rx="2" />
      <Polyline points="22 6 12 13 2 6" />
    </Svg>
  );
});

export const IconPhone = memo(function IconPhone(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
    </Svg>
  );
});

export const IconSigma = memo(function IconSigma(p: IconProps) {
  return (
    <Svg {...baseProps(p, 15)}>
      <Polyline points="18 7 18 4 6 4 12 12 6 20 18 20 18 17" />
    </Svg>
  );
});
