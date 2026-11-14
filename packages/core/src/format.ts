const ZONE = "Asia/Karachi";

const parts = (d: Date) => {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
  }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { day: `${get("weekday")} ${get("day")} ${get("month")}`, time: `${get("hour")}:${get("minute")} ${get("dayPeriod").toLowerCase()}` };
};

/**
 * "Sun 15 Nov, 11:55 pm" in Pakistan time.
 * A deadline of exactly 12:00 am is shown as the end of the PREVIOUS day, because
 * "18 October 12:00 am" really means the night of the 17th and students misread it.
 */
export function formatDeadline(deadline: Date): string {
  const { day, time } = parts(deadline);
  if (time === "12:00 am" || time === "0:00 am") {
    const eve = parts(new Date(deadline.getTime() - 60_000));
    return `${eve.day}, midnight (end of day)`;
  }
  return `${day}, ${time}`;
}

/** "in 3 days", "in 5 hours", "in 40 minutes". */
export function formatTimeLeft(deadline: Date, now: Date): string {
  const minutes = Math.round((deadline.getTime() - now.getTime()) / 60_000);
  if (minutes <= 0) return "now";
  if (minutes < 90) return `in ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `in ${hours} hours`;
  return `in ${Math.round(hours / 24)} days`;
}
