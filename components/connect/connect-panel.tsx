"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createAlertDialogController,
} from "@ui-sdk/react/alert-dialog";
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from "react";
import type { AccessTokenJson } from "@/lib/access-tokens";

// The working part of Connect Ask to Claude (app/connect/page.tsx). Signed in, it makes, lists and revokes personal
// access tokens (/api/tokens) and says how to give one to an assistant. A new token is shown once: it lives only in
// this component's state, so leaving or reloading the page loses it, and the list shows only its first characters.

type Who = { status: "checking" } | { status: "unknown" } | { status: "known"; signedIn: boolean };
type Tokens = { status: "loading" } | { status: "failed" } | { status: "ready"; tokens: AccessTokenJson[] };

const button =
  "inline-flex min-h-11 items-center justify-center rounded-2xl px-4 text-[15px] font-semibold outline-offset-2 transition-transform duration-160 ease-out focus-visible:outline-2 focus-visible:outline-accent active:scale-[0.97] disabled:opacity-70 motion-reduce:transition-none motion-reduce:active:scale-100";
const strongButton = `${button} bg-strong text-on-strong`;
const quietButton = `${button} border border-line bg-surface text-ink`;
const problem = "text-[14px] font-semibold text-error";
const heading = "text-[19px] font-semibold";
const code = "overflow-x-auto rounded-2xl bg-soft px-4 py-3 font-mono text-[14px] leading-relaxed whitespace-pre text-ink";
const dialogButton = "min-h-12 rounded-2xl px-5 text-[15px] font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent";

const PLACEHOLDER = "<token>";

const dateOnly = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(iso));
const dateAndTime = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

// Copies `text`, then says Copied for a moment. Where the browser won't, it says to copy by hand.
function CopyButton({ text, label, buttonRef }: { text: string; label: string; buttonRef?: Ref<HTMLButtonElement> }) {
  const [said, setSaid] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (said === "idle") return;
    const timer = setTimeout(() => setSaid("idle"), 2000);
    return () => clearTimeout(timer);
  }, [said]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("copied");
    } catch {
      setSaid("failed");
    }
  };
  return (
    <span className="inline-flex items-center gap-3">
      <button ref={buttonRef} type="button" onClick={copy} aria-label={said === "copied" ? `${label}: copied` : label} className={quietButton}>
        {said === "copied" ? "Copied" : "Copy"}
      </button>
      {said === "failed" && (
        <span role="status" className={problem}>
          Couldn&apos;t copy. Select it and copy it yourself.
        </span>
      )}
    </span>
  );
}

function CodeBlock({ title, note, text, copyLabel }: { title: string; note: ReactNode; text: string; copyLabel: string }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[16px] font-semibold">{title}</h3>
        <CopyButton text={text} label={copyLabel} />
      </div>
      <p className="text-[15px] leading-relaxed text-muted">{note}</p>
      <pre className={code}>
        <code>{text}</code>
      </pre>
    </section>
  );
}

// How to give a token to each assistant. With a token just made, the commands carry it; otherwise <token>.
function HowToConnect({ token }: { token: string | null }) {
  const url = `${window.location.origin}/api/mcp`;
  const bearer = `Bearer ${token ?? PLACEHOLDER}`;
  const claudeCode = `claude mcp add --transport http ask ${url} --header "Authorization: ${bearer}"`;
  const cursor = JSON.stringify({ mcpServers: { ask: { url, headers: { Authorization: bearer } } } }, null, 2);
  const vsCode = JSON.stringify(
    {
      inputs: [{ type: "promptString", id: "ask-token", description: "Ask token", password: true }],
      servers: { ask: { type: "http", url, headers: { Authorization: "Bearer ${input:ask-token}" } } },
    },
    null,
    2
  );
  return (
    <section aria-labelledby="how-to-connect" className="flex flex-col gap-6">
      <h2 id="how-to-connect" className={heading}>
        How to connect
      </h2>
      <CodeBlock
        title="Claude Code"
        copyLabel="Copy the Claude Code command"
        note={token ? "Run this in a terminal. It has your new token in it." : "Run this in a terminal, with your token in place of <token>."}
        text={claudeCode}
      />
      <CodeBlock
        title="Cursor"
        copyLabel="Copy the Cursor settings"
        note={
          <>
            Add this to <code className="font-mono text-ink">.cursor/mcp.json</code> in a project, or{" "}
            <code className="font-mono text-ink">~/.cursor/mcp.json</code> for every project.
            {token ? " It has your new token in it." : " Put your token in place of <token>."}
          </>
        }
        text={cursor}
      />
      <CodeBlock
        title="VS Code"
        copyLabel="Copy the VS Code settings"
        note={
          <>
            Add this to <code className="font-mono text-ink">.vscode/mcp.json</code>. VS Code asks for your token the first time
            and keeps it for you.
          </>
        }
        text={vsCode}
      />
      <p className="text-[15px] leading-relaxed text-muted">
        The Claude app (claude.ai and Claude for desktop) needs Ask to support signing in with OAuth before it can connect.
        That&apos;s coming later.
      </p>
    </section>
  );
}

export function ConnectPanel() {
  const [who, setWho] = useState<Who>({ status: "checking" });
  const [tokens, setTokens] = useState<Tokens>({ status: "loading" });
  const [created, setCreated] = useState<{ id: string; name: string; token: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [createProblem, setCreateProblem] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<AccessTokenJson | null>(null);
  const [confirmRevoke] = useState(createAlertDialogController);
  const nameField = useRef<HTMLInputElement>(null);
  const copyToken = useRef<HTMLButtonElement>(null);
  const revokeButtons = useRef(new Map<string, HTMLButtonElement>());
  // The token the dialog just revoked: its row is on its way out when the dialog closes, so focus can't go back to it.
  const revoked = useRef<string | null>(null);

  const check = useCallback(async (): Promise<Who> => {
    try {
      const response = await fetch("/api/auth/me");
      if (!response.ok) return { status: "unknown" };
      const { user } = (await response.json()) as { user: unknown };
      return { status: "known", signedIn: user !== null };
    } catch {
      return { status: "unknown" };
    }
  }, []);

  const load = useCallback(async (): Promise<Tokens> => {
    try {
      const response = await fetch("/api/tokens");
      if (!response.ok) return { status: "failed" };
      const { tokens } = (await response.json()) as { tokens: AccessTokenJson[] };
      return { status: "ready", tokens };
    } catch {
      return { status: "failed" };
    }
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      const answer = await check();
      if (!live) return;
      setWho(answer);
      if (answer.status === "known" && answer.signedIn) {
        const list = await load();
        if (live) setTokens(list);
      }
    })();
    return () => {
      live = false;
    };
  }, [check, load]);

  // Once a token is made, the Copy button beside it takes focus, ready to copy.
  useEffect(() => {
    if (created) copyToken.current?.focus();
  }, [created]);

  const retry = async () => {
    setWho({ status: "checking" });
    const answer = await check();
    setWho(answer);
    if (answer.status === "known" && answer.signedIn) {
      setTokens({ status: "loading" });
      setTokens(await load());
    }
  };

  const reload = async () => {
    setTokens({ status: "loading" });
    setTokens(await load());
  };

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creating) return;
    const form = event.currentTarget;
    const name = String(new FormData(form).get("name") ?? "").trim();
    setCreating(true);
    setCreateProblem(null);
    try {
      const response = await fetch("/api/tokens", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 201) {
        const { token, ...record } = body as AccessTokenJson & { token: string };
        setCreated({ id: record.id, name: record.name, token });
        setTokens((current) => (current.status === "ready" ? { status: "ready", tokens: [record, ...current.tokens] } : current));
        form.reset();
        return;
      }
      if (response.status === 401) {
        setWho({ status: "known", signedIn: false });
        return;
      }
      setCreateProblem(body.issues?.[0]?.message ?? body.error ?? "Couldn't make a token. Try again.");
    } catch {
      setCreateProblem("Ask couldn't reach the server. Check your connection and try again.");
    } finally {
      setCreating(false);
    }
  };

  // The dialog's Revoke. A failure keeps the dialog open with the reason.
  const revoke = async () => {
    if (!revoking) return;
    const done = await fetch(`/api/tokens/${revoking.id}`, { method: "DELETE" })
      .then((response) => response.ok || response.status === 404)
      .catch(() => false);
    if (!done) throw new Error("Couldn't revoke the token. Try again.");
    const id = revoking.id;
    revoked.current = id;
    setTokens((current) => (current.status === "ready" ? { status: "ready", tokens: current.tokens.filter((token) => token.id !== id) } : current));
    if (created?.id === id) setCreated(null);
  };

  if (who.status === "checking") return <div className="mt-8 min-h-11.5" />;

  if (who.status === "unknown") {
    return (
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <p role="status" className={problem}>
          Ask couldn&apos;t check whether you&apos;re signed in.
        </p>
        <button type="button" onClick={retry} className={quietButton}>
          Try again
        </button>
      </div>
    );
  }

  if (!who.signedIn) {
    return (
      <div className="mt-8 flex flex-col items-start gap-4">
        <p className="text-[16px] leading-relaxed">Sign in with Google to connect Ask to Claude. Tokens belong to an account, not a browser.</p>
        <a href="/api/auth/signin/google" className={strongButton}>
          Sign in with Google
        </a>
      </div>
    );
  }

  return (
    <div className="mt-8 flex flex-col gap-10">
      <section aria-labelledby="create-token" className="flex flex-col gap-4">
        <h2 id="create-token" className={heading}>
          Create a token
        </h2>
        <form onSubmit={create} className="flex flex-wrap items-end gap-3">
          <Field invalid={createProblem ? true : undefined} className="flex min-w-60 flex-1 flex-col gap-1">
            <FieldLabel className="text-[12px] font-semibold text-muted data-invalid:text-error">Token name</FieldLabel>
            <Input
              ref={nameField}
              name="name"
              required
              maxLength={60}
              autoComplete="off"
              placeholder="Claude Code"
              onValueChange={() => setCreateProblem(null)}
              className="h-11 w-full border-b-[1.5px] border-line bg-transparent text-[17px] font-medium text-ink outline-none placeholder:font-medium placeholder:text-muted focus:border-accent data-invalid:border-error"
            />
            <FieldError match="valueMissing" className={problem}>
              Name the token, like Claude Code
            </FieldError>
            {createProblem && (
              <FieldError match className={problem}>
                {createProblem}
              </FieldError>
            )}
          </Field>
          <button type="submit" disabled={creating} className={strongButton}>
            {creating ? "Creating…" : "Create token"}
          </button>
        </form>

        {created && (
          <section aria-labelledby="new-token" className="flex flex-col gap-3 rounded-3xl border border-line p-5">
            <h3 id="new-token" className="text-[16px] font-semibold">
              Your new token: {created.name}
            </h3>
            <p className="text-[15px] font-semibold">Copy this now. You won&apos;t see it again.</p>
            <pre className={code}>
              <code data-testid="new-token">{created.token}</code>
            </pre>
            <div className="flex flex-wrap items-center gap-3">
              <CopyButton text={created.token} label="Copy the token" buttonRef={copyToken} />
              <button
                type="button"
                onClick={() => {
                  setCreated(null);
                  nameField.current?.focus();
                }}
                className={quietButton}
              >
                Done
              </button>
            </div>
          </section>
        )}
      </section>

      <section aria-labelledby="your-tokens" className="flex flex-col gap-4">
        <h2 id="your-tokens" className={heading}>
          Your tokens
        </h2>
        {tokens.status === "loading" && <p className="text-[15px] text-muted">Loading your tokens…</p>}
        {tokens.status === "failed" && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="status" className={problem}>
              Ask couldn&apos;t load your tokens.
            </p>
            <button type="button" onClick={reload} className={quietButton}>
              Try again
            </button>
          </div>
        )}
        {tokens.status === "ready" && tokens.tokens.length === 0 && <p className="text-[15px] text-muted">No tokens yet.</p>}
        {tokens.status === "ready" && tokens.tokens.length > 0 && (
          <ul aria-label="Your tokens" className="flex flex-col divide-y divide-line rounded-3xl border border-line">
            {tokens.tokens.map((token) => (
              <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="flex min-w-0 flex-col gap-1">
                  <p className="truncate text-[16px] font-semibold">{token.name}</p>
                  <p className="text-[14px] text-muted">
                    <span className="font-mono">{token.prefix}…</span> · Created {dateOnly(token.created_at)} ·{" "}
                    {token.last_used_at ? `Last used ${dateAndTime(token.last_used_at)}` : "Never used"}
                  </p>
                </div>
                <button
                  ref={(element) => {
                    if (element) revokeButtons.current.set(token.id, element);
                    else revokeButtons.current.delete(token.id);
                  }}
                  type="button"
                  aria-label={`Revoke ${token.name}`}
                  onClick={() => {
                    setRevoking(token);
                    void confirmRevoke.open();
                  }}
                  className={`${quietButton} text-error`}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <HowToConnect token={created?.token ?? null} />

      {/* Cancel comes first, so the dialog opens on it. Focus goes back to the token's Revoke, or to the name field once
          the token is gone. */}
      <AlertDialog controller={confirmRevoke} pendingAnnouncement="Revoking the token">
        <AlertDialogBackdrop className="fixed inset-0 bg-black/40" />
        <AlertDialogContent
          finalFocus={() => {
            if (!revoking || revoked.current === revoking.id) return nameField.current;
            return revokeButtons.current.get(revoking.id) ?? nameField.current;
          }}
          className="fixed inset-0 m-auto h-fit w-[min(440px,calc(100vw-32px))] rounded-3xl border-0 bg-surface p-6 text-ink shadow-bar"
        >
          <AlertDialogTitle className="text-[19px] font-bold">Revoke {revoking ? `“${revoking.name}”` : "this token"}?</AlertDialogTitle>
          <AlertDialogDescription className="mt-2 text-[15px] font-medium text-muted">
            Any assistant using it stops working with Ask at once. This can&apos;t be undone.
          </AlertDialogDescription>
          <AlertDialogClose
            value="confirm"
            action={revoke}
            render={(props, state) => (
              <div className="mt-6 flex flex-col gap-4">
                {state.error instanceof Error && (
                  <p role="alert" className={problem}>
                    {state.error.message}
                  </p>
                )}
                <div className="flex flex-wrap justify-end gap-3">
                  <AlertDialogClose className={`${dialogButton} border border-line bg-surface text-ink`}>Cancel</AlertDialogClose>
                  <button {...props} className={`${dialogButton} bg-danger text-on-danger data-pending:opacity-70`}>
                    {state.pending ? "Revoking…" : "Revoke"}
                  </button>
                </div>
              </div>
            )}
          />
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
