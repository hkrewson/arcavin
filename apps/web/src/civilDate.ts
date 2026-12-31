export const unit = 86400000;
export const stamp = (iso: string) => Date.parse(iso + "T00:00:00Z");
export const key = (time: number) =>
  new Date(time).toISOString().split("T")[0]!;
export const display = (time: number, options: Intl.DateTimeFormatOptions) =>
  new Date(time).toLocaleDateString(undefined, { ...options, timeZone: "UTC" });
export const full = (time: number) =>
  display(time, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
export function today() {
  const d = new Date();
  return key(d.getTime() - d.getTimezoneOffset() * 60000);
}
