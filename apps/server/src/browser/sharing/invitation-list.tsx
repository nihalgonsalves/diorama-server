import type { TypeId } from "@diorama-server/core/type-ids";
import { Mail, X } from "lucide-react";
import { type RefObject, useId } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { locale } from "../../shared/locale.ts";
import type { PendingInvitation } from "../../shared/sharing.ts";
import { withVisibleCharacters } from "../visible-characters.ts";

import { hintStyle, touchTarget } from "./dialog-styles.ts";
import { Avatar } from "./person-label.tsx";
import { roleText } from "./role-text.ts";
import type { Invitations } from "./use-invitations.ts";

const styles = {
  section: css({ flexShrink: "0" }),
  list: css({
    margin: "0",
    padding: "0",
    listStyle: "none",
    maxHeight: "[12rem]",
    overflowY: "auto",
  }),
  invitation: hstack({ gap: "3", paddingBlock: "2" }),
  details: css({ flex: "1", minWidth: "0" }),
  email: css({ display: "block", fontWeight: "medium", truncate: true }),
  action: css({ flexShrink: "0" }),
};

const stateOf = ({ role, was_sent, expires_at }: PendingInvitation) => {
  const day = Temporal.Instant.from(expires_at).toLocaleString(locale, {
    month: "long",
    day: "numeric",
  });
  const sent = was_sent ? "" : "May not have been sent. ";
  return `${sent}${roleText[role].label}, expires ${day}`;
};

export const InvitationList = ({
  dioramaId,
  pending,
  invitations,
  disabled,
  fieldRef,
}: {
  dioramaId: TypeId<"dio">;
  pending: readonly PendingInvitation[];
  invitations: Invitations;
  disabled: boolean;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
}) => {
  const headingId = useId();
  return (
    <section className={styles.section}>
      <h3 id={headingId} className={hintStyle}>
        Pending invitations
      </h3>
      <ul aria-labelledby={headingId} className={styles.list}>
        {pending.map((invitation) => {
          const email = withVisibleCharacters(invitation.email);
          return (
            <li key={invitation.id} className={styles.invitation}>
              <Avatar>
                <Mail className={iconStyle} />
              </Avatar>
              <div className={styles.details}>
                <bdi className={styles.email} title={email}>
                  {email}
                </bdi>
                <span className={hintStyle}>{stateOf(invitation)}</span>
              </div>
              <button
                type="button"
                className={cx(button({ variant: "ghost" }), touchTarget(), styles.action)}
                aria-label={`Send again to ${email}`}
                aria-disabled={disabled}
                onClick={() => {
                  if (disabled) return;
                  invitations.send({
                    diorama_id: dioramaId,
                    emails: [invitation.email],
                    role: invitation.role,
                  });
                }}
              >
                Send again
              </button>
              <button
                type="button"
                className={cx(
                  button({ size: "icon", variant: "ghost" }),
                  touchTarget(),
                  styles.action,
                )}
                aria-label={`Remove invitation for ${email}`}
                aria-disabled={disabled}
                onClick={() => {
                  if (disabled) return;
                  fieldRef.current?.focus();
                  invitations.remove({ diorama_id: dioramaId, invitation_id: invitation.id });
                }}
              >
                <X className={iconStyle} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
};
