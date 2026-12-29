import type { Principal } from "../../auth/principal.ts";
import { dioramaAuthorizer } from "../diorama-authorizer.ts";
import type { DioramaForMember, DioramaStore, VersionAccess } from "../diorama-store.ts";

export const createAccessLookup = (dioramas: DioramaStore, principal: Principal) => {
  const getAllowed = dioramaAuthorizer(dioramas, principal);

  const getReadable = async (id: string) => {
    const access = await getAllowed(id, "read");
    return access.outcome === "allowed" ? access : undefined;
  };

  const currentFiles = async (access: VersionAccess<DioramaForMember>) =>
    (await dioramas.listFiles(access, access.diorama.currentVersion.id)) ?? [];

  return { getAllowed, getReadable, currentFiles };
};

export type AccessLookup = ReturnType<typeof createAccessLookup>;
