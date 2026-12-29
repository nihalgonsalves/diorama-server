import { z } from "zod";

import { startFakeGitHub } from "./fake-github.ts";

const [port, clientId, clientSecret] = z
  .tuple([z.coerce.number(), z.string(), z.string()])
  .parse(process.argv.slice(2));

const github = await startFakeGitHub({ clientId, clientSecret, hostname: "0.0.0.0", port });

github.signInAs({
  id: 583_231,
  login: "octocat",
  emails: [{ email: "octocat@example.com", primary: true, verified: true }],
});
