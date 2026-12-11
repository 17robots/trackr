// "+ Add server": the one form that adds a server to the saved list, used by
// the vault switcher and by Settings. Signing in happens in the switcher.

import { Show, createSignal } from "solid-js";
import { newServerOrigin } from "../servers";

export interface AddServerFormProps {
  /** Origins already listed (this page's own server included). */
  known: string[];
  onAdd: (label: string, origin: string) => void;
  onDone?: () => void;
}

export function AddServerForm(props: AddServerFormProps) {
  const [url, setUrl] = createSignal("");
  const [error, setError] = createSignal("");

  function submit(e: Event) {
    e.preventDefault();
    const checked = newServerOrigin(url(), props.known);
    if ("error" in checked) {
      setError(checked.error);
      return;
    }
    props.onAdd(checked.origin.replace(/^https?:\/\//, ""), checked.origin);
    setUrl("");
    setError("");
    props.onDone?.();
  }

  return (
    <>
      <form class="vault-inline-form vault-add-server-form" onSubmit={submit}>
        <input
          class="input compact vault-add-server-url"
          placeholder="https://trackr.example.com"
          value={url()}
          onInput={(e) => setUrl(e.currentTarget.value)}
          autofocus
        />
        <button type="submit" class="btn compact primary">
          Add
        </button>
      </form>
      <Show when={error()}>
        <div class="vault-server-note login-error">{error()}</div>
      </Show>
    </>
  );
}
