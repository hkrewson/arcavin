import type { GroupRequest } from "@arcavin/api-client";

type Series = NonNullable<GroupRequest["series"]>;
export function periodLabel(key: string, period: Series["period"]) {
  const year = key.slice(0, 4);
  switch (period) {
    case "year":
      return year;
    case "quarter":
      return year + " Q" + Math.ceil(Number(key.slice(5, 7)) / 3);
    case "month":
      return key.slice(0, 7);
    case "week":
      return "Week of " + key;
    default:
      return key;
  }
}

export function SeriesControls({
  series,
  change,
  disabled,
}: {
  series?: Series;
  change: (s?: Series) => void;
  disabled: boolean;
}) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const zones = series?.time_zone
    ? [
        ...new Set([
          "UTC",
          zone,
          series.time_zone,
          ...(Intl.supportedValuesOf?.("timeZone") ?? []),
        ]),
      ]
    : [];
  return (
    <>
      <label>
        Calendar period
        <select
          disabled={disabled}
          value={series?.period ?? ""}
          onChange={(e) => {
            const period = e.target.value as Series["period"] | "";
            change(period ? { periods: 12, ...series, period } : undefined);
          }}
        >
          <option value="">Exact dates</option>
          <option value="day">Day</option>
          <option value="week">Week · Monday start</option>
          <option value="month">Month</option>
          <option value="quarter">Quarter</option>
          <option value="year">Year</option>
        </select>
      </label>
      {series && (
        <>
          <label>
            Periods
            <select
              disabled={disabled}
              value={series.periods}
              onChange={(e) =>
                change({ ...series, periods: Number(e.target.value) })
              }
            >
              {Array.from({ length: 100 }, (_, i) => (
                <option key={i}>{i + 1}</option>
              ))}
            </select>
          </label>
          <label>
            End at
            <select
              disabled={disabled}
              value={series.time_zone ? "today" : "latest"}
              onChange={(e) =>
                change({
                  ...series,
                  time_zone: e.target.value === "today" ? zone : null,
                })
              }
            >
              <option value="latest">Latest matching date</option>
              <option value="today">Current period</option>
            </select>
          </label>
          {series.time_zone && (
            <label>
              Time zone
              <select
                disabled={disabled}
                value={series.time_zone}
                onChange={(e) =>
                  change({ ...series, time_zone: e.target.value })
                }
              >
                {zones.map((z) => (
                  <option key={z}>{z}</option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
    </>
  );
}
