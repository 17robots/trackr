/* ============================================================================
 * Shared Schema Fragments & Tool Definitions
 * ============================================================================ */

const VAULT_PROP = {
  type: "string",
  description: "Optional vault name on a multi-vault (--vaults / Desktop) server.",
};
const WS_PROP = {
  type: ["integer", "string"],
  description: "Optional workspace ID or slug (defaults to configured/first workspace).",
};

const ALL_VIEW_TYPES = [
  "atlas",
  "board",
  "calendar",
  "cards",
  "chart",
  "chronicle",
  "feed",
  "graph",
  "heatmap",
  "lightbox",
  "list",
  "matrix",
  "split",
  "table",
  "timeline",
  "tracker",
  "tree",
];

export const TOOLS = [
  /* --- Vaults & Workspaces --- */
  {
    name: "trackr_list_vaults",
    description:
      "List all vaults on a multi-vault (--vaults / Trackr Desktop) server, or report single-vault mode.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "trackr_create_vault",
    description: "Create a new vault on a multi-vault (--vaults) server.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Vault display name (e.g. 'Work', 'Personal')." },
      },
      required: ["name"],
    },
  },
  {
    name: "trackr_list_workspaces",
    description: "List all workspaces available in the target vault.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP },
      additionalProperties: false,
    },
  },
  {
    name: "trackr_create_workspace",
    description: "Create a new workspace inside the target vault.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        name: { type: "string", description: "Workspace display name." },
        slug: { type: "string", description: "Optional URL-safe slug." },
      },
      required: ["name"],
    },
  },
  {
    name: "trackr_get_blueprint",
    description:
      "Fetch the compact DCF workspace blueprint (models, fields, defaults, choices, and page hierarchy) plus counts of automations, reports, and connections.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },

  /* --- Pages, Notes & Hierarchy --- */
  {
    name: "trackr_search",
    description:
      "Full-text BM25 and hybrid semantic vector search across page titles, Markdown bodies, and properties.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        query: { type: "string", description: "Search query text." },
        mode: {
          type: "string",
          enum: ["fts", "hybrid", "semantic"],
          description: "Search mode: fts (default BM25), hybrid (FTS5 + local semantic vector RRF), or semantic.",
        },
        limit: { type: "integer", description: "Max results (default 25)." },
      },
      required: ["query"],
    },
  },
  {
    name: "trackr_list_nodes",
    description: "List pages/items in a workspace with optional filters.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        parent_id: { type: "integer", description: "Filter by parent page ID." },
        model: { type: "string", description: "Filter by model name." },
        view: { type: "string", enum: ["text", "canvas", "collection"], description: "Filter by page view." },
        has_children: { type: "boolean", description: "Only pages with/without sub-pages." },
        include_body: { type: "boolean", description: "Include full body_md (default false)." },
        limit: { type: "integer", description: "Max nodes (default 100)." },
      },
    },
  },
  {
    name: "trackr_get_node",
    description: "Get a page by ID or exact title, including body, props, models, attachments, blocks, and optional backlinks.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Page ID." },
        title: { type: "string", description: "Exact page title (case-insensitive) if ID is unknown." },
        include_backlinks: {
          type: "boolean",
          description: "Scan workspace pages to include backlinks (default false when fetching by id, true when fetching by title).",
        },
      },
    },
  },
  {
    name: "trackr_batch_get_nodes",
    description: "Read up to 200 pages in one call by ids[] (metadata, props, models, and optional bodies via /nodes/bodies).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        ids: { type: "array", items: { type: "integer" }, description: "Page IDs to fetch (max 200)." },
        include_body: { type: "boolean", description: "Include full body_md (default true)." },
      },
      required: ["ids"],
    },
  },
  {
    name: "trackr_create_node",
    description:
      "Create a page (text, canvas, or collection), instantiate from a template (template_id/template), or add a row into an existing collection block.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        title: { type: "string", description: "Page title." },
        view: { type: "string", enum: ["text", "canvas", "collection"], description: "Page view (default text)." },
        parent_id: { type: "integer", description: "Optional parent page ID." },
        collection_block_id: {
          type: "integer",
          description: "Optional collection block ID to create this page as a row inside that collection.",
        },
        template_id: { type: "integer", description: "Optional template page ID to clone body, props, models, and blocks from." },
        template: { type: "integer", description: "Alias for template_id." },
        body_md: { type: "string", description: "Markdown body (or JSON for canvas pages)." },
        models: { type: "array", items: { type: "string" }, description: "Model names to attach (supports namespaced e.g. work/task)." },
        props: { type: "object", description: "Key-value properties (dates use YYYY-MM-DD or YYYY-MM-DD -> YYYY-MM-DD)." },
      },
      required: ["title"],
    },
  },
  {
    name: "trackr_batch_mutate_nodes",
    description: "Execute up to 200 create/patch node operations in one HTTP round-trip. Each op is { op: 'create'|'patch', ... }.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        ops: { type: "array", items: { type: "object" }, description: "Batch operations (max 200)." },
      },
      required: ["ops"],
    },
  },
  {
    name: "trackr_quick_capture",
    description: "Quick-capture a note with title, optional body_md, url, tags, model, template_id, collection_block_id, props, and parent_id.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        title: { type: "string" },
        body_md: { type: "string" },
        url: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
        model: { type: "string" },
        template_id: { type: "integer" },
        collection_block_id: { type: "integer" },
        props: { type: "object" },
        parent_id: { type: "integer" },
      },
      required: ["title"],
    },
  },
  {
    name: "trackr_daily_note",
    description: "Read today's (or date YYYY-MM-DD) daily note, or append a bullet entry (creating the daily note if needed).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        date: { type: "string", description: "ISO date YYYY-MM-DD (defaults to today)." },
        append: { type: "string", description: "Optional bullet/text to append." },
      },
    },
  },
  {
    name: "trackr_list_templates",
    description: "List available page templates (Templates folder subtree and legacy templates) plus templates_node_id.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_reindex_search",
    description: "Reindex local semantic search embeddings for all live pages in the workspace.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_update_node",
    description:
      "Update a page's title, view, Markdown body (full replace, append_md, or prepend_md), models, or properties (merges props by default; set a key to null to delete it).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Page ID." },
        title: { type: "string" },
        view: { type: "string", enum: ["text", "canvas", "collection"] },
        body_md: { type: "string", description: "Full replacement body Markdown." },
        append_md: { type: "string", description: "Markdown to append to the end of the body." },
        prepend_md: { type: "string", description: "Markdown to prepend to the start of the body." },
        models: { type: "array", items: { type: "string" } },
        props: { type: "object", description: "Properties to set (null clears a property)." },
        merge_props: { type: "boolean", description: "Merge with existing props (default true)." },
      },
      required: ["id"],
    },
  },
  {
    name: "trackr_move_node",
    description: "Move/reparent one or more pages under another page or directly into a collection block.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        ids: { type: "array", items: { type: "integer" }, description: "Page ID(s) to move." },
        to_page_id: { type: "integer", description: "Target parent page ID (0 = top-level root)." },
        to_collection_block_id: { type: "integer", description: "Target collection block ID (wins over to_page_id)." },
        tile: { type: "boolean", description: "When moving under a page, also place a page tile in its text." },
      },
      required: ["ids"],
    },
  },
  {
    name: "trackr_insert_template",
    description: "Insert a template page's Markdown body and block copies into an existing page.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Target page ID." },
        template_id: { type: "integer", description: "Template page ID." },
        at_offset: { type: "integer", description: "Optional character offset in body_md (default: append)." },
      },
      required: ["node_id", "template_id"],
    },
  },
  {
    name: "trackr_delete_node",
    description: "Move one or more pages (and their tiles) to restorable Trash.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Single page ID to trash." },
        ids: { type: "array", items: { type: "integer" }, description: "Multiple page IDs to trash as one undoable step." },
      },
    },
  },
  {
    name: "trackr_list_trash",
    description: "List trashed pages and blocks in the workspace (with their restore stamps).",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_restore_trash",
    description: "Restore a trashed batch by stamp, or a single trashed page/block by ID.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        stamp: { type: "string", description: "Trash step stamp returned by delete or list_trash." },
        node_id: { type: "integer", description: "Restore a specific trashed page ID." },
        block_id: { type: "integer", description: "Restore a specific trashed block ID." },
      },
    },
  },

  /* --- Collections, Views, Labels & Blocks --- */
  {
    name: "trackr_query_collection",
    description:
      "Query rows of a collection block (server-side filter/search/sort/group/agg/pagination via /blocks/:bid/query) or run a structured query by scope/model/property.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        collection_block: { type: "integer", description: "Collection block ID to query." },
        scope: { type: "string", enum: ["global", "subtree", "local"] },
        container_id: { type: "integer" },
        model: { type: "string" },
        prop_key: { type: "string" },
        prop_eq: { type: "string" },
        has_children: { type: "boolean" },
        search: { type: "string", description: "Substring filter across title and properties." },
        sort_field: { type: "string" },
        sort_desc: { type: "boolean" },
        group_by: { type: "string" },
        agg_field: { type: "string" },
        filters: { type: "array", items: { type: "object" } },
        offset: { type: "integer" },
        limit: { type: "integer" },
        omit_body: { type: "boolean" },
      },
    },
  },
  {
    name: "trackr_list_blocks",
    description: "List blocks (collections, buttons, queries, metrics, reports, automations, page tiles) on a page or across the workspace, with parsed config.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Optional host page ID; omit to list all workspace blocks." },
        kind: { type: "string", description: "Optional filter by block kind (collection, automation, report, button, metric, query, page)." },
      },
    },
  },
  {
    name: "trackr_embed_collection",
    description:
      "Create and embed a live Collection block inside a host page, supporting all 17 view types, custom fields, initial views, and status labels.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        host_node_id: { type: "integer", description: "Host page ID." },
        title: { type: "string", description: "Collection title." },
        view_type: { type: "string", enum: ALL_VIEW_TYPES, description: "Initial view type (default table)." },
        scope: { type: "string", enum: ["local", "subtree", "global"], description: "Row scope (default local)." },
        model: { type: "string", description: "Optional Model name for rows." },
        fields: {
          type: "array",
          description: "Optional local column specs ({ name, type, choices?, choiceColors?, currencySymbol? }).",
          items: { type: "object" },
        },
        group_by: { type: "string", description: "Optional groupBy field for initial view." },
        group_by_granularity: { type: "string", enum: ["day", "week", "month"] },
        date_field: { type: "string", description: "Date field for calendar/timeline/heatmap views." },
        calendar_span: { type: "string", enum: ["month", "week", "day"] },
        calendar_summary_col: { type: "string", description: "Numeric/duration column totaled in Calendar footer." },
        calendar_summary_agg: { type: "string", enum: ["sum", "avg", "count", "min", "max"] },
        labels: { type: "array", items: { type: "object" }, description: "Optional Collection status labels." },
        after_block: { type: "integer" },
        at_offset: { type: "integer" },
      },
      required: ["host_node_id"],
    },
  },
  {
    name: "trackr_upsert_block",
    description:
      "Create or update any block (collection, button, metric, query, report, page, automation). Accepts structured config map (auto-encoded to DCF) and merges with existing config when updating.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        container_id: { type: "integer", description: "Host page ID." },
        block_id: { type: "integer", description: "Existing block ID to update (omit to create new)." },
        kind: {
          type: "string",
          enum: ["collection", "button", "metric", "query", "report", "automation", "page"],
          description: "Block kind.",
        },
        config: { type: "object", description: "Flat key-value config map (objects/arrays are JSON-stringified automatically)." },
        merge_config: { type: "boolean", description: "When updating an existing block, merge into existing config (default true)." },
        after_block: { type: "integer" },
        at_offset: { type: "integer" },
      },
      required: ["container_id", "kind", "config"],
    },
  },
  {
    name: "trackr_delete_block",
    description: "Move a block to restorable Trash.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        block_id: { type: "integer", description: "Block ID to trash." },
      },
      required: ["block_id"],
    },
  },
  {
    name: "trackr_manage_collection_views",
    description:
      "Add, update, activate, or delete saved Views on a collection block without manually editing views_json.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        block_id: { type: "integer", description: "Collection block ID." },
        action: { type: "string", enum: ["list", "add", "update", "delete", "set_active"] },
        view_id: { type: "string", description: "Target view ID (for update, delete, set_active)." },
        view: {
          type: "object",
          description:
            "View config (for add/update): { id?, name, type, filters?, sortField?, sortDir?, groupBy?, groupByGranularity?, dateField?, calendarSpan?, calendarSummaryCol?, calendarSummaryAgg?, chartKind?, chartGroupBy?, chartMetric?, chartValueField?, hiddenCols?, colSummaries?, ... }.",
        },
        activate: { type: "boolean", description: "For add: switch active_view to the new view (default true)." },
      },
      required: ["block_id", "action"],
    },
  },
  {
    name: "trackr_manage_collection_labels",
    description:
      "List, add, replace, or delete manual and live conditional Status Labels on a collection block (e.g. 'All Approved', 'Under 40h', 'Submitted').",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        block_id: { type: "integer", description: "Collection block ID." },
        action: { type: "string", enum: ["list", "add", "replace_all", "delete"] },
        label: {
          type: "object",
          description:
            "Label spec for add: { id?, text, color: 'red'|'amber'|'green'|'blue'|'purple'|'gray', condition: 'always'|'all_match'|'any_match'|'none_match'|'count_eq'|'count_lt'|'count_gte'|'sum_lt'|'sum_gte', field?, op?, value? }.",
        },
        labels: { type: "array", items: { type: "object" }, description: "Full array for replace_all." },
        label_id: { type: "string", description: "Label ID to remove (for delete)." },
      },
      required: ["block_id", "action"],
    },
  },

  /* --- Models --- */
  {
    name: "trackr_list_models",
    description: "List all DCF 0.6 models in the workspace.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_upsert_model",
    description: "Create or update a workspace-global DCF 0.6 model (supports namespaced names like work/task and extend inheritance).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        name: { type: "string", description: "Model name (e.g. task, work/task)." },
        schema_dcf: {
          type: "string",
          description:
            "Bare DCF 0.6 field declarations (no 'model Name { ... }' wrapper), e.g. 'first_name?: string\\nage?: i64\\njob?: Engineer | \"Taxi Driver\"'. Supports string, i64, f64, bool, date, datetime, url, email, currency, duration, percent, rating, tags, relation(Model), enum literals, optional '?' fields, extend, and '/// @colors(Engineer:blue)' annotations.",
        },
        scope_node_id: { type: "integer", description: "Deprecated legacy field (models in v2 are workspace-global)." },
      },
      required: ["name", "schema_dcf"],
    },
  },
  {
    name: "trackr_get_model_form",
    description: "Inspect the resolved form fields for a workspace-global DCF model (including inherited fields via extend).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        name: { type: "string", description: "Model name (e.g. task or work/task)." },
      },
      required: ["name"],
    },
  },
  {
    name: "trackr_rename_model_field",
    description: "Rename a field on a DCF model and migrate existing page property keys across the workspace.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        model: { type: "string" },
        old_key: { type: "string" },
        new_key: { type: "string" },
      },
      required: ["model", "old_key", "new_key"],
    },
  },
  {
    name: "trackr_promote_models_global",
    description: "Promote any legacy page-scoped models to workspace-global namespaced models.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_delete_model",
    description: "Delete a model by ID or name (supports namespaced names like work/task).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        id: { type: "integer", description: "Model ID." },
        name: { type: "string", description: "Model name if ID not given." },
      },
    },
  },

  /* --- Automations, Recipes, Connections & Secrets --- */
  {
    name: "trackr_list_automations",
    description: "List all automations in the workspace with their parsed v2 triggers, inputs, steps, and permissions.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        container_id: { type: "integer", description: "Optional filter to one host page." },
      },
    },
  },
  {
    name: "trackr_save_automation",
    description:
      "Create or update a v2 Automation (manual/pageContext, form, webhook, item_created, prop_changed, schedule, items_match, connection_event triggers; create_item with copyItemProps, update/trash/move with item/created/step/relation/matches targets, two-way send_webhook/import_url with managed connections, notify, generate_report).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        container_id: { type: "integer", description: "Host page ID where the automation lives." },
        automation_id: { type: "integer", description: "Existing automation block ID to update (omit to create new)." },
        name: { type: "string" },
        description: { type: "string" },
        enabled: { type: "boolean" },
        trigger: { type: "object", description: "v2 trigger object (e.g. { kind: 'manual', pageContext: true })." },
        inputs: { type: "array", items: { type: "object" } },
        steps: { type: "array", items: { type: "object" } },
        permissions: { type: "object", description: "Optional { run: 'inherit'|'editors'|'owners'|'viewers'|'users', users?: string[] }." },
      },
      required: ["container_id", "name", "trigger", "steps"],
    },
  },
  {
    name: "trackr_install_recipe",
    description:
      "Install a built-in 1-click automation recipe onto a page/collection: timesheet-approval, outlook-calendar-sync, outlook-mail-inbox, cross-table-sync, stamp-completed-date, or slack-new-item.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        recipe_id: {
          type: "string",
          enum: [
            "timesheet-approval",
            "outlook-calendar-sync",
            "outlook-mail-inbox",
            "cross-table-sync",
            "stamp-completed-date",
            "slack-new-item",
          ],
        },
        container_id: { type: "integer", description: "Host page ID for the created automation(s)." },
        collection_block_id: { type: "integer", description: "Optional target collection block ID." },
        connection_name: { type: "string", description: "Optional managed Connection name (default: auto-detect Outlook or 'Outlook')." },
      },
      required: ["recipe_id", "container_id"],
    },
  },
  {
    name: "trackr_run_automation",
    description:
      "Execute an automation on the server now. Supports running without a page, on one item_id, or across multiple item_ids[] (bulk run with shared inputs).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        automation_id: { type: "integer", description: "Automation block ID." },
        item_id: { type: "integer", description: "Single triggering page ID." },
        item_ids: { type: "array", items: { type: "integer" }, description: "Multiple page IDs for a bulk run." },
        inputs: { type: "object", description: "Key-value input map for manual/form/webhook inputs." },
        token: { type: "string", description: "Optional secret token for token-gated form/webhook triggers." },
      },
      required: ["automation_id"],
    },
  },
  {
    name: "trackr_list_automation_runs",
    description: "Fetch recent automation execution logs and step summaries.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        automation_id: { type: "integer", description: "Optional filter to one automation ID." },
        limit: { type: "integer", description: "Max runs (default 25)." },
      },
    },
  },
  {
    name: "trackr_preview_matches",
    description: "Dry-run a page scope + filter specification to preview which pages match before saving an automation or running bulk changes.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        spec: {
          type: "object",
          description: "Match spec: { collectionBlock?, containerId?, directChildren?, collection?, model?, filters?: [{ field, op, value }], limit? }.",
        },
      },
      required: ["spec"],
    },
  },
  {
    name: "trackr_list_connections",
    description: "List managed OAuth2 / Bearer connections (safe metadata only — tokens are never exposed).",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_upsert_connection",
    description: "Create or update a managed external API connection (Outlook, Google, GitHub, Slack, or custom OAuth2/Bearer).",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        name: { type: "string", description: "Connection name (letters, digits, _ - .)." },
        provider: { type: "string", enum: ["outlook", "google", "github", "slack", "custom"] },
        auth_kind: { type: "string", enum: ["oauth2", "bearer"] },
        client_id: { type: "string" },
        client_secret: { type: "string" },
        authorize_url: { type: "string" },
        token_url: { type: "string" },
        scopes: { type: "string" },
        access_token: { type: "string" },
        refresh_token: { type: "string" },
        account_label: { type: "string" },
      },
      required: ["name", "provider", "auth_kind"],
    },
  },
  {
    name: "trackr_refresh_connection",
    description: "Force-refresh an OAuth2 connection's access token using its stored refresh token.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        name: { type: "string", description: "Connection name." },
      },
      required: ["name"],
    },
  },
  {
    name: "trackr_list_secrets",
    description: "List configured automation secret names (names & timestamps only; values are never exposed).",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },

  /* --- Reports, Attachments, Sharing & Events --- */
  {
    name: "trackr_list_reports",
    description: "List all saved Report Studio blocks in the workspace with their formats and parameter definitions.",
    inputSchema: {
      type: "object",
      properties: { vault: VAULT_PROP, workspace_id: WS_PROP },
    },
  },
  {
    name: "trackr_render_report",
    description:
      "Render a saved Report block with optional parameter values. Returns full text content for markdown/csv/json/html reports, or base64 (and optional disk save via output_path) for PDFs.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        report_id: { type: "integer", description: "Report block ID." },
        params: { type: "object", description: "Optional report parameter overrides." },
        filename: { type: "string", description: "Optional output filename override." },
        output_path: {
          type: "string",
          description: "Optional local filesystem path to save the rendered report file (requires --allow-dir).",
        },
      },
      required: ["report_id"],
    },
  },
  {
    name: "trackr_upload_attachment",
    description: "Upload a local file (file_path) or inline base64 payload (content_base64 + filename) as an attachment on a page.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Optional page ID to attach the file to." },
        file_path: {
          type: "string",
          description: "Local file path to upload (requires --allow-dir; prefer content_base64 when disabled).",
        },
        content_base64: { type: "string", description: "Alternative to file_path: base64-encoded file bytes." },
        filename: { type: "string", description: "Display filename (required when using content_base64)." },
        mime_type: { type: "string", description: "Optional MIME type override." },
      },
    },
  },
  {
    name: "trackr_manage_page_share",
    description: "Check, create, or revoke a public read-only share link (/s/:token) for a page.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        node_id: { type: "integer", description: "Page ID." },
        action: { type: "string", enum: ["get", "create", "revoke"] },
      },
      required: ["node_id", "action"],
    },
  },
  {
    name: "trackr_list_events",
    description: "Read recent workspace audit/change events from events_log.",
    inputSchema: {
      type: "object",
      properties: {
        vault: VAULT_PROP,
        workspace_id: WS_PROP,
        since_seq: { type: "integer" },
        limit: { type: "integer" },
      },
    },
  },
];

export const PROMPTS = [
  {
    name: "workspace-overview",
    description: "Inspect the current Trackr vault blueprint, collections, automations, and recent activity.",
    arguments: [{ name: "vault", description: "Optional vault name", required: false }],
  },
  {
    name: "weekly-review",
    description: "Summarize recent edits, open tasks, and upcoming calendar items across the workspace.",
    arguments: [{ name: "vault", description: "Optional vault name", required: false }],
  },
  {
    name: "build-workflow",
    description: "Design and create a structured collection + views + status labels + automations for a workflow.",
    arguments: [
      { name: "goal", description: "What workflow to build (e.g. weekly timesheet approvals, project tracker)", required: true },
      { name: "vault", description: "Optional vault name", required: false },
    ],
  },
];

