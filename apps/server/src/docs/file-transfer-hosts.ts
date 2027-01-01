import type { InstructionStep } from "../shared/supported-apps.ts";

export const fileTransferHosts = ({
  publicUrl,
  contentUrl,
}: {
  publicUrl: URL;
  contentUrl: URL;
}): InstructionStep[] => [
  { heading: "To upload files", copy: publicUrl.hostname },
  { heading: "To download files", copy: `*.${contentUrl.hostname}` },
];
