// Inquiry queries shared by the /api/admin/inquiries endpoints (spec M15).
import { inquiryStatusLabel, isInquiryStatus } from "../../src/lib/admin/inquiry-status.js";

export const PAGE_SIZE = 20;
export const EXPORT_MAX_ROWS = 10000;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Start of a Taiwan calendar day in ms, or NaN.
const taipeiDayStart = (value) => (DATE_PATTERN.test(value) ? Date.parse(`${value}T00:00:00+08:00`) : NaN);
const escapeLike = (value) => value.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Filters from the query string: status, service, from / to (YYYY-MM-DD, Taiwan time, inclusive), q (keyword in
 * name, contact details or message). Returns { clause, binds, filters } or { error }.
 */
export function buildInquiryFilter(params) {
  const where = [];
  const binds = [];
  const filters = {};

  const status = params.get("status") || "";
  if (status) {
    if (status === "open") where.push("status NOT IN ('closed', 'no_follow_up')");
    else if (isInquiryStatus(status)) {
      where.push("status = ?");
      binds.push(status);
    } else return { error: "狀態條件有誤" };
    filters.status = status;
  }
  const service = params.get("service") || "";
  if (service) {
    if (service.length > 40) return { error: "服務條件有誤" };
    where.push("service = ?");
    binds.push(service);
    filters.service = service;
  }
  for (const [name, op, offset] of [
    ["from", ">=", 0],
    ["to", "<", DAY_MS],
  ]) {
    const value = params.get(name) || "";
    if (!value) continue;
    const start = taipeiDayStart(value);
    if (!Number.isFinite(start)) return { error: "日期格式有誤" };
    where.push(`created_at ${op} ?`);
    binds.push(start + offset);
    filters[name] = value;
  }
  const q = (params.get("q") || "").trim();
  if (q) {
    if (q.length > 100) return { error: "關鍵字最多 100 字" };
    const like = `%${escapeLike(q)}%`;
    where.push("(name LIKE ? ESCAPE '\\' OR contact_value LIKE ? ESCAPE '\\' OR message LIKE ? ESCAPE '\\')");
    binds.push(like, like, like);
    filters.q = q;
  }
  return { clause: where.length ? `WHERE ${where.join(" AND ")}` : "", binds, filters };
}

export const toListItem = (row) => ({
  id: row.id,
  createdAt: row.created_at,
  name: row.name,
  service: row.service,
  contactMethod: row.contact_method,
  status: row.status,
  statusLabel: inquiryStatusLabel(row.status),
  emailSent: row.email_sent === 1,
});

export const toDetail = (row) => ({
  ...toListItem(row),
  contactValue: row.contact_value,
  message: row.message,
  closedAt: row.closed_at,
});

export async function findInquiry(env, id) {
  return env.DB.prepare("SELECT * FROM inquiries WHERE id = ?").bind(id).first();
}

/** Positive integer id from the route param, or null. */
export function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 && String(id) === String(value) ? id : null;
}

export async function countUnhandled(env) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM inquiries WHERE status = 'new'").first();
  return row?.n ?? 0;
}

// ---------- CSV ----------
// Cells starting with = + - @ (or tab / CR) are prefixed with ' so spreadsheet apps do not run them as formulas.
const csvCell = (value) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const formatTaipei = (ms) => {
  if (!ms) return "";
  const d = new Date(ms + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 16).replace("T", " ");
};

export const CSV_HEADER = ["編號", "時間", "稱呼", "想詢問的服務", "偏好的聯絡方式", "聯絡資料", "想聊的方向", "狀態", "通知信", "結案時間"];

/** UTF-8 BOM + CRLF rows (Excel opens Chinese correctly). */
export function toCsv(rows) {
  const lines = [CSV_HEADER, ...rows.map((r) => [
    r.id,
    formatTaipei(r.created_at),
    r.name,
    r.service,
    r.contact_method,
    r.contact_value,
    r.message,
    inquiryStatusLabel(r.status),
    r.email_sent === 1 ? "已寄出" : "未寄出",
    formatTaipei(r.closed_at),
  ])];
  return `﻿${lines.map((cells) => cells.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
