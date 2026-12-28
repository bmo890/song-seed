import { useMemo } from "react";
import { describePlaces } from "../../domain/places";
import { personalWorkspaces } from "../../domain/workspaceVisibility";
import { useStore } from "../../state/useStore";

/** Your own ideas by place; a received parcel happened to someone else. */
export function usePlaces() {
  const workspaces = useStore((state) => state.workspaces);
  return useMemo(() => describePlaces(personalWorkspaces(workspaces)), [workspaces]);
}
