import { authorize } from "../auth/authorization.ts";
import type { DioramaAction } from "../auth/diorama-actions.ts";
import type { Principal } from "../auth/principal.ts";

import type { DioramaStore } from "./diorama-store.ts";

export const dioramaAuthorizer =
  (dioramas: DioramaStore, principal: Principal) =>
  async <Action extends DioramaAction>(id: string, action: Action) =>
    authorize(principal, action, await dioramas.getDiorama(id, principal));
