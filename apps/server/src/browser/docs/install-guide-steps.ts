import type { InstructionStep } from "../../shared/supported-apps.ts";
import { stepsAfterOpening } from "../diorama-menu/install-steps.ts";
import type { ManualInstallMethod } from "../install-web-app.ts";

export type InstallGuide = {
  id: ManualInstallMethod | "chrome-desktop";
  title: string;
  steps: InstructionStep[];
};

const chooseInstall: InstructionStep = {
  heading: "Choose “Install as app…”",
  text: "It’s in the diorama’s menu, the three dots on its card in your library or at the top of its page.",
};

const openOnItsOwn: InstructionStep = {
  heading: "Choose “Open diorama”",
  text: "The diorama opens on its own in a new tab. Do the next steps there.",
};

export const installGuides: InstallGuide[] = [
  {
    id: "ios-safari",
    title: "Safari on iPhone or iPad",
    steps: [chooseInstall, openOnItsOwn, ...stepsAfterOpening["ios-safari"]],
  },
  {
    id: "android-chrome",
    title: "Chrome on Android",
    steps: [chooseInstall, openOnItsOwn, ...stepsAfterOpening["android-chrome"]],
  },
  {
    id: "chrome-desktop",
    title: "Chrome on desktop",
    steps: [
      chooseInstall,
      {
        heading: "Click “Allow”, the first time",
        text: "Chrome asks if this site can install web apps. It won’t ask again for your next diorama.",
      },
      {
        heading: "Install it",
        text: "Check that it’s the diorama you want, and follow the prompts.",
      },
      {
        heading: "Open it",
        text: "Click “Open tab in app”. Next time, you’ll find it with your computer’s other apps.",
      },
    ],
  },
  {
    id: "mac-safari",
    title: "Safari on Mac",
    steps: [chooseInstall, openOnItsOwn, ...stepsAfterOpening["mac-safari"]],
  },
];
