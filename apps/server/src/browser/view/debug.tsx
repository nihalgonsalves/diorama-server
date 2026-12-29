import { useAtomValue } from "jotai";
import { useActionState } from "react";

import { css } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import type { ClientInfo } from "../../shared/client-info.ts";

import { hostCapabilitiesAtom, hostContextAtom, hostVersionAtom } from "./state.ts";

const styles = {
  debug: css({ display: "flex", flexDirection: "column", gap: "1", padding: "3" }),
  section: css({
    borderWidth: "regular",
    borderStyle: "solid",
    borderColor: "border-secondary",
    borderRadius: "md",
    paddingInline: "3",
    paddingBlock: "2",
  }),
  summary: css({ cursor: "pointer", fontWeight: "semibold" }),
  body: css({ display: "flex", flexDirection: "column", alignItems: "start", gap: "2" }),
  json: css({
    marginBlockStart: "2",
    maxWidth: "full",
    overflowX: "auto",
    fontFamily: "mono",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
};

const Section = ({ title, value }: { title: string; value: unknown }) => {
  const json = value === undefined ? "undefined" : JSON.stringify(value, null, 2);
  const [label, copy] = useActionState(async () => {
    try {
      await navigator.clipboard.writeText(json);
      return "Copied";
    } catch {
      return "Couldn't copy: select the text instead";
    }
  }, "Copy");
  return (
    <details className={styles.section}>
      <summary className={styles.summary}>{title}</summary>
      <div className={styles.body}>
        <pre className={styles.json}>{json}</pre>
        <form action={copy}>
          <button type="submit" className={button()}>
            {label}
          </button>
        </form>
      </div>
    </details>
  );
};

export const DebugScreen = ({ clientInfo }: { clientInfo: ClientInfo }) => {
  const hostVersion = useAtomValue(hostVersionAtom);
  const hostCapabilities = useAtomValue(hostCapabilitiesAtom);
  const hostContext = useAtomValue(hostContextAtom);
  const sections = {
    ...Object.fromEntries(
      Object.entries(clientInfo).map(([key, value]) => [`Server: ${key}`, value]),
    ),
    "Host: version": hostVersion,
    "Host: capabilities": hostCapabilities,
    "Host: context": hostContext,
    "View: browser": {
      origin: window.location.origin,
      ancestorOrigins:
        "ancestorOrigins" in window.location ? [...window.location.ancestorOrigins] : null,
      userAgent: navigator.userAgent,
      languages: navigator.languages,
    },
  };
  return (
    <section aria-label="Client info" className={styles.debug}>
      {Object.entries(sections).map(([title, value]) => (
        <Section key={title} title={title} value={value} />
      ))}
      <Section title="All of it" value={sections} />
    </section>
  );
};
