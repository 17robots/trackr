import { join } from "node:path";
import { SHARD_COUNT, runShards, startE2eEnvironment } from "./e2eHarness";
import { runAutomationsAndFeaturesSuite } from "./e2e/automationsAndFeaturesSuite";
import { runCollectionViewsSuite } from "./e2e/collectionViewsSuite";
import { runCoreWorkspaceSuite } from "./e2e/coreWorkspaceSuite";
import { runEditorNavigationSuite } from "./e2e/editorNavigationSuite";
import { createE2eHelpers } from "./e2e/helpers";
import { runPagesBlocksTemplatesSuite } from "./e2e/pagesBlocksTemplatesSuite";
import { runSyncAuthRowsSuite } from "./e2e/syncAuthRowsSuite";
import { runTrashAndUndoSuite } from "./e2e/trashAndUndoSuite";

const SUITE_SOURCES = [
  join(import.meta.dir, "e2e", "coreWorkspaceSuite.ts"),
  join(import.meta.dir, "e2e", "editorNavigationSuite.ts"),
  join(import.meta.dir, "e2e", "pagesBlocksTemplatesSuite.ts"),
  join(import.meta.dir, "e2e", "syncAuthRowsSuite.ts"),
  join(import.meta.dir, "e2e", "trashAndUndoSuite.ts"),
  join(import.meta.dir, "e2e", "automationsAndFeaturesSuite.ts"),
  join(import.meta.dir, "e2e", "collectionViewsSuite.ts"),
];

async function run() {
  const env = await startE2eEnvironment(SUITE_SOURCES);
  const ctx = createE2eHelpers(env);

  try {
    await runCoreWorkspaceSuite(ctx);
    await runEditorNavigationSuite(ctx);
    await runPagesBlocksTemplatesSuite(ctx);
    await runSyncAuthRowsSuite(ctx);
    await runTrashAndUndoSuite(ctx);
    await runAutomationsAndFeaturesSuite(ctx);

    await runCollectionViewsSuite({
      cdp: ctx.cdp,
      baseUrl: ctx.baseUrl,
      wsPath: ctx.wsPath,
      fixture: ctx.fixture,
      api: ctx.api,
      post: ctx.post,
      listNodes: ctx.listNodes,
      patchBlockConfig: ctx.patchBlockConfig,
      resetBrowserState: ctx.resetBrowserState,
      openPage: ctx.openPage,
      tableBlock: ctx.tableBlock,
      test: ctx.test,
    });

    ctx.cdp.close();
    console.log(`\nAll ${ctx.getPassed()} E2E tests passed with 0 browser errors.`);
  } finally {
    ctx.cleanup();
  }
}

const asShards = process.env.E2E_SHARD === undefined && !process.env.E2E_ONLY && SHARD_COUNT > 1;
if (asShards) {
  runShards(import.meta.path).then((code) => process.exit(code));
} else {
  run().catch((err) => {
    console.error("E2E FAILED:", err);
    process.exit(1);
  });
}
