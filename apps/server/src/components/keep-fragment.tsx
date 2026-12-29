import { maxReturnPathLength } from "@diorama-server/protocol/shell";

const moveFragmentIntoReturnTo = `
const params = new URLSearchParams(location.search);
const returnTo = params.get("return_to") + location.hash;
if (location.hash && params.has("return_to") && returnTo.length <= ${maxReturnPathLength}) {
  params.set("return_to", returnTo);
  location.replace(location.pathname + "?" + params);
}
`;

/**
 * Servers never see a URL's fragment, and the identity provider's form loses it. Browsers keep it
 * over the redirect to this page. Inline, so that it runs before anyone can click a provider.
 */
export const KeepFragment = ({ nonce }: { nonce: string }) => (
  // oxlint-disable-next-line react/no-danger -- a constant script
  <script nonce={nonce} dangerouslySetInnerHTML={{ __html: `{${moveFragmentIntoReturnTo}}` }} />
);
