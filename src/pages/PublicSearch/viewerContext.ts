import { createContext, useContext } from 'react';

/** Who is looking at the public Trial Finder — an approved PI / coordinator / team doctor sees a
 * "Claim" button on each trial (it opens the claim form in their portal). */
export interface Viewer {
  canClaim: boolean;
}

export const ViewerContext = createContext<Viewer>({ canClaim: false });

export function useViewer(): Viewer {
  return useContext(ViewerContext);
}
