import {
  type McpServerInfo,
  opensInstalledApp,
  type SupportedApp,
} from "../shared/supported-apps.ts";

export type AppFact = {
  kind: "opens-in-chat" | "opens-in-browser" | "works-in" | "not-in" | "before";
  text: string;
};

export const factLabels: Partial<Record<AppFact["kind"], string>> = {
  "works-in": "Works in",
  "not-in": "Doesn’t work in",
  before: "Before you start",
};

export const needsInstalledApp = ({ connect }: SupportedApp, server: McpServerInfo) =>
  connect.type === "link" && opensInstalledApp(connect.urlFor(server));

export const factsFor = (
  app: SupportedApp,
  { server, connectsWith }: { server: McpServerInfo; connectsWith: "button" | "link" },
): AppFact[] => {
  const { worksIn, linkOnlyIn = [], notIn = [], before = [] } = app.guide;
  return [
    app.shows === "in-chat"
      ? { kind: "opens-in-chat", text: "Dioramas open in the chat" }
      : { kind: "opens-in-browser", text: "Dioramas open in your browser" },
    ...linkOnlyIn.map((place): AppFact => ({
      kind: "opens-in-browser",
      text: `${place}: dioramas open in your browser`,
    })),
    ...worksIn.map((text): AppFact => ({ kind: "works-in", text })),
    ...notIn.map((text): AppFact => ({ kind: "not-in", text })),
    ...[
      ...before,
      ...(needsInstalledApp(app, server)
        ? [`The ${connectsWith} needs ${app.name} installed`]
        : []),
    ].map((text): AppFact => ({ kind: "before", text })),
  ];
};
