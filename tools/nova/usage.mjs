// Whitelist counters only. Never forward account identity, credit or billing details.
export async function readUsage(rpc) {
  const [usage, limits] = await Promise.all(
    ['account/usage/read', 'account/rateLimits/read'].map((method) =>
      rpc.call(method).catch(() => null),
    ),
  )
  const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null)
  const summary = usage?.summary
  const days = (usage?.dailyUsageBuckets || [])
    .filter((b) => /^\d{4}-\d\d-\d\d/.test(b.startDate) && count(b.tokens) != null)
    .map((b) => ({ day: b.startDate.slice(0, 10), tokens: b.tokens }))
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-14)
  const windows = [limits?.rateLimits?.primary, limits?.rateLimits?.secondary]
    .filter((w) => w && Number.isFinite(w.usedPercent))
    .map((w) => ({
      used: w.usedPercent,
      minutes: count(w.windowDurationMins),
      reset: count(w.resetsAt),
    }))
  return {
    days,
    windows,
    lifetime: count(summary?.lifetimeTokens),
    peak: count(summary?.peakDailyTokens),
    streak: count(summary?.currentStreakDays),
    at: Date.now(),
  }
}
