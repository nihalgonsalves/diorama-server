"use client";

import { useMutation } from "@tanstack/react-query";
import { Monitor } from "lucide-react";
import { useState } from "react";

import { locale } from "../../shared/locale.ts";
import { pillStyle } from "../../shared/pill.ts";
import { CardRows, Section } from "../../shared/section.tsx";
import type { SignedInBrowser } from "../../shared/signed-in-browsers.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { dayOf } from "../day.ts";
import { notify } from "../toasts.tsx";
import { useRefresh } from "../use-refresh.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { useTimeZone } from "../use-time-zone.ts";

import { AccountRow, quietButton } from "./account-row.tsx";

const labelOf = ({ label }: SignedInBrowser) => label ?? "Unknown browser";

const signInTimeOf = ({ signedInAt }: SignedInBrowser, now: Temporal.Instant, timeZone: string) => {
  const instant = Temporal.Instant.from(signedInAt);
  const time = instant
    .toZonedDateTimeISO(timeZone)
    .toLocaleString(locale, { hour: "2-digit", minute: "2-digit" });
  return `${dayOf(instant, now, timeZone)}, ${time}`;
};

export const SignedInBrowsers = ({
  appName,
  browsers,
  now,
}: {
  appName: string;
  browsers: SignedInBrowser[];
  now: string;
}) => {
  const refresh = useRefresh();
  const timeZone = useTimeZone();
  const guard = useStolenClickGuard();
  const isHydrated = useIsHydrated();
  const [asksAboutOthers, setAsksAboutOthers] = useState(false);
  const signOut = useMutation({
    mutationFn: async ({ id }: SignedInBrowser) => orpc.signedInBrowsers.signOut.call({ id }),
    onSuccess: (_, browser) => {
      void refresh();
      notify(`Signed out ${labelOf(browser)}.`);
    },
    onError: () => {
      notify("Signing out failed. Try again.", { type: "error" });
    },
  });
  const signOutOthers = useMutation({
    mutationFn: async () => orpc.signedInBrowsers.signOutOthers.call(),
    onSuccess: () => {
      setAsksAboutOthers(false);
      void refresh();
      notify("Signed out all other browsers.");
    },
  });

  const shownAt = Temporal.Instant.from(now);
  const hasOthers = browsers.some(({ isCurrent }) => !isCurrent);
  return (
    <Section
      heading="Active sessions"
      description={`Browsers signed in to ${appName} as you.`}
      action={
        hasOthers && (
          <button
            type="button"
            className={quietButton}
            disabled={!isHydrated}
            onClick={() => {
              signOutOthers.reset();
              setAsksAboutOthers(true);
            }}
          >
            Sign out others
          </button>
        )
      }
      note={hasOthers ? "Signing out a browser doesn’t disconnect your apps." : undefined}
    >
      <CardRows>
        {browsers.map((browser) => (
          <AccountRow
            key={browser.id}
            icon={Monitor}
            name={labelOf(browser)}
            tags={browser.isCurrent && <span className={pillStyle}>This browser</span>}
            activity={`Signed in ${signInTimeOf(browser, shownAt, timeZone)}`}
            action={
              !browser.isCurrent && (
                <button
                  type="button"
                  className={quietButton}
                  aria-label={`Sign out ${labelOf(browser)}, signed in ${signInTimeOf(browser, shownAt, timeZone)}`}
                  disabled={guard === "waiting" || signOut.isPending}
                  onClick={() => {
                    signOut.mutate(browser);
                  }}
                >
                  Sign out
                </button>
              )
            }
          />
        ))}
      </CardRows>
      <ConfirmDialog
        open={asksAboutOthers}
        title="Sign out all other browsers?"
        error={signOutOthers.isError ? "Signing out failed. Try again." : undefined}
        isPending={signOutOthers.isPending}
        confirmDisabled={guard === "waiting"}
        confirmLabel="Sign out others"
        pendingLabel="Signing out…"
        onConfirm={() => {
          signOutOthers.mutate();
        }}
        onClose={() => {
          setAsksAboutOthers(false);
        }}
      >
        You stay signed in here. Your connected apps keep working. To end their access, disconnect
        them.
      </ConfirmDialog>
    </Section>
  );
};
