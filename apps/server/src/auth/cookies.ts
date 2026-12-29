import type { Config } from "../config.ts";

export const cookiePolicy = (config: Config) => {
  const secure = config.publicUrl.protocol === "https:";
  return {
    name: (name: string) => (secure ? `__Host-Http-diorama-${name}` : `diorama-${name}`),
    options: { path: "/", httpOnly: true, secure, sameSite: "Lax" } as const,
  };
};
