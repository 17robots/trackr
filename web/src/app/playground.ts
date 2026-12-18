import {
  encodeFlatDcf,
  type PageBlock,
  type SavedBaseView,
  type TrackrClient,
  type TrackrNode,
} from "../api";
import { todayIso } from "../dates";

function offsetIsoDate(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export interface CreatePlaygroundDeps {
  client: () => TrackrClient;
  workspaceId: number;
  onNodesCreated: (created: TrackrNode[]) => void;
  onBlockCreated: (block: PageBlock) => void;
  onPageUpdated: (node: TrackrNode) => void;
  onOpenPage: (node: TrackrNode) => void;
  showToast: (msg: string) => void;
}

/**
 * Spawns an opt-in, deletable interactive playground page demonstrating Trackr's
 * 4 building blocks live: Pages, Collections, Models, and Templates/Automations.
 */
export async function createPlaygroundPage(deps: CreatePlaygroundDeps): Promise<TrackrNode | null> {
  const { client, workspaceId } = deps;
  const colTag = `playground_${Date.now().toString(36)}`;

  const introBody = [
    "> [!tip] Safe to edit or delete anytime",
    "> Trackr starts like plain Markdown and only adds structure when you ask for it.",
    "",
    "## The 4 building blocks",
    "- [ ] **Page** — Plain Markdown with live preview. Press `/` anywhere to add headings, checklists, callouts, or inline collections, and `[[` to link pages.",
    "- [ ] **Collection** — A live Table, Board, Calendar, or Chart over a group of pages. Try switching the view below from **Table** to **Board**.",
    "- [ ] **Model** — Live shared fields (*what a page is*). When you want the same columns in a second place, open **Properties → Save fields as a Model…** on the table below.",
    "- [ ] **Template & Automation** — A Template stamps out a starter outline (*how a page starts*). Automations act when pages change, match filters, or run on a button click.",
    "",
    "## Try it live",
    "Click any cell below, drag cards in **Board** view, or press `/` on a new line to insert another block.",
  ].join("\n");

  try {
    const host = await client().createNode(workspaceId, {
      title: "Trackr Playground",
      parent_id: null,
      body_md: introBody,
      props: { icon: "✦" },
    });

    const views: SavedBaseView[] = [
      {
        id: "table",
        name: "Table",
        type: "table",
        filters: [],
        sortField: "title",
        sortDir: "asc",
      },
      {
        id: "board",
        name: "Board",
        type: "board",
        groupBy: "Status",
        filters: [],
        sortField: "title",
        sortDir: "asc",
      },
      {
        id: "calendar",
        name: "Calendar",
        type: "calendar",
        dateField: "Due",
        calendarSpan: "week",
        filters: [],
        sortField: "Due",
        sortDir: "asc",
      },
    ];

    const fieldsJson = JSON.stringify([
      {
        name: "Status",
        type: "select",
        choices: ["To Do", "Doing", "Done"],
        choiceColors: { "To Do": "gray", Doing: "blue", Done: "green" },
      },
      {
        name: "Priority",
        type: "select",
        choices: ["Low", "Medium", "High"],
        choiceColors: { Low: "green", Medium: "yellow", High: "red" },
      },
      { name: "Due", type: "date" },
    ]);

    const cfg: Record<string, string> = {
      title: "Starter Tasks",
      scope: "local",
      collection_tag: colTag,
      view: "table",
      active_view: "table",
      views_json: JSON.stringify(views),
      fields_json: fieldsJson,
    };

    const blockRes = await client().addBlock(workspaceId, host.id, {
      kind: "collection",
      config_dcf: encodeFlatDcf(cfg),
    });

    const sampleRows = [
      {
        title: "Switch this collection to Board view",
        Status: "To Do",
        Priority: "High",
        Due: todayIso(),
        body: "Click the view selector in the top-left of **Starter Tasks** and pick **Board** — changes apply live with no Save button.",
      },
      {
        title: "Try promoting these columns to a Model",
        Status: "Doing",
        Priority: "Medium",
        Due: offsetIsoDate(1),
        body: "Open **Properties → Save fields as a Model…** to turn `Status`, `Priority`, and `Due` into a reusable Model.",
      },
      {
        title: "Type /board or /calendar on any blank line",
        Status: "Done",
        Priority: "Low",
        Due: offsetIsoDate(2),
        body: "Slash commands insert live inline collections directly into your note without opening a setup dialog.",
      },
    ];

    const createdNodes: TrackrNode[] = [host];
    for (const row of sampleRows) {
      const n = await client().createNode(workspaceId, {
        title: row.title,
        parent_id: host.id,
        body_md: row.body,
        props: {
          _collection: colTag,
          Status: row.Status,
          Priority: row.Priority,
          Due: row.Due,
        },
      });
      createdNodes.push(n);
    }

    const updatedHost: TrackrNode = blockRes.page
      ? blockRes.page
      : {
          ...host,
          body_md: `${host.body_md}\n\n:::trackr-block ${blockRes.block.id}:::\n`,
        };
    createdNodes[0] = updatedHost;

    deps.onNodesCreated(createdNodes);
    deps.onBlockCreated(blockRes.block);
    deps.onPageUpdated(updatedHost);
    deps.onOpenPage(updatedHost);
    deps.showToast("Opened Trackr Playground (delete anytime)");
    return updatedHost;
  } catch (e) {
    deps.showToast(e instanceof Error ? e.message : String(e));
    return null;
  }
}
