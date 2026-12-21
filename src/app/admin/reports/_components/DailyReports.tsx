'use client';

import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  type DailyIncome,
  type DailyModeTally,
  getDailyIncome,
  getDailyPaymentModeTally,
} from '@/lib/services/reports';

type Report = 'income' | 'modes';
type View = 'table' | 'calendar' | 'graph';

const REPORTS: { id: Report; label: string }[] = [
  { id: 'income', label: 'Daily income' },
  { id: 'modes', label: 'Mode of payment' },
];
const VIEWS: { id: View; label: string }[] = [
  { id: 'table', label: 'Table' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'graph', label: 'Graph' },
];

// Categorical palette (validated light/dark steps), assigned in fixed order.
const SERIES_LIGHT = [
  '#257de0',
  '#f47230',
  '#00b894',
  '#f2a600',
  '#ee7fac',
  '#008a17',
  '#6a4ce2',
  '#ec4647',
];
const SERIES_DARK = [
  '#338ced',
  '#e76624',
  '#00a888',
  '#d28e05',
  '#e24d8b',
  '#0aac23',
  '#9887ef',
  '#eb6263',
];

// Negative amounts read "−₱1,002.00", not "₱-1,002.00".
const sign = (n: number) => (n < 0 ? '−' : '');
const peso = (n: number) =>
  `${sign(n)}₱${Math.abs(n).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pesoShort = (n: number) => `${sign(n)}₱${Math.abs(Math.round(n)).toLocaleString('en-PH')}`;

/** "Mon, Dec 14" from "2026-12-14". */
function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Intl.DateTimeFormat('en-PH', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)));
}

/**
 * Fixed colour order for payment modes: Cash first, then GCash, then the
 * rest by name, so a mode keeps its colour whatever its rank in a month.
 */
function modeOrder(modes: string[]): string[] {
  const rank = (m: string) => {
    const k = m.toLowerCase();
    return k === 'cash' ? 0 : k === 'gcash' ? 1 : 2;
  };
  return [...modes].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

function useDarkMode(): boolean {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    setDark(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return dark;
}

/** Every "YYYY-MM-DD" of the month, in order. */
function monthDates(year: number, month: number): string[] {
  const n = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from(
    { length: n },
    (_, i) => `${year}-${String(month).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`,
  );
}

/** Legend labels in the text colour; the swatch carries the series colour. */
function legendText(color: string) {
  return (value: string) => <span style={{ color }}>{value}</span>;
}

/** Month grid, weeks Monday–Sunday; null for days outside the month. */
function monthWeeks(year: number, month: number): (string | null)[][] {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Monday = 0
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push(`${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export function DailyReports({ year, month }: { year: number; month: number }) {
  const [report, setReport] = useState<Report>('income');
  const [view, setView] = useState<View>('table');
  const [income, setIncome] = useState<DailyIncome[] | null>(null);
  const [tally, setTally] = useState<{ modes: string[]; days: DailyModeTally[] } | null>(null);
  const [error, setError] = useState(false);
  const dark = useDarkMode();

  useEffect(() => {
    let cancelled = false;
    setIncome(null);
    setTally(null);
    setError(false);
    Promise.all([getDailyIncome(year, month), getDailyPaymentModeTally(year, month)])
      .then(([inc, tal]) => {
        if (cancelled) return;
        setIncome(inc);
        setTally(tal);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [year, month]);

  const series = dark ? SERIES_DARK : SERIES_LIGHT;
  const modes = tally ? modeOrder(tally.modes) : [];
  const modeColor = (mode: string) => series[modes.indexOf(mode) % series.length] ?? series[0];

  return (
    <section className="rounded-lg border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Toggle label="Report" options={REPORTS} value={report} onChange={setReport} />
        <Toggle label="View" options={VIEWS} value={view} onChange={setView} />
      </div>
      <p className="mb-4 text-xs text-zinc-500">
        {report === 'income'
          ? 'Gross = booking sales counted that day (an advance payment counts on its session day), same as Total paid on the Audit page. Net = gross − expenses dated that day. Withdrawals are not expenses.'
          : 'Every booking payment by mode, on the day the money was collected (advance payments included). Count = number of payments; corrections reduce the amount but are not counted. No mode recorded counts as Cash.'}
      </p>

      {error ? (
        <p className="text-sm text-red-600 dark:text-red-400">
          Couldn’t load the report. Reload the page.
        </p>
      ) : !income || !tally ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : report === 'income' ? (
        income.length === 0 ? (
          <p className="text-sm text-zinc-500">No sales or expenses this month.</p>
        ) : view === 'table' ? (
          <IncomeTable rows={income} />
        ) : view === 'calendar' ? (
          <IncomeCalendar rows={income} year={year} month={month} />
        ) : (
          <IncomeGraph rows={income} series={series} dark={dark} year={year} month={month} />
        )
      ) : tally.days.length === 0 ? (
        <p className="text-sm text-zinc-500">No payments this month.</p>
      ) : view === 'table' ? (
        <ModeTable days={tally.days} modes={modes} />
      ) : view === 'calendar' ? (
        <ModeCalendar days={tally.days} modes={modes} color={modeColor} year={year} month={month} />
      ) : (
        <ModeGraph
          days={tally.days}
          modes={modes}
          color={modeColor}
          dark={dark}
          year={year}
          month={month}
        />
      )}
    </section>
  );
}

function Toggle<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="inline-flex rounded-lg border border-zinc-200 p-0.5 dark:border-zinc-700">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
            value === o.id
              ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
              : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800'
          }`}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

const th = 'px-3 py-2 font-medium text-zinc-600 dark:text-zinc-400';
const tdBase = 'px-3 py-2';
const td = `${tdBase} text-zinc-800 dark:text-zinc-200`;

function netClass(n: number): string {
  return n < 0 ? 'text-red-600 dark:text-red-400' : 'text-zinc-900 dark:text-zinc-100';
}

// ── Daily income ────────────────────────────────────────────────────────────

function IncomeTable({ rows }: { rows: DailyIncome[] }) {
  const total = rows.reduce(
    (t, r) => ({ gross: t.gross + r.gross, expenses: t.expenses + r.expenses, net: t.net + r.net }),
    { gross: 0, expenses: 0, net: 0 },
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-800/50">
            <th className={th}>Date</th>
            <th className={`${th} text-right`}>Gross</th>
            <th className={`${th} text-right`}>Expenses</th>
            <th className={`${th} text-right`}>Net</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.date} className="border-b border-zinc-100 dark:border-zinc-800">
              <td className={`${td} whitespace-nowrap`}>{dayLabel(r.date)}</td>
              <td className={`${td} text-right`}>{peso(r.gross)}</td>
              <td
                className={`${tdBase} text-right ${r.expenses ? 'text-red-600 dark:text-red-400' : 'text-zinc-500'}`}
              >
                {r.expenses ? `−${peso(r.expenses)}` : '—'}
              </td>
              <td className={`px-3 py-2 text-right font-medium ${netClass(r.net)}`}>
                {peso(r.net)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className={td}>Month total</td>
            <td className={`${td} text-right`}>{peso(total.gross)}</td>
            <td
              className={`${tdBase} text-right ${total.expenses ? 'text-red-600 dark:text-red-400' : 'text-zinc-800 dark:text-zinc-200'}`}
            >
              −{peso(total.expenses)}
            </td>
            <td className={`px-3 py-2 text-right ${netClass(total.net)}`}>{peso(total.net)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function CalendarGrid({
  year,
  month,
  render,
}: {
  year: number;
  month: number;
  render: (date: string) => React.ReactNode;
}) {
  const weeks = monthWeeks(year, month);
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[44rem] grid-cols-7 gap-1 text-xs">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} className="px-1 pb-1 font-medium text-zinc-500">
            {d}
          </div>
        ))}
        {weeks.flat().map((date, i) =>
          date ? (
            <div
              key={date}
              className="min-h-24 rounded-md border border-zinc-200 p-1.5 dark:border-zinc-800"
            >
              <div className="mb-1 font-semibold text-zinc-700 dark:text-zinc-300">
                {Number(date.slice(8))}
              </div>
              {render(date)}
            </div>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: blank padding cells have no identity
            <div key={`blank-${i}`} />
          ),
        )}
      </div>
    </div>
  );
}

function IncomeCalendar({
  rows,
  year,
  month,
}: {
  rows: DailyIncome[];
  year: number;
  month: number;
}) {
  const byDate = new Map(rows.map((r) => [r.date, r]));
  return (
    <CalendarGrid
      year={year}
      month={month}
      render={(date) => {
        const r = byDate.get(date);
        if (!r) return null;
        return (
          <dl className="space-y-0.5">
            <div className="flex justify-between gap-1">
              <dt className="text-zinc-500">Gross</dt>
              <dd className="text-zinc-800 dark:text-zinc-200">{pesoShort(r.gross)}</dd>
            </div>
            {r.expenses > 0 && (
              <div className="flex justify-between gap-1">
                <dt className="text-zinc-500">Exp.</dt>
                <dd className="text-red-600 dark:text-red-400">−{pesoShort(r.expenses)}</dd>
              </div>
            )}
            <div className="flex justify-between gap-1 font-semibold">
              <dt className="text-zinc-500">Net</dt>
              <dd className={netClass(r.net)}>{pesoShort(r.net)}</dd>
            </div>
          </dl>
        );
      }}
    />
  );
}

function chartChrome(dark: boolean) {
  return {
    grid: dark ? '#3f3f46' : '#e4e4e7',
    axis: dark ? '#a1a1aa' : '#71717a',
    surface: dark ? '#18181b' : '#ffffff',
    text: dark ? '#efefef' : '#191919',
  };
}

function IncomeGraph({
  rows,
  series,
  dark,
  year,
  month,
}: {
  rows: DailyIncome[];
  series: string[];
  dark: boolean;
  year: number;
  month: number;
}) {
  const c = chartChrome(dark);
  const byDate = new Map(rows.map((r) => [r.date, r]));
  // Every day of the month, so gaps (no sales) read as zero, not as missing.
  const data = monthDates(year, month).map((date) => ({
    date,
    day: Number(date.slice(8)),
    gross: byDate.get(date)?.gross ?? 0,
    net: byDate.get(date)?.net ?? 0,
  }));
  return (
    <ResponsiveContainer width="100%" height={320}>
      <BarChart data={data} barGap={2} maxBarSize={28}>
        <CartesianGrid vertical={false} stroke={c.grid} />
        <XAxis dataKey="day" tick={{ fill: c.axis, fontSize: 12 }} stroke={c.grid} />
        <YAxis
          tick={{ fill: c.axis, fontSize: 12 }}
          stroke={c.grid}
          tickFormatter={(v: number) => pesoShort(v)}
          width={72}
        />
        <ReferenceLine y={0} stroke={c.axis} />
        <Tooltip
          cursor={{ fill: dark ? '#27272a' : '#f4f4f5' }}
          labelFormatter={(_, payload) => {
            const date = payload?.[0]?.payload?.date as string | undefined;
            return date ? dayLabel(date) : '';
          }}
          formatter={(value, name) => [typeof value === 'number' ? peso(value) : '', name]}
          contentStyle={{ background: c.surface, border: `1px solid ${c.grid}`, borderRadius: 6 }}
          labelStyle={{ color: c.text, fontWeight: 600 }}
          itemStyle={{ color: c.text }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendText(c.axis)} />
        <Bar dataKey="gross" name="Gross" fill={series[0]} radius={[4, 4, 0, 0]} />
        <Bar dataKey="net" name="Net" fill={series[2]} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

// ── Mode of payment ─────────────────────────────────────────────────────────

function ModeTable({ days, modes }: { days: DailyModeTally[]; modes: string[] }) {
  const totals = Object.fromEntries(
    modes.map((m) => [
      m,
      days.reduce(
        (t, d) => ({
          count: t.count + (d.modes[m]?.count ?? 0),
          amount: t.amount + (d.modes[m]?.amount ?? 0),
        }),
        { count: 0, amount: 0 },
      ),
    ]),
  );
  const grand = days.reduce((t, d) => ({ count: t.count + d.count, amount: t.amount + d.amount }), {
    count: 0,
    amount: 0,
  });
  const cell = (v?: { count: number; amount: number }) =>
    v ? (
      <>
        {peso(v.amount)}
        <span className="ml-1 text-xs text-zinc-500">×{v.count}</span>
      </>
    ) : (
      <span className="text-zinc-400">—</span>
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-zinc-200 bg-zinc-50 text-left dark:border-zinc-800 dark:bg-zinc-800/50">
            <th className={th}>Date</th>
            {modes.map((m) => (
              <th key={m} className={`${th} text-right`}>
                {m}
              </th>
            ))}
            <th className={`${th} text-right`}>Total</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date} className="border-b border-zinc-100 dark:border-zinc-800">
              <td className={`${td} whitespace-nowrap`}>{dayLabel(d.date)}</td>
              {modes.map((m) => (
                <td key={m} className={`${td} whitespace-nowrap text-right`}>
                  {cell(d.modes[m])}
                </td>
              ))}
              <td className={`${td} whitespace-nowrap text-right font-medium`}>{cell(d)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className={td}>Month total</td>
            {modes.map((m) => (
              <td key={m} className={`${td} whitespace-nowrap text-right`}>
                {cell(totals[m])}
              </td>
            ))}
            <td className={`${td} whitespace-nowrap text-right`}>{cell(grand)}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-2 text-xs text-zinc-500">×n = number of payments.</p>
    </div>
  );
}

function ModeCalendar({
  days,
  modes,
  color,
  year,
  month,
}: {
  days: DailyModeTally[];
  modes: string[];
  color: (mode: string) => string | undefined;
  year: number;
  month: number;
}) {
  const byDate = new Map(days.map((d) => [d.date, d]));
  return (
    <CalendarGrid
      year={year}
      month={month}
      render={(date) => {
        const d = byDate.get(date);
        if (!d) return null;
        return (
          <ul className="space-y-0.5">
            {modes
              .filter((m) => d.modes[m])
              .map((m) => (
                <li key={m} className="flex items-center justify-between gap-1">
                  <span className="flex min-w-0 items-center gap-1 text-zinc-600 dark:text-zinc-400">
                    <span
                      aria-hidden="true"
                      className="size-2 shrink-0 rounded-full"
                      style={{ background: color(m) }}
                    />
                    <span className="truncate">{m}</span>
                  </span>
                  <span className="whitespace-nowrap text-zinc-800 dark:text-zinc-200">
                    {pesoShort(d.modes[m]?.amount ?? 0)}
                    <span className="ml-0.5 text-zinc-500">×{d.modes[m]?.count}</span>
                  </span>
                </li>
              ))}
            <li className="flex justify-between gap-1 border-t border-zinc-200 pt-0.5 font-semibold dark:border-zinc-800">
              <span className="text-zinc-500">Total</span>
              <span className="text-zinc-900 dark:text-zinc-100">
                {pesoShort(d.amount)}
                <span className="ml-0.5 font-normal text-zinc-500">×{d.count}</span>
              </span>
            </li>
          </ul>
        );
      }}
    />
  );
}

function ModeGraph({
  days,
  modes,
  color,
  dark,
  year,
  month,
}: {
  days: DailyModeTally[];
  modes: string[];
  color: (mode: string) => string | undefined;
  dark: boolean;
  year: number;
  month: number;
}) {
  const c = chartChrome(dark);
  const byDate = new Map(days.map((d) => [d.date, d]));
  const data = monthDates(year, month).map((date) => {
    const d = byDate.get(date);
    return {
      date,
      day: Number(date.slice(8)),
      ...Object.fromEntries(modes.map((m) => [m, d?.modes[m]?.amount ?? 0])),
      counts: d?.modes ?? {},
    };
  });
  return (
    <ResponsiveContainer width="100%" height={320}>
      <BarChart data={data} maxBarSize={28}>
        <CartesianGrid vertical={false} stroke={c.grid} />
        <XAxis dataKey="day" tick={{ fill: c.axis, fontSize: 12 }} stroke={c.grid} />
        <YAxis
          tick={{ fill: c.axis, fontSize: 12 }}
          stroke={c.grid}
          tickFormatter={(v: number) => pesoShort(v)}
          width={72}
        />
        <Tooltip
          cursor={{ fill: dark ? '#27272a' : '#f4f4f5' }}
          labelFormatter={(_, payload) => {
            const date = payload?.[0]?.payload?.date as string | undefined;
            return date ? dayLabel(date) : '';
          }}
          formatter={(value, name, item) => {
            const n = (item?.payload?.counts as DailyModeTally['modes'] | undefined)?.[String(name)]
              ?.count;
            if (typeof value !== 'number' || !value) return [null, null];
            return [`${peso(value)}${n ? ` ×${n}` : ''}`, name];
          }}
          contentStyle={{ background: c.surface, border: `1px solid ${c.grid}`, borderRadius: 6 }}
          labelStyle={{ color: c.text, fontWeight: 600 }}
          itemStyle={{ color: c.text }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} formatter={legendText(c.axis)} />
        {modes.map((m) => (
          <Bar
            key={m}
            dataKey={m}
            name={m}
            stackId="modes"
            fill={color(m)}
            stroke={c.surface}
            strokeWidth={1}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
