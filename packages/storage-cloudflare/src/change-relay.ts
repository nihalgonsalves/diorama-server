import { answerer, answerWith } from "./operations.ts";
import { WatchedObject } from "./watched-object.ts";
import { objectOperations } from "./wire.ts";

/** Tells an org's or a person's watchers to look again. */
export class ChangeRelay extends WatchedObject {
  readonly #answerers = [
    answerer(objectOperations.changed, async ({ topics }) => {
      this.broadcastLookAgain(topics);
      return null;
    }),
  ];

  override async fetch(request: Request): Promise<Response> {
    const name = new URL(request.url).pathname.slice(1);
    return name === "changes" ? this.openChanges() : answerWith(this.#answerers, name, request);
  }
}
