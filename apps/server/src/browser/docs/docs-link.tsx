"use client";

import type { Framework } from "fumadocs-core/framework";
import type { ComponentProps } from "react";
import { Link } from "waku/router/client";

import { isDocsPath } from "../../shared/docs.ts";

const staysInDocs = (href: string) =>
  href.startsWith("#") || isDocsPath(new URL(href, "https://docs.invalid").pathname);

/** Other pages load as documents: a client navigation would keep the docs' looser policy. */
export const DocsLink = ({
  href = "#",
  prefetch = true,
  children,
  ...props
}: ComponentProps<NonNullable<Framework["Link"]>>) =>
  staysInDocs(href) ? (
    <Link {...props} {...(prefetch && { unstable_prefetchOnEnter: { mode: "once" } })} to={href}>
      {children}
    </Link>
  ) : (
    <a {...props} href={href}>
      {children}
    </a>
  );
