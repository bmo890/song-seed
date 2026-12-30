/** How a card is filled in: all of it, or its title large enough to read from further off. */
export type Fill = "near" | "mid";

/** Which cards are filled in. Each card listens for itself, so filling a few in never
 *  touches the hundreds of others. */
export function createFills() {
  const filled = new Map<string, Fill>();
  const listeners = new Map<string, () => void>();
  return {
    get: (id: string): Fill | null => filled.get(id) ?? null,
    ids: () => [...filled.keys()],
    set: (changes: readonly (readonly [string, Fill | null])[]) => {
      for (const [id, fill] of changes) {
        if (fill) filled.set(id, fill);
        else filled.delete(id);
      }
      for (const [id] of changes) listeners.get(id)?.();
    },
    listen: (id: string, onChange: () => void) => {
      listeners.set(id, onChange);
      return () => {
        if (listeners.get(id) === onChange) listeners.delete(id);
      };
    },
  };
}

export type Fills = ReturnType<typeof createFills>;
