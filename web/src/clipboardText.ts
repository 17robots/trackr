// Write text to the system clipboard. Resolves false instead of throwing when
// the browser refuses (no permission, page not focused, insecure context).
export async function writeClipboardText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
