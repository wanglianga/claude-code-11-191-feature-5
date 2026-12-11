/**
 * 限时练习、返回时立即核验、唯一正式回执。
 *
 * 对应题述缺陷与验收要求：
 * 1. 计时以「确认开始」时写入本机的绝对截止时刻为准（Date.now()），
 *    每次显示都由 deadline - now 重算，不做“每秒减一”的本地计数。
 *    页面被切到后台、被浏览器冻结、离开期间到时，恢复后第一帧即得到正确剩时。
 * 2. 交卷资格在绘制时由 Date.now() 计算，点击时再复核；到时后按钮禁用，
 *    即使按钮状态尚未刷新，写入前仍会拒绝，不会“短暂出现能交卷的按钮”。
 * 3. 首个在时限内成功落库的答案生成唯一正式回执（每个题号一个
 *    wb:receipt:v1:<题号> 键）。之后的提交（含另一标签页迟到提交）只读取原回执，
 *    绝不覆盖。成功与否以回执已在 localStorage 中可靠保存为准，与是否已渲染无关。
 * 4. 跨标签页用“带过期时间的 localStorage 租约”协调提交：持锁页若在落库前被挂起，
 *    另一页最多等一个租约（300ms）即可接管，不会一直等到时限结束。
 * 5. 持锁页落库前会复核租约仍归自己且未过期；挂起恢复后发现租约失效就放弃写入，
 *    改读回执，避免迟到的写入覆盖已保存的原回执。
 */
import type { QuestionKey } from "../data/lessons";
import { wbMetrics } from "./metrics";
import {
  LOCK_PREFIX,
  PRACTICE_PREFIX,
  RECEIPT_PREFIX,
  SUBMIT_MIRROR_PREFIX,
  SUBMISSIONS_KEY,
} from "./keys";
import { emitChange, type Student, type SubmissionRecord } from "./storage";

export const DEFAULT_LIMIT_SECONDS = 12;
/** 点击后短暂汇总并发点击，并形成“已点击、尚未落库”的可测窗口。 */
export const SUBMIT_INTENT_MS = 80;
/** 提交租约：持锁页被冻结时，另一页最多等这么久即可接管。 */
export const LOCK_LEASE_MS = 300;
/** 租约刚拿到后的极短稳定窗：让同一瞬间另一页的在途写入先落地，再复核一次。 */
export const LOCK_SETTLE_MS = 100;
/** 找锁硬上限（远小于限时时长），确保不会“一直等到超时”。 */
export const LOCK_MAX_WAIT_MS = 3000;
/** 提交窗口硬上限（绝对钳制）：任何等待都不会超过这个时长。 */
export const SUBMIT_WINDOW_CAP_MS = 4000;

export interface PracticeState {
  key: QuestionKey;
  startedAt: number;
  durationMs: number;
  /** 绝对截止时刻（Date.now() 时钟） */
  deadline: number;
  sessionId: string;
}

export interface ReceiptRecord {
  key: QuestionKey;
  /** 唯一回执号；每个题号只保留一条 */
  receiptId: string;
  text: string;
  /** 落库时刻（Date.now） */
  at: number;
  studentId?: string;
  studentName?: string;
  sessionId?: string;
  sourceTab: string;
}

export type SubmitStatus =
  | "saved"
  | "adopted"
  | "expired"
  | "not-started"
  | "empty"
  | "busy"
  | "storage-error";

export interface SubmitOutcome {
  status: SubmitStatus;
  receipt: ReceiptRecord | null;
  /** 从点击到得到最终回执（或拒绝）的等待毫秒数 */
  waitedMs: number;
  /** 本次点击是否由本页首次落库 */
  won: boolean;
}

interface LockRecord {
  tabId: string;
  expiresAt: number;
  at: number;
}

const TAB_ID_KEY = "wb:tab-id:v1";

export function practiceKey(key: QuestionKey): string {
  return PRACTICE_PREFIX + key;
}
export function receiptKey(key: QuestionKey): string {
  return RECEIPT_PREFIX + key;
}
export function lockKey(key: QuestionKey): string {
  return LOCK_PREFIX + key;
}
/** 公开样本限时键：值为绝对截止时刻（Date.now 毫秒），便于旧核对脚本兼容。 */
export function limitKey(key: QuestionKey): string {
  return "practice-limit:" + key;
}
export function countKey(key: QuestionKey): string {
  return "practice-count:" + key;
}

export function getTabId(): string {
  try {
    let id = window.sessionStorage.getItem(TAB_ID_KEY);
    if (!id) {
      id = makeId("tab");
      window.sessionStorage.setItem(TAB_ID_KEY, id);
    }
    return id;
  } catch {
    return makeId("tab");
  }
}

function makeId(prefix: string): string {
  try {
    if (typeof crypto !== "undefined" && "randomUUID" in crypto) return `${prefix}-${crypto.randomUUID()}`;
  } catch {
    /* ignore */
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function readJson<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export function loadPractice(key: QuestionKey): PracticeState | null {
  const state = readJson<PracticeState>(practiceKey(key));
  if (!state || typeof state.deadline !== "number" || typeof state.startedAt !== "number") return null;
  return state;
}

/** 确认开始：从此刻起算，绝对截止时刻写入本机，跨标签页共享。 */
export function startPractice(key: QuestionKey, durationMs: number): PracticeState {
  const existing = loadPractice(key);
  if (existing) return existing;
  const startedAt = Date.now();
  const state: PracticeState = {
    key,
    startedAt,
    durationMs,
    deadline: startedAt + durationMs,
    sessionId: makeId("session"),
  };
  try {
    window.localStorage.setItem(practiceKey(key), JSON.stringify(state));
    window.localStorage.setItem(limitKey(key), String(state.deadline));
  } catch {
    /* ignore */
  }
  wbMetrics.event("timed:start", { key, startedAt, durationMs, deadline: state.deadline, sessionId: state.sessionId });
  emitChange("practice:" + key);
  return state;
}

export function remainingMs(state: PracticeState | null, now = Date.now()): number {
  if (!state) return 0;
  return Math.max(0, state.deadline - now);
}

export function isExpired(state: PracticeState | null, now = Date.now()): boolean {
  return !!state && now >= state.deadline;
}

export function formatRemaining(state: PracticeState | null, now = Date.now()): string {
  if (!state) return "尚未开始";
  const left = remainingMs(state, now);
  if (left <= 0) return "本次已到时";
  return `剩余 ${Math.ceil(left / 1000)} 秒`;
}

export function loadReceipt(key: QuestionKey): ReceiptRecord | null {
  const receipt = readJson<ReceiptRecord>(receiptKey(key));
  if (!receipt || typeof receipt.receiptId !== "string" || typeof receipt.text !== "string") return null;
  return receipt;
}

function readLock(key: QuestionKey): LockRecord | null {
  const lock = readJson<LockRecord>(lockKey(key));
  if (!lock || typeof lock.tabId !== "string" || typeof lock.expiresAt !== "number") return null;
  return lock;
}

function tryAcquireLock(key: QuestionKey, tabId: string, leaseMs: number): boolean {
  const now = Date.now();
  const current = readLock(key);
  if (current && current.expiresAt > now && current.tabId !== tabId) return false;
  const record: LockRecord = { tabId, expiresAt: now + leaseMs, at: now };
  try {
    window.localStorage.setItem(lockKey(key), JSON.stringify(record));
  } catch {
    return false;
  }
  const after = readLock(key);
  return !!after && after.tabId === tabId && after.expiresAt > now;
}

function lockIsMine(key: QuestionKey, tabId: string): boolean {
  const current = readLock(key);
  return !!current && current.tabId === tabId && current.expiresAt > Date.now();
}

function releaseLock(key: QuestionKey, tabId: string): void {
  const current = readLock(key);
  if (current && current.tabId === tabId) {
    try {
      window.localStorage.removeItem(lockKey(key));
    } catch {
      /* ignore */
    }
  }
}

function backoffMs(tabId: string): number {
  let hash = 0;
  for (let i = 0; i < tabId.length; i += 1) hash = (hash * 31 + tabId.charCodeAt(i)) | 0;
  return 10 + (Math.abs(hash) % 11); // 10–20ms，降低两页同时轮询的碰撞
}

interface AcquireResult {
  kind: "acquired" | "receipt" | "expired" | "timeout";
  receipt?: ReceiptRecord;
}

async function acquireLock(key: QuestionKey, tabId: string, practiceDeadline: number, windowEnd: number): Promise<AcquireResult> {
  const started = performance.now();
  for (;;) {
    const existing = loadReceipt(key);
    if (existing) return { kind: "receipt", receipt: existing };
    if (Date.now() >= practiceDeadline) return { kind: "expired" };
    if (tryAcquireLock(key, tabId, LOCK_LEASE_MS)) return { kind: "acquired" };
    if (Date.now() >= windowEnd || performance.now() - started > LOCK_MAX_WAIT_MS) return { kind: "timeout" };
    await sleep(backoffMs(tabId));
  }
}

function ensureSubmissionRecord(receipt: ReceiptRecord, title: string): void {
  try {
    const raw = window.localStorage.getItem(SUBMISSIONS_KEY);
    const all = raw ? (JSON.parse(raw) as SubmissionRecord[]) : [];
    const list = Array.isArray(all) ? all : [];
    if (list.some((r) => r.receiptId === receipt.receiptId)) return;
    const record: SubmissionRecord = {
      key: receipt.key,
      title,
      text: receipt.text,
      at: receipt.at,
      studentId: receipt.studentId,
      studentName: receipt.studentName,
      receiptId: receipt.receiptId,
    };
    list.unshift(record);
    window.localStorage.setItem(SUBMISSIONS_KEY, JSON.stringify(list.slice(0, 50)));
  } catch {
    /* 历史记录是附加信息；回执本身已落库即视为成功 */
  }
}

/**
 * 限时交卷：唯一正式回执 + 跨标签页租约。
 * 返回的 receipt 始终是存储中的权威回执（可能是本页写入，也可能是另一页先写入的原回执）。
 * 所有等待都受 practice.deadline 与 SUBMIT_WINDOW_CAP_MS 双重钳制。
 */
export async function submitTimed(options: {
  key: QuestionKey;
  title: string;
  text: string;
  student: Student | null;
  practice: PracticeState;
}): Promise<SubmitOutcome> {
  const { key, title, text, student, practice } = options;
  const tabId = getTabId();
  const t0 = performance.now();
  const windowEnd = Math.min(practice.deadline, Date.now() + SUBMIT_WINDOW_CAP_MS);
  wbMetrics.event("submit:click", { key, sourceTab: tabId, clickedAt: Date.now(), deadline: practice.deadline, windowEnd });

  const finish = (status: SubmitStatus, receipt: ReceiptRecord | null, won = false): SubmitOutcome => {
    const waitedMs = performance.now() - t0;
    wbMetrics.event("submit:result", { key, status, won, waitedMs: Math.round(waitedMs), receiptId: receipt?.receiptId ?? null });
    return { status, receipt, waitedMs, won };
  };

  const early = loadReceipt(key);
  if (early) {
    ensureSubmissionRecord(early, title);
    return finish("adopted", early);
  }

  if (!text.trim()) return finish("empty", null);
  if (Date.now() >= practice.deadline) return finish("expired", null);

  // “已点击、尚未落库”窗口：允许挂起测试与并发点击汇总。
  await sleep(SUBMIT_INTENT_MS);

  const afterIntent = loadReceipt(key);
  if (afterIntent) {
    ensureSubmissionRecord(afterIntent, title);
    return finish("adopted", afterIntent);
  }

  let lastKind: AcquireResult["kind"] = "timeout";
  for (let attempt = 0; attempt < 4 && Date.now() < windowEnd; attempt += 1) {
    const acquired = await acquireLock(key, tabId, practice.deadline, windowEnd);
    lastKind = acquired.kind;
    if (acquired.kind === "receipt" && acquired.receipt) {
      ensureSubmissionRecord(acquired.receipt, title);
      return finish("adopted", acquired.receipt);
    }
    if (acquired.kind === "expired") break;
    if (acquired.kind !== "acquired") continue;

    try {
      // 租约稳定窗：给“另一页刚拿到同一时刻租约、正在写回执”的在途写入落地。
      await sleep(LOCK_SETTLE_MS);
      // 挂起恢复后租约可能已过期或被另一页接管：此时绝不再写，改读回执/重试。
      if (!lockIsMine(key, tabId)) {
        const existing = loadReceipt(key);
        if (existing) {
          ensureSubmissionRecord(existing, title);
          return finish("adopted", existing);
        }
        // 租约已被接管却还没有回执：本次点击不落库，交给新一轮找锁/原回执。
        lastKind = "timeout";
        continue;
      }
      const again = loadReceipt(key);
      if (again) {
        ensureSubmissionRecord(again, title);
        return finish("adopted", again);
      }
      const now = Date.now();
      if (now >= practice.deadline) return finish("expired", null);

      const receipt: ReceiptRecord = {
        key,
        receiptId: makeId("receipt"),
        text,
        at: now,
        studentId: student?.id,
        studentName: student?.name,
        sessionId: practice.sessionId,
        sourceTab: tabId,
      };
      try {
        window.localStorage.setItem(receiptKey(key), JSON.stringify(receipt));
      } catch {
        return finish("storage-error", null);
      }
      // 同步读回确认：以“已在浏览器内可靠保存”为准，而不是以是否已渲染为准。
      const stored = loadReceipt(key);
      if (!stored || stored.receiptId !== receipt.receiptId) {
        if (stored) {
          ensureSubmissionRecord(stored, title);
          return finish("adopted", stored);
        }
        return finish("storage-error", null);
      }
      // 回执已落库 = 成功。以下为兼容镜像与历史，失败不影响回执有效性。
      try {
        window.localStorage.setItem(SUBMIT_MIRROR_PREFIX + key, `${key} | ${text}`);
        const prior = Number(window.localStorage.getItem(countKey(key)) ?? 0);
        window.localStorage.setItem(countKey(key), String((Number.isFinite(prior) ? prior : 0) + 1));
      } catch {
        /* ignore */
      }
      ensureSubmissionRecord(receipt, title);
      wbMetrics.mark(`receipt:saved:${key}`);
      emitChange("receipt:" + key);
      return finish("saved", receipt, true);
    } finally {
      releaseLock(key, tabId);
    }
  }
  return finish(lastKind === "expired" ? "expired" : "busy", null);
}

/** 非限时练习沿用原有行为：允许多次提交并进入核对历史。 */
export function submitUntimed(options: {
  key: QuestionKey;
  title: string;
  text: string;
  student: Student | null;
}): ReceiptRecord {
  const { key, title, text, student } = options;
  const now = Date.now();
  const receipt: ReceiptRecord = {
    key,
    receiptId: makeId("submit"),
    text,
    at: now,
    studentId: student?.id,
    studentName: student?.name,
    sourceTab: getTabId(),
  };
  const record: SubmissionRecord = {
    key,
    title,
    text,
    at: now,
    studentId: student?.id,
    studentName: student?.name,
    receiptId: receipt.receiptId,
  };
  try {
    const raw = window.localStorage.getItem(SUBMISSIONS_KEY);
    const all = raw ? (JSON.parse(raw) as SubmissionRecord[]) : [];
    const list = Array.isArray(all) ? all : [];
    list.unshift(record);
    window.localStorage.setItem(SUBMISSIONS_KEY, JSON.stringify(list.slice(0, 50)));
    window.localStorage.setItem(SUBMIT_MIRROR_PREFIX + key, `${key} | ${text}`);
    const prior = Number(window.localStorage.getItem(countKey(key)) ?? 0);
    window.localStorage.setItem(countKey(key), String((Number.isFinite(prior) ? prior : 0) + 1));
  } catch {
    /* ignore */
  }
  wbMetrics.event("submitted", { key, chars: text.length, student: student?.id ?? null, receiptId: receipt.receiptId });
  emitChange("submission:" + key);
  return receipt;
}
