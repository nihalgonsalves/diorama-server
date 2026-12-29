import { commentLimits } from "@diorama-server/protocol/comment-limits";
import type { PageCommentsNotification } from "@diorama-server/protocol/runtime";

export const pickingHints = () => {
  const modifier = /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? { key: "⌘", spoken: "Command" }
    : { key: "Ctrl", spoken: "Control" };
  return [
    { keys: ["↑", "↓"], does: "Move", spoken: "up and down arrows move through the page" },
    {
      keys: ["←", "→"],
      does: "Out / in",
      spoken: "left goes out to the enclosing element and right back in",
    },
    { keys: ["Enter"], does: "Choose", spoken: "Enter chooses" },
    {
      keys: [modifier.key, "Enter"],
      does: `Add to group, or ${modifier.key}-click`,
      spoken: `${modifier.spoken} with Enter, a click or a text selection adds to a group`,
    },
    { keys: ["Esc"], does: "Cancel", spoken: "Escape cancels" },
  ];
};

export const pickingInstructions = () =>
  `Choosing what to comment on: ${pickingHints()
    .map(({ spoken }) => spoken)
    .join(", ")}.`;

export const groupAnnouncement = ({
  change,
  labels,
  count,
}: Extract<PageCommentsNotification, { method: "diorama/comments/grouped" }>["params"]) => {
  if (change === "full") return `At most ${commentLimits.maxGroupParts} can be chosen together`;
  const [label] = labels;
  const what = labels.length === 1 && label !== undefined ? label : `${labels.length} elements`;
  return `${change === "added" ? "Added" : "Removed"} ${what}, ${count} selected`;
};
