import { jsonLinesFormatter } from "@logtape/logtape";

import { configureLogging } from "./configure-logging.ts";

/** Stays in effect until the test file ends. */
export const captureLogs = () => {
  const lines: string[] = [];
  configureLogging({
    lowestLevel: "debug",
    sinks: [
      (record) => {
        lines.push(jsonLinesFormatter(record));
      },
    ],
  });
  return lines;
};
