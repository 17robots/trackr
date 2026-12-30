import { Alert } from "react-native";

/**
 * Guards modal/studio dismissal when the user has unsaved draft changes.
 * If `isDirty` is false, calls `onDiscard()` immediately.
 * Otherwise presents a native confirmation alert with "Keep Editing" and "Discard Changes".
 */
export function confirmDiscardChanges(
  isDirty: boolean,
  onDiscard: () => void,
  contextLabel?: string,
): void {
  if (!isDirty) {
    onDiscard();
    return;
  }
  const message = contextLabel
    ? `You have unsaved changes in ${contextLabel}. Leave without saving?`
    : "You have unsaved changes. Leave without saving?";
  Alert.alert("Discard unsaved changes?", message, [
    { text: "Keep Editing", style: "cancel" },
    {
      text: "Discard Changes",
      style: "destructive",
      onPress: onDiscard,
    },
  ]);
}
