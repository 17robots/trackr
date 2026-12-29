import { For, Show } from "solid-js";
import { importPreset, reportParamRows, webhookPreset, type AutomationStep, type HttpMethod, type ReportOption, type ReportSaveTo, type StepTarget } from "./model";
import { FilterRows, PreviewMatches, ScopePicker } from "./FilterRows";
import type { ConnectionInfo, ConnectionOutputDef, IntegrationPackInfo, MatchPreview } from "../api";
import { extractOutputParamNames, findOutputKind } from "./providerCatalog";
import { PAGE_VIEWS, VIEW_NAMES, type PageView } from "../pageView";
import type { ReportParamDef } from "../reportStudio";
import { PairsEditor, SearchSelect, Select, TextField, type PickOption } from "./fields";
import type { EditStep } from "./editorState";
import { filterAiConnections } from "./aiConnectionFilter";
import { IconX } from "../Icons";

export { filterAiConnections };

export function StepFields(props: {
  step: EditStep;
  itemScoped: boolean;
  asksInputs?: boolean;
  /** create_item: earlier steps that create a page. */
  stepPages: PickOption[];
  containers: PickOption[];
  collections: PickOption[];
  models: string[];
  connections?: string[];
  connectionInfos?: ConnectionInfo[];
  integrationPacks?: IntegrationPackInfo[];
  connectionOutputs?: ConnectionOutputDef[];
  reports: ReportOption[];
  pages: PickOption[];
  collectionBlocks: PickOption[];
  fields: string[];
  preview: (spec: Record<string, unknown>) => Promise<MatchPreview>;
  set: (fn: (s: EditStep) => void) => void;
  applyPreset: (p: Partial<AutomationStep>) => void;
  onSyncReportInputs?: (params: readonly ReportParamDef[]) => void;
}) {
  const st = () => props.step;
  const report = () => props.reports.find((r) => r.id === st().reportId);
  const reportOptions = (): PickOption[] => [
    { value: "", label: "Choose a report…" },
    ...props.reports.map((r) => ({ value: String(r.id), label: `${r.name} (${r.kindLabel}) · ${r.containerTitle}` })),
  ];
  const paramRows = () => reportParamRows(report()?.params ?? [], st().params);
  const where = (fromSteps: boolean) => (
    <div class="field-grid">
      <Select
        label="In"
        value={fromSteps && st().containerStep ? `step:${st().containerStep}` : String(st().containerId ?? "")}
        options={[{ value: "", label: "This automation's page" }, ...(fromSteps ? props.stepPages : []), ...props.containers]}
        onChange={(v) =>
          props.set((s) => {
            const step = v.startsWith("step:") ? Number(v.slice(5)) : undefined;
            s.containerStep = step;
            s.containerId = step || !v ? undefined : Number(v);
          })
        }
      />
      <Select
        label="Collection"
        value={st().collection ?? ""}
        options={[{ value: "", label: "None" }, ...props.collections]}
        onChange={(v) => props.set((s) => void (s.collection = v || undefined))}
      />
      <Select
        label="Model"
        value={st().model ?? ""}
        options={[{ value: "", label: "None" }, ...props.models.map((m) => ({ value: m, label: m }))]}
        onChange={(v) => props.set((s) => void (s.model = v || undefined))}
      />
    </div>
  );
  const propsEditor = (hint: string) => (
    <PairsEditor
      pairs={st().props}
      keyLabel="Property"
      valueLabel={hint}
      keyPlaceholder="status"
      valuePlaceholder="todo"
      addLabel="Property"
      onChange={(fn) => props.set((s) => fn(s.props))}
    />
  );
  const headersEditor = () => (
    <PairsEditor
      pairs={st().headers}
      keyLabel="Header"
      valueLabel="Value"
      keyPlaceholder="Authorization"
      valuePlaceholder="Bearer {{secret.token}}"
      addLabel="Header"
      onChange={(fn) => props.set((s) => fn(s.headers))}
    />
  );

  const targetValue = () => (st().target === "step" ? `step:${st().targetStep ?? ""}` : (st().target ?? "item"));
  const targetPicker = () => (
    <>
      <Select
        label="Which pages"
        value={targetValue()}
        options={[
          ...(props.itemScoped ? [{ value: "item", label: "The page that started the run" }] : []),
          ...(props.itemScoped ? [{ value: "relation", label: "Page linked in a relation field…" }] : []),
          { value: "created", label: "The page an earlier step created" },
          ...props.stepPages,
          { value: "matches", label: "Pages that match…" },
        ]}
        onChange={(v) =>
          props.set((s) => {
            if (v.startsWith("step:")) {
              s.target = "step";
              s.targetStep = Number(v.slice(5));
            } else {
              s.target = v as StepTarget;
              s.targetStep = undefined;
            }
            if (s.target === "matches" && !s.match) s.match = { filters: [] };
          })
        }
      />
      <Show when={st().target === "relation"}>
        <div class="auto-match">
          <div class="field">
            <label>
              <span>Relation field on triggering page</span>
              <span class="muted">stores linked page ID(s)</span>
            </label>
            <input
              class="input compact"
              list={`rel-fields-${st().uid}`}
              placeholder="e.g. Source, Project, Parent Entry"
              value={st().relationField ?? ""}
              onInput={(e) => props.set((s) => void (s.relationField = e.currentTarget.value))}
            />
            <datalist id={`rel-fields-${st().uid}`}>
              <For each={props.fields}>{(f) => <option value={f} />}</For>
            </datalist>
          </div>
          <div class="muted auto-hint">
            Follows the linked page ID(s) stored in that field on the triggering page (single or multi-relation).
          </div>
        </div>
      </Show>
      <Show when={st().target === "matches"}>
        <div class="auto-match">
          <div class="field-grid">
            <ScopePicker
              scope={st().match ?? {}}
              collectionBlocks={props.collectionBlocks}
              pages={props.containers}
              label="From"
              anyLabel="Any page"
              set={(fn) =>
                props.set((s) => {
                  if (!s.match) s.match = {};
                  fn(s.match);
                })
              }
            />
            <TextField
              label="At most"
              hint="pages per run"
              type="number"
              value={String(st().match?.limit ?? 100)}
              onInput={(v) =>
                props.set((s) => {
                  if (!s.match) s.match = {};
                  s.match.limit = Math.min(1000, Math.max(1, Number(v) || 100));
                })
              }
            />
          </div>
          <FilterRows
            rows={st().match?.filters ?? []}
            fields={props.fields}
            addLabel="Filter"
            hint="Values may use {{item.id}}, {{item.title}} or {{item.<property>}}: e.g. Project is {{item.id}} picks the pages that name the page that started the run."
            set={(fn) =>
              props.set((s) => {
                if (!s.match) s.match = {};
                if (!s.match.filters) s.match.filters = [];
                fn(s.match.filters);
              })
            }
          />
          <PreviewMatches spec={() => ({ ...(st().match ?? {}) })} preview={props.preview} />
        </div>
      </Show>
    </>
  );

  return (
    <div class="auto-step-body">
      <Show when={st().kind === "create_item"}>
        {where(true)}
        <div class="field-grid">
          <TextField label="Title" value={st().title ?? ""} placeholder="{{input.title}}" onInput={(v) => props.set((s) => void (s.title = v))} />
          <Select
            label="View"
            value={st().view ?? "text"}
            options={PAGE_VIEWS.map((v) => ({ value: v, label: VIEW_NAMES[v] }))}
            onChange={(v) => props.set((s) => void (s.view = v as PageView))}
          />
        </div>
        <TextField label="Body" hint="Markdown, optional" multiline value={st().body ?? ""} onInput={(v) => props.set((s) => void (s.body = v))} />
        <Show when={props.itemScoped}>
          <label class="auto-check" style="margin-top: 2px">
            <input
              type="checkbox"
              checked={Boolean(st().copyItemProps)}
              onChange={(e) => props.set((s) => void (s.copyItemProps = e.currentTarget.checked || undefined))}
            />
            <span>Copy all properties from the triggering page</span>
          </label>
          <Show when={st().copyItemProps}>
            <div class="muted auto-hint">
              Copies every custom field from the triggering page (and reuses its title if Title is left blank). Properties below override or add to the copied values.
            </div>
          </Show>
        </Show>
        {propsEditor(st().copyItemProps ? "Override / add value" : "Value")}
      </Show>

      <Show when={st().kind === "update_item"}>
        {targetPicker()}
        <TextField label="New title" hint="optional" value={st().title ?? ""} onInput={(v) => props.set((s) => void (s.title = v))} />
        {propsEditor("New value (empty clears it)")}
        <div class="muted auto-hint">Dates can be relative: today, today + 7 days, now + 2 hours, {"{{item.Date}}"} + 1 month.</div>
      </Show>

      <Show when={st().kind === "trash_item"}>
        {targetPicker()}
        <div class="muted auto-hint">They go to Trash as one step and can be restored from there.</div>
      </Show>

      <Show when={st().kind === "move_item"}>
        {targetPicker()}
        <div class="field-grid">
          <div class="field">
            <label>
              <span>Move to</span>
            </label>
            <select
              class="input compact"
              aria-label="Move to"
              value={st().toCollection ? `col:${st().toCollection}` : st().toPage ? `page:${st().toPage}` : ""}
              onChange={(e) => {
                const v = e.currentTarget.value;
                props.set((s) => {
                  s.toCollection = v.startsWith("col:") ? Number(v.slice(4)) : undefined;
                  s.toPage = v.startsWith("page:") ? Number(v.slice(5)) : undefined;
                });
              }}
            >
              <option value="">Choose…</option>
              <optgroup label="Into a collection">
                <For each={props.collectionBlocks}>{(o) => <option value={`col:${o.value}`}>{o.label}</option>}</For>
              </optgroup>
              <optgroup label="Under a page">
                <For each={props.containers}>{(o) => <option value={`page:${o.value}`}>{o.label}</option>}</For>
              </optgroup>
            </select>
          </div>
        </div>
      </Show>

      <Show when={st().kind === "connection_output"}>
        {(() => {
          const outputs = () => props.connectionOutputs ?? [];
          const selected = () => outputs().find((o) => o.id === st().outputId);
          const paramNames = () => (selected() ? extractOutputParamNames(selected()!.config) : []);
          const kindSpec = () => (selected() ? findOutputKind(selected()!.action_kind) : null);
          return (
            <div class="obs-props" style="margin: 4px 0 2px">
              <div class="obs-prop-row">
                <div class="obs-prop-key"><span class="obs-prop-ico">⇄</span><span>output</span></div>
                <div class="obs-prop-val">
                  <select
                    class="obs-inline-select"
                    value={String(st().outputId ?? "")}
                    onChange={(e) => {
                      const id = Number(e.currentTarget.value) || undefined;
                      const found = outputs().find((o) => o.id === id);
                      props.set((s) => {
                        s.outputId = id;
                        s.connection = found?.connection_name || undefined;
                        if (!s.params) s.params = {};
                      });
                    }}
                  >
                    <option value="">Choose a saved output…</option>
                    <For each={outputs()}>
                      {(o) => (
                        <option value={String(o.id)}>
                          {o.connection_name ? `${o.connection_name} → ` : ""}{o.name} ({findOutputKind(o.action_kind).shortLabel})
                        </option>
                      )}
                    </For>
                  </select>
                </div>
              </div>
              <Show when={outputs().length === 0}>
                <div class="muted" style="font-size: 11.5px; padding: 6px 4px">
                  No saved outputs yet — create one under Automations → Outputs (or inside a Connection).
                </div>
              </Show>
              <For each={paramNames()}>
                {(pname) => (
                  <div class="obs-prop-row">
                    <div class="obs-prop-key"><span class="obs-prop-ico">→</span><span>{pname}</span></div>
                    <div class="obs-prop-val">
                      <input
                        class="obs-inline-input"
                        placeholder={`Value or {{input.${pname}}} / {{item.title}}`}
                        value={st().params?.[pname] ?? ""}
                        onInput={(e) => {
                          const val = e.currentTarget.value;
                          props.set((s) => {
                            s.params = { ...(s.params ?? {}), [pname]: val };
                          });
                        }}
                      />
                    </div>
                  </div>
                )}
              </For>
              <Show when={kindSpec()}>
                <div class="muted" style="font-size: 11px; padding: 6px 4px 2px; display: flex; flex-wrap: wrap; gap: 5px; align-items: center">
                  <span>Returns to later steps:</span>
                  <For each={kindSpec()!.returns}>
                    {(r) => <code class="obs-tok">{`steps.<n>.${r.name}`}</code>}
                  </For>
                </div>
              </Show>
            </div>
          );
        })()}
      </Show>

      <Show when={st().kind === "send_webhook"}>
        <div class="field-grid">
          <Select
            label="Send to"
            value={st().preset ?? "generic"}
            options={[
              { value: "slack", label: "Slack (incoming webhook)" },
              { value: "discord", label: "Discord (webhook)" },
              { value: "generic", label: "Any URL (HTTP request)" },
            ]}
            onChange={(v) => props.applyPreset(webhookPreset(v as "slack" | "discord" | "generic"))}
          />
          <Show when={st().preset === "generic"}>
            <Select
              label="Method"
              value={st().method ?? "POST"}
              options={[
                { value: "POST", label: "POST" },
                { value: "GET", label: "GET" },
                { value: "PATCH", label: "PATCH" },
                { value: "PUT", label: "PUT" },
                { value: "DELETE", label: "DELETE" },
              ]}
              onChange={(v) => props.set((s) => void (s.method = v as HttpMethod))}
            />
            <Select
              label="Connection"
              hint="optional OAuth / Bearer"
              value={st().connection ?? ""}
              options={[
                { value: "", label: "None (use headers/secret)" },
                ...(props.connections ?? []).map((c) => ({ value: c, label: c })),
              ]}
              onChange={(v) => props.set((s) => void (s.connection = v || undefined))}
            />
          </Show>
        </div>
        <TextField label="URL" mono value={st().url ?? ""} hint="keep tokens in secrets or a Connection" onInput={(v) => props.set((s) => void (s.url = v))} />
        <Show
          when={st().preset === "generic"}
          fallback={<TextField label="Message" multiline value={st().message ?? ""} placeholder="New item: {{item.title}}" onInput={(v) => props.set((s) => void (s.message = v))} />}
        >
          <Show when={(st().method ?? "POST") !== "GET" && (st().method ?? "POST") !== "DELETE"}>
            <TextField label="JSON body" mono multiline value={st().body ?? ""} onInput={(v) => props.set((s) => void (s.body = v))} />
          </Show>
          {headersEditor()}
          <div class="muted auto-hint">
            Later steps can read the HTTP response with <code>{"{{steps.<n>.status}}"}</code> and{" "}
            <code>{"{{steps.<n>.response.<path>}}"}</code> (e.g. saving an Outlook event ID back onto the page).
          </div>
        </Show>
      </Show>

      <Show when={st().kind === "import_url"}>
        <div class="field-grid">
          <Select
            label="Source"
            value={st().preset ?? "generic"}
            options={[
              { value: "github", label: "GitHub issues" },
              { value: "outlook_calendar", label: "Outlook calendar events" },
              { value: "outlook_mail", label: "Outlook inbox emails" },
              { value: "generic", label: "Any JSON URL" },
            ]}
            onChange={(v) =>
              props.applyPreset(
                importPreset(v as "github" | "outlook_calendar" | "outlook_mail" | "generic"),
              )
            }
          />
          <Select
            label="Connection"
            hint="optional OAuth / Bearer"
            value={st().connection ?? ""}
            options={[
              { value: "", label: "None (use headers/secret)" },
              ...(props.connections ?? []).map((c) => ({ value: c, label: c })),
            ]}
            onChange={(v) => props.set((s) => void (s.connection = v || undefined))}
          />
        </div>
        <div class="muted auto-hint">Pages already imported (same unique id) are updated, not duplicated. “List at” is the path to the array when the response wraps it.</div>
        <TextField label="URL" mono value={st().url ?? ""} onInput={(v) => props.set((s) => void (s.url = v))} />
        {headersEditor()}
        <div class="field-grid">
          <TextField label="List at" hint="optional" mono value={st().itemsPath ?? ""} placeholder="data.items" onInput={(v) => props.set((s) => void (s.itemsPath = v))} />
          <TextField label="Title from" mono value={st().titleField ?? ""} placeholder="title" onInput={(v) => props.set((s) => void (s.titleField = v))} />
          <TextField label="Unique id from" mono value={st().keyField ?? ""} placeholder="id" onInput={(v) => props.set((s) => void (s.keyField = v))} />
          <TextField label="At most" type="number" value={String(st().limit ?? 100)} onInput={(v) => props.set((s) => void (s.limit = Number(v) || undefined))} />
        </div>
        {where(false)}
        <PairsEditor
          pairs={st().props}
          keyLabel="Property"
          valueLabel="From JSON field"
          keyPlaceholder="url"
          valuePlaceholder="html_url"
          addLabel="Property"
          onChange={(fn) => props.set((s) => fn(s.props))}
        />
      </Show>

      <Show when={st().kind === "notify"}>
        <TextField label="Message" value={st().message ?? ""} placeholder="Created {{created.title}}" onInput={(v) => props.set((s) => void (s.message = v))} />
      </Show>

      <Show when={st().kind === "generate_report"}>
        <Select
          label="Report"
          value={String(st().reportId ?? "")}
          options={reportOptions()}
          onChange={(v) =>
            props.set((s) => {
              s.reportId = v ? Number(v) : undefined;
              s.params = {};
            })
          }
        />
        <Show when={report()}>
          {(r) => (
            <div class="muted auto-hint">
              {r().kind === "pdf"
                ? "PDF reports are printed with headless Chrome or Chromium on the server (set TRACKR_CHROME to pick one). Without a browser this saves the print-ready HTML page instead and says so in the run log."
                : `Makes a ${r().kindLabel} file.`}
            </div>
          )}
        </Show>
        <Show when={report() && paramRows().length === 0}>
          <div class="muted auto-hint">
            This report has no parameters, so it always renders the same way. To pass values in, add parameters to it in
            the Studio (Page settings → Reports).
          </div>
        </Show>
        <Show when={paramRows().length > 0}>
          <div class="auto-pairs auto-report-params">
            <div class="auto-pair-row auto-pair-head">
              <span>Param</span>
              <span>Value (empty = the default)</span>
              <span />
            </div>
            <For each={paramRows()} keyed={(row) => row.key}>
              {(row) => (
                <div class={row().removed ? "auto-pair-row removed" : "auto-pair-row"}>
                  <span class="auto-param-name" title={row().key}>
                    {row().label} <span class="muted">{row().removed ? "no longer in the report" : `${row().type}${row().defaultValue ? ` · default ${row().defaultValue}` : ""}`}</span>
                  </span>
                  <input
                    class="input compact"
                    value={row().template}
                    placeholder={row().defaultValue || "{{input.…}}"}
                    onInput={(e) => {
                      const v = e.currentTarget.value;
                      props.set((s) => void (s.params = { ...(s.params ?? {}), [row().key]: v }));
                    }}
                  />
                  <Show when={row().removed} fallback={<span />}>
                    <button
                      type="button"
                      class="icon-btn"
                      title="Remove"
                      onClick={() =>
                        props.set((s) => {
                          const { [row().key]: _gone, ...rest } = s.params ?? {};
                          s.params = rest;
                        })
                      }
                    ><IconX size={14} /></button>
                  </Show>
                </div>
              )}
            </For>
            <Show
              when={
                props.asksInputs &&
                props.onSyncReportInputs &&
                paramRows().some((r) => !r.removed && !r.template.trim())
              }
            >
              <button
                type="button"
                class="ghost-tool"
                style="align-self: flex-start; margin-top: 4px"
                onClick={() => props.onSyncReportInputs?.(report()?.params ?? [])}
              >
                + Ask for these when run
              </button>
            </Show>
          </div>
        </Show>
        <div class="field-grid">
          <Select
            label="Save the file"
            value={st().saveTo ?? "download"}
            options={[
              ...(props.itemScoped ? [{ value: "item", label: "Attach to the item that started the run" }] : []),
              { value: "page", label: "Attach to a page…" },
              { value: "download", label: "Download only" },
            ]}
            onChange={(v) => props.set((s) => void (s.saveTo = v as ReportSaveTo))}
          />
          <Show when={st().saveTo === "page"}>
            <SearchSelect
              label="Page"
              value={String(st().pageId ?? "")}
              options={props.pages}
              placeholder="Search pages…"
              empty="No page matches"
              onChange={(v) => props.set((s) => void (s.pageId = v ? Number(v) : undefined))}
            />
          </Show>
          <TextField label="Filename" hint="optional" value={st().filename ?? ""} placeholder="the report's name" onInput={(v) => props.set((s) => void (s.filename = v))} />
        </div>
        <div class="muted auto-hint">
          {st().saveTo === "download"
            ? "The file is kept with the run: download it from the history. Runs you start here download it right away."
            : "The file is also linked from the run history. Runs you start here download it right away."}{" "}
          Values can't use secrets: the file may be shared.
        </div>
      </Show>

      <Show when={st().kind === "ai_prompt"}>
        <div class="field-grid">
          <Select
            label="AI Connection"
            value={st().connection ?? ""}
            options={[
              { value: "", label: "Default AI provider (auto)" },
              ...filterAiConnections(props.connections ?? [], {
                connectionInfos: props.connectionInfos,
                integrationPacks: props.integrationPacks,
                currentValue: st().connection,
              }).map((c) => ({ value: c, label: c })),
            ]}
            onChange={(v) => props.set((s) => void (s.connection = v || undefined))}
          />
          <TextField
            label="Model override"
            hint="optional"
            value={st().model ?? ""}
            placeholder="Uses connection default (e.g. llama3.2, claude-sonnet-4-5)"
            onInput={(v) => props.set((s) => void (s.model = v))}
          />
          <Select
            label="Preset mode"
            value={st().mode ?? ""}
            options={[
              { value: "", label: "Custom prompt" },
              { value: "summarize", label: "Summarize" },
              { value: "tasks", label: "Extract tasks" },
              { value: "improve", label: "Improve writing" },
              { value: "explain", label: "Explain" },
            ]}
            onChange={(v) => props.set((s) => void (s.mode = v || undefined))}
          />
        </div>
        <TextField
          label="Prompt"
          multiline
          value={st().prompt ?? ""}
          placeholder="Summarize {{item.title}} and list 3 next steps…"
          onInput={(v) => props.set((s) => void (s.prompt = v))}
        />
        <TextField
          label="System instruction"
          hint="optional"
          value={st().system ?? ""}
          placeholder="Be concise and format as Markdown bullets."
          onInput={(v) => props.set((s) => void (s.system = v))}
        />
        <label class="auto-check-row" style={{ display: "flex", "align-items": "center", gap: "8px", "font-size": "12px" }}>
          <input
            type="checkbox"
            checked={Boolean(st().includeVaultSearch)}
            onChange={(e) => props.set((s) => void (s.includeVaultSearch = e.currentTarget.checked))}
          />
          <span>Include relevant vault notes as context (Ask Vault retrieval)</span>
        </label>
        <Show when={Boolean(st().includeVaultSearch)}>
          <TextField
            label="Vault search query"
            hint="optional — defaults to prompt"
            value={st().searchQuery ?? ""}
            placeholder="{{item.title}}"
            onInput={(v) => props.set((s) => void (s.searchQuery = v))}
          />
        </Show>
        <div class="muted auto-hint">
          Use <code>{"{{steps.N.text}}"}</code> in later steps (like Update a page, Create a page, or Notify) to insert the AI output.
        </div>
      </Show>
    </div>
  );
}
