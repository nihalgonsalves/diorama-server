import {
  createTestOrg,
  issueCredentials,
  saveTestGrant,
  signInNow,
  signInTestMember,
} from "@diorama-server/core/testing";
import { expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const signIn = async (orgId: string) =>
  signInTestMember(storage(), orgId, { subject: crypto.randomUUID() });

it("changes every connection and unused code of one person's app, and nothing else", async () => {
  const { oauth, rows } = storage();
  const orgId = await createTestOrg(storage());
  const [person, other] = [await signIn(orgId), await signIn(orgId)];
  const code = crypto.randomUUID();
  const second = crypto.randomUUID();
  const otherApp = crypto.randomUUID();
  const ofOther = crypto.randomUUID();
  await issueCredentials(storage(), code, signInNow(person));
  await saveTestGrant(storage(), signInNow(person), second);
  await saveTestGrant(storage(), signInNow(person), otherApp);
  await rows.update("grants", { connectionHash: otherApp }, { clientId: "other" });
  await issueCredentials(storage(), ofOther, signInNow(other));
  await rows.update("grants", { connectionHash: second }, { sendsFeedback: false });

  await oauth.changeClientPermissions(person.id, "client", { sharesFromChat: true });

  const permissionsOf = async (connectionHash: string) => {
    const [grant] = await rows.find("grants", { connectionHash });
    return [Boolean(grant?.["sharesFromChat"]), Boolean(grant?.["sendsFeedback"])];
  };
  await expect(permissionsOf(code)).resolves.toStrictEqual([true, true]);
  await expect(permissionsOf(second)).resolves.toStrictEqual([true, false]);
  await expect(permissionsOf(otherApp)).resolves.toStrictEqual([false, true]);
  await expect(permissionsOf(ofOther)).resolves.toStrictEqual([false, true]);
  await expect(oauth.getAccessToken(second)).resolves.toMatchObject({ sharesFromChat: true });
  await expect(oauth.connectedClients(person.id)).resolves.toMatchObject(
    expect.arrayContaining([
      expect.objectContaining({ clientId: "client", sharesFromChat: true, sendsFeedback: true }),
      expect.objectContaining({ clientId: "other", sharesFromChat: false }),
    ]),
  );

  await oauth.changeClientPermissions(person.id, "client", { sendsFeedback: false });
  await expect(permissionsOf(code)).resolves.toStrictEqual([true, false]);
  await expect(oauth.takeAuthorizationCode(code)).resolves.toMatchObject({
    sharesFromChat: true,
    sendsFeedback: false,
  });
  await expect(oauth.takeAuthorizationCode(ofOther)).resolves.toMatchObject({
    sharesFromChat: false,
    sendsFeedback: true,
  });
});
