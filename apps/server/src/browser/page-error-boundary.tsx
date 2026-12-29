"use client";

import { Component, type ReactNode } from "react";
import { unstable_hasRenderCancellationDigest as isRenderCancellation } from "waku/minimal/client";
import { useRouter } from "waku/router/client";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

type Props = { route: string; fallback: ReactNode; children: ReactNode };
type State = { route: string; failure: { error: unknown } | undefined };

const isNotFound = (error: unknown) =>
  error instanceof Error && error.cause instanceof Response && error.cause.status === 404;

const isHandledByWaku = (error: unknown) => isNotFound(error) || isRenderCancellation(error);

class RouteErrorBoundary extends Component<Props, State> {
  override state: State = { route: this.props.route, failure: undefined };

  static getDerivedStateFromError(error: unknown) {
    return { failure: { error } };
  }

  static getDerivedStateFromProps({ route }: Props, state: State) {
    return route === state.route ? null : { route, failure: undefined };
  }

  override render(): ReactNode {
    const { failure } = this.state;
    if (!failure) return this.props.children;
    if (isHandledByWaku(failure.error)) throw failure.error;
    return this.props.fallback;
  }
}

export const PageErrorBoundary = (props: { fallback: ReactNode; children: ReactNode }) => {
  const { path, query } = useRouter();
  return <RouteErrorBoundary {...props} route={`${path}?${query}`} />;
};

export const ReloadButton = () => (
  <button
    type="button"
    className={cx(button({ variant: "primary" }), css({ marginTop: "4" }))}
    onClick={() => {
      window.location.reload();
    }}
  >
    Reload
  </button>
);
