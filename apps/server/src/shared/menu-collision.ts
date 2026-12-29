import type { Menu } from "@base-ui/react/menu";
import { createContext } from "react";

export const MenuCollisionContext =
  createContext<Menu.Positioner.Props["collisionAvoidance"]>(undefined);
