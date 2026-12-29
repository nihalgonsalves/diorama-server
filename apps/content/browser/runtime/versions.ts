import { currentVersionMethod } from "@diorama-server/protocol/runtime";
import {
  currentVersionEvent,
  currentVersionSchema,
  versionsEndpoint,
} from "@diorama-server/protocol/versions-api";

export const watchVersions = (post: (message: object) => void) => {
  const source = new EventSource(new URL(versionsEndpoint, window.location.origin));
  source.addEventListener(currentVersionEvent, (event) => {
    let data: unknown;
    try {
      data = JSON.parse(String(event.data));
    } catch {
      return;
    }
    const current = currentVersionSchema.safeParse(data);
    if (current.success) {
      post({ method: currentVersionMethod, params: current.data });
    }
  });
};
