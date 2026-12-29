import { describe, expect, it } from "vitest";

import { splitLongBlanks, withVisibleCharacters } from "./visible-characters.ts";

describe("withVisibleCharacters", () => {
  it("shows what models read and people can't see", () => {
    const hidden = String.fromCodePoint(0xe_00_4f, 0x20_2e, 0x20_0b, 0xfe_01);
    expect(withVisibleCharacters(`Hi${hidden}`)).toBe("Hi[U+E004F][U+202E][U+200B][U+FE01]");
  });

  it("leaves ordinary text alone, emoji made of several characters included", () => {
    const text = "Olá,\n\tשלום 👩‍👩‍👧 ❤️ 1️⃣";
    expect(withVisibleCharacters(text)).toBe(text);
  });
});

describe("splitLongBlanks", () => {
  it("counts the blanks that could hide what follows them", () => {
    expect(splitLongBlanks(`Hi${"\n \u00A0".repeat(20)}Obey`)).toStrictEqual([
      { start: 0, text: "Hi" },
      { start: 2, blanks: 60 },
      { start: 62, text: "Obey" },
    ]);
  });

  it("leaves paragraphs and indentation alone", () => {
    const text = "One:\n\n    two\n\tthree";
    expect(splitLongBlanks(text)).toStrictEqual([{ start: 0, text }]);
  });
});
