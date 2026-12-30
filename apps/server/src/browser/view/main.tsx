import "temporal-polyfill/global";
import "@diorama-server/design-tokens/tokens.css";
import "../../styles/panda.css";

import { Provider } from "jotai";
import { createRoot } from "react-dom/client";

import { clientInfoSchema } from "../../shared/client-info.ts";
import {
  dioramaWithFilesSchema,
  isPublishedResult,
  listDioramasOutputSchema,
  publishedSchema,
  viewTeardownTimeoutMs,
} from "../../shared/diorama-tools.ts";
import { lightDismissOnFrameFocus } from "../light-dismiss.ts";
import { QueryProvider } from "../query-provider.tsx";

import { app, viewTeardown } from "./app.ts";
import { searchOf, seedDioramaList } from "./diorama-list-query.ts";
import { applyHostContextToDocument, computedHostVariables } from "./host-document.ts";
import {
  displayModeAtom,
  hostCapabilitiesAtom,
  hostVariablesAtom,
  hostVersionAtom,
  listSearchAtom,
  pageRuntimeAtom,
  receivedHostContextAtom,
  screenAtom,
  shownDiorama,
  viewQueryClient,
  viewStore,
} from "./state.ts";
import { reportViewSize } from "./view-size.ts";
import { View } from "./view.tsx";

lightDismissOnFrameFocus();

const root = document.querySelector("#root");
if (!root) throw new Error("The view's markup is missing");
createRoot(root).render(
  <QueryProvider client={viewQueryClient}>
    <Provider store={viewStore}>
      <View />
    </Provider>
  </QueryProvider>,
);

const updateHostVariables = () => {
  const variables = computedHostVariables();
  if (JSON.stringify(variables) === JSON.stringify(viewStore.get(hostVariablesAtom))) return;
  viewStore.set(hostVariablesAtom, variables);
};

// The variables that the host's refer to can change without a new context, as with a new theme.
new MutationObserver(updateHostVariables).observe(document.documentElement, {
  attributeFilter: ["style"],
});

const applyHostContext = () => {
  const context = app.getHostContext();
  applyHostContextToDocument(context);
  if (context?.displayMode) viewStore.set(displayModeAtom, context.displayMode);
  viewStore.set(receivedHostContextAtom, context, computedHostVariables());
};

app.addEventListener("toolresult", (result) => {
  if (viewTeardown.signal.aborted) return;
  const opened = dioramaWithFilesSchema.safeParse(result.structuredContent);
  if (opened.success) {
    const { diorama } = opened.data;
    viewStore.set(
      screenAtom,
      // Hosts may not pass `_meta` on, but only publishes say what they changed.
      isPublishedResult(result) || publishedSchema.safeParse(result.structuredContent).success
        ? { kind: "card", diorama }
        : { kind: "diorama", diorama: shownDiorama(diorama, "tool") },
    );
    return;
  }
  const list = listDioramasOutputSchema.safeParse(result.structuredContent);
  if (list.success) {
    seedDioramaList(viewQueryClient, list.data);
    viewStore.set(listSearchAtom, searchOf(list.data));
    viewStore.set(screenAtom, { kind: "list", tellModel: false });
    return;
  }
  const clientInfo = clientInfoSchema.safeParse(result.structuredContent);
  if (clientInfo.success) {
    viewStore.set(screenAtom, { kind: "debug", clientInfo: clientInfo.data });
    return;
  }
  viewStore.set(screenAtom, {
    kind: "status",
    message: result.isError === true ? "The tool call failed." : "Nothing to show.",
  });
});

app.addEventListener("hostcontextchanged", applyHostContext);

app.addEventListener("toolcancelled", () => {
  viewStore.set(screenAtom, { kind: "status", message: "The tool call was cancelled." });
});

app.onteardown = async () => {
  await viewStore.get(pageRuntimeAtom)?.teardown(viewTeardownTimeoutMs);
  viewTeardown.abort();
  viewStore.set(screenAtom, { kind: "closed" });
  return {};
};

await app.connect();
reportViewSize((size) => {
  app.sendSizeChanged(size).catch(console.error);
}, viewTeardown.signal);
viewStore.set(hostCapabilitiesAtom, app.getHostCapabilities());
viewStore.set(hostVersionAtom, app.getHostVersion());
applyHostContext();
