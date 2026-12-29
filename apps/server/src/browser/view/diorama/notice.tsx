import { useAtomValue } from "jotai";

import { css } from "#styled-system/css";

import { statusStyle } from "../../../shared/status.ts";
import { OpenInBrowser } from "../open-in-browser.tsx";
import { hostCapabilitiesAtom, hostVersionAtom } from "../state.ts";

const diagnosticsStyle = css({
  display: "block",
  marginTop: "2",
  fontSize: "text-xs",
  lineHeight: "text-xs",
  overflowWrap: "anywhere",
});

const HostDiagnostics = ({ problem }: { problem: string }) => {
  const host = useAtomValue(hostVersionAtom);
  // Claude lists the capabilities it lacks too, as `undefined`.
  const capabilities =
    Object.entries(useAtomValue(hostCapabilitiesAtom) ?? {})
      .filter(([, value]) => value !== undefined)
      .map(([name]) => name)
      .join(", ") || "none";
  return (
    <small className={diagnosticsStyle}>
      {host === undefined ? "Unknown host" : `${host.name} ${host.version}`}: {problem}. Host
      capabilities: {capabilities}.
    </small>
  );
};

export type Notice = { message: string; offerBrowser?: boolean; problem?: string };

export const NoticeMessage = ({
  notice: { message, offerBrowser, problem },
  browserLink,
}: {
  notice: Notice;
  browserLink: string;
}) => (
  <p className={statusStyle}>
    {message}
    {offerBrowser === true && (
      <>
        {" "}
        <OpenInBrowser url={browserLink} />
      </>
    )}
    {problem !== undefined && (
      <>
        {" "}
        <HostDiagnostics problem={problem} />
      </>
    )}
  </p>
);
