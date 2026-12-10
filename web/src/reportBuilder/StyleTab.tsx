import { For } from "solid-js";
import type { ReportDocTheme, ReportFontFamily, ReportMargins } from "../reportStudio";
import { ACCENT_SWATCHES, type StudioEditor } from "./studioHelpers";

export function StyleTab(props: { studio: StudioEditor }) {
  const { spec, updateSpec } = props.studio;
  return (
    <div class="studio-block-list">
      <div class="field compact">
        <span>Document Theme</span>
        <div class="row" style="gap: 4px; flex-wrap: wrap">
          <For each={["invoice", "clean", "executive", "minimal", "mono"] as ReportDocTheme[]}>
            {(th) => (
              <button
                type="button"
                class={spec().style.theme === th ? "ghost-pill active" : "ghost-pill"}
                onClick={() =>
                  updateSpec((prev) => ({ ...prev, style: { ...prev.style, theme: th } }))
                }
              >
                {th[0].toUpperCase() + th.slice(1)}
              </button>
            )}
          </For>
        </div>
      </div>

      <div class="studio-grid-3">
        <label class="field compact">
          <span>Page Size</span>
          <select
            class="input compact"
            value={spec().style.pageSize}
            onChange={(e) =>
              updateSpec((prev) => ({
                ...prev,
                style: { ...prev.style, pageSize: e.currentTarget.value as "letter" | "a4" | "legal" },
              }))
            }
          >
            <option value="letter">Letter</option>
            <option value="a4">A4</option>
            <option value="legal">Legal</option>
          </select>
        </label>
        <label class="field compact">
          <span>Orientation</span>
          <select
            class="input compact"
            value={spec().style.orientation}
            onChange={(e) =>
              updateSpec((prev) => ({
                ...prev,
                style: { ...prev.style, orientation: e.currentTarget.value as "portrait" | "landscape" },
              }))
            }
          >
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </label>
        <label class="field compact">
          <span>Margins</span>
          <select
            class="input compact"
            value={spec().style.margins}
            onChange={(e) =>
              updateSpec((prev) => ({
                ...prev,
                style: { ...prev.style, margins: e.currentTarget.value as ReportMargins },
              }))
            }
          >
            <option value="compact">Compact</option>
            <option value="normal">Normal</option>
            <option value="wide">Wide</option>
          </select>
        </label>
      </div>

      <div class="studio-grid-3">
        <label class="field compact">
          <span>Font Family</span>
          <select
            class="input compact"
            value={spec().style.fontFamily}
            onChange={(e) =>
              updateSpec((prev) => ({
                ...prev,
                style: { ...prev.style, fontFamily: e.currentTarget.value as ReportFontFamily },
              }))
            }
          >
            <option value="sans">Sans-serif</option>
            <option value="serif">Serif</option>
            <option value="mono">Monospace</option>
          </select>
        </label>
        <label class="field compact">
          <span>Font Size</span>
          <select
            class="input compact"
            value={String(spec().style.fontSize)}
            onChange={(e) =>
              updateSpec((prev) => ({
                ...prev,
                style: { ...prev.style, fontSize: Number(e.currentTarget.value) || 10 },
              }))
            }
          >
            <For each={[9, 10, 11, 12, 13]}>
              {(sz) => <option value={String(sz)}>{sz} pt</option>}
            </For>
          </select>
        </label>
        <label class="field compact">
          <span>Currency</span>
          <input
            class="input compact"
            value={spec().style.currencySymbol}
            onInput={(e) =>
              updateSpec((prev) => ({
                ...prev,
                style: { ...prev.style, currencySymbol: e.currentTarget.value || "$" },
              }))
            }
          />
        </label>
      </div>

      <div class="field compact">
        <span>Accent Color</span>
        <div class="row" style="gap: 6px">
          <For each={ACCENT_SWATCHES}>
            {(hex) => (
              <button
                type="button"
                class={spec().style.accentColor === hex ? "studio-swatch active" : "studio-swatch"}
                style={{ background: hex }}
                title={hex}
                onClick={() =>
                  updateSpec((prev) => ({ ...prev, style: { ...prev.style, accentColor: hex } }))
                }
              />
            )}
          </For>
          <input
            class="input compact mono-input"
            style="width: 90px"
            value={spec().style.accentColor}
            onInput={(e) =>
              updateSpec((prev) => ({
                ...prev,
                style: { ...prev.style, accentColor: e.currentTarget.value },
              }))
            }
          />
        </div>
      </div>

      <label class="field compact">
        <span>Running Header (optional)</span>
        <input
          class="input compact"
          value={spec().style.headerText ?? ""}
          placeholder="e.g. Confidential · {{page}}"
          onInput={(e) =>
            updateSpec((prev) => ({
              ...prev,
              style: { ...prev.style, headerText: e.currentTarget.value },
            }))
          }
        />
      </label>

      <label class="field compact">
        <span>Running Footer</span>
        <input
          class="input compact"
          value={spec().style.footerText ?? ""}
          placeholder="Generated from {{page}} · {{today}}"
          onInput={(e) =>
            updateSpec((prev) => ({
              ...prev,
              style: { ...prev.style, footerText: e.currentTarget.value },
            }))
          }
        />
      </label>
    </div>
  );
}
