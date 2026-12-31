export function SyncOptions({
  incremental,
  setIncremental,
  interval,
  setInterval,
  label,
}: {
  incremental: boolean;
  setIncremental: (value: boolean) => void;
  interval: string;
  setInterval: (value: string) => void;
  label: string;
}) {
  return (
    <>
      <label>
        Sync method
        <select
          value={incremental ? "incremental" : "full"}
          onChange={(e) => setIncremental(e.target.value === "incremental")}
        >
          <option value="incremental">Incremental</option>
          <option value="full">Full snapshot</option>
        </select>
      </label>
      <p>
        {incremental
          ? "Scan the full table and transfer changed rows after the first import."
          : "Transfer the entire table on every run."}{" "}
        Missing records stay in the mirror with their local notes.
      </p>
      <label>
        {label}
        <input
          type="number"
          min={1}
          max={1440}
          placeholder="Leave blank for manual runs"
          value={interval}
          onChange={(e) => setInterval(e.target.value)}
        />
      </label>
      <div role="group" aria-label="Schedule presets" className="sync-presets">
        {Object.entries({
          Manual: "",
          "15 min": "15",
          Hourly: "60",
          Daily: "1440",
        }).map(([title, value]) => (
          <button
            type="button"
            className="quiet"
            key={title}
            aria-pressed={interval === value}
            onClick={() => setInterval(value)}
          >
            {title}
          </button>
        ))}
      </div>
      {interval && (
        <p>
          Studio schedules continue after sign-out while the owner retains access.
          Token-based schedules require a valid token. Choose Manual to stop scheduled runs.
        </p>
      )}
    </>
  );
}
