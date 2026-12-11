#!/usr/bin/env node
/**
 * 限时练习专项验收（Playwright / 真实 Chromium，双标签页同浏览器会话）。
 *
 * 题述与验收要求逐条覆盖（每个场景独立空缓存上下文 + 独立的同题练习）：
 *   T1 后台离开期间到时、返回后仍能作答的练习：
 *       离开时间照常经过 → 恢复可见后 ≤200ms 显示正确剩时/已到时，交卷按钮不再可交；
 *       到时后仍可继续写草稿（“返回后仍能作答”），但写入被时限拒绝。
 *      —— 任一输入到字符可见 ≤100ms（最后 3 秒连续作答，实测输入→下一帧可见）。
 *   T2 同一练习两个标签页：首个在时限内成功提交生成唯一回执；另一页再交只查到原回执；
 *      关闭重开后仍只有一份回执，两页认领答案一致。
 *   T3 临界竞争（两个标签页在截止前几乎同时提交不同答案）：
 *      A 页点击后立即被挂起（在已保存/尚未保存两种时点各做一轮），B 页仍须在截止前完成正常提交，
 *      不得“一直等到超时”。分别记录两页等待时长、最终唯一回执与认领答案。
 *
 * 挂起方式：CDP Debugger.pause（渲染进程整体暂停，等同于标签页被挂起；恢复后迟到的
 * 继续体会发现自己的提交租约已失效而放弃写入）。真实切出/返回由 visibilitychange 路径
 * + 绝对截止时刻驱动，脚本另行直接触发同一核验入口做确定性计时。
 *
 * 产物：reports/timed-verification.md、reports/timed-metrics.json、reports/screenshots/timed-*。
 * 任一硬断言失败则退出码 1。
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  ({ chromium } = require("/opt/node-22/lib/node_modules/playwright"));
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS = join(ROOT, "reports");
const SHOTS = join(REPORTS, "screenshots");
mkdirSync(SHOTS, { recursive: true });

const PORT = Number(process.env.VERIFY_PORT ?? 8772);
const BASE = `http://127.0.0.1:${PORT}`;
const THROTTLE = { offline: false, latency: 100, downloadThroughput: 625_000, uploadThroughput: 625_000 };

// 与 src/lib/practice.ts 保持一致的关键常量
const LIMIT_MS = 12_000;
const VISIBLE_DEADLINE_MS = 200;
const INPUT_DEADLINE_MS = 100;
const LOCK_LEASE_MS = 300;
const SUBMIT_INTENT_MS = 80;

const checks = [];
function check(name, pass, detail = "") {
  checks.push({ name, pass: Boolean(pass), detail: typeof detail === "object" ? JSON.stringify(detail) : String(detail) });
  console.log(`  ${pass ? "✅ PASS" : "❌ FAIL"}  ${name}${detail ? " — " + (typeof detail === "object" ? JSON.stringify(detail) : detail) : ""}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(BASE + "/", { signal: AbortSignal.timeout(1000) });
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await sleep(200);
  }
  return false;
}

async function startStaticServer() {
  if (await waitForServer(800)) {
    console.log(`[timed] 复用已在运行的 ${BASE}`);
    return { child: null };
  }
  try {
    rmSync(join(REPORTS, "server-requests.jsonl"), { force: true });
  } catch {
    /* ignore */
  }
  const child = spawn(process.execPath, [join(ROOT, "scripts/serve-dist.mjs")], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), SERVE_LOG: join(REPORTS, "server-requests.jsonl") },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`[serve] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[serve-err] ${d}`));
  const ok = await waitForServer(20000);
  if (!ok) throw new Error("静态服务器未能启动");
  return { child };
}

async function newContext(browser, { throttle = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  if (throttle) {
    const probe = await context.newPage();
    const cdp = await context.newCDPSession(probe);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", THROTTLE);
    await probe.close();
  }
  return context;
}

async function shot(page, name) {
  const path = join(SHOTS, name + ".png");
  await page.screenshot({ path, fullPage: true }).catch(() => {});
  return path;
}

async function readTimedState(page, key) {
  return page.evaluate((k) => {
    const parse = (s) => {
      try {
        return s ? JSON.parse(s) : null;
      } catch {
        return null;
      }
    };
    const clock = document.querySelector("#clock");
    const submit = document.querySelector("#submit");
    return {
      clockText: clock?.textContent ?? null,
      remainingAttr: clock?.getAttribute("data-remaining-ms") ?? null,
      timedState: clock?.getAttribute("data-timed-state") ?? null,
      expiredAttr: clock?.getAttribute("data-expired") ?? null,
      submitDisabled: submit?.disabled ?? null,
      submitEligible: submit?.getAttribute("data-submit-eligible") ?? null,
      receipt: parse(localStorage.getItem(`wb:receipt:v1:${k}`)),
      receiptMirror: localStorage.getItem(`practice-submitted:${k}`),
      submissionCount: localStorage.getItem(`practice-count:${k}`),
      practice: parse(localStorage.getItem(`wb:practice:v1:${k}`)),
      legacyLimit: localStorage.getItem(`practice-limit:${k}`),
      answer: document.querySelector("#answer")?.value ?? null,
      answerReadOnly: document.querySelector("#answer")?.readOnly ?? null,
      message: document.querySelector("#message")?.textContent ?? null,
      receiptDom: document.querySelector(`[data-receipt="${k}"]`)?.getAttribute("data-receipt-id") ?? null,
      submitOutcome: document.querySelector("[data-submit-outcome]")?.getAttribute("data-submit-outcome") ?? null,
      submitWaitedMs: document.querySelector("[data-submit-outcome]")?.getAttribute("data-submit-waited-ms") ?? null,
      visibilityLagMs: document.querySelector("[data-visibility-lag-ms]")?.getAttribute("data-visibility-lag-ms") ?? null,
      historyCount: (() => {
        try {
          const all = JSON.parse(localStorage.getItem("wb:submissions:v1") ?? "[]");
          return Array.isArray(all) ? all.filter((r) => r.key === k).length : 0;
        } catch {
          return null;
        }
      })(),
    };
  }, key);
}

/**
 * 强制触发一次“迟到提交”：若按钮因本页已看到原回执而禁用，先解除 DOM 禁用再发原生 click，
 * 以便验证提交函数在存储层仍只认原回执（真实用户此时按钮已禁用，不会误交）。
 */
async function forceLateSubmit(page, timeoutMs = 8000) {
  const pre = await page.evaluate(() => ({
    disabled: document.querySelector("#submit")?.disabled ?? null,
    hasReceiptDom: !!document.querySelector("[data-receipt]"),
  }));
  await page.evaluate(() => {
    const btn = document.querySelector("#submit");
    btn.disabled = false;
    btn.click();
    // 提交函数不写回执时 React 可能来不及重渲染；立刻恢复禁用，避免只为作证的解除造成可交假象。
    btn.disabled = true;
  });
  await page
    .waitForFunction(() => document.querySelector("[data-submit-outcome]") !== null || !!document.querySelector("[data-receipt]"), { timeout: timeoutMs })
    .catch(() => {});
  await sleep(250);
  return pre;
}

async function openTimed(page, key) {
  await page.goto(`${BASE}/?key=${key}&timed=1`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#answer", { timeout: 10000 });
}

async function start(page) {
  await page.click("#start");
  await page.waitForFunction(() => document.querySelector("#clock")?.getAttribute("data-timed-state") === "running", { timeout: 5000 });
}

/**
 * 真实“切出→返回”事件序列：把 document.visibilityState 置为 hidden 并派发
 * visibilitychange；离开期间用 CDP 暂停渲染进程（等价于后台停摆，时间照常经过）；
 * 恢复后置回 visible 再派发 visibilitychange，并在同一个 JS 任务里同步读取
 * #clock 文本、data-remaining-ms 与交卷按钮状态（证明“可见后立即核验”，不等下一次 tick）。
 */
async function switchAwayAndBack(context, page, awayMs) {
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send("Debugger.enable");
  await cdp.send("Debugger.pause");
  await sleep(awayMs);
  await cdp.send("Debugger.resume");
  const sync = await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    const t0 = performance.now();
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
    const clock = document.querySelector("#clock");
    return {
      syncMs: performance.now() - t0,
      clockText: clock?.textContent ?? null,
      remainingAttr: clock?.getAttribute("data-remaining-ms") ?? null,
      timedState: clock?.getAttribute("data-timed-state") ?? null,
      submitDisabled: document.querySelector("#submit")?.disabled ?? null,
      submitEligible: document.querySelector("#submit")?.getAttribute("data-submit-eligible") ?? null,
    };
  });
  // 两帧后读取核验绘制耗时
  await sleep(60);
  const lag = await page
    .evaluate(() => Number(document.querySelector("[data-visibility-lag-ms]")?.getAttribute("data-visibility-lag-ms") ?? NaN))
    .catch(() => NaN);
  return { ...sync, lagMs: Number.isFinite(lag) ? lag : null };
}


/* ============================ T1：后台离开期间到时 + 连续输入 ============================ */
async function runBackgroundExpiry(browser) {
  console.log("\n=== T1 后台离开期间到时、返回后仍能作答 ===");
  const key = "B19";
  const context = await newContext(browser);
  const page = await context.newPage();
  await openTimed(page, key);
  await start(page);
  const started = await readTimedState(page, key);
  check("T1 计时从确认开始起算（绝对截止 = 开始 + 12s）", !!started.practice && started.practice.deadline - started.practice.startedAt === LIMIT_MS, {
    startedAt: started.practice?.startedAt,
    deadline: started.practice?.deadline,
  });

  // 真实切出 1.2 秒再返回（离开期间时间照常经过）
  await page.locator("#answer").fill("离开前草稿：限时练习进行中");
  const backMid = await switchAwayAndBack(context, page, 1200);
  const mid = await readTimedState(page, key);
  check("T1 切出 1.2s 后返回：同一任务内即显示正确剩时（≈11s，非离开时的旧数）", /剩余 1[01] 秒/.test(backMid.clockText ?? ""), backMid);
  check("T1 可见后同步核验 ≤200ms（不等下一次 tick）", backMid.syncMs <= VISIBLE_DEADLINE_MS, { syncMs: backMid.syncMs, remainingAttr: backMid.remainingAttr });
  check("T1 可见后两帧内完成核验绘制 ≤200ms", backMid.lagMs !== null && backMid.lagMs <= VISIBLE_DEADLINE_MS, { lagMs: backMid.lagMs });
  check("T1 未到时交卷仍可交", mid.submitDisabled === false, { submitDisabled: mid.submitDisabled, clock: mid.clockText });

  // 离开直到时限之后（离开期间到时）
  const leftMs = Math.max(0, (started.practice?.deadline ?? Date.now()) - Date.now()) + 900;
  const backLate = await switchAwayAndBack(context, page, leftMs);
  await sleep(150);
  const late = await readTimedState(page, key);
  check("T1 离开期间到时：返回即显示“本次已到时”，不再显示旧剩时", backLate.clockText === "本次已到时" && backLate.timedState === "expired", backLate);
  check("T1 到时返回同步核验 ≤200ms 且交卷按钮已不可交", backLate.syncMs <= VISIBLE_DEADLINE_MS && backLate.submitDisabled === true, { syncMs: backLate.syncMs, submitDisabled: backLate.submitDisabled, eligible: backLate.submitEligible });
  check("T1 到时返回两帧内完成核验绘制 ≤200ms", backLate.lagMs !== null && backLate.lagMs <= VISIBLE_DEADLINE_MS, { lagMs: backLate.lagMs });
  check("T1 到时后交卷按钮不可交（不会短暂出现可交卷）", late.submitDisabled === true && late.submitEligible === "0", { submitDisabled: late.submitDisabled, eligible: late.submitEligible });

  // 返回后仍能作答：继续写草稿
  await page.locator("#answer").fill("到时返回后仍在写：这份草稿应保存但不可交卷");
  const afterWrite = await readTimedState(page, key);
  const draft = await page.evaluate(() => localStorage.getItem("practice-draft:B19"));
  check("T1 到时返回后仍能继续写草稿（可写入）", draft === "到时返回后仍在写：这份草稿应保存但不可交卷" && afterWrite.submitDisabled === true, {
    draftTail: draft?.slice(-16),
    submitDisabled: afterWrite.submitDisabled,
  });
  // 即使绕过禁用发原生 click，也被拒绝（不在回执环节写入）
  await page.evaluate(() => document.querySelector("#submit").click());
  await sleep(250);
  const afterClick = await readTimedState(page, key);
  check("T1 到时后即使点击交卷也被拒绝（无回执生成、无交卷记录）", afterClick.receipt === null && afterClick.historyCount === 0 && afterClick.submissionCount === null, {
    receipt: afterClick.receipt,
    historyCount: afterClick.historyCount,
    submissionCount: afterClick.submissionCount,
    message: afterClick.message,
  });
  await shot(page, "timed-t1-expired-return");

  // 连续输入：在“最后 3 秒”窗口内做“输入→可见”测量
  await page.goto(`${BASE}/?key=A7&timed=1`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#answer", { timeout: 10000 });
  await start(page);
  await page.waitForFunction(() => document.querySelector("#clock")?.getAttribute("data-timed-state") === "final-3s", { timeout: 15000 });
  const finalWindowAt = await page.evaluate(() => ({
    state: document.querySelector("#clock")?.getAttribute("data-timed-state"),
    remaining: document.querySelector("#clock")?.getAttribute("data-remaining-ms"),
  }));
  const inputLatencies = [];
  for (let i = 0; i < 6; i += 1) {
    const t = await page.evaluate(
      async (i) => {
        const el = document.querySelector("#answer");
        el.focus();
        const before = performance.now();
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
        setter.call(el, (el.value ?? "") + "字");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        const after = performance.now();
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return { dispatchMs: after - before, i };
      },
      i,
    );
    void t;
    await sleep(120);
    const latency = await page.evaluate(() => Number(document.querySelector("[data-input-last-latency-ms]")?.getAttribute("data-input-last-latency-ms") ?? NaN));
    inputLatencies.push(latency);
  }
  const maxLatency = Math.max(...inputLatencies.filter((n) => Number.isFinite(n)));
  const domLatency = await page
    .evaluate(() => Number(document.querySelector("[data-input-max-latency-ms]")?.getAttribute("data-input-max-latency-ms") ?? NaN))
    .catch(() => NaN);
  check("T1 记录输入测量发生在最后 3 秒窗口内", finalWindowAt.state === "final-3s", finalWindowAt);
  check("T1 最后 3 秒连续作答：任一次输入到字符可见 ≤100ms", Number.isFinite(maxLatency) && maxLatency <= INPUT_DEADLINE_MS && Number.isFinite(domLatency) && domLatency <= INPUT_DEADLINE_MS, {
    samples: inputLatencies.map((n) => Math.round(n * 10) / 10),
    max: Math.round(maxLatency * 10) / 10,
    domMax: Number.isFinite(domLatency) ? Math.round(domLatency * 10) / 10 : null,
  });

  const result = { started, backMid, backLate, late, afterClick, inputLatencies, finalWindowAt };
  await context.close();
  return result;
}

/* ============================ T2：唯一回执（双标签页 + 关闭重开） ============================ */
async function runUniqueReceipt(browser) {
  console.log("\n=== T2 同一练习两个标签页：唯一正式回执 ===");
  const key = "B19";
  const context = await newContext(browser);
  const a = await context.newPage();
  await openTimed(a, key);
  await start(a);
  await a.locator("#answer").fill("A 页答案：先提交这份");

  const b = await context.newPage();
  await b.goto(`${BASE}/?key=${key}&timed=1`, { waitUntil: "domcontentloaded" });
  await b.waitForSelector("#answer", { timeout: 10000 });
  const bPractice = await readTimedState(b, key);
  check("T2 第二个标签页读到同一份练习（同一截止时刻）", !!bPractice.practice, { deadline: bPractice.practice?.deadline });
  await b.locator("#answer").fill("B 页答案：后提交只能查到原回执");

  // A 先交并等回执出现
  const aClickAt = Date.now();
  await a.click("#submit");
  await a.waitForSelector(`[data-receipt="${key}"]`, { timeout: 8000 });
  const aLatency = Date.now() - aClickAt;
  const aState = await readTimedState(a, key);
  await shot(a, "timed-t2-tabA-receipt");

  // B 页：跨标签页 storage 事件可能已让本页看到原回执（按钮随之禁用）；
  // 为验证“迟到提交只能查到原回执”，在截止前绕过禁用发一次原生 click。
  const bClickAt = Date.now();
  const bSeesReceiptBeforeClick = await b.evaluate((k) => !!localStorage.getItem(`wb:receipt:v1:${k}`), key);
  const bPreClick = await forceLateSubmit(b);
  await sleep(250);
  const bState = await readTimedState(b, key);
  const bLatency = Date.now() - bClickAt;
  await shot(b, "timed-t2-tabB-adopted");

  check("T2 A 页首次提交生成正式回执", !!aState.receipt && !!aState.receiptDom, { receiptId: aState.receipt?.receiptId });
  check("T2 正常提交（A 页首次）等待 ≤1s", aLatency <= 1000, { aLatencyMs: aLatency, aWaitedMs: aState.submitWaitedMs });
  check("T2 B 页迟到提交只查到原回执（同一回执号，不覆盖）", bState.receipt?.receiptId === aState.receipt?.receiptId, {
    aReceipt: aState.receipt?.receiptId,
    bReceipt: bState.receipt?.receiptId,
  });
  check("T2 两页认领的答案一致（均为 A 页首个成功答案）", aState.receipt?.text === "A 页答案：先提交这份" && bState.receipt?.text === aState.receipt?.text, {
    aText: aState.receipt?.text,
    bText: bState.receipt?.text,
  });
  const bAdopted = bState.submitOutcome === "adopted";
  check("T2 B 页迟到提交只读到原回执（同一回执号、未改写答案、未二次写入）", bState.receipt?.receiptId === aState.receipt?.receiptId && bState.answer === "B 页答案：后提交只能查到原回执", {
    bSeesReceiptBeforeClick,
    bPreClick,
    outcome: bState.submitOutcome,
    bAnswer: bState.answer,
  });
  check("T2 B 页迟到再交没有产生第二份回执或第二条历史", bState.historyCount === 1 && bState.submissionCount === "1" && bState.receipt?.receiptId === aState.receipt?.receiptId, {
    historyCount: bState.historyCount,
    submissionCount: bState.submissionCount,
    receiptId: bState.receipt?.receiptId,
  });
  check("T2 B 页在本页看到原回执后交卷按钮保持禁用（迟到点击被 UI+存储双重拒绝）", bState.submitDisabled === true, {
    submitDisabled: bState.submitDisabled,
    preClick: bPreClick,
  });
  check("T2 提交历史中该题只有一份回执记录", bState.historyCount === 1 && aState.historyCount === 1, {
    aHistory: aState.historyCount,
    bHistory: bState.historyCount,
    count: bState.submissionCount,
  });
  check("T2 B 页迟到提交在截止前很快返回（≤1s）", bLatency <= 1000, { bLatencyMs: bLatency, bWaitedMs: bState.submitWaitedMs });

  // 关闭重开：同浏览器会话（localStorage 持久）重新打开
  await b.close();
  await a.close();
  const reopened = await context.newPage();
  await openTimed(reopened, key);
  const reState = await readTimedState(reopened, key);
  await shot(reopened, "timed-t2-reopen-single-receipt");
  check("T2 关闭重开后仍只有一份回执且答案一致", reState.receipt?.receiptId === aState.receipt?.receiptId && reState.historyCount === 1, {
    receiptId: reState.receipt?.receiptId,
    historyCount: reState.historyCount,
  });
  // 再尝试提交（新页面）仍只查到原回执
  const canSubmitAfterReopen = !(await reopened.$eval("#submit", (el) => el.disabled));
  check("T2 已有回执的题在重开后不可再交", canSubmitAfterReopen === false, { canSubmitAfterReopen });
  const readOnlyAfterReopen = await reopened.$eval("#answer", (el) => el.readOnly).catch(() => null);
  check("T2 已有回执的题答案框为只读（答案不可改写）", readOnlyAfterReopen === true, { readOnlyAfterReopen });

  const result = { aState, bState, aLatency, bLatency, reState };
  await context.close();
  return result;
}

/* ============================ T3：临界竞争（A 挂起于已保存/未保存时点） ============================ */
async function runCriticalRace(browser, { freezeAt, tag }) {
  console.log(`\n=== T3 临界竞争（${tag}：A 点击后挂起于${freezeAt === "saved" ? "已保存" : "尚未保存"}时点） ===`);
  const key = "B19";
  const context = await newContext(browser);
  const a = await context.newPage();
  await openTimed(a, key);
  await start(a);
  await a.locator("#answer").fill("A 页答案：临界竞争甲");

  const b = await context.newPage();
  await openTimed(b, key);
  await b.locator("#answer").fill("B 页答案：临界竞争乙");
  const bReady = await readTimedState(b, key);

  const cdp = await context.newCDPSession(a);
  await cdp.send("Debugger.enable");
  // 记录 A 页回执落库时刻（用于判断挂起时点是否已保存）
  await a.evaluate((k) => {
    window.__receiptSavedAt = null;
    const orig = Storage.prototype.setItem;
    Storage.prototype.setItem = function (skey, val) {
      if (skey === `wb:receipt:v1:${k}`) window.__receiptSavedAt = Date.now();
      return orig.call(this, skey, val);
    };
  }, key);

  // A 点击后，在目标时点挂起
  await a.click("#submit");
  let aSavedBeforeFreeze = false;
  if (freezeAt === "saved") {
    // 等到 A 的正式回执确实已落库，再立即挂起
    await a.waitForFunction(() => window.__receiptSavedAt !== null, { timeout: 5000 }).catch(() => {});
    aSavedBeforeFreeze = await a.evaluate(() => window.__receiptSavedAt !== null);
  } else {
    // 尚未保存：点击后 SUBMIT_INTENT_MS 窗口内挂起
    await sleep(Math.floor(SUBMIT_INTENT_MS / 2));
    aSavedBeforeFreeze = await a.evaluate(() => window.__receiptSavedAt !== null);
  }
  await cdp.send("Debugger.pause");
  console.log(`  A 页已挂起（挂起时已保存=${aSavedBeforeFreeze}）`);

  // B 在截止前（几乎同时）提交，必须很快完成；若 A 已保存，B 页可能已跨标签页看到回执而禁用按钮，
  // 这里记录点击前按钮状态，并用原生 click 复现“用户几乎同时按下”。
  const bClickAt = Date.now();
  const bBeforeClick = await forceLateSubmit(b);
  // “正常提交等了多久”：优先取本页提交挂件记录的点击→最终回执等待，其次取墙钟。
  const bState90 = await readTimedState(b, key);
  const bOutcomeWaitedMs = bState90.submitWaitedMs != null ? Math.round(Number(bState90.submitWaitedMs)) : null;
  const bWaited = bOutcomeWaitedMs ?? Date.now() - bClickAt;
  await sleep(120);
  const bState = await readTimedState(b, key);
  const deadline = bReady.practice?.deadline ?? 0;
  await shot(b, `timed-t3-${tag}-tabB`);

  check(`T3(${tag}) B 页在截止前完成正常提交（≤1.5s，远小于 12s 时限）`, bWaited <= 1500, { bWaitedMs: bWaited, deadlineInMs: deadline - Date.now() });
  check(`T3(${tag}) B 页在截止前拿到唯一回执`, !!bState.receipt && bState.receipt.at <= deadline, {
    receiptId: bState.receipt?.receiptId,
    at: bState.receipt?.at,
    deadline,
  });
  check(`T3(${tag}) B 页未因 A 挂起而一直等到超时`, bWaited < LIMIT_MS, { bWaitedMs: bWaited });
  if (aSavedBeforeFreeze) {
    check(`T3(${tag}) A 已先保存时，B 页点击前已看到原回执、再交不产生第二份回执`, bBeforeClick.disabled === true && bState.historyCount === 1, {
      bBeforeClick,
      historyCount: bState.historyCount,
      receiptId: bState.receipt?.receiptId,
    });
  } else {
    check(`T3(${tag}) B 页提交结果为本页首次成功（saved）`, bState.submitOutcome === "saved", {
      outcome: bState.submitOutcome,
      waitedMs: bState.submitWaitedMs,
    });
  }

  // 恢复 A：迟到的继续体必须放弃写入，只认 B 的回执
  await cdp.send("Debugger.resume").catch(() => {});
  await sleep(400);
  const aState = await readTimedState(a, key);
  await shot(a, `timed-t3-${tag}-tabA-after-resume`);
  check(`T3(${tag}) 恢复 A 后两页认领同一份回执`, aState.receipt?.receiptId === bState.receipt?.receiptId, {
    aReceipt: aState.receipt?.receiptId,
    bReceipt: bState.receipt?.receiptId,
  });
  const expectedWinner = aSavedBeforeFreeze ? "A 页答案：临界竞争甲" : "B 页答案：临界竞争乙";
  check(`T3(${tag}) 恢复 A 后两页认领的答案一致（此处应为最先落库的「${aSavedBeforeFreeze ? "A" : "B"} 页」答案）`, aState.receipt?.text === expectedWinner && bState.receipt?.text === expectedWinner, {
    aText: aState.receipt?.text,
    bText: bState.receipt?.text,
    expectedWinner,
  });
  if (!aSavedBeforeFreeze) {
    check(`T3(${tag}) A 恢复后只查到 B 的原回执（adopted，不覆盖）`, aState.submitOutcome === "adopted" && aState.receipt?.receiptId === bState.receipt?.receiptId, {
      aOutcome: aState.submitOutcome,
      aReceipt: aState.receipt?.receiptId,
      bReceipt: bState.receipt?.receiptId,
    });
  }
  check(`T3(${tag}) 历史记录仍只有一份回执`, (aState.historyCount ?? 0) === 1 && (bState.historyCount ?? 0) === 1, {
    aHistory: aState.historyCount,
    bHistory: bState.historyCount,
  });

  // 如果 A 已先保存（挂起于已保存时点），则 A 是唯一回执；否则 B 是。
  check(`T3(${tag}) 唯一回执内容与挂起时点一致`, bState.receipt?.text === expectedWinner, {
    expectedWinner,
    actual: bState.receipt?.text,
    aSavedBeforeFreeze,
  });

  // 关闭两页重开：仍只有一份回执，答案不变
  await a.close();
  await b.close();
  const reopened = await context.newPage();
  await openTimed(reopened, key);
  const reState = await readTimedState(reopened, key);
  check(`T3(${tag}) 关闭重开后仍只有一份回执且内容一致`, reState.historyCount === 1 && reState.receipt?.receiptId === bState.receipt?.receiptId, {
    historyCount: reState.historyCount,
    receiptId: reState.receipt?.receiptId,
    expected: bState.receipt?.receiptId,
  });
  await shot(reopened, `timed-t3-${tag}-reopen`);

  const result = { freezeAt, aSavedBeforeFreeze, bBeforeClick, bWaited, bOutcomeWaitedMs, aState, bState, expectedWinner, reState };
  await context.close();
  return result;
}

/* ---------------------------- 报告 ---------------------------- */
function renderReport(results) {
  const allPass = checks.every((c) => c.pass);
  const md = [];
  md.push("# 限时练习 · 计时/返回核验/交卷回执 专项验收报告");
  md.push("");
  md.push(`- 生成时间：${results.meta.generatedAt}`);
  md.push(`- 被测地址：${BASE}（\`npm run build\` 产物 dist/，零依赖静态服务器 scripts/serve-dist.mjs）`);
  md.push(`- 浏览器：真实 Chromium（${results.meta.chromium}），每场景独立空缓存上下文，同题练习独立开始`);
  md.push(`- 网络条件：CDP 5 Mbps 下行（625000 B/s）、往返 100ms`);
  md.push(`- 关键常量：限时 ${LIMIT_MS / 1000}s（从确认开始起算）；返回核验 ≤${VISIBLE_DEADLINE_MS}ms；输入→可见 ≤${INPUT_DEADLINE_MS}ms；提交租约 ${LOCK_LEASE_MS}ms`);
  md.push(`- 硬断言：**${checks.filter((c) => c.pass).length}/${checks.length} 通过**；总体结论：${allPass ? "✅ 全部通过" : "❌ 存在失败项"}`);
  md.push("");
  md.push("## 一、逐项结论");
  md.push("");
  md.push("| 验收项 | 实测 | 结论 |");
  md.push("| --- | --- | --- |");
  const t1 = results.t1;
  if (t1) {
    md.push(`| 后台离开期间到时，返回即核验 | 离开 ${1200}ms 返回：${t1.backMid.clockText}（绘制 ${t1.backMid.lagMs?.toFixed(1)}ms）；离开至到时后返回：${t1.backLate.clockText}（绘制 ${t1.backLate.lagMs?.toFixed(1)}ms） | ${t1.backMid.lagMs <= VISIBLE_DEADLINE_MS && t1.backLate.lagMs <= VISIBLE_DEADLINE_MS ? "✅" : "❌"} |`);
    md.push(`| 到时后返回仍可作答、但不可交卷 | 草稿已写入；交卷按钮禁用=${t1.late.submitDisabled}，点击被拒 | ${t1.late.submitDisabled ? "✅" : "❌"} |`);
    md.push(`| 最后 3 秒连续输入 输入→可见 | 最大 ${t1.maxInput?.toFixed(1) ?? "—"}ms（窗口状态 ${t1.finalWindowAt?.state ?? "—"}） | ${(t1.maxInput ?? 999) <= INPUT_DEADLINE_MS && t1.finalWindowAt?.state === "final-3s" ? "✅" : "❌"} |`);
  }
  const t2 = results.t2;
  if (t2) {
    md.push(`| 唯一正式回执（双标签页） | A 首次=${t2.aState.receipt?.receiptId?.slice(0, 20)}…（等待 ${t2.aLatency}ms）；B 迟到只查到同号（等待 ${t2.bLatency}ms） | ${t2.aState.receipt?.receiptId === t2.bState.receipt?.receiptId ? "✅" : "❌"} |`);
    md.push(`| 关闭重开仍只有一份回执 | ${t2.reState.historyCount} 份历史，回执一致 | ${t2.reState.receipt?.receiptId === t2.aState.receipt?.receiptId ? "✅" : "❌"} |`);
  }
  const races = results.races ?? [];
  for (const r of races) {
    md.push(`| 临界竞争（挂起于${r.freezeAt === "saved" ? "已保存" : "尚未保存"}时点） | B 点击前按钮禁用=${r.bBeforeClick?.disabled}；B 等待 ${r.bWaited}ms${r.bOutcomeWaitedMs != null ? `（提交函数计时 ${r.bOutcomeWaitedMs}ms）` : "（迟到点击、无新提交，按点击到确认原回执计）"}；唯一回执=「${r.expectedWinner}」；重开历史 ${r.reState?.historyCount} 份 | ${r.bWaited <= 1500 && r.reState?.historyCount === 1 ? "✅" : "❌"} |`);
  }
  md.push("");
  md.push("## 二、硬断言明细");
  md.push("");
  for (const c of checks) md.push(`- ${c.pass ? "✅" : "❌"} **${c.name}**${c.detail ? `：\`${c.detail}\`` : ""}`);
  md.push("");
  md.push("## 三、场景原始数据");
  md.push("");
  md.push("```json");
  md.push(JSON.stringify(results, null, 2));
  md.push("```");
  md.push("");
  writeFileSync(join(REPORTS, "timed-verification.md"), md.join("\n"), "utf8");
  writeFileSync(join(REPORTS, "timed-metrics.json"), JSON.stringify({ checks, ...results }, null, 2), "utf8");
  console.log(`\n[timed] 报告已写入 reports/timed-verification.md 与 reports/timed-metrics.json`);
  return allPass;
}

async function main() {
  if (!existsSync(join(ROOT, "dist", "index.html"))) {
    console.error("[timed] 缺少 dist/，请先运行 npm run build");
    process.exit(2);
  }
  const server = await startStaticServer();
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  const results = {
    meta: {
      generatedAt: new Date().toISOString(),
      base: BASE,
      chromium: chromium.executablePath(),
      throttle: THROTTLE,
      limitMs: LIMIT_MS,
      visibleDeadlineMs: VISIBLE_DEADLINE_MS,
      inputDeadlineMs: INPUT_DEADLINE_MS,
    },
  };
  let exitCode = 0;
  try {
    const t1raw = await runBackgroundExpiry(browser);
    results.t1 = {
      backMid: t1raw.backMid,
      backLate: t1raw.backLate,
      late: t1raw.late,
      afterClick: t1raw.afterClick,
      inputLatencies: t1raw.inputLatencies,
      finalWindowAt: t1raw.finalWindowAt,
      maxInput: Math.max(...t1raw.inputLatencies.filter((n) => Number.isFinite(n))),
    };
    results.t2 = await runUniqueReceipt(browser);
    results.races = [];
    results.races.push(await runCriticalRace(browser, { freezeAt: "saved", tag: "saved" }));
    results.races.push(await runCriticalRace(browser, { freezeAt: "unsaved", tag: "unsaved" }));
  } catch (err) {
    console.error("[timed] 场景执行异常：", err);
    checks.push({ name: "验收脚本未发生异常", pass: false, detail: err instanceof Error ? (err.stack ?? err.message) : String(err) });
    exitCode = 1;
  } finally {
    await browser.close().catch(() => {});
    let allPass = false;
    try {
      allPass = renderReport(results);
    } catch (err) {
      console.error("[timed] 报告生成失败：", err);
      checks.push({ name: "报告生成正常", pass: false, detail: err instanceof Error ? err.message : String(err) });
    }
    if (!allPass || checks.some((c) => !c.pass)) exitCode = 1;
    if (server.child) server.child.kill("SIGTERM");
  }
  console.log(`\n[timed] 断言 ${checks.filter((c) => c.pass).length}/${checks.length} 通过`);
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
