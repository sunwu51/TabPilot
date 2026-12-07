import { tr } from "../../../../i18n";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Short relative time such as "刚刚" / "5 分钟前" / "3 小时前" / "2 天前".
 * Older than 30 days falls back to a calendar date.
 * @param {number} timestamp
 * @param {number} [now]
 */
export function formatRelativeTime(timestamp, now = Date.now()) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const diff = Math.max(0, now - ts);
  if (diff < MINUTE) return tr("刚刚", "just now");
  if (diff < HOUR) {
    const minutes = Math.floor(diff / MINUTE);
    return tr(`${minutes} 分钟前`, `${minutes}m ago`);
  }
  if (diff < DAY) {
    const hours = Math.floor(diff / HOUR);
    return tr(`${hours} 小时前`, `${hours}h ago`);
  }
  if (diff < 30 * DAY) {
    const days = Math.floor(diff / DAY);
    return tr(`${days} 天前`, `${days}d ago`);
  }
  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  const monthDay = `${date.getMonth() + 1}/${date.getDate()}`;
  return sameYear ? monthDay : `${date.getFullYear()}/${monthDay}`;
}
