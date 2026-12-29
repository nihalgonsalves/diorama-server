import { registerAccessTools } from "./diorama-tools/access-tools.ts";
import type { DioramaToolsContext } from "./diorama-tools/context.ts";
import { registerDraftTools } from "./diorama-tools/draft-tools.ts";
import { registerLibraryTools } from "./diorama-tools/library-tools.ts";
import { registerPublishTools } from "./diorama-tools/publish-tools.ts";
import { registerReadTools } from "./diorama-tools/read-tools.ts";
import { registerViewerFrameTools } from "./diorama-tools/viewer-frame-tools.ts";
import type { McpAppsServer } from "./mcp-apps-server.ts";

export const registerDioramaTools = (server: McpAppsServer, context: DioramaToolsContext) => {
  registerPublishTools(server, context);
  registerReadTools(server, context);
  registerDraftTools(server, context);
  registerAccessTools(server, context);
  registerLibraryTools(server, context);
  registerViewerFrameTools(server, context);
};
