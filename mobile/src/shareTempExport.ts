import * as Sharing from "expo-sharing";
import { Share } from "react-native";
import { cleanupTempExportFile, writeTempExportFile } from "./cache";

export async function shareTempExportFile(opts: {
  prefix: string;
  filename: string;
  bytes: Uint8Array | string;
  mimeType: string;
  dialogTitle?: string;
  shareTitle?: string;
}): Promise<void> {
  let out: Awaited<ReturnType<typeof writeTempExportFile>> | null = null;
  try {
    out = await writeTempExportFile(opts.prefix, opts.filename, opts.bytes);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(out.uri, {
        mimeType: opts.mimeType,
        dialogTitle: opts.dialogTitle ?? opts.filename,
      });
    } else {
      await Share.share({
        url: out.uri,
        title: opts.shareTitle ?? opts.filename,
      });
    }
  } finally {
    cleanupTempExportFile(out);
  }
}
