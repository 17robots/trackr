// Page attachments: uploading a file (up to 16 MB), listing a page's files,
// and removing one.

import type { Accessor } from "solid-js";
import type { Attachment, TrackrClient, Workspace } from "../api";
import { queueOfflineAttachment } from "./offlineAttachments";
import { isNetworkLikeError } from "./offlineEdits";

export interface AttachmentDeps {
  workspace: Accessor<Workspace | null>;
  showToast: (msg: string, canUndo?: boolean) => void;
  markLocalMutation: () => void;
  client: () => TrackrClient;
}

export function createAttachmentActions(deps: AttachmentDeps) {
  const {
    workspace, showToast, markLocalMutation, client,
  } = deps;

  async function handleUploadFile(file: File, nodeId?: number): Promise<Attachment | null> {
    const ws = workspace();
    if (!ws) return null;
    const maxBytes = 16 * 1024 * 1024;
    if (file.size > maxBytes) {
      showToast(`"${file.name}" exceeds the 16 MB upload limit`);
      return null;
    }
    try {
      markLocalMutation();
      const res = await client().uploadBlob(ws.id, file, file.name, nodeId ?? null);
      showToast(`Uploaded ${res.attachment.filename}`);
      return res.attachment;
    } catch (e) {
      if (isNetworkLikeError(e)) {
        const queued = await queueOfflineAttachment(client().baseUrl, ws.id, file, nodeId ?? null);
        if (queued) {
          showToast(`Queued "${file.name}" — will upload when back online`);
          return queued;
        }
      }
      const msg = e instanceof Error ? e.message : String(e);
      showToast(`Upload failed: ${msg}`);
      return null;
    }
  }

  async function handleListAttachments(nodeId?: number): Promise<Attachment[]> {
    const ws = workspace();
    if (!ws) return [];
    try {
      const res = await client().listAttachments(ws.id, nodeId ?? null);
      return res.attachments;
    } catch {
      return [];
    }
  }

  async function handleDeleteAttachment(attachmentId: number): Promise<boolean> {
    const ws = workspace();
    if (!ws) return false;
    try {
      markLocalMutation();
      await client().deleteAttachment(ws.id, attachmentId);
      showToast("Attachment removed");
      return true;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  return {
    handleUploadFile, handleListAttachments, handleDeleteAttachment,
  };
}
