import { expect, it } from "vitest";

import { typeId, uuidFromSuffix, uuidFromTypeId, uuidFromTypeIdSchema } from "./type-ids.ts";

// From https://github.com/jetify-com/typeid/blob/main/spec/valid.yml
it.each([
  ["00000000-0000-0000-0000-000000000000", "00000000000000000000000000"],
  ["00000000-0000-0000-0000-000000000020", "00000000000000000000000010"],
  ["01890a5d-ac96-774b-bcce-b302099a8057", "01h455vb4pex5vsknk084sn02q"],
  ["ffffffff-ffff-ffff-ffff-ffffffffffff", "7zzzzzzzzzzzzzzzzzzzzzzzzz"],
])("%s is encoded as the specification says, and back", (uuid, suffix) => {
  expect(typeId("dio", uuid)).toBe(`dio_${suffix}`);
  expect(uuidFromTypeId(`dio_${suffix}`)).toBe(uuid);
  expect(uuidFromSuffix(suffix)).toBe(uuid);
});

it.each([
  ["ver_01h455vb4pex5vsknk084sn02q", "starts with dio_, not a version id"],
  ["01h455vb4pex5vsknk084sn02q", "starts with dio_"],
  ["01890a5d-ac96-774b-bcce-b302099a8057", "starts with dio_"],
  ["DIO_01H455VB4PEX5VSKNK084SN02Q", "starts with dio_"],
  ["dio_81h455vb4pex5vsknk084sn02q", "starts with dio_"],
  ["dio_01h455vb4pex5vsknk084sn02l", "starts with dio_"],
])("%s is refused as a diorama id", (id, reason) => {
  expect(uuidFromTypeIdSchema("dio").safeParse(id).error?.issues[0]?.message).toBe(
    `Expected a diorama id, which ${reason}`,
  );
});
