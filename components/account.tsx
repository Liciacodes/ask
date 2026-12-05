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
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { useCallback, useEffect, useRef, useState } from "react";

type User = { name: string | null; email: string; picture: string | null };

// Who's here, as /api/auth/me says: still asking, known (signed in, or a guest), or unknown because Ask couldn't
// ask. Unknown is never shown as "Sign in": the person may well be signed in.
type Who = { status: "checking" } | { status: "unknown" } | { status: "known"; user: User | null };

// White, beside the dark "Ask anything" button.
const pill =
  "flex min-h-11.5 items-center gap-2 rounded-2xl bg-surface px-4 text-[15px] font-semibold text-ink shadow-button outline-offset-2 transition-transform duration-160 ease-out focus-visible:outline-2 focus-visible:outline-accent active:scale-[0.97] disabled:opacity-70 motion-reduce:transition-none motion-reduce:active:scale-100";
const problem = "text-[14px] font-semibold text-error";
const menuItem =
  "flex min-h-11 cursor-default items-center rounded-xl px-3 text-[15px] font-semibold outline-none data-highlighted:bg-selected data-disabled:opacity-70";
const dialogButton = "min-h-12 rounded-2xl px-5 text-[15px] font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent";

// This browser's push subscription, if it turned reminders on: it leaves with the account.
async function thisSubscription() {
  const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/").catch(() => undefined) : undefined;
  return (await registration?.pushManager.getSubscription().catch(() => null)) ?? null;
}

// Deletes the account. On success the page goes home as a guest, where the status line says so; until then the
// dialog stays open, saying Deleting…. A failure keeps the dialog open with the reason.
async function deleteAccount() {
  const subscription = await thisSubscription();
  const deleted = await fetch("/api/account", { method: "DELETE" })
    .then((response) => response.ok)
    .catch(() => false);
  if (!deleted) throw new Error("Couldn't delete your account. Try again.");
  await subscription?.unsubscribe().catch(() => undefined);
  // A fresh page, like Sign out's, so nothing of the account's week stays in memory; Back doesn't return to it.
  window.location.replace("/?account=deleted");
  return new Promise<never>(() => {});
}

// Signing in is optional: a guest sees "Sign in with Google", someone signed in sees who they are and "Sign out".
// The page is static, so it asks /api/auth/me who's here. After a failed sign-in Google's trip ends on
// /?signin=failed, which says so once and tidies the address.
export function Account() {
  const [who, setWho] = useState<Who>({ status: "checking" });
  const [signInFailed, setSignInFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const [confirmDelete] = useState(createAlertDialogController);
  const menuButton = useRef<HTMLButtonElement>(null);

  const check = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/me");
      if (!response.ok) return { status: "unknown" } as const;
      const { user } = (await response.json()) as { user: User | null };
      return { status: "known", user } as const;
    } catch {
      return { status: "unknown" } as const;
    }
  }, []);

  useEffect(() => {
    let live = true;
    check().then((answer) => {
      if (!live) return;
      setWho(answer);
      const url = new URL(window.location.href);
      if (url.searchParams.get("signin") === "failed") {
        setSignInFailed(true);
        url.searchParams.delete("signin");
        window.history.replaceState(window.history.state, "", url);
      }
    });
    return () => {
      live = false;
    };
  }, [check]);

  const retry = async () => {
    setWho({ status: "checking" });
    setWho(await check());
  };

  const signOut = async () => {
    setSigningOut(true);
    setSignOutFailed(false);
    // Reminders turned on in this browser stop too: its subscription leaves the account, so a shared computer
    // stops showing them.
    const subscription = await thisSubscription();
    const signedOut = await fetch("/api/auth/signout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(subscription ? { endpoint: subscription.endpoint } : {}),
    })
      .then((response) => response.ok)
      .catch(() => false);
    if (!signedOut) {
      // Still signed in: say so, and leave "Sign out" there to try again.
      setSigningOut(false);
      setSignOutFailed(true);
      return;
    }
    await subscription?.unsubscribe().catch(() => undefined);
    // A fresh page, so nothing of the account's week stays on screen.
    window.location.reload();
  };

  if (who.status === "checking") return <div className="min-h-11.5" />;

  if (who.status === "unknown") {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p role="status" className={problem}>
          Ask couldn&apos;t check whether you&apos;re signed in.
        </p>
        <button type="button" onClick={retry} className={pill}>
          Try again
        </button>
      </div>
    );
  }

  const { user } = who;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {signInFailed && (
        <p role="status" className={problem}>
          Couldn&apos;t sign in with Google. Try again.
        </p>
      )}
      {signOutFailed && (
        <p role="alert" className={problem}>
          Ask couldn&apos;t sign you out. Try again.
        </p>
      )}
      {user ? (
        <>
          {/* Who's signed in, as a menu: Connect Ask to Claude, Sign out, and Delete account. */}
          <Menu
            onAction={(value) => {
              if (value === "sign-out") void signOut();
              if (value === "delete-account") void confirmDelete.open();
            }}
          >
            <MenuTrigger ref={menuButton} disabled={signingOut} className={`${pill} pl-1.5 max-sm:pr-3`}>
              {user.picture ? (
                // Google's own picture of them; no referrer, as Google asks.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={user.picture} alt="" referrerPolicy="no-referrer" className="size-8.5 rounded-full" />
              ) : (
                <span aria-hidden="true" className="grid size-8.5 place-items-center rounded-full bg-avatar text-[14px] font-bold text-avatar-ink">
                  {(user.name ?? user.email).charAt(0).toUpperCase()}
                </span>
              )}
              <span className="sr-only">Account, </span>
              <span className="max-sm:sr-only">{user.name ?? user.email}</span>
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5 text-muted" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="m4 6 4 4 4-4" />
              </svg>
            </MenuTrigger>
            <MenuContent className="m-0 min-w-48 rounded-2xl border border-line bg-surface p-1.5 text-ink shadow-bar">
              {/* A link, so it opens in a new tab too: tokens for AI assistants (app/connect). */}
              <MenuItem render={<a href="/connect" />} className={menuItem}>
                Connect Ask to Claude
              </MenuItem>
              <MenuItem value="sign-out" className={menuItem}>
                Sign out
              </MenuItem>
              <MenuItem value="delete-account" className={`${menuItem} text-error`}>
                Delete account
              </MenuItem>
            </MenuContent>
          </Menu>
          {/* Cancel comes first, so the dialog opens on it, and focus goes back to the menu's button when it closes. */}
          <AlertDialog controller={confirmDelete} pendingAnnouncement="Deleting your account">
            <AlertDialogBackdrop className="fixed inset-0 bg-black/40" />
            <AlertDialogContent
              finalFocus={() => menuButton.current}
              className="fixed inset-0 m-auto h-fit w-[min(440px,calc(100vw-32px))] rounded-3xl border-0 bg-surface p-6 text-ink shadow-bar"
            >
              <AlertDialogTitle className="text-[19px] font-bold">Delete your account?</AlertDialogTitle>
              <AlertDialogDescription className="mt-2 text-[15px] font-medium text-muted">
                This permanently deletes your reminders, notes and notification settings. It can&apos;t be undone.
              </AlertDialogDescription>
              <AlertDialogClose
                value="confirm"
                action={deleteAccount}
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
                        {state.pending ? "Deleting…" : "Delete account"}
                      </button>
                    </div>
                  </div>
                )}
              />
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : (
        <a href="/api/auth/signin/google" className={pill}>
          Sign in with Google
        </a>
      )}
    </div>
  );
}
