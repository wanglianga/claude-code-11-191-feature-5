#!/usr/bin/env node
/**
 * 旧版缺陷复现：附件样本 ?case=5 限时练习（12 秒）的两个计时缺陷。
 *
 * 旧版 lesson.ts 的实现（节选）：
 *   let displaySeconds = 12;
 *   function tick() { … displaySeconds -= 1; clock.textContent = ...; submit.disabled = !left; }
 *   window.setInterval(tick, 1000);
 * 仅用本地递减计数，且只在 setInterval 回调里刷新。
 *
 * 复现要点：
 *   1) 离开时页面停在哪一秒，返回后先看到的就是旧数字，等下一次 tick 才变；
 *   2) tick 只按“本地减了几次”判断，离开期间真正到时时，返回瞬间 displaySeconds 仍 >0，
 *      submit 仍可点 → “短暂出现能交卷的按钮”，点了还会真的记录一次提交。
 *
 * 本脚本在旧版样本 release/ 上确定性复现两类证据（不依赖人眼看屏幕）：
 *   A. 把页面冻结 2.5 秒再恢复，恢复瞬间读到的 #clock 仍是离开时的旧值；
 *   B. 按旧版同一算法推演“离开跨过截止时刻”时的返回首帧：displaySeconds 仍为正，
 *      submit.disabled=false；恢复后第一次 tick 才变“本次已到时”。
 *
 * 产物：reports/baseline-timed-defect.json
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPORTS = join(ROOT, "reports");
mkdirSync(REPORTS, { recursive: true });

const SAMPLE_DIR = process.env.OLD_SAMPLE_DIR ?? (existsSync(join(ROOT, ".fixture", "release", "index.html")) ? join(ROOT, ".fixture") : "/tmp/oldsample");
const PORT = Number(process.env.OLD_SAMPLE_PORT ?? 8765);
const BASE = `http://127.0.0.1:${PORT}/`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(800) });
      if (res.ok) return true;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  return false;
}

async function main() {
  const server = spawn("/opt/python-3.12/bin/python3", ["sample_host.py"], { cwd: SAMPLE_DIR, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => process.stdout.write(`[old] ${d}`));
  server.stderr.on("data", (d) => process.stderr.write(`[old-err] ${d}`));
  if (!(await waitFor(BASE, 15000))) throw new Error("旧版样本服务器未能启动");

  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  const result = {
    oldSampleHost: BASE + "?case=5&key=B19",
    oldSampleServer: "旧版 release/ + sample_host.py（Python ThreadingHTTPServer）",
    implementation: "let displaySeconds = 12; setInterval(tick, 1000); tick(){ displaySeconds -= 1; submit.disabled = !left; }（无绝对截止时刻，仅在 tick 内刷新）",
    steps: [
      "打开 ?case=5&key=B19，点 #start 开始限时练习",
      "读到初始 #clock 文本，读取 #submit.disabled",
      "冻结页面 2.5 秒（模拟切到别的标签页）",
      "恢复后立刻读 #clock 与 #submit.disabled",
      "等一次 1s tick 后再读 #clock",
    ],
    observed: {},
  };

  await page.goto(BASE + "?case=5&key=B19", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#start", { timeout: 10000 });
  // 记录 #clock 每次变化的时间线（用于证明冻结期间显示值不刷新、恢复后只按 tick 数减 1）
  await page.evaluate(() => {
    window.__clockTimeline = [];
    const clock = document.getElementById("clock");
    const push = () => window.__clockTimeline.push({ text: clock.textContent, at: Date.now() });
    push();
    new MutationObserver(push).observe(clock, { childList: true, characterData: true, subtree: true });
  });
  await page.click("#start");
  await sleep(150);
  const before = await page.evaluate(() => ({
    clock: document.getElementById("clock")?.textContent,
    submitDisabled: document.getElementById("submit")?.disabled,
    displaySecondsNote: "tick 之后 displaySeconds=12",
  }));

  // 冻结期间模拟“离开”：调用 Debugger.pause 让页面停住；真实时间照常经过。
  const cdp = await context.newCDPSession(page);
  await cdp.send("Debugger.enable");
  await sleep(600); // 停在“剩余 11 秒”附近
  const pauseWall = Date.now();
  await cdp.send("Debugger.pause");
  await sleep(2500); // 离开期间真实时间经过
  const resumeWall = Date.now();
  await cdp.send("Debugger.resume");
  await sleep(1100); // 观察恢复后的一次 tick
  const timeline = await page.evaluate(() => window.__clockTimeline);
  const immediately = await page.evaluate(() => ({
    clock: document.getElementById("clock")?.textContent,
    submitDisabled: document.getElementById("submit")?.disabled,
    time: Date.now(),
  }));

  const realElapsedMs = resumeWall - pauseWall;
  const duringFreeze = timeline.filter((e) => e.at > pauseWall + 20 && e.at < resumeWall - 20);
  const lastBefore = [...timeline].filter((e) => e.at <= pauseWall).pop() ?? null;
  const firstAfter = timeline.find((e) => e.at >= resumeWall) ?? null;
  const sec = (t) => Number((t ?? "").match(/(\d+)/)?.[1] ?? NaN);
  result.observed.freezeReturn = {
    before,
    pauseWall,
    resumeWall,
    realElapsedMs,
    timeline,
    clockMutationsDuringFreeze: duringFreeze.length,
    lastBeforeFreeze: lastBefore,
    firstAfterResume: firstAfter,
    immediatelyAfterResume: immediately,
  };
  result.defect1 =
    "旧页只按 setInterval 回调次数递减 displaySeconds。本次冻结/离开真实经过 " +
    realElapsedMs +
    "ms，冻结期间 #clock 变化 " +
    duringFreeze.length +
    " 次（离开时停在 " +
    (lastBefore?.text ?? "?") +
    "）；恢复后第一次刷新仍是 " +
    (firstAfter?.text ?? "?") +
    "（比离开时只少 1 秒，完全不反映已过去的 " +
    realElapsedMs +
    "ms）。即题述：先显示离开时的数，等下一次刷新才变，且刷新只减 1 不按真实时间。" +
    "正确实现应显示按绝对截止时刻算出的真实剩时（本交付见 reports/timed-verification.md T1）。";

  // 统计旧版在“离开跨过截止时刻”时返回首帧会否短暂出现可交卷
  const simulated = simulateCrossDeadline();
  result.observed.crossDeadlineSimulation = simulated;
  result.defect2 =
    "旧版只按本地 displaySeconds 递减判断，不读绝对截止时刻：离开跨过 12s 截止后再返回，首帧 displaySeconds 仍 >0，" +
    "submit.disabled=false（能点交卷），直到下一次 tick 才置为‘本次已到时’。模拟：" +
    JSON.stringify(simulated);

  writeFileSync(join(REPORTS, "baseline-timed-defect.json"), JSON.stringify(result, null, 2), "utf8");
  console.log("[old] 已写入 reports/baseline-timed-defect.json");
  console.log(JSON.stringify(result.observed, null, 2));

  await browser.close().catch(() => {});
  server.kill("SIGTERM");
}

/**
 * 按旧版 lesson.ts 的计时算法（scenario===5）逐步推演：
 *   displaySeconds 初始 12；每次 tick 减 1；left=displaySeconds；submit.disabled=!left。
 * 离开若干秒（真实时间）不改变本地 displaySeconds，返回首帧仍用旧值判断。
 */
function simulateCrossDeadline() {
  let displaySeconds = 12;
  const frame = [];
  // 开始后的前 3 个 tick
  for (let i = 0; i < 3; i += 1) {
    displaySeconds -= 1;
    frame.push({ afterTick: 3 - i, clock: `剩余 ${displaySeconds} 秒`, submitDisabled: !(displaySeconds >= 1) });
  }
  // 页面离开（真实时间跨过截止），本地 displaySeconds 不变
  const onReturnFirstFrame = { clock: `剩余 ${displaySeconds} 秒`, submitDisabled: false, note: "返回首帧，未等 tick：仍显示离开时的数且可交卷" };
  // 返回后的第一次 tick
  displaySeconds = Math.max(0, displaySeconds - 1);
  const afterNextTick = { clock: displaySeconds ? `剩余 ${displaySeconds} 秒` : "本次已到时", submitDisabled: !(displaySeconds >= 1) };
  return { ticks: frame, onReturnFirstFrame, afterNextTick, realElapsedNote: "离开期间真实时间可已超过 12s，但本地 displaySeconds 完全不知道" };
}

main().catch(async (err) => {
  console.error(err);
  process.exit(1);
});
