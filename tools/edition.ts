// 让脚本按试玩版运行：环境变量 SKY_DEMO=1 时设好试玩版的开关（src/content/edition.ts）。
// 内容表和词表在载入时就读这个开关，所以引入本文件的一行要排在引入 src/ 的各行之前。工作线程继承环境变量，它的入口文件也先引入这里。
if (process.env.SKY_DEMO === '1') (globalThis as { __SKY_DEMO__?: boolean }).__SKY_DEMO__ = true;
