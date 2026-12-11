/**
 * 本机存储键集中定义。
 *
 * 公开样本约定（兼容旧版核对脚本）：
 *   practice-draft:<题号>        草稿纯文本
 *   practice-submitted:<题号>    提交镜像 "<题号> | <答案>"
 *
 * 本交付新增（v1 命名空间）：
 *   wb:practice:v1:<题号>        限时练习（开始时刻 / 时长 / 绝对截止时刻）
 *   wb:receipt:v1:<题号>         唯一正式回执（首次成功提交后只读）
 *   wb:submit-lock:v1:<题号>     跨标签页提交租约（带过期时间，避免被挂起页死锁）
 */
export const DRAFT_PREFIX = "practice-draft:";
export const SUBMIT_MIRROR_PREFIX = "practice-submitted:";
export const SUBMISSIONS_KEY = "wb:submissions:v1";
export const STUDENT_KEY = "wb:student:v1";
export const STORE_CHANGE_EVENT = "wb-store-change";

export const PRACTICE_PREFIX = "wb:practice:v1:";
export const RECEIPT_PREFIX = "wb:receipt:v1:";
export const LOCK_PREFIX = "wb:submit-lock:v1:";
