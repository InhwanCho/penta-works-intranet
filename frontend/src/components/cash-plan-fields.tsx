"use client";

import { useId } from "react";

export function PlanChoice({ label, value, options, onChange, disabled }: {
  label: string; value: string; options: [string, string][]; onChange: (value: string) => void; disabled?: boolean;
}) {
  const name = useId();
  if (options.length > 3) return <label>{label}<select value={value} disabled={disabled} onChange={e => onChange(e.target.value)}>
    {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
  </select></label>;
  return <fieldset className="cash-plan-choice" disabled={disabled}>
    <legend>{label}</legend>
    <div>{options.map(([key, text]) => <label key={key}>
      <input type="radio" name={name} value={key} checked={value === key} onChange={() => onChange(key)} />{text}
    </label>)}</div>
  </fieldset>;
}

export function PlanAmountInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <input type="text" inputMode="numeric" required pattern="[0-9]*[1-9][0-9]*" maxLength={12}
    title="1원 이상을 숫자로 입력해주세요." value={value}
    onChange={e => onChange(e.target.value.replace(/[^0-9]/g, "").slice(0, 12))} />;
}

export type PlanSchedule = { plannedDate: string; repeat: string; endMonth: string; oneTimeMonthEnd: boolean; previousBusinessDay: boolean; nextBusinessDay: boolean };

export function planOccurrences(schedule: PlanSchedule) {
  if (schedule.repeat === "once") return 1;
  if (!schedule.endMonth || !schedule.plannedDate) return NaN;
  const [year, month] = schedule.plannedDate.split("-").map(Number);
  const [endYear, endMonth] = schedule.endMonth.split("-").map(Number);
  const monthSpan = (endYear - year) * 12 + endMonth - month;
  if (schedule.repeat === "quarter") {
    const monthsUntilQuarterEnd = (3 - month % 3) % 3;
    return Math.floor((monthSpan - monthsUntilQuarterEnd) / 3) + 1;
  }
  return monthSpan + 1;
}

export function PlanScheduleFields({ value, onChange, single = false, prefix = "" }: {
  value: PlanSchedule; onChange: (value: PlanSchedule) => void; single?: boolean; prefix?: string;
}) {
  const firstMonth = value.plannedDate.slice(0, 7);
  const oneTimeMonthEnd = !single && value.repeat === "once" && value.oneTimeMonthEnd;
  const recurringMonthEnd = !single && (value.repeat === "end" || value.repeat === "quarter");
  function changeDate(plannedDate: string) {
    const month = plannedDate.slice(0, 7);
    onChange({ ...value, plannedDate, endMonth: value.endMonth && value.endMonth < month ? month : value.endMonth });
  }
  return <div className="cash-plan-schedule">
    {!single && <PlanChoice label={prefix + "일정"} value={value.repeat}
      options={[["once", "한 번"], ["day", "매월 같은 날"], ["end", "매월 말일"], ["quarter", "분기 말일 (3·6·9·12월)"]]}
      onChange={repeat => onChange({ ...value, repeat })} />}
    {!single && value.repeat === "once" && <label className="cash-check">
      <input type="checkbox" checked={value.oneTimeMonthEnd} onChange={e => onChange({ ...value, oneTimeMonthEnd: e.target.checked })} />선택한 달의 말일
    </label>}
    <div className="cash-plan-dates">
      {oneTimeMonthEnd || recurringMonthEnd
        ? <label>{prefix}{oneTimeMonthEnd ? "예정월" : "시작월"}<input required type="month" min="2000-01" max="2100-12" value={firstMonth} onChange={e => changeDate(e.target.value ? e.target.value + "-01" : "")} /></label>
        : <label>{prefix}예정일<input required type="date" min="2000-01-01" max="2100-12-31" value={value.plannedDate} onChange={e => changeDate(e.target.value)} /></label>}
      {!single && value.repeat !== "once" && <label>{prefix}종료월<input required type="month" min={firstMonth} max="2100-12" value={value.endMonth} onChange={e => onChange({ ...value, endMonth: e.target.value })} /></label>}
    </div>
    <label className="cash-check"><input type="checkbox" checked={value.previousBusinessDay}
      onChange={e => onChange({ ...value, previousBusinessDay: e.target.checked, nextBusinessDay: e.target.checked ? false : value.nextBusinessDay })} />휴일이면 직전 영업일</label>
    <label className="cash-check"><input type="checkbox" checked={value.nextBusinessDay}
      onChange={e => onChange({ ...value, nextBusinessDay: e.target.checked, previousBusinessDay: e.target.checked ? false : value.previousBusinessDay })} />휴일이면 직후 영업일</label>
  </div>;
}
