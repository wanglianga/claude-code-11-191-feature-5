import { useEffect, useState } from "react";
import { useRoute } from "./lib/route";
import { getStudent, type Student } from "./lib/storage";
import { useStoreTick } from "./lib/useStoreTick";
import { wbMetrics } from "./lib/metrics";
import { TopNav, CatalogHome } from "./components/Catalog";
import QuestionView from "./components/QuestionView";
import ReviewPanel from "./components/ReviewPanel";
import StudentMenu from "./components/StudentMenu";
import MeasurePanel from "./components/MeasurePanel";

export default function App() {
  const { route, go } = useRoute();
  const [student, setStudent] = useState<Student | null>(() => getStudent());
  useStoreTick(); // 学生/草稿/提交变化时刷新目录状态点与署名

  useEffect(() => {
    wbMetrics.mark("app:mounted");
  }, []);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-text">
          <p className="app-kicker">课堂自练 · 本机草稿 · React + TypeScript + Vite 静态发布版</p>
          <h1>平板数学练习册</h1>
        </div>
        <StudentMenu student={student} onChange={setStudent} />
      </header>

      <TopNav active={route.key} go={go} />

      <main className="app-main">
        <div className="app-layout">
          <div className="app-primary">
            {route.key ? (
              <QuestionView key={route.key} questionKey={route.key} student={student} timed={route.timed} />
            ) : (
              <CatalogHome go={go} />
            )}
            <ReviewPanel />
          </div>
          <aside className="app-aside" aria-label="使用说明">
            <section className="help-card">
              <h2>三种进入方式</h2>
              <ul>
                <li>上方目录按钮：甲册第 7 / 19 题、乙册第 19 题。</li>
                <li>首页「册别 + 题号」直达（甲 19 / 乙 19）。</li>
                <li>网址直达：<code>?key=B19</code>、<code>?key=A19</code>、<code>?key=A7</code>。</li>
              </ul>
            </section>
            <section className="help-card">
              <h2>草稿与提交</h2>
              <ul>
                <li>每次输入即时写入浏览器 localStorage，键为 <code>practice-draft:&lt;题号&gt;</code>。</li>
                <li>甲册 A19 与乙册 B19 同号不同键，切题返回各自恢复。</li>
                <li>「交答案」后在下方核对面板查看全部提交记录。</li>
              </ul>
            </section>
            <section className="help-card">
              <h2>限时练习</h2>
              <ul>
                <li>入口带「限时」：<code>?key=B19&amp;timed=1</code>，共 12 秒，从点「开始限时练习」确认起算。</li>
                <li>离开页面（切到别的标签页）时间照常经过；回来立即按截止时刻核验剩时与交卷资格。</li>
                <li>第一个在时限内成功提交的答案生成唯一正式回执；同一练习在另一个标签页再交，只会查到原回执。</li>
              </ul>
            </section>
            <section className="help-card">
              <h2>几何题图怎么看</h2>
              <ul>
                <li>进甲册第 19 题先出轻量全图概览，答案框立即可写。</li>
                <li>点「参考线①／②」按需加载对应远距区域的全分辨率明细。</li>
                <li>回看走内存缓存，不重复传输；<code>?measure=1</code> 可看实时测量。</li>
              </ul>
            </section>
          </aside>
        </div>
      </main>

      <footer className="app-footer">
        <p>
          合成练习样本 · 题图与题面来自题目公开附件（geometry.svg 两条参考线线型原样保留）·
          本地验收：<code>npm run acceptance</code> · 限时验收：<code>npm run verify:timed</code>
        </p>
      </footer>

      {route.measure && <MeasurePanel />}
    </div>
  );
}
