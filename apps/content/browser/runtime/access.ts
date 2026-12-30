import { dataEndpoints } from "@diorama-server/protocol/data-api";

type Access = "not-given" | "given" | "ended";

let access: Access = "not-given";
let hasRefusedWrite = false;
let reportEnded: (() => void) | undefined;

export const onAccessEnded = (report: () => void) => {
  reportEnded = report;
};

export const accessConfirmed = () => {
  access = "given";
};

export const writeSucceeded = () => {
  hasRefusedWrite = false;
};

export const writeRefused = () => {
  hasRefusedWrite = true;
  if (access === "ended") reportEnded?.();
};

export const holdsRefusedWrite = () => hasRefusedWrite;

/** Asks `me`, as a 404 or a closed `EventSource` doesn't say whether access ended. */
export const checkAccess = async () => {
  if (access !== "given") return;
  const response = await fetch(dataEndpoints.me).catch(() => undefined);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- another check may have finished
  if (response?.status !== 404 || access !== "given") return;
  access = "ended";
  reportEnded?.();
};
