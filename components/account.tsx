"use client";

import { useCallback, useEffect, useState } from "react";

type User = { name: string | null; email: string; picture: string | null };

// Who's here, as /api/auth/me says: still asking, known (signed in, or a guest), or unknown because Ask couldn't
// ask. Unknown is never shown as "Sign in": the person may well be signed in.
type Who = { status: "checking" } | { status: "unknown" } | { status: "known"; user: User | null };

// White, beside the dark "Ask anything" button.
const pill =
  "flex min-h-11.5 items-center gap-2 rounded-2xl bg-surface px-4 text-[15px] font-semibold text-ink shadow-button outline-offset-2 transition-transform duration-160 ease-out focus-visible:outline-2 focus-visible:outline-accent active:scale-[0.97] disabled:opacity-70 motion-reduce:transition-none motion-reduce:active:scale-100";
const problem = "text-[14px] font-semibold text-error";

// Signing in is optional: a guest sees "Sign in with Google", someone signed in sees who they are and "Sign out".
// The page is static, so it asks /api/auth/me who's here. After a failed sign-in Google's trip ends on
// /?signin=failed, which says so once and tidies the address.
export function Account() {
  const [who, setWho] = useState<Who>({ status: "checking" });
  const [signInFailed, setSignInFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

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
    const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/").catch(() => undefined) : undefined;
    const subscription = (await registration?.pushManager.getSubscription().catch(() => null)) ?? null;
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
          <span className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            {user.picture ? (
              // Google's own picture of them; no referrer, as Google asks.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={user.picture} alt="" referrerPolicy="no-referrer" className="size-8.5 rounded-full" />
            ) : (
              <span aria-hidden="true" className="grid size-8.5 place-items-center rounded-full bg-avatar text-[14px] font-bold text-avatar-ink">
                {(user.name ?? user.email).charAt(0).toUpperCase()}
              </span>
            )}
            <span className="max-sm:sr-only">{user.name ?? user.email}</span>
          </span>
          <button type="button" onClick={signOut} disabled={signingOut} className={pill}>
            Sign out
          </button>
        </>
      ) : (
        <a href="/api/auth/signin/google" className={pill}>
          Sign in with Google
        </a>
      )}
    </div>
  );
}
