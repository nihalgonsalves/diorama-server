import type { ViewErrorCode } from "@diorama-server/core/feedback/feedback-store";

export type FailedNotice = {
  type: "failed";
  code: ViewErrorCode;
  problem: string;
  limitOfApp?: boolean;
  connectorMayHelp?: boolean;
};

export type Notice = { type: "no-access" } | FailedNotice;

export const retryMayHelp: Record<ViewErrorCode, boolean> = {
  "server-tools-missing": false,
  "frame-origins-unsupported": false,
  "view-call-failed": true,
  "view-result-unusable": false,
  "frame-origin-refused": false,
  "page-no-answer": true,
  "page-not-shown": true,
  "cookies-refused": true,
  "page-load-failed": true,
};

export const noticeLines = (notice: Notice): readonly string[] => {
  if (notice.type === "no-access") {
    return [
      "This diorama can’t be shown",
      "It may have been deleted, or you may no longer have access.",
    ];
  }
  return [
    notice.limitOfApp === true
      ? "This app can’t show dioramas in the chat."
      : "This diorama couldn’t be loaded.",
  ];
};
