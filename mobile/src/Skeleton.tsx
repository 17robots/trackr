import React, { useEffect, useRef } from "react";
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "./theme";

export interface SkeletonBlockProps {
  width?: number | `${number}%`;
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}

export function SkeletonBlock({
  width = "100%",
  height = 14,
  borderRadius = 6,
  style,
}: SkeletonBlockProps) {
  const { theme } = useTheme();
  const pulse = useRef(new Animated.Value(0.45)).current;

  useEffect(() => {
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.9,
          duration: 720,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 720,
          useNativeDriver: true,
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [pulse]);

  return (
    <Animated.View
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: theme.pillBg,
          opacity: pulse,
        },
        style,
      ]}
    />
  );
}

export function PageSkeleton() {
  return (
    <View style={styles.pageWrap} accessibilityLabel="Loading page">
      <SkeletonBlock width="62%" height={28} borderRadius={8} style={{ marginBottom: 14 }} />
      <View style={styles.metaRow}>
        <SkeletonBlock width={72} height={22} borderRadius={999} />
        <SkeletonBlock width={94} height={22} borderRadius={999} />
        <SkeletonBlock width={64} height={22} borderRadius={999} />
      </View>
      <SkeletonBlock width="100%" height={14} style={{ marginTop: 18 }} />
      <SkeletonBlock width="94%" height={14} style={{ marginTop: 10 }} />
      <SkeletonBlock width="86%" height={14} style={{ marginTop: 10 }} />
      <SkeletonBlock width="45%" height={18} borderRadius={7} style={{ marginTop: 24 }} />
      <SkeletonBlock width="100%" height={14} style={{ marginTop: 12 }} />
      <SkeletonBlock width="91%" height={14} style={{ marginTop: 10 }} />
      <SkeletonBlock width="78%" height={14} style={{ marginTop: 10 }} />
      <SkeletonBlock width="100%" height={84} borderRadius={10} style={{ marginTop: 20 }} />
    </View>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <View style={styles.listWrap} accessibilityLabel="Loading list">
      {Array.from({ length: rows }).map((_, i) => (
        <View key={i} style={styles.listRow}>
          <SkeletonBlock width={22} height={22} borderRadius={6} />
          <View style={styles.listRowBody}>
            <SkeletonBlock width={i % 2 === 0 ? "68%" : "54%"} height={14} />
            <SkeletonBlock width={i % 2 === 0 ? "42%" : "36%"} height={11} style={{ marginTop: 6 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pageWrap: {
    flex: 1,
    paddingHorizontal: 20,
    paddingTop: 24,
  },
  metaRow: {
    flexDirection: "row",
    gap: 8,
  },
  listWrap: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 12,
  },
  listRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 6,
  },
  listRowBody: {
    flex: 1,
  },
});
