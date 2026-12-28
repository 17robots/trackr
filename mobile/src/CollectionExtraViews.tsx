import * as Haptics from "expo-haptics";
import React from "react";
import { Pressable, Text, View } from "react-native";
import { ChronicleView } from "./ChronicleView";
import { IconCheckSquare, IconSquare } from "./Icons";
import { useTheme } from "./theme";
import type { TrackrNode } from "./types";
import { AtlasCollectionView } from "./collection/views/AtlasView";
import { ChartCollectionView, sortChartSeries } from "./collection/views/ChartView";
import { GraphCollectionView } from "./collection/views/GraphView";
import { HeatmapCollectionView } from "./collection/views/HeatmapView";
import { LightboxCollectionView } from "./collection/views/LightboxView";
import { MatrixCollectionView } from "./collection/views/MatrixView";
import {
  LIGHTBOX_EMBEDDED_PAGE_SIZE,
  MATRIX_COL_PAGE_SIZE,
  MATRIX_EMBEDDED_ROW_PAGE_SIZE,
  TIMELINE_EMBEDDED_PAGE_SIZE,
  TIMELINE_UNSCHEDULED_PAGE_SIZE,
  TRACKER_EMBEDDED_PAGE_SIZE,
  TREE_EMBEDDED_PAGE_SIZE,
  styles,
  type DerivedCollectionField,
  type ExtraViewProps,
} from "./collection/views/shared";
import { SplitCollectionView } from "./collection/views/SplitView";
import {
  sampleTimelineEraRulerGroups,
  TimelineCollectionView,
} from "./collection/views/TimelineView";
import { TrackerCollectionView } from "./collection/views/TrackerView";
import { TreeCollectionView } from "./collection/views/TreeView";

export {
  LIGHTBOX_EMBEDDED_PAGE_SIZE,
  MATRIX_COL_PAGE_SIZE,
  MATRIX_EMBEDDED_ROW_PAGE_SIZE,
  TIMELINE_EMBEDDED_PAGE_SIZE,
  TIMELINE_UNSCHEDULED_PAGE_SIZE,
  TRACKER_EMBEDDED_PAGE_SIZE,
  TREE_EMBEDDED_PAGE_SIZE,
  sampleTimelineEraRulerGroups,
  sortChartSeries,
  type DerivedCollectionField,
  type ExtraViewProps,
};

function ChronicleSelectOverlay({
  rows,
  selectedRowIds,
  onToggleSelectRow,
}: {
  rows: TrackrNode[];
  selectedRowIds?: Set<number>;
  onToggleSelectRow: (id: number) => void;
}) {
  const { theme } = useTheme();
  return (
    <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, marginTop: 8 }]}>
      <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
        Select items ({selectedRowIds?.size ?? 0} selected)
      </Text>
      {rows.map((n) => {
        const isSel = Boolean(selectedRowIds?.has(n.id));
        return (
          <Pressable
            key={n.id}
            style={[
              styles.unschedRow,
              {
                borderTopColor: theme.rowSep,
                backgroundColor: isSel ? theme.accentBg : "transparent",
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onToggleSelectRow(n.id);
            }}
          >
            {isSel ? (
              <IconCheckSquare size={15} color={theme.accent} />
            ) : (
              <IconSquare size={15} color={theme.textDim} />
            )}
            <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
              {n.title || "Untitled"}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function CollectionExtraView(props: ExtraViewProps) {
  switch (props.mode) {
    case "split":
      return <SplitCollectionView {...props} />;
    case "timeline":
      return <TimelineCollectionView {...props} />;
    case "chronicle":
      return (
        <View>
          <ChronicleView
            rows={props.rows}
            fields={props.fields}
            activeSavedView={props.activeSavedView}
            primaryDateField={props.primaryDateField}
            onOpenRow={(node) => {
              if (props.selectMode && props.onToggleSelectRow) {
                void Haptics.selectionAsync();
                props.onToggleSelectRow(node.id);
              } else {
                props.onOpenRow(node);
              }
            }}
            onPatchActiveView={props.onPatchActiveView}
            renderRowActionPills={props.renderRowActionPills}
          />
          {props.selectMode && props.onToggleSelectRow && (
            <ChronicleSelectOverlay
              rows={props.rows}
              selectedRowIds={props.selectedRowIds}
              onToggleSelectRow={props.onToggleSelectRow}
            />
          )}
        </View>
      );
    case "atlas":
      return <AtlasCollectionView {...props} />;
    case "matrix":
      return <MatrixCollectionView {...props} />;
    case "tree":
      return <TreeCollectionView {...props} />;
    case "graph":
      return <GraphCollectionView {...props} />;
    case "heatmap":
      return <HeatmapCollectionView {...props} />;
    case "lightbox":
      return <LightboxCollectionView {...props} />;
    case "tracker":
      return <TrackerCollectionView {...props} />;
    case "chart":
      return <ChartCollectionView {...props} />;
    default:
      return null;
  }
}

