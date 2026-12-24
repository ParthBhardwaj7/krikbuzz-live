type Labels = Record<string, string>;
const text = (l: Labels) => Object.entries(l).map(([k, v]) => `${k}="${v}"`).join(',');
const counters = new Map<string, Map<string, number>>();
/** Adds one to a counter, for example count('llm_calls_total', { feature, provider, outcome }). */
export function count(name: string, l: Labels = {}, by = 1) {
  const series = counters.get(name) ?? counters.set(name, new Map()).get(name)!;
  series.set(text(l), (series.get(text(l)) ?? 0) + by);
}

const EDGES: Record<string, number[]> = { ball_fanout_latency_ms: [5, 10, 25, 50, 100, 250, 1000], ball_gap_ms: [1000, 2000, 2600, 2800, 3000, 5000], http_request_duration_ms: [5, 25, 100, 500, 2000, 5000] };
const histograms = new Map<string, Map<string, { buckets: number[]; sum: number; n: number }>>();
/** Adds one measurement to a histogram. */
export function observe(name: string, value: number, l: Labels = {}) {
  const series = histograms.get(name) ?? histograms.set(name, new Map()).get(name)!;
  const h = series.get(text(l)) ?? series.set(text(l), { buckets: EDGES[name].map(() => 0), sum: 0, n: 0 }).get(text(l))!;
  EDGES[name].forEach((e, i) => { if (value <= e) h.buckets[i]++; });
  h.sum += value; h.n++;
}
export function metricLines() {
  const out: string[] = [];
  const at = (l: string) => (l ? `{${l}}` : '');
  for (const [name, series] of histograms) {
    out.push(`# TYPE ${name} histogram`);
    for (const [l, h] of series) {
      const more = l ? `${l},` : '';
      EDGES[name].forEach((e, i) => out.push(`${name}_bucket{${more}le="${e}"} ${h.buckets[i]}`));
      out.push(`${name}_bucket{${more}le="+Inf"} ${h.n}`, `${name}_sum${at(l)} ${Math.round(h.sum)}`, `${name}_count${at(l)} ${h.n}`);
    }
  }
  for (const [name, series] of counters) out.push(`# TYPE ${name} counter`, ...[...series].map(([l, v]) => `${name}${at(l)} ${v}`));
  return out;
}
