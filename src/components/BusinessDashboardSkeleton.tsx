import React from 'react';

const Bone: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div
    className={`maze-shimmer-rtl rounded-lg bg-[#E5E5E7]/75 dark:bg-[#1C1C1E]/80 ${className}`}
    aria-hidden="true"
  />
);

/**
 * Faded template skeleton for the Business Dashboard loading state.
 * Mirrors the incoming dashboard layout with a slow right-to-left brightness sweep.
 */
export const BusinessDashboardSkeleton: React.FC = () => {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading store workspace"
      className="space-y-4 opacity-75 select-none pointer-events-none"
    >
      {/* Top workspace summary / banner template */}
      <div className="rounded-2xl border border-[#E5E5E7]/80 dark:border-[#2C2C2E]/80 bg-white/80 dark:bg-[#0A0A0A]/80 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2 min-w-[200px] flex-1">
          <Bone className="h-5 w-48 rounded-md" />
          <Bone className="h-3 w-72 max-w-full rounded-md" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Bone className="h-9 w-24 rounded-xl" />
          <Bone className="h-9 w-28 rounded-xl" />
        </div>
      </div>

      {/* KPI Metrics Grid template (4 cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-2xl border border-[#E5E5E7]/80 dark:border-[#2C2C2E]/80 bg-white/80 dark:bg-[#0A0A0A]/80 p-4 space-y-3"
          >
            <div className="flex items-center justify-between">
              <Bone className="h-3 w-24 rounded-md" />
              <Bone className="h-7 w-7 rounded-lg" />
            </div>
            <Bone className="h-7 w-32 rounded-md" />
            <div className="flex items-center gap-2">
              <Bone className="h-3 w-12 rounded-full" />
              <Bone className="h-3 w-20 rounded-md" />
            </div>
          </div>
        ))}
      </div>

      {/* Quick Actions / Tabs strip template */}
      <div className="flex items-center gap-2 overflow-hidden">
        {['w-28', 'w-24', 'w-32', 'w-22', 'w-28'].map((wCls, idx) => (
          <Bone key={idx} className={`h-9 rounded-xl shrink-0 ${wCls}`} />
        ))}
      </div>

      {/* Primary Dashboard Content Grid: Chart + Side Alerts Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl border border-[#E5E5E7]/80 dark:border-[#2C2C2E]/80 bg-white/80 dark:bg-[#0A0A0A]/80 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="space-y-1.5">
              <Bone className="h-4 w-40 rounded-md" />
              <Bone className="h-3 w-56 rounded-md" />
            </div>
            <Bone className="h-8 w-24 rounded-lg" />
          </div>

          {/* Faded bar chart silhouette */}
          <div className="h-44 sm:h-52 flex items-end justify-between gap-2 pt-4 px-1">
            {[42, 68, 54, 84, 62, 92, 74, 58, 88, 70, 96, 64].map((pct, idx) => (
              <div key={idx} className="flex-1 flex flex-col items-center justify-end h-full">
                <div
                  className="maze-shimmer-rtl w-full rounded-t-md bg-[#E5E5E7]/70 dark:bg-[#1C1C1E]/80"
                  style={{ height: `${pct}%` }}
                />
              </div>
            ))}
          </div>
        </div>

        {/* Low Stock / Alerts Side Panel template */}
        <div className="rounded-2xl border border-[#E5E5E7]/80 dark:border-[#2C2C2E]/80 bg-white/80 dark:bg-[#0A0A0A]/80 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <Bone className="h-4 w-28 rounded-md" />
            <Bone className="h-5 w-14 rounded-full" />
          </div>
          <div className="space-y-3">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Bone className="h-10 w-10 rounded-xl shrink-0" />
                <div className="flex-1 space-y-1.5 min-w-0">
                  <Bone className="h-3.5 w-3/4 rounded-md" />
                  <Bone className="h-2.5 w-1/2 rounded-md" />
                </div>
                <Bone className="h-5 w-12 rounded-full shrink-0" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recent Sales / Inventory Table template */}
      <div className="rounded-2xl border border-[#E5E5E7]/80 dark:border-[#2C2C2E]/80 bg-white/80 dark:bg-[#0A0A0A]/80 p-5 space-y-3">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E5E5E7]/60 dark:border-[#2C2C2E]/60">
          <Bone className="h-4 w-36 rounded-md" />
          <Bone className="h-8 w-44 rounded-lg" />
        </div>
        {[0, 1, 2, 3, 4].map((row) => (
          <div
            key={row}
            className="grid grid-cols-12 items-center gap-3 py-2 border-b last:border-b-0 border-[#E5E5E7]/40 dark:border-[#2C2C2E]/40"
          >
            <div className="col-span-5 sm:col-span-4 flex items-center gap-2.5">
              <Bone className="h-8 w-8 rounded-lg shrink-0" />
              <Bone className="h-3.5 w-4/5 rounded-md" />
            </div>
            <div className="col-span-3 sm:col-span-3">
              <Bone className="h-3 w-3/4 rounded-md" />
            </div>
            <div className="hidden sm:block sm:col-span-2">
              <Bone className="h-3 w-16 rounded-md" />
            </div>
            <div className="col-span-4 sm:col-span-3 flex justify-end">
              <Bone className="h-6 w-20 rounded-full" />
            </div>
          </div>
        ))}
      </div>

      <span className="sr-only">Loading store workspace...</span>
    </div>
  );
};
