import { useCallback, useEffect, useRef, useState } from "react";
import FigureViewer from "./FigureViewer";
import { QUESTIONS, type LessonJson, type QuestionKey } from "../data/lessons";
import { loadDraft, saveDraft, type Student } from "../lib/storage";
import {
  DEFAULT_LIMIT_SECONDS,
  SUBMIT_INTENT_MS,
  formatRemaining,
  isExpired,
  loadPractice,
  loadReceipt,
  startPractice,
  submitTimed,
  submitUntimed,
  type PracticeState,
  type ReceiptRecord,
  type SubmitOutcome,
} from "../lib/practice";
import { useStoreTick } from "../lib/useStoreTick";
import { wbMetrics } from "../lib/metrics";

interface Props {
  questionKey: QuestionKey;
  student: Student | null;
  /** ?timed=1：开启限时练习（12 秒，从“确认开始”起算） */
  timed: boolean;
}

interface InputLatency {
  last: number;
  max: number;
  samples: number;
}

/**
 * 单题答题视图。App 以 key={questionKey} 挂载本组件：
 * 切题即整树重建，草稿初始值同步取自本题专属键，所有保存闭包都绑定当前题，
 * 从结构上杜绝旧版“迟到的 A19 续体把草稿填进 B19”的串题。
 * 答案框任何时候都不被题图/题面加载禁用。
 *
 * 限时模式（?timed=1）：
 * - 剩余时间由绝对截止时刻重算，恢复可见即正确。
 * - “最后 3 秒连续作答”走同步输入路径：草稿值同步落库，字符可见由 rAF 确认，
 *   不让计时器/网络参与。
 * - 交卷只认唯一正式回执；回执出现后按钮与输入框锁定，但显示前也可能已保存，
 *   因此本页以存储中的回执为准。
 */
export default function QuestionView({ questionKey, student, timed }: Props) {
  const meta = QUESTIONS[questionKey];
  useStoreTick(); // 跨标签页回执/草稿写入后重渲染

  const [lesson, setLesson] = useState<LessonJson | null>(null);
  const [lessonFailed, setLessonFailed] = useState(false);
  const [draft, setDraft] = useState<string>(() => loadDraft(questionKey));
  const [status, setStatus] = useState<string>(() =>
    timed
      ? "答案框已就绪；点「开始限时练习」后开始计时"
      : draft
        ? `已恢复本题本机草稿（${draft.length} 字），可直接续写`
        : "答案框已就绪，可以直接书写",
  );
  const [receipt, setReceipt] = useState<ReceiptRecord | null>(() => loadReceipt(questionKey));
  const [practice, setPractice] = useState<PracticeState | null>(() => loadPractice(questionKey));
  const [now, setNow] = useState<number>(() => Date.now());
  const [submitting, setSubmitting] = useState(false);
  const [lastOutcome, setLastOutcome] = useState<SubmitOutcome | null>(null);
  const [visibleLagMs, setVisibleLagMs] = useState<number | null>(null);
  const [inputLatency, setInputLatency] = useState<InputLatency>({ last: 0, max: 0, samples: 0 });

  const saveCount = useRef(0);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const practiceRef = useRef(practice);
  practiceRef.current = practice;
  const receiptRef = useRef(receipt);
  receiptRef.current = receipt;
  const submittingRef = useRef(submitting);
  submittingRef.current = submitting;
  const inputSamplesRef = useRef<number[]>([]);

  useEffect(() => {
    wbMetrics.mark(`question:mount:${questionKey}`);
    // 文本框随首帧渲染且无 disabled —— “答案框可写”在任何网络等待之前成立。
    wbMetrics.mark(`answer:ready:${questionKey}`);
    let cancelled = false;
    const started = performance.now();
    fetch(`lessons/${questionKey}.json`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<LessonJson>;
      })
      .then((data) => {
        if (cancelled) return;
        setLesson(data);
        wbMetrics.mark(`lesson:json:${questionKey}`, { ms: Math.round(performance.now() - started) });
      })
      .catch(() => {
        if (!cancelled) setLessonFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [questionKey]);

  /* ---------- 倒计时：始终由绝对截止时刻重算 ---------- */
  useEffect(() => {
    if (!timed) return;
    const paint = () => {
      setNow(Date.now());
    };
    paint();
    const id = window.setInterval(paint, 100);
    return () => window.clearInterval(id);
  }, [timed]);

  /* ---------- 到点即刷新（不依赖 100ms 轮询；按钮在截止时刻后立即禁用） ---------- */
  useEffect(() => {
    if (!timed || !practice) return;
    const remaining = practice.deadline - Date.now();
    if (remaining <= 0) return;
    const id = window.setTimeout(() => setNow(Date.now()), remaining + 1);
    return () => window.clearTimeout(id);
  }, [timed, practice]);

  /* ---------- 跨标签页同步练习状态与回执 ---------- */
  useEffect(() => {
    if (!timed) return;
    const onStorage = (e: StorageEvent) => {
      if (!e.key) return;
      if (!e.key.endsWith(`:${questionKey}`) && e.key !== "wb:submissions:v1") return;
      const latest = loadPractice(questionKey);
      if (latest) setPractice(latest);
      const stored = loadReceipt(questionKey);
      if (stored) setReceipt(stored);
      setNow(Date.now());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [timed, questionKey]);

  /* ---------- 恢复可见：立即核验剩时与交卷资格 ---------- */
  const verifyOnVisible = useCallback(
    (reason: string) => {
      const eventStart = performance.now();
      const latest = loadPractice(questionKey);
      if (latest) setPractice(latest);
      const storedReceipt = loadReceipt(questionKey);
      if (storedReceipt) setReceipt(storedReceipt);
      const t = Date.now();
      setNow(t);
      const state = latest ?? practiceRef.current;
      const expired = isExpired(state, t);
      if (clockRef.current && state) clockRef.current.textContent = formatRemaining(state, t);
      if (!storedReceipt && !submittingRef.current && state) {
        setStatus(expired ? "已到时：本轮练习已结束，不能再交答案" : `${formatRemaining(state, t)}（已按绝对截止时刻核验）`);
      }
      // 连续两帧确认计时状态与交卷资格已按新值重渲染（要求 ≤200ms）。
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const lag = performance.now() - eventStart;
          setVisibleLagMs(lag);
          wbMetrics.event("timed:visible-verify", {
            key: questionKey,
            reason,
            expired,
            remainingMs: state ? Math.max(0, state.deadline - t) : null,
            renderedExpired: clockRef.current?.getAttribute("data-timed-state") === "expired",
            renderedSubmitDisabled: document.getElementById("submit")?.hasAttribute("disabled") ?? null,
            drawnAfterMs: Math.round(lag * 100) / 100,
          });
        }),
      );
    },
    [questionKey],
  );

  const clockRef = useRef<HTMLOutputElement>(null);

  useEffect(() => {
    if (!timed) return;
    const onVisibility = () => {
      if (document.visibilityState === "visible") verifyOnVisible("visibilitychange");
    };
    const onPageShow = () => verifyOnVisible("pageshow");
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [timed, verifyOnVisible]);

  // 任何来源的回执（本页/另一标签页）出现即锁定交卷
  useEffect(() => {
    if (receipt) {
      wbMetrics.event("receipt:presented", { key: questionKey, receiptId: receipt.receiptId });
    }
  }, [receipt, questionKey]);

  const persist = useCallback(
    (value: string) => {
      saveDraft(questionKey, value);
      saveCount.current += 1;
      const n = saveCount.current;
      wbMetrics.mark(`draft:save:${questionKey}:${n}`);
      wbMetrics.event("draft-save", { key: questionKey, n, chars: value.length });
      if (n === 1) wbMetrics.mark(`draft:first:${questionKey}`);
      const clock = new Date().toLocaleTimeString("zh-CN", { hour12: false });
      setStatus(`草稿已自动保存 · ${questionKey} · ${clock}`);
    },
    [questionKey],
  );

  const onChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
    const value = event.target.value;
    const target = event.target;
    const tInput = performance.now();
    setDraft(value);
    persist(value);

    if (timed) {
      // 同步记录：新值已经在受控文本域中；下一帧回调确认字符已可见（rAF 回调先于绘制）。
      requestAnimationFrame(() => {
        const visible = target.value === value;
        const lat = Math.max(0, performance.now() - tInput);
        inputSamplesRef.current.push(lat);
        if (inputSamplesRef.current.length > 300) inputSamplesRef.current.shift();
        const max = inputSamplesRef.current.reduce((m, v) => Math.max(m, v), 0);
        setInputLatency({ last: lat, max, samples: inputSamplesRef.current.length });
        wbMetrics.event("input:visible", { key: questionKey, len: value.length, latencyMs: Math.round(lat * 100) / 100, visible });
      });
    }
  };

  /* ---------- 开始限时 ---------- */
  const onStart = () => {
    const state = startPractice(questionKey, DEFAULT_LIMIT_SECONDS * 1000);
    setPractice(state);
    setNow(Date.now());
    setStatus(`限时练习已开始：共 ${DEFAULT_LIMIT_SECONDS} 秒，从确认开始计时`);
    wbMetrics.mark(`timed:start:${questionKey}`);
  };

  /* ---------- 交卷 ---------- */
  const onSubmit = async () => {
    if (receiptRef.current || submittingRef.current) return;
    const value = draftRef.current;
    if (!value.trim()) {
      setStatus("还没有内容：请先在答案框写下答案，再交答案。");
      wbMetrics.event("submit:blocked-empty", { key: questionKey });
      return;
    }

    if (timed) {
      const state = practiceRef.current;
      if (!state) {
        setStatus("请先点「开始限时练习」，从确认开始时计时。");
        wbMetrics.event("submit:blocked-not-started", { key: questionKey });
        return;
      }
      if (isExpired(state, Date.now())) {
        setNow(Date.now());
        setStatus("已到时：本轮练习已结束，不能再交答案");
        wbMetrics.event("submit:blocked-expired", { key: questionKey });
        return;
      }
      submittingRef.current = true;
      setSubmitting(true);
      setStatus("正在提交…（点击后先写入本机回执，再显示回执）");
      const outcome = await submitTimed({
        key: questionKey,
        title: meta.title,
        text: value,
        student,
        practice: state,
      });
      submittingRef.current = false;
      setSubmitting(false);
      setLastOutcome(outcome);
      if (outcome.receipt) {
        setReceipt(outcome.receipt);
        setStatus(
          outcome.won
            ? `已交答案 · 正式回执 ${outcome.receipt.receiptId.slice(0, 18)}… 已在浏览器内保存（不可再交）`
            : `另一标签页已先交卷：本页只查到原回执 ${outcome.receipt.receiptId.slice(0, 18)}…（答案不再改写）`,
        );
        wbMetrics.mark(`receipt:ui:${questionKey}`);
      } else if (outcome.status === "expired") {
        setNow(Date.now());
        setStatus("已到时：提交未生效（限时结束后不能再交答案）");
      } else if (outcome.status === "busy") {
        setStatus("提交暂未完成：另一标签页正在提交，请稍后重试");
      } else {
        setStatus("提交未完成：浏览器存储不可用");
      }
      return;
    }

    const record = submitUntimed({ key: questionKey, title: meta.title, text: value, student });
    setReceipt(record);
    setStatus(`已交答案 · ${questionKey}（署名：${student?.name ?? "本机学生"}）· 可在下方“已交答案核对”中查看`);
    wbMetrics.mark(`submit:${questionKey}`);
  };

  const placeholder =
    questionKey === "B19"
      ? "例如：3∶5 = 6∶10，两个比的比值都是 3/5，且前后项单位一致……"
      : questionKey === "A19"
        ? "先辨认两条参考线的线型与走向，再写出点 P（两线交点）的位置和理由……"
        : "用自己的话写下化简相同的比的方法与例子……";

  const expired = isExpired(practice, now);
  const remaining = practice ? Math.max(0, practice.deadline - now) : 0;
  const clockText = formatRemaining(practice, now);
  // 限时练习：正式回执出现即锁定输入与交卷；不限时练习保持可继续修改、可再次提交。
  const locked = timed && !!receipt;
  const canSubmit = timed ? !receipt && !!practice && !expired && !submitting : !submitting;
  const urgent = timed && !!practice && remaining > 0 && remaining <= 3000;

  return (
    <article className="question-view" data-question={questionKey} data-answer-ready="true" data-timed={timed ? "1" : "0"}>
      <header className="q-header">
        <p className="q-kicker">
          {meta.book}册 · 第 {meta.no} 题 · 题号入口 {questionKey}
        </p>
        <h2 id="heading" className="q-heading">
          {lesson?.title ?? meta.title}
        </h2>
        <span className={["q-state-badge", receipt ? "is-done" : draft ? "is-draft" : "is-fresh"].join(" ")}>
          {receipt ? "已交答案" : draft ? "草稿已保存" : "未开始"}
        </span>
      </header>

      <section className="q-stem" aria-label="题干">
        <p id="prompt" className="q-prompt">
          {lesson?.prompt ?? meta.prompt}
        </p>
        {lessonFailed && <p className="q-load-error">题面数据暂时读取失败，已使用内置题面，作答不受影响。</p>}
      </section>

      {timed && (
        <section className="timed-panel" aria-label="限时练习" data-timed-panel>
          <div className="timed-row">
            <button id="start" type="button" className="btn btn-primary" onClick={onStart} disabled={!!practice || !!receipt}>
              开始限时练习
            </button>
            <output
              id="clock"
              ref={clockRef}
              className={["timed-clock", urgent ? "is-urgent" : "", expired && practice ? "is-out" : ""].join(" ")}
              data-timed-state={!practice ? "idle" : expired ? "expired" : urgent ? "final-3s" : "running"}
              data-remaining-ms={practice ? remaining : ""}
              data-expired={expired ? "1" : "0"}
              aria-live={urgent ? "off" : "polite"}
            >
              {clockText}
            </output>
            <span className="timed-hint">共 {DEFAULT_LIMIT_SECONDS} 秒 · 从确认开始计时</span>
          </div>
          <p className="timed-meta" data-timed-meta>
            {!practice
              ? "点「开始限时练习」后计时开始；离开本页期间时间照常经过。"
              : expired
                ? "已到时：本题交卷已截止，写过的草稿仍保留。"
                : "离开本页的时间照常计入；返回后立即按绝对截止时刻核验剩时与交卷资格。"}
          </p>
          {visibleLagMs !== null && (
            <p className="timed-debug" data-visibility-lag-ms={visibleLagMs.toFixed(1)}>
              后台停留后恢复：可见后 {visibleLagMs.toFixed(0)} ms 内完成剩时与交卷资格核验并绘制
            </p>
          )}
        </section>
      )}

      {meta.hasFigure && <FigureViewer />}

      <section className="answer-section" aria-label="作答区">
        <label htmlFor="answer" className="answer-label">
          我的答案{student ? `（${student.name} · ${student.device}）` : "（本机平板模式 · 草稿只存本机）"}
        </label>
        <textarea
          id="answer"
          className="answer-box"
          rows={5}
          value={draft}
          onChange={onChange}
          placeholder={placeholder}
          aria-label="我的答案"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          readOnly={locked}
        />
        <div className="answer-actions">
          <button id="submit" type="button" className="btn btn-primary" onClick={onSubmit} disabled={!canSubmit} data-submit-eligible={canSubmit ? "1" : "0"}>
            {timed && receipt ? "已交卷" : submitting ? "提交中…" : "交答案"}
          </button>
          <output id="message" className="q-message" aria-live="polite">
            {status}
          </output>
          {timed && inputLatency.samples > 0 && (
            <output
              className="input-latency"
              data-input-max-latency-ms={inputLatency.max.toFixed(2)}
              data-input-last-latency-ms={inputLatency.last.toFixed(2)}
            >
              输入→可见 最近 {inputLatency.last.toFixed(1)} ms / 最大 {inputLatency.max.toFixed(1)} ms
            </output>
          )}
        </div>
        {receipt && (
          <p className="receipt" data-receipt={questionKey} data-receipt-id={receipt.receiptId}>
            <span className="receipt-label">正式回执</span>
            <code>{receipt.receiptId}</code>
            <span className="receipt-text">
              {questionKey} | {receipt.text.slice(0, 80)}
              {receipt.text.length > 80 ? "…" : ""}
            </span>
          </p>
        )}
        {lastOutcome && (
          <p className="submit-outcome" data-submit-outcome={lastOutcome.status} data-submit-waited-ms={lastOutcome.waitedMs.toFixed(1)}>
            {lastOutcome.won ? "本页首次成功，整段提交等待" : "本页只查到原回执，整段提交等待"}
            {lastOutcome.waitedMs.toFixed(0)} ms（首 {SUBMIT_INTENT_MS} ms 为点击窗口）
          </p>
        )}
      </section>
    </article>
  );
}
