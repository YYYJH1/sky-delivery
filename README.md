<p align="center"><b>English</b> · <a href="README_zh.md">简体中文</a></p>

# 楼顶外卖站

Build a rooftop drone fleet and keep food deliveries moving through the city's lunch and dinner rushes.

**[Play in your browser](https://yyyjh1.github.io/sky-delivery/)**

<p align="center"><img alt="Drones on duty in the group-meal challenge. The shift panel lets you give one batch priority." src="docs/screenshot.png" width="880"></p>

## Getting started

1. **Send the first order.** Click an order ticket on the map to send a drone. Automatic dispatch starts after you deliver the opening orders.
2. **Grow the fleet.** Click a rooftop station to buy drones or add bays. Build more stations as new districts open.
3. **Adjust dispatch.** Open 菜单 → 调度设置 to change delivery priority, batching or cooperation between stations. A rush summary also links here. Its 回看本场航线 button draws that rush's flight paths on the map, colored by station.
4. **Compare a change.** Once the data clerk arrives, choose 配送数据 → 显示推演按钮 to compare a purchase or strategy.
5. **Look up a control.** Open 菜单 → 新手指南 to check unlock conditions or turn automatic hints off.

## Cities and challenges

Expand the original city from Old Street to East Station, where you can book deliveries for arriving trains. Once you first reach the original city's ending, open 菜单 → 地图 to switch to Water Town or start the dispatch challenges. Once you first reach Water Town's ending, Mountain City (山城) opens. A valley separates its west and east slopes, and a full charge takes its drones only 60% as far as in the other two cities. Drones cannot make the round trip from the west slope to the far side of the east slope, so relay stations or cargo drones have to cover those orders. A station in the valley or ground vehicles on the valley ring road can also take over orders inside the valley. Every evening the night market in the valley plaza is closed to drones for a short time.

The six challenges unlock in order. Their previews show starting stations and busy delivery destinations. Four more shifts sit outside that order. 老街首班 opens after your first day in the original city, 双渡口 after you clear 渡口下午场, and 广场地面配送 after you clear 广场接驳. In 广场地面配送, a ground vehicle drives orders into the plaza while drones are kept out. 谷地夜市 opens with Mountain City. There, ground vehicles carry orders into the night market while it is closed to drones, and a relay station or a cargo drone reaches the far side of the east slope. After you clear any challenge or shift, 换一套订单 gives you another set of orders, scored separately and not counted as a clear. Every challenge and shift shows a challenge code on its briefing and results notes. Enter a code under 菜单 → 地图 to play the same set of orders. When you miss a target, the results show where and when the most orders missed their deadline, with an adjustment to try. Your first clear of any challenge or shift unlocks a rooftop decoration. Exiting a challenge returns you to the career you came from.

**Station handbook and next-day rewards.** Original-city careers keep a station handbook (站长手册) with twelve optional goals, opened from 菜单 → 站长手册 after your first day-end. Every four goals unlock a rooftop decoration. In every city, from the end of day 14, each day-end report offers two rewards for the next day. The one you pick takes effect when the next lunch rush starts, and the preselected one applies if you do not pick.

**New games and saves.** Choose 菜单 → 新开一局 to start from day one in another career. Each city has two career slots. Use 菜单 → 存档 to switch careers, keep up to three named checkpoints per career, undo a restore, or preview a save code before importing it.

**Controls.** Space pauses. Press 1, 2 or 3 to change speed. Esc or right click backs out. In Chrome and Edge, 菜单 → 置顶小窗 opens a small always-on-top window with the map and one line of current status. The game uses Chinese text and is designed for desktop windows of 1280 × 720 or larger.

## Run locally

With Node 22.18 or later, run this from the repository root:

```bash
npm ci
npm run dev
```

Open the address printed by Vite. Use `npm test` to run the tests and `npm run build` to build the web version.

## License

[MIT License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Font sources and licenses](public/fonts/SOURCES.md)
