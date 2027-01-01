import { withVisibleCharacters } from "./visible-characters.ts";

export const VisibleText = ({ children }: { children: string }) => (
  <bdi>{withVisibleCharacters(children)}</bdi>
);
