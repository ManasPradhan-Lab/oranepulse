// Phones land in the mobile app (/m) after sign-in, whatever the role's desktop landing; contractors keep their timesheet.
export const isPhone = (ua: string | null | undefined) => !!ua && /iPhone|iPod|Android.*Mobile|Mobile.*Firefox|Windows Phone|BlackBerry/i.test(ua);

export function phoneLanding(ua: string | null | undefined, path: string) {
  if (!isPhone(ua)) return path;
  return path.startsWith("/timesheets") ? path : "/m";
}
