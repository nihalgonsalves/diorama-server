import "temporal-polyfill/global";

import { hydrateRoot } from "react-dom/client";
import { unstable_defaultRootOptions as defaultRootOptions } from "waku/client";
import { Router } from "waku/router/client";

import { lightDismissOnFrameFocus } from "./browser/light-dismiss.ts";

hydrateRoot(document, <Router />, defaultRootOptions);
lightDismissOnFrameFocus();
