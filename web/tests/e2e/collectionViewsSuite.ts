import { encodeFlatDcf } from "../../src/api";
import { assert, type E2eSuiteCtx } from "../e2eHarness";

export async function runCollectionViewsSuite(ctx: E2eSuiteCtx) {
  const { cdp, wsPath, api, post, openPage, tableBlock, test } = ctx;

  await test("172. Chronicle view: fantasy timelines, minimized stacks, search spotlight, orientation & diagram zoom", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Chronicle E2E Hub", view_mode: "text" })) as { id: number };
    const tag = "e143_chronicle";
    const views = [
      {
        id: "v_chron",
        name: "Chronicle",
        type: "chronicle",
        filters: [],
        sortField: "title",
        sortDir: "asc",
        chronicleDateField: "Epoch",
        chronicleOrientation: "horizontal",
        chronicleScale: "proportional",
        showExcerpt: true,
      },
    ];
    const block = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "World History",
        scope: "local",
        collection_tag: tag,
        view: "chronicle",
        views_json: JSON.stringify(views),
        active_view: "v_chron",
      }),
    })) as { id: number };

    // Seed 4 fantasy-era milestones where 2 share the exact same year ("1E 100") so they form a minimized stack
    await post(`${wsPath}/nodes`, {
      title: "Founding of Oasia",
      parent_id: hub.id,
      body_md: "The great coastal citadel was raised in the first century.",
      props: { _collection: tag, Epoch: "1E 100", Location: "Oasia" },
    });
    await post(`${wsPath}/nodes`, {
      title: "Treaty of Tides",
      parent_id: hub.id,
      body_md: "Sea captains signed the charter at high tide.",
      props: { _collection: tag, Epoch: "1E 100", Location: "Harbor" },
    });
    await post(`${wsPath}/nodes`, {
      title: "The Iron Shattering",
      parent_id: hub.id,
      body_md: "A meteor split the northern ridge.",
      props: { _collection: tag, Epoch: "1E 500", Location: "North Ridge" },
    });
    await post(`${wsPath}/nodes`, {
      title: "Return of the Star",
      parent_id: hub.id,
      body_md: "The second age began under twin comets.",
      props: { _collection: tag, Epoch: "2E 40", Location: "Observatory" },
    });

    await api("PATCH", `${wsPath}/nodes/${hub.id}`, {
      body_md: `:::trackr-embed ${block.id}:::\n`,
    });
    await openPage(hub.id);

    await cdp.eval(`(async () => {
      for (let i = 0; i < 60; i++) {
        if (document.querySelector('.chr-root') && document.querySelectorAll('.chr-branch').length >= 3) break;
        await new Promise(r => setTimeout(r, 100));
      }
    })()`);

    // 1. Verify Chronicle rendered in horizontal mode with era bands ("1E", "2E") and a minimized stack for the two 1E 100 events
    const initState = (await cdp.eval(`(() => {
      const root = document.querySelector('.chr-root');
      const eras = [...document.querySelectorAll('.chr-era-band-h')].map(e => e.textContent?.trim());
      const stackCount = document.querySelectorAll('.chr-stack-deck').length;
      const zoomText = document.querySelector('.chr-zoom-readout')?.textContent?.trim();
      return {
        orient: root?.getAttribute('data-orientation'),
        eras,
        stackCount,
        zoomText,
      };
    })()`)) as { orient: string; eras: string[]; stackCount: number; zoomText: string };
    assert(initState.orient === "horizontal", `expected horizontal, got ${JSON.stringify(initState)}`);
    assert(initState.eras.includes("1E") && initState.eras.includes("2E"), `missing fantasy era bands: ${JSON.stringify(initState.eras)}`);
    assert(initState.stackCount === 1, `expected 1 minimized stack deck for colliding 1E 100 events, got ${initState.stackCount}`);
    assert(initState.zoomText === "100%", `expected 100% zoom, got ${initState.zoomText}`);

    // 2. Use inline jump-search to search & select "Treaty of Tides" — pops it out of the minimized stack into spotlight with selected properties & excerpt!
    await cdp.eval(`(() => {
      const inp = document.querySelector('.chr-search-input');
      inp.focus();
      inp.value = 'Treaty';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 20 && !document.querySelector('.chr-search-item'); i++) await new Promise(r => setTimeout(r, 50));
      document.querySelector('.chr-search-item')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      await new Promise(r => setTimeout(r, 200));
    })()`);

    const spotlightState = (await cdp.eval(`(() => {
      const active = document.querySelector('.chr-branch.active');
      return {
        title: active?.querySelector('.chr-card-title')?.textContent?.trim(),
        excerpt: active?.querySelector('.chr-card-excerpt')?.textContent?.trim(),
        stackBar: active?.querySelector('.chr-stack-bar-label')?.textContent?.trim(),
        propsText: active?.querySelector('.chr-card-props')?.textContent?.trim(),
      };
    })()`)) as { title?: string; excerpt?: string; stackBar?: string; propsText?: string };
    assert(spotlightState.title === "Treaty of Tides", `expected Treaty of Tides spotlighted, got ${JSON.stringify(spotlightState)}`);
    assert(Boolean(spotlightState.excerpt?.includes("high tide")), `missing excerpt: ${JSON.stringify(spotlightState)}`);
    assert(spotlightState.stackBar === "Stack 2 / 2", `expected Stack 2 / 2 bar, got ${JSON.stringify(spotlightState)}`);
    assert(Boolean(spotlightState.propsText?.includes("Harbor")), `expected Location property rendered: ${JSON.stringify(spotlightState)}`);

    // 3. Test diagram-style zoom (+ button + Ctrl+Wheel) and instant-live View settings flow
    await cdp.eval(`(() => {
      document.querySelectorAll('.chr-zoom-btn')[1]?.click();
      const stage = document.querySelector('.chr-stage');
      stage?.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, clientX: 360, clientY: 200, bubbles: true, cancelable: true }));
      // Open the collection's View settings popover and click Edit on Chronicle
      const viewBtn = [...document.querySelectorAll('.base-view-trigger, button')].find(b => b.textContent?.includes('Chronicle'));
      viewBtn?.click();
    })()`);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 20 && !document.querySelector('.base-popover'); i++) await new Promise(r => setTimeout(r, 40));
      const editBtn = document.querySelector('.base-popover .vs-configure-btn, .base-popover button[title*="Configure"]');
      editBtn?.click();
      await new Promise(r => setTimeout(r, 80));
      const vertBtn = [...document.querySelectorAll('.base-popover .segmented button')].find(b => b.textContent?.trim() === 'Vertical');
      vertBtn?.click();
      await new Promise(r => setTimeout(r, 120));
    })()`);

    const appliedLive = (await cdp.eval(`({
      orient: document.querySelector('.chr-root')?.getAttribute('data-orientation'),
      popoverOpen: Boolean(document.querySelector('.base-popover .popover-subform')),
    })`)) as { orient: string; popoverOpen: boolean };
    assert(appliedLive.orient === "vertical" && appliedLive.popoverOpen, `expected Vertical to apply live while popover remains open: ${JSON.stringify(appliedLive)}`);

    // Clicking outside closes the instant-live popover cleanly
    await cdp.eval(`(async () => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
    })()`);

    const afterZoomAndVert = (await cdp.eval(`(() => ({
      orient: document.querySelector('.chr-root')?.getAttribute('data-orientation'),
      zoom: document.querySelector('.chr-zoom-readout')?.textContent?.trim(),
      hasVertSpine: Boolean(document.querySelector('.chr-spine-v')),
      popoverClosed: !document.querySelector('.base-popover'),
    }))()`)) as { orient: string; zoom: string; hasVertSpine: boolean; popoverClosed: boolean };
    assert(afterZoomAndVert.orient === "vertical", `expected vertical orientation: ${JSON.stringify(afterZoomAndVert)}`);
    assert(afterZoomAndVert.hasVertSpine, `expected vertical spine`);
    assert(afterZoomAndVert.popoverClosed, `expected popover closed after outside click`);
    assert(parseInt(afterZoomAndVert.zoom, 10) > 125, `expected zoomed > 125%, got ${afterZoomAndVert.zoom}`);

    // 4. Delete the spotlighted milestone directly from Chronicle view (4 -> 3 items)
    const countBeforeDel = (await cdp.eval(`document.querySelector('.chr-step-pos')?.textContent?.trim()`)) as string;
    assert(countBeforeDel?.endsWith("/ 4"), `expected 4 milestones before delete, got ${countBeforeDel}`);
    await cdp.eval(`(async () => {
      document.querySelector('.chr-branch.active .chr-delete-btn')?.click();
      for (let i = 0; i < 30; i++) {
        if (document.querySelector('.chr-step-pos')?.textContent?.trim().endsWith('/ 3')) break;
        await new Promise(r => setTimeout(r, 100));
      }
    })()`);
    const countAfterDel = (await cdp.eval(`document.querySelector('.chr-step-pos')?.textContent?.trim()`)) as string;
    assert(countAfterDel?.endsWith("/ 3"), `expected 3 milestones after delete, got ${countAfterDel}`);

    // 5. Regression: pressing h/j/k/l on an inlined collection (outer slot OR inside Chronicle)
    // must NEVER print 'h'/'j'/'k'/'l' into the text above or below the embed!
    await api("PATCH", `${wsPath}/nodes/${hub.id}`, {
      body_md: `Line above\n\n:::trackr-embed ${block.id}:::\n\nLine below`,
    });
    await openPage(hub.id);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 60 && !document.querySelector('.cm-embed-slot .chr-root'); i++) await new Promise(r => setTimeout(r, 80));
      await new Promise(r => setTimeout(r, 150));
    })()`);
    const pressChar = async (k: string) => {
      const code = `Key${k.toUpperCase()}`;
      const vk = k.toUpperCase().charCodeAt(0);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, text: k });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
    };
    // Focus outer .cm-embed-slot and press h, l, k (exit above), then re-select and press j (exit below)
    await cdp.eval(`document.querySelector('.cm-embed-slot')?.focus()`);
    await pressChar("h");
    await pressChar("l");
    await pressChar("k");
    await cdp.eval(`document.querySelector('.cm-embed-slot')?.focus()`);
    await pressChar("j");
    // Focus inside the inlined Chronicle (.base-wrap) and press h, l, j, k
    await cdp.eval(`document.querySelector('.cm-embed-slot .base-wrap')?.focus()`);
    await pressChar("h");
    await pressChar("l");
    await pressChar("j");
    await cdp.eval(`document.querySelector('.cm-embed-slot .base-wrap')?.focus()`);
    await pressChar("k");
    await cdp.eval(`new Promise(r => setTimeout(r, 150))`);
    const cmLines = (await cdp.eval(`[...document.querySelectorAll('.cm-content .cm-line')].map(el => el.textContent).join('|')`)) as string;
    assert(
      cmLines.includes("Line above") && cmLines.includes("Line below") &&
        !cmLines.includes("Line abovek") && !cmLines.includes("kLine above") &&
        !cmLines.includes("Line aboveh") && !cmLines.includes("Line abovel") &&
        !cmLines.includes("jLine below") && !cmLines.includes("Line belowj") &&
        !cmLines.includes("hLine below") && !cmLines.includes("lLine below"),
      `h/j/k/l leaked into editor text around inline embed: ${JSON.stringify(cmLines)}`,
    );

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("173. Adding an item to an inlined collection keeps focus inside the collection until Escape", async () => {
    const host = (await post(`${wsPath}/nodes`, { title: "Inline Focus Host", view_mode: "text" })) as { id: number };
    const colId = await tableBlock(host.id, "Inline Focus Col", host.id, 1);
    await api("PATCH", `${wsPath}/nodes/${host.id}`, {
      body_md: `Intro line\n\n:::trackr-embed ${colId}:::\n\nOutro line`,
    });
    await openPage(host.id);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 60 && !document.querySelector('.cm-embed-slot .base-wrap .base-add-btn'); i++) {
        await new Promise(r => setTimeout(r, 80));
      }
      await new Promise(r => setTimeout(r, 150));
    })()`);

    // 1. Add item via the New button (CreateNodeModal): after Create, focus must return to the inline collection
    await cdp.eval(`document.querySelector('.cm-embed-slot .base-wrap .base-add-btn')?.click()`);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.modal-backdrop form input.input'); i++) {
        await new Promise(r => setTimeout(r, 50));
      }
    })()`);
    await cdp.send("Input.insertText", { text: "Modal Added Item" });
    await cdp.eval(`document.querySelector('.modal-backdrop button[type="submit"]')?.click()`);
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40; i++) {
        const closed = !document.querySelector('.modal-backdrop');
        const hasItem = (document.querySelector('.cm-embed-slot .base-wrap')?.textContent || '').includes('Modal Added Item');
        if (closed && hasItem) break;
        await new Promise(r => setTimeout(r, 80));
      }
      await new Promise(r => setTimeout(r, 150));
    })()`);

    const afterModalCreate = (await cdp.eval(`(() => {
      const wrap = document.querySelector('.cm-embed-slot .base-wrap');
      const active = document.activeElement;
      const focusedRow = wrap?.querySelector('.row-focused');
      return {
        inWrap: Boolean(wrap && active && wrap.contains(active)),
        focusedText: focusedRow?.textContent?.trim() || '',
      };
    })()`)) as { inWrap: boolean; focusedText: string };
    assert(afterModalCreate.inWrap, `expected focus to stay in inline collection after CreateNodeModal submit: ${JSON.stringify(afterModalCreate)}`);
    assert(afterModalCreate.focusedText.includes("Modal Added Item"), `expected newly added item to be focused in inline collection: ${JSON.stringify(afterModalCreate)}`);

    // 2. Pressing Shift+N right away re-opens CreateNodeModal for the same inline collection, and Escape returns focus to the collection
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "N", code: "KeyN", modifiers: 8, windowsVirtualKeyCode: 78, text: "N" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "N", code: "KeyN", modifiers: 8, windowsVirtualKeyCode: 78 });
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40 && !document.querySelector('.modal-backdrop'); i++) await new Promise(r => setTimeout(r, 50));
    })()`);
    const reopenedModal = (await cdp.eval(`Boolean(document.querySelector('.modal-backdrop'))`)) as boolean;
    assert(reopenedModal, "expected Shift+N after modal add to re-open CreateNodeModal because inline collection kept focus");
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.eval(`new Promise(r => setTimeout(r, 150))`);
    const afterModalCancel = (await cdp.eval(`(() => {
      const wrap = document.querySelector('.cm-embed-slot .base-wrap');
      return Boolean(wrap && document.activeElement && wrap.contains(document.activeElement));
    })()`)) as boolean;
    assert(afterModalCancel, "expected inline collection to keep focus after canceling CreateNodeModal");

    // 3. Inline Table quick-add: pressing `n` opens & focuses the expanded quick-add input,
    // Enter adds the item and keeps focus in quick-add, Escape returns focus to .base-wrap,
    // and only a subsequent Escape exits to .cm-embed-slot.
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "n", code: "KeyN", text: "n", windowsVirtualKeyCode: 78 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "n", code: "KeyN", windowsVirtualKeyCode: 78 });
    await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
    const expandedInputFocused = (await cdp.eval(`(() => {
      const inp = document.querySelector('.cm-embed-slot .table-quick-add-row.expanded input');
      return Boolean(inp && document.activeElement === inp);
    })()`)) as boolean;
    assert(expandedInputFocused, "expected clicking/focusing Table quick-add input to keep focus on expanded input");
    await cdp.send("Input.insertText", { text: "Quick Added Item" });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
    await cdp.eval(`(async () => {
      for (let i = 0; i < 40; i++) {
        if ((document.querySelector('.cm-embed-slot .base-wrap')?.textContent || '').includes('Quick Added Item')) break;
        await new Promise(r => setTimeout(r, 80));
      }
      await new Promise(r => setTimeout(r, 150));
    })()`);
    const afterQuickAdd = (await cdp.eval(`(() => {
      const wrap = document.querySelector('.cm-embed-slot .base-wrap');
      const inp = document.querySelector('.cm-embed-slot .table-quick-add-row input');
      return {
        inWrap: Boolean(wrap && document.activeElement && wrap.contains(document.activeElement)),
        inQuickInput: Boolean(inp && document.activeElement === inp),
      };
    })()`)) as { inWrap: boolean; inQuickInput: boolean };
    assert(afterQuickAdd.inWrap && afterQuickAdd.inQuickInput, `expected focus to stay in quick-add inside inline collection: ${JSON.stringify(afterQuickAdd)}`);

    // First Escape exits quick-add back to the collection (.base-wrap), NOT out of the collection
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
    const afterFirstEsc = (await cdp.eval(`(() => {
      const wrap = document.querySelector('.cm-embed-slot .base-wrap');
      return Boolean(wrap && document.activeElement === wrap);
    })()`)) as boolean;
    assert(afterFirstEsc, "expected first Escape from quick-add to keep focus on inline collection (.base-wrap)");

    // Second Escape exits .base-wrap up to the outer .cm-embed-slot card
    await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
    const afterSecondEsc = (await cdp.eval(`document.activeElement === document.querySelector('.cm-embed-slot')`)) as boolean;
    assert(afterSecondEsc, "expected second Escape to exit inline collection up to .cm-embed-slot");

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("174. All 8 new collection views (Split, Feed, Atlas, Matrix, Tree, Graph, Heatmap, Lightbox)", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Views174 Hub", view_mode: "text" })) as { id: number };
    const tag = "views174_col";
    const views = [
      { id: "v_split", name: "Split", type: "split", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_feed", name: "Feed", type: "feed", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_atlas", name: "Atlas", type: "atlas", filters: [], sortField: "title", sortDir: "asc", atlasXField: "map_x", atlasYField: "map_y" },
      { id: "v_matrix", name: "Matrix", type: "matrix", filters: [], sortField: "title", sortDir: "asc", matrixRowField: "priority", matrixColField: "status" },
      { id: "v_tree", name: "Tree", type: "tree", filters: [], sortField: "title", sortDir: "asc", treeParentField: "parent_ref" },
      { id: "v_graph", name: "Graph", type: "graph", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_heatmap", name: "Heatmap", type: "heatmap", filters: [], sortField: "title", sortDir: "asc", heatmapDateField: "date" },
      { id: "v_lightbox", name: "Lightbox", type: "lightbox", filters: [], sortField: "title", sortDir: "asc" },
    ];
    const block = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "World Ledger",
        collection_tag: tag,
        scope: "local",
        view: "split",
        active_view: "v_split",
        views_json: JSON.stringify(views),
      }),
    })) as { id: number };
    await api("PATCH", `${wsPath}/nodes/${hub.id}`, { body_md: `:::trackr-embed ${block.id}:::` });

    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    await post(`${wsPath}/nodes`, {
      title: "Aurelia",
      parent_id: hub.id,
      body_md: "The continent of [[Oasia]].\n\n- [ ] Survey borders",
      props: { _collection: tag, priority: "High", status: "Todo", date: today, map_x: 35, map_y: 42, cover: "gradient:aurora" },
    });
    await post(`${wsPath}/nodes`, {
      title: "Oasia",
      parent_id: hub.id,
      body_md: "Walled harbor city linked to [[Aurelia]].",
      props: { _collection: tag, priority: "High", status: "Done", date: today, parent_ref: "Aurelia", map_x: 62, map_y: 58, cover: "gradient:sunset" },
    });
    await post(`${wsPath}/nodes`, {
      title: "North Outpost",
      parent_id: hub.id,
      body_md: "Watchtower overlooking Oasia.",
      props: { _collection: tag, priority: "Low", status: "Todo", date: today, parent_ref: "Oasia", cover: "gradient:forest" },
    });

    await openPage(hub.id);
    const waitSel = async (sel: string) => {
      await cdp.eval(`(async () => {
        for (let i = 0; i < 60 && !document.querySelector(${JSON.stringify(sel)}); i++) {
          await new Promise(r => setTimeout(r, 80));
        }
        await new Promise(r => setTimeout(r, 80));
      })()`);
    };
    const switchView = async (label: string, expectedSel: string) => {
      await cdp.eval(`(async () => {
        const trigger = document.querySelector('.base-view-trigger');
        trigger?.click();
        await new Promise(r => setTimeout(r, 120));
        const btn = [...document.querySelectorAll('.views-popover .view-row-main, .base-popover .view-row-main, .base-popover button')].find(
          (b) => (b.textContent || '').includes(${JSON.stringify(label)})
        );
        btn?.click();
      })()`);
      await waitSel(expectedSel);
    };

    // 1. Split view renders master list + detail pane and switches detail on click
    await waitSel(".split-view .split-list-item");
    await cdp.eval(`(async () => {
      const oasia = [...document.querySelectorAll('.split-list-item')].find(b => b.textContent?.includes('Oasia'));
      oasia?.click();
      await new Promise(r => setTimeout(r, 100));
    })()`);
    const splitTitle = (await cdp.eval(`document.querySelector('.split-detail-title')?.textContent?.trim()`)) as string;
    assert(splitTitle === "Oasia", `expected Split detail to show Oasia, got ${splitTitle}`);

    // 2. Feed view renders inline markdown cards
    await switchView("Feed", ".feed-view .feed-card");
    const feedCount = (await cdp.eval(`document.querySelectorAll('.feed-view .feed-card').length`)) as number;
    assert(feedCount === 3, `expected 3 Feed cards, got ${feedCount}`);

    // 3. Atlas view renders placed pins + spotlight + unplaced tray
    await switchView("Atlas", ".atlas-view .atlas-pin");
    const atlasState = (await cdp.eval(`({
      pins: document.querySelectorAll('.atlas-view .atlas-pin').length,
      hasSpotlight: Boolean(document.querySelector('.atlas-view .atlas-spotlight')),
    })`)) as { pins: number; hasSpotlight: boolean };
    assert(atlasState.pins === 2 && atlasState.hasSpotlight, `unexpected Atlas state: ${JSON.stringify(atlasState)}`);

    // 4. Matrix view renders 2D cards and switches cleanly to Pivot mode
    await switchView("Matrix", ".matrix-view .matrix-table");
    await cdp.eval(`(async () => {
      const pivotBtn = [...document.querySelectorAll('.matrix-bar .segmented button')].find(b => b.textContent?.trim() === 'Pivot');
      pivotBtn?.click();
      await new Promise(r => setTimeout(r, 100));
    })()`);
    const pivotBoxes = (await cdp.eval(`document.querySelectorAll('.matrix-view .matrix-pivot-box').length`)) as number;
    assert(pivotBoxes >= 4, `expected Pivot cells in Matrix view, got ${pivotBoxes}`);

    // 5. Tree view nests Aurelia -> Oasia -> North Outpost and collapses cleanly
    await switchView("Tree", ".tree-view .tree-row");
    const treeBefore = (await cdp.eval(`document.querySelectorAll('.tree-view .tree-row').length`)) as number;
    assert(treeBefore === 3, `expected 3 Tree rows, got ${treeBefore}`);
    await cdp.eval(`document.querySelector('.tree-view .tree-caret-btn')?.click()`);
    await cdp.eval(`new Promise(r => setTimeout(r, 100))`);
    const treeAfter = (await cdp.eval(`document.querySelectorAll('.tree-view .tree-row').length`)) as number;
    assert(treeAfter === 1, `expected collapsing root to leave 1 Tree row, got ${treeAfter}`);

    // 6. Graph view renders nodes + edges and switches to Hierarchy layout
    await switchView("Graph", ".cgraph-view .graph-node-g");
    const graphCounts = (await cdp.eval(`({
      nodes: document.querySelectorAll('.cgraph-view .graph-node-g').length,
      edges: document.querySelectorAll('.cgraph-view .cgraph-edge').length,
    })`)) as { nodes: number; edges: number };
    assert(graphCounts.nodes === 3 && graphCounts.edges >= 1, `unexpected Graph counts: ${JSON.stringify(graphCounts)}`);

    // 7. Heatmap view renders 365+ cells and shows today's items in the drawer
    await switchView("Heatmap", ".heatmap-view .hm-cell");
    const hmState = (await cdp.eval(`({
      cells: document.querySelectorAll('.heatmap-view .hm-cell').length,
      drawerItems: document.querySelectorAll('.heatmap-view .heatmap-day-item').length,
    })`)) as { cells: number; drawerItems: number };
    assert(hmState.cells >= 365 && hmState.drawerItems === 3, `unexpected Heatmap state: ${JSON.stringify(hmState)}`);

    // 8. Lightbox view renders hero stage + filmstrip and steps cleanly
    await switchView("Lightbox", ".lightbox-view .lb-thumb");
    const lbBefore = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
    await cdp.eval(`document.querySelector('.lb-nav.next')?.click()`);
    await cdp.eval(`new Promise(r => setTimeout(r, 80))`);
    const lbAfter = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
    assert(lbBefore === "1 / 3" && lbAfter === "2 / 3", `unexpected Lightbox stepping: ${lbBefore} -> ${lbAfter}`);

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("175. Movement keys (h/j/k/l & arrows) work directly on a Collection Page across Table and specialized views", async () => {
    const parentPage = (await post(`${wsPath}/nodes`, {
      title: "Collection Nav Parent",
      view_mode: "text",
    })) as { id: number };
    const colPage = (await post(`${wsPath}/nodes`, {
      title: "Collection Page Nav",
      parent_id: parentPage.id,
      view_mode: "collection",
      own_blocks: true,
    })) as { id: number };
    const tag = "colpage175";
    const views = [
      { id: "v_tbl", name: "Table", type: "table", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_list", name: "List", type: "list", filters: [], sortField: "title", sortDir: "asc" },
      {
        id: "v_chr",
        name: "Chronicle",
        type: "chronicle",
        filters: [],
        sortField: "title",
        sortDir: "asc",
        chronicleDateField: "Epoch",
        chronicleOrientation: "horizontal",
      },
      { id: "v_lb", name: "Lightbox", type: "lightbox", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_tree", name: "Tree", type: "tree", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_cal", name: "Calendar", type: "calendar", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_hm", name: "Heatmap", type: "heatmap", filters: [], sortField: "title", sortDir: "asc" },
      { id: "v_tl", name: "Timeline", type: "timeline", filters: [], sortField: "title", sortDir: "asc", startDateField: "Epoch" },
      { id: "v_ch", name: "Chart", type: "chart", filters: [], sortField: "title", sortDir: "asc", chartKind: "bar", chartGroupBy: "status" },
      { id: "v_mx", name: "Matrix", type: "matrix", filters: [], sortField: "title", sortDir: "asc", matrixRowField: "status", matrixColField: "Epoch" },
      { id: "v_trk", name: "Tracker", type: "tracker", filters: [], sortField: "title", sortDir: "asc" },
    ];
    await post(`${wsPath}/containers/${colPage.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "Collection Page Nav",
        collection_tag: tag,
        scope: "local",
        view: "table",
        active_view: "v_tbl",
        views_json: JSON.stringify(views),
      }),
    });
    for (const [title, epoch] of [
      ["First Item", "1E 100"],
      ["Second Item", "1E 200"],
      ["Third Item", "1E 300"],
    ]) {
      await post(`${wsPath}/nodes`, {
        title,
        parent_id: colPage.id,
        props: { _collection: tag, Epoch: epoch, status: "open", cover: "gradient:aurora" },
      });
    }

    const press = async (key: string) => {
      const named: Record<string, [string, number]> = {
        ArrowDown: ["ArrowDown", 40],
        ArrowUp: ["ArrowUp", 38],
        ArrowLeft: ["ArrowLeft", 37],
        ArrowRight: ["ArrowRight", 39],
        Escape: ["Escape", 27],
        Backspace: ["Backspace", 8],
      };
      const [code, vk] = named[key] ?? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0)];
      const text = key.length === 1 ? key : "";
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key,
        code,
        windowsVirtualKeyCode: vk,
        ...(text ? { text } : {}),
      });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
      await new Promise((r) => setTimeout(r, 120));
    };

    const waitSel = async (sel: string) => {
      await cdp.eval(`(async () => {
        for (let i = 0; i < 60 && !document.querySelector(${JSON.stringify(sel)}); i++) {
          await new Promise(r => setTimeout(r, 80));
        }
        await new Promise(r => setTimeout(r, 120));
      })()`);
    };

    const switchView = async (label: string, expectedSel: string) => {
      await cdp.eval(`(async () => {
        document.querySelector('.base-view-trigger')?.click();
        await new Promise(r => setTimeout(r, 120));
        const btn = [...document.querySelectorAll('.views-popover .view-row-main, .base-popover .view-row-main, .base-popover button')].find(
          (b) => (b.textContent || '').includes(${JSON.stringify(label)})
        );
        btn?.click();
      })()`);
      await waitSel(expectedSel);
      // Simulate real-world unfocused state right after closing the popover
      await cdp.eval(`document.activeElement?.blur?.()`);
      await new Promise((r) => setTimeout(r, 80));
    };

    await openPage(colPage.id);
    await waitSel(".fullpage-db .base-wrap tbody tr");
    await cdp.eval(`document.activeElement?.blur?.()`);

    // 1. Table on a Collection Page: h/l/j/k & arrows enter and move cleanly without clicking first
    await press("l");
    const tblRow1 = (await cdp.eval(`document.querySelector('.base-wrap tr.row-focused .editable-title-text')?.textContent?.trim()`)) as string;
    await press("j");
    const tblRow2 = (await cdp.eval(`document.querySelector('.base-wrap tr.row-focused .editable-title-text')?.textContent?.trim()`)) as string;
    await press("ArrowRight");
    const tblCol = (await cdp.eval(`document.querySelector('.base-wrap tr.row-focused td.cell-focused')?.getAttribute('data-col-idx')`)) as string;
    assert(tblRow1 === "First Item" && tblRow2 === "Second Item" && Number(tblCol) >= 1, `Table collection page nav failed: ${JSON.stringify({ tblRow1, tblRow2, tblCol })}`);

    // 1b. List view on a Collection Page: j/k move rows from unfocused state AND show visible background highlight
    await press("Escape");
    await switchView("List", ".list-view .list-row");
    await press("j");
    const list1 = (await cdp.eval(`(() => {
      const row = document.querySelector('.list-view .list-row.row-focused');
      return {
        text: row?.querySelector('.editable-title-text')?.textContent?.trim() ?? '',
        bg: row ? getComputedStyle(row).backgroundColor : '',
      };
    })()`)) as { text: string; bg: string };
    await press("j");
    const list2 = (await cdp.eval(`document.querySelector('.list-view .list-row.row-focused .editable-title-text')?.textContent?.trim() ?? ''`)) as string;
    await press("k");
    const list3 = (await cdp.eval(`document.querySelector('.list-view .list-row.row-focused .editable-title-text')?.textContent?.trim() ?? ''`)) as string;
    assert(
      list1.text === "First Item" && list1.bg !== "" && list1.bg !== "rgba(0, 0, 0, 0)" && list2 === "Second Item" && list3 === "First Item",
      `List collection page nav/highlight failed: ${JSON.stringify({ list1, list2, list3 })}`,
    );

    // 2. Chronicle (horizontal) on a Collection Page: h / l step events, j advances, k exits up to page text
    await switchView("Chronicle", ".chr-root .chr-branch");
    const chr0 = (await cdp.eval(`document.querySelector('.chr-branch.active .chr-card-title')?.textContent?.trim()`)) as string;
    await press("h");
    const chr1 = (await cdp.eval(`document.querySelector('.chr-branch.active .chr-card-title')?.textContent?.trim()`)) as string;
    await press("j");
    const chr2 = (await cdp.eval(`document.querySelector('.chr-branch.active .chr-card-title')?.textContent?.trim()`)) as string;
    await press("l");
    const chr3 = (await cdp.eval(`document.querySelector('.chr-branch.active .chr-card-title')?.textContent?.trim()`)) as string;
    await press("h");
    const chr4 = (await cdp.eval(`document.querySelector('.chr-branch.active .chr-card-title')?.textContent?.trim()`)) as string;
    assert(
      chr0 === "Second Item" && chr1 === "First Item" && chr2 === "Second Item" && chr3 === "Third Item" && chr4 === "Second Item",
      `Chronicle collection page nav failed: ${JSON.stringify({ chr0, chr1, chr2, chr3, chr4 })}`,
    );

    // 3. Lightbox on a Collection Page: l / j / h work immediately from unfocused state
    await switchView("Lightbox", ".lightbox-view .lb-thumb");
    const lb0 = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
    await press("l");
    const lb1 = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
    await press("j");
    const lb2 = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
    await press("h");
    const lb3 = (await cdp.eval(`document.querySelector('.lb-counter')?.textContent?.trim()`)) as string;
    assert(lb0 === "1 / 3" && lb1 === "2 / 3" && lb2 === "3 / 3" && lb3 === "2 / 3", `Lightbox collection page nav failed: ${JSON.stringify({ lb0, lb1, lb2, lb3 })}`);

    // 4. Tree on a Collection Page: j / k / ArrowUp work immediately, and k past row 0 goes all the way up to the Title at the top of the page!
    await switchView("Tree", ".tree-view .tree-row");
    await press("j");
    const tree1 = (await cdp.eval(`document.querySelector('.tree-view .tree-row.row-focused')?.textContent?.trim()`)) as string;
    await press("j");
    const tree2 = (await cdp.eval(`document.querySelector('.tree-view .tree-row.row-focused')?.textContent?.trim()`)) as string;
    await press("ArrowUp");
    const tree3 = (await cdp.eval(`document.querySelector('.tree-view .tree-row.row-focused')?.textContent?.trim()`)) as string;
    assert(tree1.includes("First Item") && tree2.includes("Second Item") && tree3.includes("First Item"), `Tree collection page nav failed: ${JSON.stringify({ tree1, tree2, tree3 })}`);

    // 4b. Press ArrowUp past row 0 -> steps up into page text -> ArrowUp -> properties / Title at top of container page -> ArrowDown back into collection!
    await press("ArrowUp");
    await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
    const inTextEditor = (await cdp.eval(`Boolean(document.activeElement?.closest('.cm-editor, .page-notes-wrap'))`)) as boolean;
    for (let i = 0; i < 4; i++) {
      await press("ArrowUp");
      await cdp.eval(`new Promise(r => setTimeout(r, 80))`);
    }
    const atTopTitle = (await cdp.eval(`Boolean(document.activeElement?.closest('.page-title-input') || document.querySelector('[data-item-slot="0"].item-row-focused'))`)) as boolean;
    let backInTree = false;
    for (let i = 0; i < 6; i++) {
      await press("ArrowDown");
      await cdp.eval(`new Promise(r => setTimeout(r, 80))`);
      backInTree = (await cdp.eval(`Boolean(document.activeElement?.closest('.base-wrap') && document.querySelector('.tree-view .tree-row.row-focused')?.textContent?.includes('First Item'))`)) as boolean;
      if (backInTree) break;
    }
    assert(inTextEditor && atTopTitle && backInTree, `Going up from collection rows to top of container page and back down failed: ${JSON.stringify({ inTextEditor, atTopTitle, backInTree })}`);

    // 4c. Calendar on a Collection Page: j focuses a day -> Escape unfocuses -> k / ArrowUp goes up to the page text & title!
    await press("Escape");
    await press("Escape");
    await switchView("Calendar", ".calendar-view .calendar-cell");
    await press("j");
    const calFocused = (await cdp.eval(`Boolean(document.querySelector('.calendar-cell.cell-focused'))`)) as boolean;
    await press("Escape");
    const calUnfocused = (await cdp.eval(`!document.querySelector('.calendar-cell.cell-focused')`)) as boolean;
    await press("ArrowUp");
    await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
    const calToText = (await cdp.eval(`Boolean(document.activeElement?.closest('.cm-editor, .page-notes-wrap'))`)) as boolean;
    assert(calFocused && calUnfocused && calToText, `Calendar Escape + ArrowUp to top failed: ${JSON.stringify({ calFocused, calUnfocused, calToText })}`);

    // 4d. Heatmap: Escape unfocuses selected day + ArrowUp exits to page text; also pressing ArrowUp <= 7 times from any day exits past Sunday top row!
    await press("Escape");
    await press("Escape");
    await switchView("Heatmap", ".heatmap-view .hm-cell");
    await press("j");
    await press("Escape");
    const hmCleared = (await cdp.eval(`!document.querySelector('.heatmap-view .hm-cell.selected')`)) as boolean;
    await press("ArrowUp");
    await cdp.eval(`new Promise(r => setTimeout(r, 120))`);
    const hmEscToText = (await cdp.eval(`Boolean(document.activeElement?.closest('.cm-editor, .page-notes-wrap'))`)) as boolean;
    await press("Escape");
    await press("Escape");
    await cdp.eval(`(() => {
      const cells = [...document.querySelectorAll('.heatmap-view .hm-cell:not(.out)')];
      const mid = cells[Math.min(180, cells.length - 1)];
      mid?.focus?.();
      mid?.click?.();
    })()`);
    await new Promise((r) => setTimeout(r, 80));
    let hmDirectToText = false;
    for (let i = 0; i < 8; i++) {
      await press("ArrowUp");
      hmDirectToText = (await cdp.eval(`Boolean(document.activeElement?.closest('.cm-editor, .page-notes-wrap'))`)) as boolean;
      if (hmDirectToText) break;
    }
    assert(hmCleared && hmEscToText && hmDirectToText, `Heatmap exit-up failed: ${JSON.stringify({ hmCleared, hmEscToText, hmDirectToText })}`);

    // 4e. Timeline (numeric/arbitrary dates), Chart (bar), Matrix, and Tracker all exit cleanly up to page text!
    for (const [label, sel, steps] of [
      ["Timeline", ".timeline-view", 2],
      ["Chart", ".chart-view", 1],
      ["Matrix", ".matrix-view .matrix-table", 2],
      ["Tracker", ".tracker-view", 2],
    ] as const) {
      await press("Escape");
      await press("Escape");
      await switchView(label, sel);
      await press("j");
      let exited = false;
      for (let i = 0; i < steps; i++) {
        await press("ArrowUp");
        exited = (await cdp.eval(`Boolean(document.activeElement?.closest('.cm-editor, .page-notes-wrap'))`)) as boolean;
        if (exited) break;
      }
      assert(exited, `${label} view ArrowUp exit to top failed`);
    }

    // Escape from top returns keys cleanly to collection so Backspace works on a focused row
    await press("Escape");
    await press("Escape");
    await switchView("Tree", ".tree-view .tree-row");
    await press("j");

    // 5. Backspace while a row is focused on a Collection Page bumps straight back to the parent page
    await press("Backspace");
    await cdp.eval(`(async () => {
      for (let i = 0; i < 30 && location.hash !== '#node/${parentPage.id}'; i++) {
        await new Promise(r => setTimeout(r, 80));
      }
    })()`);
    const backHash = (await cdp.eval(`location.hash`)) as string;
    assert(backHash === `#node/${parentPage.id}`, `expected Backspace to bump back to parent page #node/${parentPage.id}, got ${backHash}`);

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("176. Inline View Options, Presets, Conditional Highlights, Currency/Rating/Progress & Dashboard KPI/Query widgets", async () => {
    const colPage = (await post(`${wsPath}/nodes`, { title: "Projects v20", view_mode: "collection" })) as { id: number };
    const existingBlocks = ((await api("GET", `${wsPath}/containers/${colPage.id}/blocks`)) as any).blocks as any[];
    const colBlk = existingBlocks.find((b) => b.kind === "collection");
    assert(Boolean(colBlk), "collection page should have its collection block");

    const fields = [
      { name: "status", type: "select", choices: ["Todo", "Blocked", "Done"] },
      { name: "budget", type: "currency", currencySymbol: "$" },
      { name: "rating", type: "rating" },
      { name: "progress", type: "progress" },
    ];
    const views = [
      { id: "v_tbl", name: "Main Table", type: "table", filters: [], sortField: "title", sortDir: "asc" },
    ];
    await post(`${wsPath}/containers/${colPage.id}/blocks`, {
      id: colBlk.id,
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "Projects v20",
        scope: "local",
        collection_tag: "proj_v20",
        view: "table",
        views_json: JSON.stringify(views),
        active_view: "v_tbl",
        fields_json: JSON.stringify(fields),
      }),
    });

    const p1 = (await post(`${wsPath}/nodes`, {
      title: "Alpha Launch",
      parent_id: colPage.id,
      body_md: "Critical path #urgent",
      props: { _collection: "proj_v20", status: "Blocked", budget: 1250.5, rating: 3, progress: 65 },
    })) as { id: number };
    await post(`${wsPath}/nodes`, {
      title: "Beta Polish",
      parent_id: colPage.id,
      props: { _collection: "proj_v20", status: "Done", budget: 249.5, rating: 5, progress: 100 },
    });

    await openPage(colPage.id);

    // 1. Verify Currency, Rating stars, and Progress bar render, and 1-click rating star updates prop
    const propsCheck = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && !document.querySelector('.currency-cell'); i++) await sleep(80);
      const currency = document.querySelector('.currency-cell')?.textContent?.trim() ?? '';
      const progress = document.querySelector('.progress-pct')?.textContent?.trim() ?? '';
      const row1 = document.querySelector('tr[data-item-id="${p1.id}"]');
      const stars = row1 ? Array.from(row1.querySelectorAll('.rating-star')) : [];
      if (stars[3]) stars[3].click();
      await sleep(300);
      const liveRow1 = document.querySelector('tr[data-item-id="${p1.id}"]');
      const litAfter = liveRow1 ? liveRow1.querySelectorAll('.rating-star.on').length : 0;
      return { currency, progress, starCount: stars.length, litAfter };
    })()`)) as { currency: string; progress: string; starCount: number; litAfter: number };
    assert(
      propsCheck.currency === "$1,250.50" && propsCheck.progress === "65%" && propsCheck.starCount === 5 && propsCheck.litAfter === 4,
      `Rich property render/edit failed: ${JSON.stringify(propsCheck)}`,
    );

    // 2. Open Views switcher -> click › chevron to configure view -> add conditional highlight rule (status = Blocked -> red) -> verify row gets .hl-item.hl-red
    const hlCheck = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const trigger = document.querySelector('.base-view-trigger');
      if (!trigger) return { step: 'no-trigger' };
      trigger.click();
      await sleep(180);
      const chevron = document.querySelector('.views-popover .popover-view-row.active .vs-configure-btn, .views-popover .vs-configure-btn');
      if (!chevron) return { step: 'no-chevron' };
      chevron.click();
      await sleep(200);
      const addRule = Array.from(document.querySelectorAll('.views-popover button')).find(b => b.textContent?.trim() === '+ Rule');
      if (!addRule) return { step: 'no-add-rule' };
      addRule.click();
      await sleep(120);
      const valInput = document.querySelector('.views-popover .vs-hl-val');
      if (!valInput) return { step: 'no-val-input' };
      valInput.value = 'Blocked';
      valInput.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(150);
      const closeBtn = document.querySelector('.views-popover .vs-head .icon-btn');
      closeBtn?.click();
      await sleep(250);
      const r1Cls = document.querySelector('tr[data-item-id="${p1.id}"]')?.className ?? '';
      return { step: 'done', r1Cls };
    })()`)) as { step: string; r1Cls?: string };
    assert(
      hlCheck.step === "done" && Boolean(hlCheck.r1Cls?.includes("hl-red")),
      `Conditional highlight flow failed: ${JSON.stringify(hlCheck)}`,
    );

    // 3. Create a view using the "Project Board" preset chip -> verify Board view renders
    const presetCheck = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      document.querySelector('.base-view-trigger')?.click();
      await sleep(180);
      document.querySelector('.add-view-btn')?.click();
      await sleep(180);
      const preset = Array.from(document.querySelectorAll('.vs-preset-chip')).find(b => b.textContent?.includes('Project Board'));
      if (!preset) return { step: 'no-preset' };
      preset.click();
      await sleep(120);
      const submitBtn = Array.from(document.querySelectorAll('.views-popover button[type="submit"]'))[0];
      submitBtn?.click();
      for (let i = 0; i < 30 && !document.querySelector('.board-view'); i++) await sleep(80);
      return { step: 'done', hasBoard: Boolean(document.querySelector('.board-view')), cols: document.querySelectorAll('.board-col').length };
    })()`)) as { step: string; hasBoard?: boolean; cols?: number };
    assert(
      presetCheck.step === "done" && presetCheck.hasBoard && (presetCheck.cols ?? 0) >= 2,
      `View preset creation failed: ${JSON.stringify(presetCheck)}`,
    );

    // 4. Dashboard Hub page with embedded KPI Metric block + Saved Search Query block
    const dash = (await post(`${wsPath}/nodes`, { title: "Exec Dashboard", view_mode: "text" })) as { id: number };
    const kpiBlk = (await post(`${wsPath}/containers/${dash.id}/blocks`, {
      kind: "metric",
      config_dcf: encodeFlatDcf({
        title: "Total Budget",
        collection_tag: "proj_v20",
        metric: "sum",
        field: "budget",
        prefix: "$",
        accent: "green",
      }),
    })) as { id: number };
    const qryBlk = (await post(`${wsPath}/containers/${dash.id}/blocks`, {
      kind: "query",
      config_dcf: encodeFlatDcf({
        title: "Urgent Items",
        query: "#urgent",
        limit: "8",
      }),
    })) as { id: number };
    await api("PATCH", `${wsPath}/nodes/${dash.id}`, {
      body_md: `:::trackr-row 6:${kpiBlk.id} 6:${qryBlk.id}:::\n`,
    });

    await openPage(dash.id);
    const dashCheck = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 40 && (!document.querySelector('.dash-kpi-value') || !document.querySelector('.dash-query-row')); i++) await sleep(80);
      return {
        kpiValue: document.querySelector('.dash-kpi-value')?.textContent?.trim() ?? '',
        kpiTitle: document.querySelector('.dash-kpi-title')?.textContent?.trim() ?? '',
        queryRows: Array.from(document.querySelectorAll('.dash-query-row .dash-query-title')).map(el => el.textContent?.trim() ?? ''),
      };
    })()`)) as { kpiValue: string; kpiTitle: string; queryRows: string[] };
    assert(
      dashCheck.kpiTitle === "Total Budget" && dashCheck.kpiValue === "$1,500" && dashCheck.queryRows.includes("Alpha Launch"),
      `Dashboard KPI/Query widgets failed: ${JSON.stringify(dashCheck)}`,
    );

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("177. Mobile modal closing (New modal + backdrop + Cancel) & 3-step Quick Report Wizard", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Mobile Report Hub", view_mode: "collection" })) as { id: number };
    const existingBlocks = ((await api("GET", `${wsPath}/containers/${hub.id}/blocks`)) as any).blocks as any[];
    const colBlk = existingBlocks.find((b) => b.kind === "collection");
    assert(Boolean(colBlk), "collection page should have its collection block");
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      id: colBlk.id,
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "Work Items",
        scope: "local",
        collection_tag: "mrep",
        view: "table",
      }),
    });
    await post(`${wsPath}/nodes`, {
      title: "Fix mobile sheet",
      parent_id: hub.id,
      body_md: "Verified close targets.",
      props: { _collection: "mrep", status: "Done", budget: 300 },
    });

    await openPage(hub.id);

    // Emulate a mobile phone viewport (390x844)
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    try {
      // 1. Open New modal ("add window popup") on mobile -> verify Cancel, ×, and backdrop all close it cleanly
      const qcRes = (await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const openQc = async () => {
          const btn = document.querySelector('.mobile-nav-capture');
          if (!btn) return false;
          btn.click();
          for (let i = 0; i < 30 && !document.querySelector('.new-item-modal'); i++) await sleep(60);
          return Boolean(document.querySelector('.new-item-modal'));
        };
        if (!(await openQc())) return { step: 'open-1' };
        const zModal = Number(getComputedStyle(document.querySelector('.new-item-backdrop')).zIndex || 0);
        const cancelBtn = Array.from(document.querySelectorAll('.new-item-modal button')).find(b => b.textContent?.trim() === 'Cancel');
        if (!cancelBtn) return { step: 'no-cancel' };
        cancelBtn.click();
        await sleep(150);
        const closedAfterCancel = !document.querySelector('.new-item-modal');

        if (!(await openQc())) return { step: 'open-2' };
        const xBtn = document.querySelector('.new-item-modal .modal-head .icon-btn');
        xBtn?.click();
        await sleep(150);
        const closedAfterX = !document.querySelector('.new-item-modal');

        if (!(await openQc())) return { step: 'open-3' };
        document.querySelector('.new-item-backdrop')?.click();
        await sleep(150);
        const closedAfterBackdrop = !document.querySelector('.new-item-modal');
        return { step: 'done', zModal, closedAfterCancel, closedAfterX, closedAfterBackdrop };
      })()`)) as { step: string; zModal?: number; closedAfterCancel?: boolean; closedAfterX?: boolean; closedAfterBackdrop?: boolean };
      assert(
        qcRes.step === "done" && (qcRes.zModal ?? 0) >= 150 && qcRes.closedAfterCancel && qcRes.closedAfterX && qcRes.closedAfterBackdrop,
        `Mobile New modal close checks failed: ${JSON.stringify(qcRes)}`,
      );

      // 1b. Open a card peek window on mobile -> swipe down on the peek tray -> verify it stays closed and doesn't reopen!
      const peekSwipeRes = (await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const row = document.querySelector('.base-wrap tbody tr td');
        if (!row) return { step: 'no-row' };
        row.click();
        for (let i = 0; i < 30 && !document.querySelector('.peek-panel'); i++) await sleep(60);
        const panel = document.querySelector('.peek-panel');
        if (!panel) return { step: 'no-peek' };
        const rect = panel.getBoundingClientRect();
        const mkTouch = (y) => new Touch({ identifier: 1, target: panel, clientX: rect.left + 80, clientY: y, pageX: rect.left + 80, pageY: y });
        const startY = rect.top + 16;
        panel.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [mkTouch(startY)], changedTouches: [mkTouch(startY)] }));
        await sleep(20);
        panel.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [mkTouch(startY + 45)], changedTouches: [mkTouch(startY + 45)] }));
        await sleep(20);
        panel.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [mkTouch(startY + 95)], changedTouches: [mkTouch(startY + 95)] }));
        await sleep(20);
        // Simulate thumb-lift jitter (0px delta on last touchmove)
        panel.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [mkTouch(startY + 95)], changedTouches: [mkTouch(startY + 95)] }));
        panel.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [mkTouch(startY + 95)] }));
        await sleep(320);
        const stillOpen = Boolean(document.querySelector('.peek-panel'));
        return { step: 'done', stillOpen };
      })()`)) as { step: string; stillOpen?: boolean };
      assert(
        peekSwipeRes.step === "done" && !peekSwipeRes.stillOpen,
        `Swiping down on mobile card peek should dismiss and stay closed: ${JSON.stringify(peekSwipeRes)}`,
      );

      // 2. Open Page Settings -> Reports -> + Quick report -> walk all 3 steps -> Save Report
      const qrRes = (await cdp.eval(`(async () => {
        const sleep = (ms) => new Promise(r => setTimeout(r, ms));
        const waitFor = async (sel) => { for (let i = 0; i < 40 && !document.querySelector(sel); i++) await sleep(70); return document.querySelector(sel); };
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', code: 'KeyP', ctrlKey: true, bubbles: true, cancelable: true }));
        const cmdInput = await waitFor('.cmd-input');
        if (!cmdInput) return { step: 'no-cmd' };
        cmdInput.value = 'Page settings';
        cmdInput.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(120);
        cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        await waitFor('.csettings-tab');
        Array.from(document.querySelectorAll('.csettings-tab')).find(t => t.textContent?.includes('Reports'))?.click();
        await waitFor('.reports-starters');
        Array.from(document.querySelectorAll('.reports-starters button')).find(b => b.textContent?.includes('Quick report'))?.click();
        const wiz = await waitFor('.qr-wizard-modal');
        if (!wiz) return { step: 'no-wizard' };
        const zWiz = Number(getComputedStyle(document.querySelector('.studio-modal-backdrop')).zIndex || 0);
        // Step 1 -> Step 2
        Array.from(wiz.querySelectorAll('button')).find(b => b.textContent?.includes('Next'))?.click();
        await sleep(120);
        const colChips = wiz.querySelectorAll('.qr-col-chip').length;
        // Reorder columns in Quick Report Wizard Step 2
        const qrBefore = Array.from(wiz.querySelectorAll('.qr-order-name')).map(el => el.textContent?.trim());
        const firstRightBtn = wiz.querySelector('.qr-col-order-pill .qr-order-step:last-child');
        firstRightBtn?.click();
        await sleep(80);
        const qrAfter = Array.from(wiz.querySelectorAll('.qr-order-name')).map(el => el.textContent?.trim());
        // Step 2 -> Step 3 (Preview)
        Array.from(wiz.querySelectorAll('button')).find(b => b.textContent?.includes('Next'))?.click();
        await sleep(180);
        const hasPreview = Boolean(wiz.querySelector('.qr-preview-iframe, .qr-preview-text'));
        // Save Report
        Array.from(wiz.querySelectorAll('button')).find(b => b.textContent?.includes('Save Report'))?.click();
        for (let i = 0; i < 30 && document.querySelector('.qr-wizard-modal'); i++) await sleep(80);
        const wizardClosed = !document.querySelector('.qr-wizard-modal');
        const savedRows = document.querySelectorAll('.reports-row').length;

        // Open saved report in Report Studio and reorder columns in the Data Table block
        const editBtn = Array.from(document.querySelectorAll('.reports-row button')).find(b => b.textContent?.includes('Edit'));
        editBtn?.click();
        const studio = await waitFor('.studio-modal');
        let dtBefore = [];
        let dtAfter = [];
        if (studio) {
          const dtCard = Array.from(studio.querySelectorAll('.studio-block-card')).find(c => (c.textContent || '').includes('Data Table'));
          if (dtCard && !dtCard.querySelector('.studio-col-row')) {
            dtCard.querySelector('.studio-block-head')?.click();
            await sleep(120);
          }
          dtBefore = Array.from(studio.querySelectorAll('.studio-col-row input[placeholder="Column Header"]')).map(el => el.value);
          const firstDown = studio.querySelectorAll('.studio-col-row .studio-col-move-btn')[1];
          firstDown?.click();
          await sleep(100);
          dtAfter = Array.from(studio.querySelectorAll('.studio-col-row input[placeholder="Column Header"]')).map(el => el.value);
          // Add a Formula column and verify the full-width textarea + field insert chips + live preview!
          const addFormulaBtn = Array.from(studio.querySelectorAll('button')).find(b => b.textContent?.includes('Formula Col'));
          addFormulaBtn?.click();
          await sleep(120);
          const exprTa = studio.querySelector('.studio-col-row textarea.expr-textarea');
          const exprW = exprTa ? exprTa.getBoundingClientRect().width : 0;
          const exprChipCount = studio.querySelectorAll('.studio-col-row .expr-chip').length;
          // Switch to Data tab and add a visual filter rule (+ Rule)
          const dataTabBtn = Array.from(studio.querySelectorAll('.studio-tabs button, .studio-sidebar button')).find(b => b.textContent?.trim().startsWith('Data'));
          dataTabBtn?.click();
          await sleep(120);
          const hasInlineAlias = Boolean(studio.querySelector('.studio-alias-inline'));
          const addRuleBtn = Array.from(studio.querySelectorAll('.studio-filter-add-row button')).find(b => b.textContent?.includes('Rule'));
          addRuleBtn?.click();
          await sleep(100);
          const filterCardsAfter = studio.querySelectorAll('.studio-filter-card').length;
          return { step: 'done', zWiz, colChips, qrBefore, qrAfter, hasPreview, wizardClosed, savedRows, dtBefore, dtAfter, exprW, exprChipCount, hasInlineAlias, filterCardsAfter };
        }
        return { step: 'done', zWiz, colChips, qrBefore, qrAfter, hasPreview, wizardClosed, savedRows, dtBefore, dtAfter, exprW: 0, exprChipCount: 0, hasInlineAlias: false, filterCardsAfter: 0 };
      })()`)) as {
        step: string;
        zWiz?: number;
        colChips?: number;
        qrBefore?: string[];
        qrAfter?: string[];
        hasPreview?: boolean;
        wizardClosed?: boolean;
        savedRows?: number;
        dtBefore?: string[];
        dtAfter?: string[];
        exprW?: number;
        exprChipCount?: number;
        hasInlineAlias?: boolean;
        filterCardsAfter?: number;
      };
      assert(
        qrRes.step === "done" &&
          (qrRes.zWiz ?? 0) >= 160 &&
          (qrRes.colChips ?? 0) >= 2 &&
          (qrRes.qrBefore?.length ?? 0) >= 2 &&
          qrRes.qrAfter?.[0] === qrRes.qrBefore?.[1] &&
          qrRes.qrAfter?.[1] === qrRes.qrBefore?.[0] &&
          qrRes.hasPreview &&
          qrRes.wizardClosed &&
          (qrRes.savedRows ?? 0) >= 1 &&
          (qrRes.dtBefore?.length ?? 0) >= 2 &&
          qrRes.dtAfter?.[0] === qrRes.dtBefore?.[1] &&
          qrRes.dtAfter?.[1] === qrRes.dtBefore?.[0] &&
          (qrRes.exprW ?? 0) >= 260 &&
          (qrRes.exprChipCount ?? 0) >= 4 &&
          qrRes.hasInlineAlias &&
          (qrRes.filterCardsAfter ?? 0) >= 1,
        `Quick Report Wizard & Data Table / Data Tab flow failed: ${JSON.stringify(qrRes)}`,
      );
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride");
    }

    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("178. Multi-collection rollup charts: virtual collection group-by, stacked/grouped bars, multi-series line & segment drilldown", async () => {
    const hub = (await post(`${wsPath}/nodes`, {
      title: "Multi-Collection Rollup Hub",
      view_mode: "text",
    })) as { id: number };
    const tasksBlk = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "Tasks", scope: "local", collection_tag: "mc178_tasks" }),
    })) as { id: number };
    const bugsBlk = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({ title: "Bugs", scope: "local", collection_tag: "mc178_bugs" }),
    })) as { id: number };

    for (const [title, tag, status] of [
      ["Ship API", "mc178_tasks", "Done"],
      ["Write Spec", "mc178_tasks", "Open"],
      ["Fix Crash", "mc178_bugs", "Open"],
      ["Fix Leak", "mc178_bugs", "Open"],
      ["Patch Auth", "mc178_bugs", "Done"],
    ]) {
      await post(`${wsPath}/nodes`, {
        title,
        parent_id: hub.id,
        props: { _collection: tag, status },
      });
    }

    const rollupViews = [
      {
        id: "v_chart",
        name: "By Collection",
        type: "chart",
        filters: [],
        sortField: "title",
        sortDir: "asc",
        chartKind: "bar",
        chartGroupBy: "collection",
        chartSplitBy: "status",
        chartStackMode: "stacked",
        chartMetric: "count",
      },
      {
        id: "v_line",
        name: "Trend",
        type: "chart",
        filters: [],
        sortField: "title",
        sortDir: "asc",
        chartKind: "line",
        chartGroupBy: "collection",
        chartSplitBy: "status",
        chartMetric: "count",
      },
    ];
    await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "All Work Rollup",
        scope: "none",
        source_collections: `${tasksBlk.id},${bugsBlk.id}`,
        view: "chart",
        active_view: "v_chart",
        views_json: JSON.stringify(rollupViews),
      }),
    });

    await openPage(hub.id);
    const res = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i < 60 && !document.querySelector('.chart-view .chart-vbar-seg'); i++) {
        await sleep(80);
      }
      const chart = document.querySelector('.chart-view');
      if (!chart) return { step: 'no-chart' };
      const colLabels = [...chart.querySelectorAll('.chart-x-label')].map(el => el.textContent?.trim());
      const stackedSegs = chart.querySelectorAll('.chart-vbar-seg').length;
      const legendPills = [...chart.querySelectorAll('.chart-series-legend .chart-legend-pill')].map(el => el.textContent?.trim());

      // Click the inline Grouped toggle button
      const grpBtn = [...chart.querySelectorAll('.chart-mode-toggle button')].find(b => b.textContent?.trim() === 'Grouped');
      grpBtn?.click();
      await sleep(160);
      const groupedSubs = chart.querySelectorAll('.chart-vbar-sub').length;

      // Click a specific segment to open filtered drill-down
      const targetSub = [...chart.querySelectorAll('.chart-vbar-sub')].find(el => (el.getAttribute('title') || '').includes('Bugs · Open'));
      targetSub?.click();
      await sleep(120);
      const drillItems = [...chart.querySelectorAll('.chart-drilldown .backlink-chip')].map(el => el.textContent?.trim()).sort();

      // Switch rollup view to multi-series Line
      const baseWrap = chart.closest('.base-wrap');
      baseWrap?.querySelector('.base-view-trigger')?.click();
      await sleep(120);
      const lineBtn = [...document.querySelectorAll('.views-popover .view-row-main, .base-popover .view-row-main')].find(b => (b.textContent || '').includes('Trend'));
      lineBtn?.click();
      for (let i = 0; i < 40 && !document.querySelector('.chart-line-stroke-multi'); i++) {
        await sleep(80);
      }
      const multiLines = document.querySelectorAll('.chart-line-stroke-multi').length;
      return { step: 'done', colLabels, stackedSegs, legendPills, groupedSubs, drillItems, multiLines };
    })()`)) as {
      step: string;
      colLabels?: string[];
      stackedSegs?: number;
      legendPills?: string[];
      groupedSubs?: number;
      drillItems?: string[];
      multiLines?: number;
    };

    assert(
      res.step === "done" &&
        res.colLabels?.includes("Tasks") &&
        res.colLabels?.includes("Bugs") &&
        (res.stackedSegs ?? 0) === 4 &&
        (res.legendPills?.length ?? 0) === 2 &&
        (res.groupedSubs ?? 0) === 4 &&
        JSON.stringify(res.drillItems) === JSON.stringify(["Fix Crash", "Fix Leak"]) &&
        (res.multiLines ?? 0) === 2,
      `Multi-collection rollup chart E2E failed: ${JSON.stringify(res)}`,
    );

    // Verify mobile viewport (390x844) layout: no horizontal page overflow & touch-friendly legend pills
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    try {
      const mobRes = (await cdp.eval(`(async () => {
        await new Promise(r => setTimeout(r, 120));
        const pill = document.querySelector('.chart-series-legend .chart-legend-pill');
        const pillH = pill ? pill.getBoundingClientRect().height : 0;
        const pageOverflow = document.documentElement.scrollWidth - window.innerWidth;
        return { pillH, pageOverflow };
      })()`)) as { pillH: number; pageOverflow: number };
      assert(
        mobRes.pillH >= 28 && mobRes.pageOverflow <= 2,
        `Mobile multi-series chart layout check failed: ${JSON.stringify(mobRes)}`,
      );
    } finally {
      await cdp.send("Emulation.clearDeviceMetricsOverride");
    }
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });

  await test("179. Uniform desktop dropdowns: styled triggers, custom popover menu, keyboard nav & nested popovers", async () => {
    const hub = (await post(`${wsPath}/nodes`, { title: "Dropdown Polish Hub", view_mode: "text" })) as { id: number };
    const tag = "e179_dropdowns";
    const block = (await post(`${wsPath}/containers/${hub.id}/blocks`, {
      kind: "collection",
      config_dcf: encodeFlatDcf({
        title: "Reading Queue",
        scope: "local",
        collection_tag: tag,
        view: "table",
      }),
    })) as { id: number };

    const parentItem = (await post(`${wsPath}/nodes`, {
      title: "Book One",
      parent_id: hub.id,
      props: { _collection: tag },
    })) as { id: number };
    await post(`${wsPath}/nodes`, {
      title: "Chapter Note",
      parent_id: parentItem.id,
      props: { _collection: tag },
    });

    await api("PATCH", `${wsPath}/nodes/${hub.id}`, {
      body_md: `:::trackr-embed ${block.id}:::\n`,
    });
    await openPage(hub.id);

    await cdp.eval(`(async () => {
      for (let i = 0; i < 60; i++) {
        if (document.querySelector('.table-subitem-trigger')) break;
        await new Promise(r => setTimeout(r, 100));
      }
    })()`);

    const res = (await cdp.eval(`(async () => {
      const sleep = (ms) => new Promise(r => setTimeout(r, ms));
      const viewTrigger = document.querySelector('.base-view-trigger');
      const subTrigger = document.querySelector('.table-subitem-trigger');
      if (!viewTrigger || !subTrigger) return { step: 'missing-triggers' };

      const viewH = Math.round(viewTrigger.getBoundingClientRect().height);
      const subH = Math.round(subTrigger.getBoundingClientRect().height);

      // 1. Click Sub-items trigger opens .base-popover.subitem-popover matching Views dropdown
      subTrigger.click();
      await sleep(60);
      const pop = document.querySelector('.base-popover.subitem-popover');
      const expandedAttr = subTrigger.getAttribute('aria-expanded');
      const items = pop ? [...pop.querySelectorAll('.popover-item')].map(b => b.textContent?.trim()) : [];
      const activeCheck = Boolean(pop?.querySelector('.popover-item.active .popover-check'));
      if (!pop || expandedAttr !== 'true' || !activeCheck) {
        return { step: 'open-failed', expandedAttr, items, activeCheck };
      }

      // 2. Click "Nested pages" option -> updates value, closes popover, keeps parent view intact
      const nestedBtn = [...pop.querySelectorAll('.popover-item')].find(b => b.textContent?.includes('Nested pages'));
      nestedBtn?.click();
      await sleep(80);
      const valAfterClick = subTrigger.getAttribute('data-value');
      const closedAfterClick = !document.querySelector('.subitem-popover');
      const expandedAfter = subTrigger.getAttribute('aria-expanded');

      // 3. Keyboard open (ArrowDown) + ArrowUp + Enter switches back to Flat
      subTrigger.focus();
      subTrigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      await sleep(50);
      const openedByKey = Boolean(document.querySelector('.subitem-popover'));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      await sleep(30);
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      await sleep(80);
      const valAfterKey = subTrigger.getAttribute('data-value');
      const closedAfterKey = !document.querySelector('.subitem-popover');

      // 4. Nested <select> inside FilterPopover: styled native select + portaled popover must NOT close FilterPopover
      const filterBtn = [...document.querySelectorAll('.base-header-right .ghost-tool')].find(b => b.textContent?.includes('Filter'));
      filterBtn?.click();
      await sleep(120);
      const filterPop = document.querySelector('.filter-popover');
      const filterSel = filterPop?.querySelector('select');
      let appearance = '';
      let hasChevronBg = false;
      let nestedKeptParentOpen = false;
      if (filterPop && filterSel) {
        const selStyle = getComputedStyle(filterSel);
        appearance = selStyle.appearance || selStyle.webkitAppearance;
        hasChevronBg = selStyle.backgroundImage.includes('data:image/svg+xml');
        filterSel.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true, cancelable: true }));
        await sleep(60);
        const selPop = document.querySelector('.trackr-select-popover');
        const firstOpt = selPop?.querySelector('.popover-item');
        firstOpt?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
        firstOpt?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        firstOpt?.click();
        await sleep(80);
        nestedKeptParentOpen = Boolean(document.querySelector('.filter-popover')) && !document.querySelector('.trackr-select-popover');
      }

      return {
        step: 'done',
        appearance,
        hasChevronBg,
        viewH,
        subH,
        items,
        valAfterClick,
        closedAfterClick,
        expandedAfter,
        openedByKey,
        valAfterKey,
        closedAfterKey,
        nestedKeptParentOpen,
      };
    })()`)) as {
      step: string;
      appearance?: string;
      hasChevronBg?: boolean;
      viewH?: number;
      subH?: number;
      items?: string[];
      valAfterClick?: string | null;
      closedAfterClick?: boolean;
      expandedAfter?: string | null;
      openedByKey?: boolean;
      valAfterKey?: string | null;
      closedAfterKey?: boolean;
      nestedKeptParentOpen?: boolean;
    };

    assert(
      res.step === "done" &&
        res.appearance === "none" &&
        res.hasChevronBg === true &&
        Math.abs((res.viewH ?? 0) - (res.subH ?? 99)) <= 1 &&
        res.valAfterClick === "_parent" &&
        res.closedAfterClick === true &&
        res.expandedAfter === "false" &&
        res.openedByKey === true &&
        res.valAfterKey === "" &&
        res.closedAfterKey === true &&
        res.nestedKeptParentOpen === true,
      `Uniform desktop dropdowns E2E failed: ${JSON.stringify(res)}`,
    );
    assert(cdp.errors.length === 0, `Browser errors during E2E: ${cdp.errors.join("; ")}`);
  });
}
