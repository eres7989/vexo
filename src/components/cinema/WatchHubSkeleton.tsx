import React from 'react';

export const WatchHubSkeleton: React.FC = () => (
  <div className="space-y-6 pb-8 animate-pulse">
    <div className="h-[340px] sm:h-[440px] rounded-[28px] bg-white/[0.06] border border-white/10" />
    <div className="space-y-8 pt-2">
      {[0, 1, 2].map((rail) => (
        <div key={rail} className="space-y-3">
          <div className="h-5 w-32 rounded-full bg-white/10" />
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3.5">
            {[0, 1, 2, 3, 4, 5].map((card) => (
              <div
                key={card}
                className="aspect-[2/3] rounded-[18px] bg-white/[0.05] border border-white/10"
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  </div>
);
