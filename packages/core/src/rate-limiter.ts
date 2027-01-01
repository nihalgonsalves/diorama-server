export const createInMemoryRateLimiter = (
  { count, per }: { count: number; per: Temporal.Duration },
  monotonicNow = () => performance.now(),
) => {
  const windows = new Map<string, { endsAt: number; taken: number }>();
  const length = per.total("milliseconds");
  return {
    take: (key: string): "taken" | "rate-limited" => {
      const now = monotonicNow();
      // Windows are all as long as each other, so the first ones in the map end first.
      for (const [oldKey, { endsAt }] of windows) {
        if (endsAt > now) break;
        windows.delete(oldKey);
      }
      const current = windows.get(key) ?? { endsAt: now + length, taken: 0 };
      if (current.taken >= count) return "rate-limited";
      windows.set(key, { ...current, taken: current.taken + 1 });
      return "taken";
    },
  };
};
