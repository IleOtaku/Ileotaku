"use client";

import { useState } from "react";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 110 }, (_, i) => THIS_YEAR - i);
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

/** Day / month / year pickers for a date of birth. Reports "YYYY-MM-DD", or "" until all three are
 * chosen. Plain selects work the same on every phone, unlike a native date picker. */
export default function BirthDateFields({ onChange, disabled }: { onChange: (value: string) => void; disabled?: boolean }) {
  const [day, setDay] = useState("");
  const [month, setMonth] = useState("");
  const [year, setYear] = useState("");

  function update(next: { day?: string; month?: string; year?: string }) {
    const d = next.day ?? day;
    const m = next.month ?? month;
    const y = next.year ?? year;
    if (next.day !== undefined) setDay(d);
    if (next.month !== undefined) setMonth(m);
    if (next.year !== undefined) setYear(y);
    onChange(d && m && y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : "");
  }

  return (
    <div className="grid grid-cols-[1fr_1.6fr_1.2fr] gap-2">
      <select aria-label="Day" className="input-base" value={day} disabled={disabled} onChange={(e) => update({ day: e.target.value })} required>
        <option value="" disabled>Day</option>
        {DAYS.map((d) => <option key={d} value={String(d)}>{d}</option>)}
      </select>
      <select aria-label="Month" className="input-base" value={month} disabled={disabled} onChange={(e) => update({ month: e.target.value })} required>
        <option value="" disabled>Month</option>
        {MONTHS.map((name, i) => <option key={name} value={String(i + 1)}>{name}</option>)}
      </select>
      <select aria-label="Year" className="input-base" value={year} disabled={disabled} onChange={(e) => update({ year: e.target.value })} required>
        <option value="" disabled>Year</option>
        {YEARS.map((y) => <option key={y} value={String(y)}>{y}</option>)}
      </select>
    </div>
  );
}
