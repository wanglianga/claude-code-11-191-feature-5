# 限时练习 · 计时/返回核验/交卷回执 专项验收报告

- 生成时间：2026-12-11T01:14:19.554Z
- 被测地址：http://127.0.0.1:8772（`npm run build` 产物 dist/，零依赖静态服务器 scripts/serve-dist.mjs）
- 浏览器：真实 Chromium（/home/node/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome），每场景独立空缓存上下文，同题练习独立开始
- 网络条件：CDP 5 Mbps 下行（625000 B/s）、往返 100ms
- 关键常量：限时 12s（从确认开始起算）；返回核验 ≤200ms；输入→可见 ≤100ms；提交租约 300ms
- 硬断言：**45/45 通过**；总体结论：✅ 全部通过

## 一、逐项结论

| 验收项 | 实测 | 结论 |
| --- | --- | --- |
| 后台离开期间到时，返回即核验 | 离开 1200ms 返回：剩余 11 秒（绘制 20.2ms）；离开至到时后返回：本次已到时（绘制 27.1ms） | ✅ |
| 到时后返回仍可作答、但不可交卷 | 草稿已写入；交卷按钮禁用=true，点击被拒 | ✅ |
| 最后 3 秒连续输入 输入→可见 | 最大 7.3ms（窗口状态 final-3s） | ✅ |
| 唯一正式回执（双标签页） | A 首次=receipt-a50d7787-9e3…（等待 280ms）；B 迟到只查到同号（等待 517ms） | ✅ |
| 关闭重开仍只有一份回执 | 1 份历史，回执一致 | ✅ |
| 临界竞争（挂起于已保存时点） | B 点击前按钮禁用=true；B 等待 268ms（迟到点击、无新提交，按点击到确认原回执计）；唯一回执=「A 页答案：临界竞争甲」；重开历史 1 份 | ✅ |
| 临界竞争（挂起于尚未保存时点） | B 点击前按钮禁用=false；B 等待 181ms（提交函数计时 181ms）；唯一回执=「B 页答案：临界竞争乙」；重开历史 1 份 | ✅ |

## 二、硬断言明细

- ✅ **T1 计时从确认开始起算（绝对截止 = 开始 + 12s）**：`{"startedAt":1796951660157,"deadline":1796951672157}`
- ✅ **T1 切出 1.2s 后返回：同一任务内即显示正确剩时（≈11s，非离开时的旧数）**：`{"syncMs":0.4000000022351742,"clockText":"剩余 11 秒","remainingAttr":"10637","timedState":"running","submitDisabled":false,"submitEligible":"1","lagMs":20.2}`
- ✅ **T1 可见后同步核验 ≤200ms（不等下一次 tick）**：`{"syncMs":0.4000000022351742,"remainingAttr":"10637"}`
- ✅ **T1 可见后两帧内完成核验绘制 ≤200ms**：`{"lagMs":20.2}`
- ✅ **T1 未到时交卷仍可交**：`{"submitDisabled":false,"clock":"剩余 11 秒"}`
- ✅ **T1 离开期间到时：返回即显示“本次已到时”，不再显示旧剩时**：`{"syncMs":0.19999999925494194,"clockText":"本次已到时","remainingAttr":"0","timedState":"expired","submitDisabled":true,"submitEligible":"0","lagMs":27.1}`
- ✅ **T1 到时返回同步核验 ≤200ms 且交卷按钮已不可交**：`{"syncMs":0.19999999925494194,"submitDisabled":true,"eligible":"0"}`
- ✅ **T1 到时返回两帧内完成核验绘制 ≤200ms**：`{"lagMs":27.1}`
- ✅ **T1 到时后交卷按钮不可交（不会短暂出现可交卷）**：`{"submitDisabled":true,"eligible":"0"}`
- ✅ **T1 到时返回后仍能继续写草稿（可写入）**：`{"draftTail":"仍在写：这份草稿应保存但不可交卷","submitDisabled":true}`
- ✅ **T1 到时后即使点击交卷也被拒绝（无回执生成、无交卷记录）**：`{"receipt":null,"historyCount":0,"submissionCount":null,"message":"草稿已自动保存 · B19 · 01:14:33"}`
- ✅ **T1 记录输入测量发生在最后 3 秒窗口内**：`{"state":"final-3s","remaining":"2987"}`
- ✅ **T1 最后 3 秒连续作答：任一次输入到字符可见 ≤100ms**：`{"samples":[7.3,2.6,1.8,1.9,1.9,2.4],"max":7.3,"domMax":7.3}`
- ✅ **T2 第二个标签页读到同一份练习（同一截止时刻）**：`{"deadline":1796951697530}`
- ✅ **T2 A 页首次提交生成正式回执**：`{"receiptId":"receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62"}`
- ✅ **T2 正常提交（A 页首次）等待 ≤1s**：`{"aLatencyMs":280,"aWaitedMs":"181.9"}`
- ✅ **T2 B 页迟到提交只查到原回执（同一回执号，不覆盖）**：`{"aReceipt":"receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62","bReceipt":"receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62"}`
- ✅ **T2 两页认领的答案一致（均为 A 页首个成功答案）**：`{"aText":"A 页答案：先提交这份","bText":"A 页答案：先提交这份"}`
- ✅ **T2 B 页迟到提交只读到原回执（同一回执号、未改写答案、未二次写入）**：`{"bSeesReceiptBeforeClick":true,"bPreClick":{"disabled":true,"hasReceiptDom":true},"outcome":null,"bAnswer":"B 页答案：后提交只能查到原回执"}`
- ✅ **T2 B 页迟到再交没有产生第二份回执或第二条历史**：`{"historyCount":1,"submissionCount":"1","receiptId":"receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62"}`
- ✅ **T2 B 页在本页看到原回执后交卷按钮保持禁用（迟到点击被 UI+存储双重拒绝）**：`{"submitDisabled":true,"preClick":{"disabled":true,"hasReceiptDom":true}}`
- ✅ **T2 提交历史中该题只有一份回执记录**：`{"aHistory":1,"bHistory":1,"count":"1"}`
- ✅ **T2 B 页迟到提交在截止前很快返回（≤1s）**：`{"bLatencyMs":517,"bWaitedMs":null}`
- ✅ **T2 关闭重开后仍只有一份回执且答案一致**：`{"receiptId":"receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62","historyCount":1}`
- ✅ **T2 已有回执的题在重开后不可再交**：`{"canSubmitAfterReopen":false}`
- ✅ **T2 已有回执的题答案框为只读（答案不可改写）**：`{"readOnlyAfterReopen":true}`
- ✅ **T3(saved) B 页在截止前完成正常提交（≤1.5s，远小于 12s 时限）**：`{"bWaitedMs":268,"deadlineInMs":10686}`
- ✅ **T3(saved) B 页在截止前拿到唯一回执**：`{"receiptId":"receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b","at":1796951689367,"deadline":1796951700626}`
- ✅ **T3(saved) B 页未因 A 挂起而一直等到超时**：`{"bWaitedMs":268}`
- ✅ **T3(saved) A 已先保存时，B 页点击前已看到原回执、再交不产生第二份回执**：`{"bBeforeClick":{"disabled":true,"hasReceiptDom":true},"historyCount":1,"receiptId":"receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b"}`
- ✅ **T3(saved) 恢复 A 后两页认领同一份回执**：`{"aReceipt":"receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b","bReceipt":"receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b"}`
- ✅ **T3(saved) 恢复 A 后两页认领的答案一致（此处应为最先落库的「A 页」答案）**：`{"aText":"A 页答案：临界竞争甲","bText":"A 页答案：临界竞争甲","expectedWinner":"A 页答案：临界竞争甲"}`
- ✅ **T3(saved) 历史记录仍只有一份回执**：`{"aHistory":1,"bHistory":1}`
- ✅ **T3(saved) 唯一回执内容与挂起时点一致**：`{"expectedWinner":"A 页答案：临界竞争甲","actual":"A 页答案：临界竞争甲","aSavedBeforeFreeze":true}`
- ✅ **T3(saved) 关闭重开后仍只有一份回执且内容一致**：`{"historyCount":1,"receiptId":"receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b","expected":"receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b"}`
- ✅ **T3(unsaved) B 页在截止前完成正常提交（≤1.5s，远小于 12s 时限）**：`{"bWaitedMs":181,"deadlineInMs":10894}`
- ✅ **T3(unsaved) B 页在截止前拿到唯一回执**：`{"receiptId":"receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94","at":1796951691944,"deadline":1796951703363}`
- ✅ **T3(unsaved) B 页未因 A 挂起而一直等到超时**：`{"bWaitedMs":181}`
- ✅ **T3(unsaved) B 页提交结果为本页首次成功（saved）**：`{"outcome":"saved","waitedMs":"181.2"}`
- ✅ **T3(unsaved) 恢复 A 后两页认领同一份回执**：`{"aReceipt":"receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94","bReceipt":"receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94"}`
- ✅ **T3(unsaved) 恢复 A 后两页认领的答案一致（此处应为最先落库的「B 页」答案）**：`{"aText":"B 页答案：临界竞争乙","bText":"B 页答案：临界竞争乙","expectedWinner":"B 页答案：临界竞争乙"}`
- ✅ **T3(unsaved) A 恢复后只查到 B 的原回执（adopted，不覆盖）**：`{"aOutcome":"adopted","aReceipt":"receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94","bReceipt":"receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94"}`
- ✅ **T3(unsaved) 历史记录仍只有一份回执**：`{"aHistory":1,"bHistory":1}`
- ✅ **T3(unsaved) 唯一回执内容与挂起时点一致**：`{"expectedWinner":"B 页答案：临界竞争乙","actual":"B 页答案：临界竞争乙","aSavedBeforeFreeze":false}`
- ✅ **T3(unsaved) 关闭重开后仍只有一份回执且内容一致**：`{"historyCount":1,"receiptId":"receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94","expected":"receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94"}`

## 三、场景原始数据

```json
{
  "meta": {
    "generatedAt": "2026-12-11T01:14:19.554Z",
    "base": "http://127.0.0.1:8772",
    "chromium": "/home/node/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome",
    "throttle": {
      "offline": false,
      "latency": 100,
      "downloadThroughput": 625000,
      "uploadThroughput": 625000
    },
    "limitMs": 12000,
    "visibleDeadlineMs": 200,
    "inputDeadlineMs": 100
  },
  "t1": {
    "backMid": {
      "syncMs": 0.4000000022351742,
      "clockText": "剩余 11 秒",
      "remainingAttr": "10637",
      "timedState": "running",
      "submitDisabled": false,
      "submitEligible": "1",
      "lagMs": 20.2
    },
    "backLate": {
      "syncMs": 0.19999999925494194,
      "clockText": "本次已到时",
      "remainingAttr": "0",
      "timedState": "expired",
      "submitDisabled": true,
      "submitEligible": "0",
      "lagMs": 27.1
    },
    "late": {
      "clockText": "本次已到时",
      "remainingAttr": "0",
      "timedState": "expired",
      "expiredAttr": "1",
      "submitDisabled": true,
      "submitEligible": "0",
      "receipt": null,
      "receiptMirror": null,
      "submissionCount": null,
      "practice": {
        "key": "B19",
        "startedAt": 1796951660157,
        "durationMs": 12000,
        "deadline": 1796951672157,
        "sessionId": "session-f80b8dce-abf1-4208-92be-db9af8d66474"
      },
      "legacyLimit": "1796951672157",
      "answer": "离开前草稿：限时练习进行中",
      "answerReadOnly": false,
      "message": "已到时：本轮练习已结束，不能再交答案",
      "receiptDom": null,
      "submitOutcome": null,
      "submitWaitedMs": null,
      "visibilityLagMs": "27.1",
      "historyCount": 0
    },
    "afterClick": {
      "clockText": "本次已到时",
      "remainingAttr": "0",
      "timedState": "expired",
      "expiredAttr": "1",
      "submitDisabled": true,
      "submitEligible": "0",
      "receipt": null,
      "receiptMirror": null,
      "submissionCount": null,
      "practice": {
        "key": "B19",
        "startedAt": 1796951660157,
        "durationMs": 12000,
        "deadline": 1796951672157,
        "sessionId": "session-f80b8dce-abf1-4208-92be-db9af8d66474"
      },
      "legacyLimit": "1796951672157",
      "answer": "到时返回后仍在写：这份草稿应保存但不可交卷",
      "answerReadOnly": false,
      "message": "草稿已自动保存 · B19 · 01:14:33",
      "receiptDom": null,
      "submitOutcome": null,
      "submitWaitedMs": null,
      "visibilityLagMs": "27.1",
      "historyCount": 0
    },
    "inputLatencies": [
      7.3,
      2.6,
      1.8,
      1.9,
      1.9,
      2.4
    ],
    "finalWindowAt": {
      "state": "final-3s",
      "remaining": "2987"
    },
    "maxInput": 7.3
  },
  "t2": {
    "aState": {
      "clockText": "剩余 11 秒",
      "remainingAttr": "10816",
      "timedState": "running",
      "expiredAttr": "0",
      "submitDisabled": true,
      "submitEligible": "0",
      "receipt": {
        "key": "B19",
        "receiptId": "receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62",
        "text": "A 页答案：先提交这份",
        "at": 1796951686676,
        "sessionId": "session-59d8672f-4ddd-4f6b-9069-7e04c7af7cd8",
        "sourceTab": "tab-9dd308f0-d22b-4ce9-b9f2-56f2b5169ee2"
      },
      "receiptMirror": "B19 | A 页答案：先提交这份",
      "submissionCount": "1",
      "practice": {
        "key": "B19",
        "startedAt": 1796951685530,
        "durationMs": 12000,
        "deadline": 1796951697530,
        "sessionId": "session-59d8672f-4ddd-4f6b-9069-7e04c7af7cd8"
      },
      "legacyLimit": "1796951697530",
      "answer": "A 页答案：先提交这份",
      "answerReadOnly": true,
      "message": "已交答案 · 正式回执 receipt-a50d7787-9… 已在浏览器内保存（不可再交）",
      "receiptDom": "receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62",
      "submitOutcome": "saved",
      "submitWaitedMs": "181.9",
      "visibilityLagMs": null,
      "historyCount": 1
    },
    "bState": {
      "clockText": "剩余 11 秒",
      "remainingAttr": "10037",
      "timedState": "running",
      "expiredAttr": "0",
      "submitDisabled": true,
      "submitEligible": "0",
      "receipt": {
        "key": "B19",
        "receiptId": "receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62",
        "text": "A 页答案：先提交这份",
        "at": 1796951686676,
        "sessionId": "session-59d8672f-4ddd-4f6b-9069-7e04c7af7cd8",
        "sourceTab": "tab-9dd308f0-d22b-4ce9-b9f2-56f2b5169ee2"
      },
      "receiptMirror": "B19 | A 页答案：先提交这份",
      "submissionCount": "1",
      "practice": {
        "key": "B19",
        "startedAt": 1796951685530,
        "durationMs": 12000,
        "deadline": 1796951697530,
        "sessionId": "session-59d8672f-4ddd-4f6b-9069-7e04c7af7cd8"
      },
      "legacyLimit": "1796951697530",
      "answer": "B 页答案：后提交只能查到原回执",
      "answerReadOnly": true,
      "message": "草稿已自动保存 · B19 · 01:14:46",
      "receiptDom": "receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62",
      "submitOutcome": null,
      "submitWaitedMs": null,
      "visibilityLagMs": null,
      "historyCount": 1
    },
    "aLatency": 280,
    "bLatency": 517,
    "reState": {
      "clockText": "剩余 10 秒",
      "remainingAttr": "9570",
      "timedState": "running",
      "expiredAttr": "0",
      "submitDisabled": true,
      "submitEligible": "0",
      "receipt": {
        "key": "B19",
        "receiptId": "receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62",
        "text": "A 页答案：先提交这份",
        "at": 1796951686676,
        "sessionId": "session-59d8672f-4ddd-4f6b-9069-7e04c7af7cd8",
        "sourceTab": "tab-9dd308f0-d22b-4ce9-b9f2-56f2b5169ee2"
      },
      "receiptMirror": "B19 | A 页答案：先提交这份",
      "submissionCount": "1",
      "practice": {
        "key": "B19",
        "startedAt": 1796951685530,
        "durationMs": 12000,
        "deadline": 1796951697530,
        "sessionId": "session-59d8672f-4ddd-4f6b-9069-7e04c7af7cd8"
      },
      "legacyLimit": "1796951697530",
      "answer": "B 页答案：后提交只能查到原回执",
      "answerReadOnly": true,
      "message": "答案框已就绪；点「开始限时练习」后开始计时",
      "receiptDom": "receipt-a50d7787-9e39-4a53-a4a7-2095febf9a62",
      "submitOutcome": null,
      "submitWaitedMs": null,
      "visibilityLagMs": null,
      "historyCount": 1
    }
  },
  "races": [
    {
      "freezeAt": "saved",
      "aSavedBeforeFreeze": true,
      "bBeforeClick": {
        "disabled": true,
        "hasReceiptDom": true
      },
      "bWaited": 268,
      "bOutcomeWaitedMs": null,
      "aState": {
        "clockText": "剩余 11 秒",
        "remainingAttr": "10303",
        "timedState": "running",
        "expiredAttr": "0",
        "submitDisabled": true,
        "submitEligible": "0",
        "receipt": {
          "key": "B19",
          "receiptId": "receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b",
          "text": "A 页答案：临界竞争甲",
          "at": 1796951689367,
          "sessionId": "session-c8507529-b824-4697-bb4e-047d9ccdecdc",
          "sourceTab": "tab-10c21d81-35c1-4651-9c81-fc7072a15897"
        },
        "receiptMirror": "B19 | A 页答案：临界竞争甲",
        "submissionCount": "1",
        "practice": {
          "key": "B19",
          "startedAt": 1796951688626,
          "durationMs": 12000,
          "deadline": 1796951700626,
          "sessionId": "session-c8507529-b824-4697-bb4e-047d9ccdecdc"
        },
        "legacyLimit": "1796951700626",
        "answer": "A 页答案：临界竞争甲",
        "answerReadOnly": true,
        "message": "已交答案 · 正式回执 receipt-d3577f7e-c… 已在浏览器内保存（不可再交）",
        "receiptDom": "receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b",
        "submitOutcome": "saved",
        "submitWaitedMs": "181.6",
        "visibilityLagMs": null,
        "historyCount": 1
      },
      "bState": {
        "clockText": "剩余 11 秒",
        "remainingAttr": "10928",
        "timedState": "running",
        "expiredAttr": "0",
        "submitDisabled": true,
        "submitEligible": "0",
        "receipt": {
          "key": "B19",
          "receiptId": "receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b",
          "text": "A 页答案：临界竞争甲",
          "at": 1796951689367,
          "sessionId": "session-c8507529-b824-4697-bb4e-047d9ccdecdc",
          "sourceTab": "tab-10c21d81-35c1-4651-9c81-fc7072a15897"
        },
        "receiptMirror": "B19 | A 页答案：临界竞争甲",
        "submissionCount": "1",
        "practice": {
          "key": "B19",
          "startedAt": 1796951688626,
          "durationMs": 12000,
          "deadline": 1796951700626,
          "sessionId": "session-c8507529-b824-4697-bb4e-047d9ccdecdc"
        },
        "legacyLimit": "1796951700626",
        "answer": "B 页答案：临界竞争乙",
        "answerReadOnly": true,
        "message": "草稿已自动保存 · B19 · 01:14:49",
        "receiptDom": "receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b",
        "submitOutcome": null,
        "submitWaitedMs": null,
        "visibilityLagMs": null,
        "historyCount": 1
      },
      "expectedWinner": "A 页答案：临界竞争甲",
      "reState": {
        "clockText": "剩余 10 秒",
        "remainingAttr": "9775",
        "timedState": "running",
        "expiredAttr": "0",
        "submitDisabled": true,
        "submitEligible": "0",
        "receipt": {
          "key": "B19",
          "receiptId": "receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b",
          "text": "A 页答案：临界竞争甲",
          "at": 1796951689367,
          "sessionId": "session-c8507529-b824-4697-bb4e-047d9ccdecdc",
          "sourceTab": "tab-10c21d81-35c1-4651-9c81-fc7072a15897"
        },
        "receiptMirror": "B19 | A 页答案：临界竞争甲",
        "submissionCount": "1",
        "practice": {
          "key": "B19",
          "startedAt": 1796951688626,
          "durationMs": 12000,
          "deadline": 1796951700626,
          "sessionId": "session-c8507529-b824-4697-bb4e-047d9ccdecdc"
        },
        "legacyLimit": "1796951700626",
        "answer": "B 页答案：临界竞争乙",
        "answerReadOnly": true,
        "message": "答案框已就绪；点「开始限时练习」后开始计时",
        "receiptDom": "receipt-d3577f7e-c24e-45f1-83d5-0cf0a912df7b",
        "submitOutcome": null,
        "submitWaitedMs": null,
        "visibilityLagMs": null,
        "historyCount": 1
      }
    },
    {
      "freezeAt": "unsaved",
      "aSavedBeforeFreeze": false,
      "bBeforeClick": {
        "disabled": false,
        "hasReceiptDom": false
      },
      "bWaited": 181,
      "bOutcomeWaitedMs": 181,
      "aState": {
        "clockText": "剩余 11 秒",
        "remainingAttr": "10501",
        "timedState": "running",
        "expiredAttr": "0",
        "submitDisabled": true,
        "submitEligible": "0",
        "receipt": {
          "key": "B19",
          "receiptId": "receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94",
          "text": "B 页答案：临界竞争乙",
          "at": 1796951691944,
          "sessionId": "session-39c66a95-9bcc-4eee-a3db-d8a7b501973d",
          "sourceTab": "tab-80e4ff8f-73b4-4a26-b770-a20e87a27200"
        },
        "receiptMirror": "B19 | B 页答案：临界竞争乙",
        "submissionCount": "1",
        "practice": {
          "key": "B19",
          "startedAt": 1796951691363,
          "durationMs": 12000,
          "deadline": 1796951703363,
          "sessionId": "session-39c66a95-9bcc-4eee-a3db-d8a7b501973d"
        },
        "legacyLimit": "1796951703363",
        "answer": "A 页答案：临界竞争甲",
        "answerReadOnly": true,
        "message": "另一标签页已先交卷：本页只查到原回执 receipt-acff1768-5…（答案不再改写）",
        "receiptDom": "receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94",
        "submitOutcome": "adopted",
        "submitWaitedMs": "782.9",
        "visibilityLagMs": null,
        "historyCount": 1
      },
      "bState": {
        "clockText": "剩余 12 秒",
        "remainingAttr": "11082",
        "timedState": "running",
        "expiredAttr": "0",
        "submitDisabled": true,
        "submitEligible": "0",
        "receipt": {
          "key": "B19",
          "receiptId": "receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94",
          "text": "B 页答案：临界竞争乙",
          "at": 1796951691944,
          "sessionId": "session-39c66a95-9bcc-4eee-a3db-d8a7b501973d",
          "sourceTab": "tab-80e4ff8f-73b4-4a26-b770-a20e87a27200"
        },
        "receiptMirror": "B19 | B 页答案：临界竞争乙",
        "submissionCount": "1",
        "practice": {
          "key": "B19",
          "startedAt": 1796951691363,
          "durationMs": 12000,
          "deadline": 1796951703363,
          "sessionId": "session-39c66a95-9bcc-4eee-a3db-d8a7b501973d"
        },
        "legacyLimit": "1796951703363",
        "answer": "B 页答案：临界竞争乙",
        "answerReadOnly": true,
        "message": "已交答案 · 正式回执 receipt-acff1768-5… 已在浏览器内保存（不可再交）",
        "receiptDom": "receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94",
        "submitOutcome": "saved",
        "submitWaitedMs": "181.2",
        "visibilityLagMs": null,
        "historyCount": 1
      },
      "expectedWinner": "B 页答案：临界竞争乙",
      "reState": {
        "clockText": "剩余 11 秒",
        "remainingAttr": "10161",
        "timedState": "running",
        "expiredAttr": "0",
        "submitDisabled": true,
        "submitEligible": "0",
        "receipt": {
          "key": "B19",
          "receiptId": "receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94",
          "text": "B 页答案：临界竞争乙",
          "at": 1796951691944,
          "sessionId": "session-39c66a95-9bcc-4eee-a3db-d8a7b501973d",
          "sourceTab": "tab-80e4ff8f-73b4-4a26-b770-a20e87a27200"
        },
        "receiptMirror": "B19 | B 页答案：临界竞争乙",
        "submissionCount": "1",
        "practice": {
          "key": "B19",
          "startedAt": 1796951691363,
          "durationMs": 12000,
          "deadline": 1796951703363,
          "sessionId": "session-39c66a95-9bcc-4eee-a3db-d8a7b501973d"
        },
        "legacyLimit": "1796951703363",
        "answer": "B 页答案：临界竞争乙",
        "answerReadOnly": true,
        "message": "答案框已就绪；点「开始限时练习」后开始计时",
        "receiptDom": "receipt-acff1768-5c8f-42e9-8c4e-43b16fc64f94",
        "submitOutcome": null,
        "submitWaitedMs": null,
        "visibilityLagMs": null,
        "historyCount": 1
      }
    }
  ]
}
```
