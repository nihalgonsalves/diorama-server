import type { SharedRole } from "@diorama-server/core/auth/roles";

export const roleText: Record<SharedRole, { label: string; hint: string; everyoneHint: string }> = {
  viewer: {
    label: "Viewer",
    hint: "Open the page and read its comments",
    everyoneHint: "Can open the page and read its comments.",
  },
  commenter: {
    label: "Commenter",
    hint: "View, and add comments",
    everyoneHint: "Can open the page and comment.",
  },
  editor: {
    label: "Editor",
    hint: "Change the page and reach all of its data",
    everyoneHint: "Can change the page and reach all of its data.",
  },
};
