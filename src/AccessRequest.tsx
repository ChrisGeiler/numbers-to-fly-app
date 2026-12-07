import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { supabase } from "./supabase";

export function AccessRequest({ initialEmail }: { initialEmail: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef(false);
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;

    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const email = String(form.get("email") ?? "").trim();
    if (!name || !email) {
      setStatus("error");
      return;
    }

    pending.current = true;
    setStatus("sending");
    try {
      const { data, error } = await supabase.functions.invoke("request-access", {
        body: { name, email, website: form.get("website") },
      });
      setStatus(!error && data?.sent === true ? "sent" : "error");
    } catch {
      setStatus("error");
    } finally {
      pending.current = false;
    }
  }

  return (
    <>
      <button
        type="button"
        className="access-secondary-button"
        aria-haspopup="dialog"
        onClick={() => dialog.current?.showModal()}
      >
        Request access
      </button>
      <dialog
        ref={dialog}
        className="access-request-dialog"
        aria-labelledby="access-request-title"
        onCancel={(event) => {
          if (pending.current) event.preventDefault();
        }}
      >
        <h2 id="access-request-title">Request access</h2>
        {status === "sent" ? (
          <p role="status">Request sent. Cruza will contact you at the email address you provided.</p>
        ) : (
          <form onSubmit={submit} aria-busy={status === "sending"}>
            <p>Your name and email address will be emailed to Cruza, who will contact you at the address you provide.</p>
            <label htmlFor="access-request-name">Full name</label>
            <input id="access-request-name" name="name" autoComplete="name" maxLength={120} required readOnly={status === "sending"} />
            <label htmlFor="access-request-email">Email address</label>
            <input key={initialEmail} id="access-request-email" name="email" type="email" autoComplete="email" defaultValue={initialEmail} maxLength={254} required readOnly={status === "sending"} />
            <div hidden>
              <label htmlFor="access-request-website">Website</label>
              <input id="access-request-website" name="website" autoComplete="off" tabIndex={-1} />
            </div>
            {status === "error" && (
              <p className="access-status" role="alert">
                Check your name and email and try again. You can also <a href="mailto:flywithcruza@gmail.com">email Cruza directly</a>.
              </p>
            )}
            <button type="submit" className="access-primary-button" disabled={status === "sending"}>
              {status === "sending" ? "Sending…" : "Send request"}
            </button>
          </form>
        )}
        <button type="button" className="access-secondary-button" disabled={status === "sending"} onClick={() => dialog.current?.close()}>
          {status === "sent" ? "Done" : "Cancel"}
        </button>
      </dialog>
    </>
  );
}
