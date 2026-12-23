import { brusselsDate } from "./text.js";

const WEEKDAYS = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];

export function analyzeCadence(dates = [], now = new Date()) {
  const times = [...new Set(dates.map((value) => new Date(value).getTime()).filter((value) => Number.isFinite(value)))].sort(
    (a, b) => b - a,
  );
  if (times.length < 3) {
    return { kind: "unknown", label: "Nog te weinig afleveringen om het ritme te zien", nextAt: null, weekday: null };
  }

  const gaps = [];
  for (let i = 0; i < times.length - 1; i += 1) {
    gaps.push((times[i] - times[i + 1]) / 864e5);
  }
  const median = percentile(gaps, 0.5);
  const last = new Date(times[0]);
  const monthDays = times.slice(0, 8).map((time) => brusselsDay(new Date(time)));
  const weekdays = times.slice(0, 8).map((time) => brusselsWeekday(new Date(time)));

  if (median <= 1.6) {
    const weekend = weekdays.filter((day) => day === 0 || day === 6).length;
    if (weekend <= 1) {
      return done("weekday", "Elke werkdag", last, median, mode(weekdays), now);
    }
    return done("daily", "Dagelijks", last, median, mode(weekdays), now);
  }
  if (median <= 4.2) {
    return done("twice-weekly", "Twee keer per week", last, median, mode(weekdays), now);
  }
  if (median <= 9) {
    const day = mode(weekdays);
    return done("weekly", `Wekelijks op ${WEEKDAYS[day]}`, last, median, day, now);
  }
  if (median <= 18) {
    return done("biweekly", "Om de twee weken", last, median, mode(weekdays), now);
  }
  if (median <= 40) {
    const late = monthDays.filter((day) => day >= 24).length;
    if (late >= Math.ceil(monthDays.length * 0.6)) {
      return done("monthly-end", "Maandelijks, einde van de maand", last, median, null, now);
    }
    return done("monthly", "Maandelijks", last, median, null, now);
  }
  return { kind: "irregular", label: "Onregelmatig", nextAt: null, weekday: null };
}

export function episodeFocus(title = "", showTitle = "") {
  const clean = String(title).replace(/\s+/g, " ").trim();
  const guestMatch = clean.match(/\b(?:met|gast(?:e)?)\s+([A-ZÀ-Ÿ][\wÀ-ÿ'’.-]+(?:\s+(?:van|de|den|der|het)\s+[A-ZÀ-Ÿ]?[\wÀ-ÿ'’.-]+|\s+[A-ZÀ-Ÿ][\wÀ-ÿ'’.-]+){0,3})/);
  const guest = guestMatch ? guestMatch[1].trim() : null;
  let topic = clean;
  if (clean.includes(":")) topic = clean.split(":").slice(1).join(":").trim();
  if (showTitle && topic.toLowerCase().startsWith(showTitle.toLowerCase())) {
    topic = topic.slice(showTitle.length).replace(/^[\s:–-]+/, "");
  }
  return { guest, topic: topic || clean };
}

function done(kind, label, last, median, weekday, now) {
  const step = Math.max(1, Math.round(median)) * 864e5;
  const ageDays = (now.getTime() - last.getTime()) / 864e5;
  if (ageDays > Math.max(21, median * 2.5)) {
    return {
      kind,
      label: `${label} · geen recente aflevering`,
      nextAt: null,
      weekday,
      lastAt: last.toISOString(),
      medianDays: Number(median.toFixed(1)),
    };
  }
  let next = new Date(last.getTime() + step);
  while (next.getTime() < now.getTime()) next = new Date(next.getTime() + step);
  return { kind, label, nextAt: next.toISOString(), weekday, lastAt: last.toISOString(), medianDays: Number(median.toFixed(1)) };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)));
  return sorted[index];
}

function mode(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function brusselsDay(date) {
  return Number(brusselsDate(date).slice(-2));
}

function brusselsWeekday(date) {
  const label = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "Europe/Brussels" }).format(date);
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[label];
}

export const INACTIVE_DAYS = 90;

export function isInactiveShow(latestAt, now = new Date()) {
  if (!latestAt) return true;
  const ageDays = (now.getTime() - new Date(latestAt).getTime()) / 864e5;
  return !Number.isFinite(ageDays) || ageDays >= INACTIVE_DAYS;
}
