<p align="center"><b>English</b> · <a href="README_zh.md">简体中文</a></p>

# 楼顶外卖站

Build a rooftop drone fleet and keep food deliveries moving through the city's lunch and dinner rushes.

**[Play in your browser](https://yyyjh1.github.io/sky-delivery/)**

<p align="center"><img alt="Drones on duty in the group-meal challenge. The shift panel lets you give one batch priority." src="docs/screenshot.png" width="880"></p>

## Getting started

1. **Send the first order.** Click an order ticket on the map to send a drone. Automatic dispatch starts after you deliver the opening orders.
2. **Grow the fleet.** Click a rooftop station to buy drones or add bays. Build more stations as new districts open.
3. **Adjust dispatch.** Open 菜单 → 调度设置 to change delivery priority, batching or cooperation between stations. A rush summary also links here. Its 航线回放 button draws that rush's flight paths on the map, colored by station.
4. **Compare a change.** Once the data clerk arrives, choose 配送数据 → 显示推演按钮 to compare a purchase or strategy.
5. **Look up a control.** Open 菜单 → 新手指南 to check unlock conditions or turn automatic hints off.

## Cities and challenges

Expand the original city from Old Street to East Station, where you can book deliveries for arriving trains. Once you first reach the original city's ending, open 菜单 → 地图 to switch to Water Town or start the dispatch challenges. Once you first reach Water Town's ending, Mountain City (山城) opens. A valley separates its west and east slopes, and a full charge takes its drones only 60% as far as in the other two cities. Drones cannot make the round trip from the west slope to the far side of the east slope, so those orders need a charging station in the valley or a cargo drone. A station in the valley, or delivery vehicles from a garage on the valley ring road, can also take over orders inside the valley. Every evening the night market in the valley plaza is closed to drones for a short time.

**Opening University Town (大学城).** You can save up for a landing pad and four drones, or pay just the opening fee (只开通). The district note shows the cost of a site and the first drone. If you have no landing pads left to build, it points to a regular station. Choose a rooftop, then use the note to buy drones and bays as you earn money. If you have set purchase targets for the district, the purchasing clerk gives its first four drones priority during the opening week and respects your cash reserve. During the first week, office customers stagger their orders and favor nearby shops. University Town takes about 35% and 65% of its usual regular orders on the first two days. On days 3–7, each local drone lets you take more orders, up to the full amount with four drones. Normal demand resumes on day 8. Check the first full dinner rush report to see how many University Town orders the office district handled.

**Optional practice.** Once the office district opens and you have two regular stations, try 午餐练习 under 菜单 → 地图 → 调度挑战. At South Bank Market, open 片区活动 → 南岸赶集 to try 南岸收市. Compare rooftops and pickup times for the north street, the south street and two buildings in the east. On the original briefing for 谷地夜市, 广场地面配送 or 双渡口, try a closing rush, a crowd leaving the plaza or staggered ferry arrivals. Practice leaves your career and challenge scores intact.

Try 返程取餐 in 双渡口 to let drones accept orders on their way back. Meet the target on each bank and deliver all five orders from 16:06 onward on time. Compare putting four drones on the large roof with splitting them between the two banks.

The first group meal trial starts automatically. Check the invitation at day-end or finish 午餐练习 to see the date in your career. Once the trial passes, open 业务 → 团餐, choose a shop and select 签约 to start the next day.

**Business weeks.** Compare earnings and on-time deliveries for the days settled so far with the same days a week earlier. Each full seven-day run counts toward a four-week goal. You can take days off between runs. Select 看明细 to review support flights, group meal batches and district events.

You can choose one optional assignment when a week begins. With 林晓, deliver every support order on time while the lending district keeps at least 78% of its regular orders on time in that rush. Both need orders. With 何晴, split group meals into two batches and deliver both on time. Schedule the work yourself. Succeed on any three days to earn a stamp at the end of the week.

**Staff on the map.** Once hired, 周岚 opens the fleet upgrade quotes and 许宁 shows the next purchase and the cash reserve. You can open either sheet again from the map or the bottom toolbar.

**Weekend market.** If South Bank Market is open and day seven is available, look for 周末集市 in 经营周 on day six. Send 24 orders together or in two batches. You can hire a helper for ¥30 to speed up packing when a drone would have to wait at the shop. Booking without a helper is free. Close the sheet to skip the event.

The six challenges unlock in order. Their previews show starting stations and busy delivery destinations. Four more shifts sit outside that order. 老街首班 opens after your first day in the original city, 双渡口 after you clear 渡口下午场, and 广场地面配送 after you clear 广场接驳. In 广场地面配送, only a delivery vehicle can take orders into the plaza while drones are kept out. 谷地夜市 opens with Mountain City. There, delivery vehicles carry orders into the night market while it is closed to drones, and a charging station or a cargo drone reaches the far side of the east slope. After you clear any challenge or shift, 更换订单组 gives you another order set, scored separately and not counted as a clear. Each scored shift shows a challenge code on its briefing and results notes. Enter a code under 菜单 → 地图 to play the same order set. When you miss a target, the results show where and when the most orders missed their deadline, with an adjustment to try. Your first clear of any challenge or shift unlocks a rooftop decoration. Exiting a challenge returns you to the career you came from.

**Achievements and next-day boosts.** Original-city careers keep twelve optional achievements (成就), opened from 菜单 → 成就 after your first day-end. Every four achievements unlock a rooftop decoration. In every city, from the end of day 14, each day-end report offers two boosts for the next day (明日加成). The one you pick lasts from the next lunch rush until the following day-end, and the one marked 默认 applies if you do not pick.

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
