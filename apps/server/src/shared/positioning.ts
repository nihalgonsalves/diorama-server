export const headline = ["Make it in one chat.", "Use it anywhere."] as const;

export const homeTitle = (appName: string) => `${appName}: web apps and pages from your AI chat`;

export const pitch =
  "Create web apps and pages with your favourite AI agent. Invite people to use them together in real time, from chat or a browser.";

export const definition = (appName: string) =>
  `${appName} hosts web apps and pages, called dioramas, that people make with AI agents over MCP. People use them together and comment on them, in chat or a browser.`;

export const shortLine = "Make web apps and pages from a chat";

/** Also in the GitHub repository’s description and `.github/social-preview.png`, both updated by hand. */
export const projectLine =
  "An open-source, self-hostable server for web apps and pages made with any AI agent.";
