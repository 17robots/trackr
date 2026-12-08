import type { CellRenderers } from "./cellRenderers";
import type { CollectionState } from "./collectionState";
import type { FocusActions } from "./focusActions";
import type { ItemActions } from "./itemActions";
import type { OverlayActions } from "./overlayActions";
import type { QuickAddActions } from "./quickAddActions";
import type { SelectOptionActions } from "./selectOptionActions";
import type { ViewActions } from "./viewActions";

// Everything one CollectionViews instance shares with its modules: its state
// plus the action factories built on it. CollectionViews builds these in
// order (each factory sees only what was built before it) and hands the
// result to the cell renderers, the key handler and the toolbar, table,
// bulk bar, load-more bar and popover components.
export type CollectionActions = CollectionState &
  OverlayActions &
  FocusActions &
  ItemActions &
  ViewActions &
  SelectOptionActions &
  QuickAddActions;

export type CollectionCtx = CollectionActions & CellRenderers;
