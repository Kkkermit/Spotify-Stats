import { createContext, type RefObject } from "react";

/** The app's main scroll container (the content pane scrolls, not the window). */
export const ScrollContext = createContext<RefObject<HTMLElement | null> | null>(null);
