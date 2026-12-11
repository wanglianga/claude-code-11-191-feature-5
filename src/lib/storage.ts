/**
 * 本机持久化：
 * - 草稿键沿用公开样本约定 `practice-draft:<题号>`，值为纯文本，
 *   甲册 A19 与乙册 B19 即使同号也天然分键，绝不共用可变当前题变量。
 * - 提交镜像沿用 `practice-submitted:<题号>` = `<题号> | <答案>`；
 *   另存完整历史 `wb:submissions:v1` 供“核对已交答案”面板使用。
 * - 限时练习与唯一正式回执见 practice.ts（`wb:practice:v1:*`、`wb:receipt:v1:*`）。
 */
import type { QuestionKey } from "../data/lessons";
import { DRAFT_PREFIX, STORE_CHANGE_EVENT, STUDENT_KEY, SUBMISSIONS_KEY, SUBMIT_MIRROR_PREFIX, LOCK_PREFIX, PRACTICE_PREFIX, RECEIPT_PREFIX } from "./keys";

export { DRAFT_PREFIX, SUBMIT_MIRROR_PREFIX, SUBMISSIONS_KEY, STUDENT_KEY, STORE_CHANGE_EVENT };

export interface Student {
  id: string;
  name: string;
  device: string;
}

export interface SubmissionRecord {
  key: QuestionKey;
  title: string;
  text: string;
  at: number;
  studentId?: string;
  studentName?: string;
  /** 限时练习的唯一正式回执号；非限时提交也由提交函数生成。 */
  receiptId?: string;
}

export function emitChange(key: string): void {
  window.dispatchEvent(new CustomEvent(STORE_CHANGE_EVENT, { detail: { key } }));
}

export function draftKey(key: QuestionKey): string {
  return DRAFT_PREFIX + key;
}

export function loadDraft(key: QuestionKey): string {
  try {
    return window.localStorage.getItem(draftKey(key)) ?? "";
  } catch {
    return "";
  }
}

export function saveDraft(key: QuestionKey, text: string): void {
  try {
    window.localStorage.setItem(draftKey(key), text);
    window.localStorage.setItem(
      `wb:draft-meta:${key}`,
      JSON.stringify({ updatedAt: new Date().toISOString(), length: text.length }),
    );
  } catch {
    /* 隐私模式等场景下落库失败不应阻断书写 */
  }
  emitChange("draft:" + key);
}

export function loadDraftMeta(key: QuestionKey): { updatedAt?: string; length: number } | null {
  try {
    const raw = window.localStorage.getItem(`wb:draft-meta:${key}`);
    return raw ? (JSON.parse(raw) as { updatedAt?: string; length: number }) : null;
  } catch {
    return null;
  }
}

export function listSubmissions(): SubmissionRecord[] {
  try {
    const raw = window.localStorage.getItem(SUBMISSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SubmissionRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function latestSubmission(key: QuestionKey): SubmissionRecord | null {
  const all = listSubmissions().filter((r) => r.key === key);
  return all.length ? all[0] : null; // 写入时新记录 unshift 到队首
}

export function getStudent(): Student | null {
  try {
    const raw = window.localStorage.getItem(STUDENT_KEY);
    return raw ? (JSON.parse(raw) as Student) : null;
  } catch {
    return null;
  }
}

export function setStudent(student: Student | null): void {
  try {
    if (student) window.localStorage.setItem(STUDENT_KEY, JSON.stringify(student));
    else window.localStorage.removeItem(STUDENT_KEY);
  } catch {
    /* ignore */
  }
  emitChange("student");
}

/** 订阅本页存储变化（含跨标签 storage 事件），返回取消订阅函数。 */
export function subscribeStore(listener: () => void): () => void {
  const onLocal = () => listener();
  const onStorage = (e: StorageEvent) => {
    if (!e.key) {
      listener();
      return;
    }
    if (
      e.key.startsWith(DRAFT_PREFIX) ||
      e.key.startsWith(PRACTICE_PREFIX) ||
      e.key.startsWith(RECEIPT_PREFIX) ||
      e.key.startsWith(LOCK_PREFIX) ||
      e.key === SUBMISSIONS_KEY ||
      e.key === STUDENT_KEY
    ) {
      listener();
    }
  };
  window.addEventListener(STORE_CHANGE_EVENT, onLocal);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(STORE_CHANGE_EVENT, onLocal);
    window.removeEventListener("storage", onStorage);
  };
}
