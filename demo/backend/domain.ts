import { randomBytes, randomInt } from 'node:crypto';
import { parse } from 'csv-parse/sync';
import type { Repository } from './data/repository.ts';
export { randomInt };
export type Row = Record<string, any>;
export interface Home {
  repo: Repository;
  mount_origin: number[];
  _catalog: Row | null;
  pending_confirms: Row;
}
export class Problem extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export const token = (bytes: number) => randomBytes(bytes).toString('hex');
export const SEASONS = ['春', '夏', '秋', '冬'],
  ZONE_TYPES = ['public', 'rest', 'work', 'guest'];
export const good_id = (v: any) =>
  typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v) && !Object.hasOwn(Object.prototype, v);
export const good_name = (v: any) => typeof v === 'string' && v.trim().length > 0 && v.trim().length <= 70;
export const is_num = (v: any, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max;
export const is_point = (v: any) =>
  Array.isArray(v) && v.length === 2 && v.every((x) => is_num(x, -20000, 20000));
export const is_polygon = (v: any) =>
  Array.isArray(v) && v.length >= 3 && v.length <= 120 && v.every(is_point);
export function point_in_poly(x: number, y: number, poly: number[][]) {
  let odd = false;
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = poly[i],
      [c, d] = poly[(i + 1) % poly.length];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) odd = !odd;
  }
  return odd;
}
export function segment_distance_to_box(a: number[], b: number[], cx: number, cy: number) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((cx - a[0]) * dx + (cy - a[1]) * dy) / len)) : 0;
  return Math.hypot(cx - a[0] - dx * t, cy - a[1] - dy * t);
}
export const distance_to_edges = (x: number, y: number, p: number[][]) =>
  Math.min(...p.map((a, i) => segment_distance_to_box(a, p[(i + 1) % p.length], x, y)));
export function room_for_item(plan: Row, item: Row): Row | null {
  return plan.rooms.find((r: Row) => point_in_poly(item.x, item.y, r.p)) ?? null;
}
export function isRow(x: any): x is Row {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}
export function size(x: any): number {
  return x?.length ?? x?.size ?? Object.keys(x ?? {}).length;
}
export function hasValue(x: any): boolean {
  return !!x && (typeof x !== 'object' || size(x) > 0);
}
export function contains(container: any, key: any): boolean {
  if (container instanceof Set) return container.has(key);
  if (Array.isArray(container) || typeof container === 'string') return container.includes(key);
  return !!container && Object.hasOwn(container, key);
}
export function take(obj: Row, k: string) {
  const val = obj[k];
  delete obj[k];
  return val ?? null;
}
export function clearKeys(obj: Row) {
  for (const k of Object.keys(obj)) delete obj[k];
}
export function sequence(obj: any): any[] {
  return Array.isArray(obj) || obj instanceof Set ? [...obj] : Object.keys(obj);
}
export const entries = (obj: Row): [string, any][] => Object.entries(obj);
export const enumerate = (arr: any[], start = 0): [number, any][] => arr.map((a, i) => [i + start, a]);
export const zip = (a: number[], b: number[]) => a.map((n, i) => [n, b[i]]);
export function sortBy(items: any[], key: (x: any) => any) {
  return [...items].sort((a, b) => Number(key(a)) - Number(key(b)));
}
export const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
export function numeric(x: any) {
  const n = Number(x);
  if (!Number.isFinite(n) || x == null || x === '') throw new Problem('触发阈值必须为数字。');
  return n;
}
export const integer = (x: any) => Math.trunc(numeric(x));
export function round(x: number, digits = 0) {
  const scale = 10 ** digits,
    n = x * scale;
  const rounded = Math.round(n);
  return (Math.abs(rounded - n) === 0.5 && rounded % 2 !== 0 ? rounded - 1 : rounded) / scale;
}
export function parseCsv(data: string) {
  let fieldnames: string[] = [];
  const rows = parse(data, {
    bom: true,
    columns: (cols: string[]) => (fieldnames = cols),
    skip_empty_lines: true,
  });
  return Object.assign(rows, { fieldnames });
}
export const exportCsv = (rows: unknown[][]) =>
  rows
    .map(
      (row) =>
        row
          .map((v) => {
            const s = String(v ?? '');
            return /[",\r\n]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
          })
          .join(',') + '\r\n',
    )
    .join('');
