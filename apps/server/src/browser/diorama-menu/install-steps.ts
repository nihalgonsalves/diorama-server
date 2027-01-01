import type { InstructionStep } from "../../shared/supported-apps.ts";
import type { ManualInstallMethod } from "../install-web-app.ts";

export const stepsAfterOpening: Record<ManualInstallMethod, InstructionStep[]> = {
  "ios-safari": [
    {
      heading: "Tap “Share”",
      text: "It’s in the page menu next to the address. In some layouts, “Share” has its own button.",
    },
    { heading: "Add it to your Home Screen", text: "Tap “View More”, then “Add to Home Screen”." },
    {
      heading: "Confirm",
      text: "Leave “Open as Web App” on and tap “Add”. You’ll need to sign in again the first time you open the app.",
    },
  ],
  "mac-safari": [
    { heading: "Add it to the Dock", text: "In the menu bar, choose “File”, then “Add to Dock…”." },
    { heading: "Confirm", text: "Click “Add”." },
  ],
  "android-chrome": [
    {
      heading: "Open Chrome’s menu",
      text: "Tap the three dots next to the address, then “Install and create shortcut”.",
    },
    { heading: "Confirm", text: "Tap “Install” and follow the prompts." },
  ],
};

export const installSteps = (method: ManualInstallMethod, openUrl: string): InstructionStep[] => [
  { heading: "Open the diorama on its own", open: { label: "Open diorama", url: openUrl } },
  ...stepsAfterOpening[method],
];
