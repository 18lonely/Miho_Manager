import { createContext, useContext } from 'react';

export type LeftIslandState = 'none' | 'docked' | 'compact' | 'expanded';

export interface IslandLayoutContextValue {
  setTopDocked: (docked: boolean) => void;
  setLeftState: (state: LeftIslandState) => void;
  setRightDocked: (docked: boolean) => void;
}

const noop = () => {};

export const IslandLayoutContext = createContext<IslandLayoutContextValue>({
  setTopDocked: noop,
  setLeftState: noop,
  setRightDocked: noop,
});

export const useIslandLayout = () => useContext(IslandLayoutContext);
