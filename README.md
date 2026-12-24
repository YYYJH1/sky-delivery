<p align="center"><b>English</b> · <a href="README_zh.md">简体中文</a></p>

# 楼顶外卖站

Build a rooftop drone fleet and keep food deliveries moving through the city's lunch and dinner rushes.

**[Play in your browser](https://yyyjh1.github.io/sky-delivery/)**

<p align="center"><img alt="Drones on duty in the group-meal challenge. The shift panel lets you give one batch priority." src="docs/screenshot.png" width="880"></p>

## Your first day

Click a ticket on the map to send your first drone. Dispatch becomes automatic after the opening deliveries. Select a rooftop station to buy drones or add bays. To see where orders got delayed, open 航线回放 in a rush report.

- **Controls**　Press Space to pause or resume, 1, 2 or 3 to change speed, and Esc or right-click to go back. The game is in Chinese. Use a desktop window of at least 1280 × 720. In Chrome and Edge, 菜单 → 置顶小窗 opens a floating map.
- **Saves**　Choose 菜单 → 新开一局 to start on day one. Each city has two careers with three manual saves apiece. Use 菜单 → 存档 to switch, undo a restore or preview a save code.
- **Dispatch**　Open 菜单 → 调度设置 to adjust priorities, batching and cooperation between stations. Check 新手指南 for unlocks. Once the data clerk arrives, turn on forecasts in 配送数据.

## Cities and operating weeks

Expand from Old Street to East Station. Reach the first ending to unlock Water Town in 菜单 → 地图. Finish Water Town to unlock Mountain City, then finish Mountain City to unlock Harbor City. Each city keeps its own saves.

**Harbor City (滨海)**　Start at the inner harbor. Most lunch orders go west to the fish market, and most dinner orders go east to the bay. Island restaurants also deliver to the mainland. Before opening an island, check the minimum total for access, a station and a drone. Select 查看本区 to zoom in.

If any east island orders missed their dinner deadline, look for 选址配机 on the district note. Four drones are selected by default. Choose fewer or select 只建点 for the pad alone. Check the total and remaining balance before you click a roof. Clicking buys the selected package. Four stars in all three districts is the ending. You can keep playing after it.

**Dispatch in all four cities**　In 配送数据, switch between lunch and dinner to compare on-time deliveries for the same shift on two days. Starting the day after you reach a city’s ending, results are recorded each night and grouped into seven-day weeks. Open 本城七日记 to see daily targets and last week’s results.

| Where | What to try |
|---|---|
| Office District | Try lunch practice after building your second regular station. The first group meal trial starts automatically. Once you pass, confirm a restaurant and sign the contract in 业务. |
| University | Demand grows throughout the opening week. You can open first and use the district quote to budget for a station and drones. For graduation, two dorms each order three meals. With a group meal contract, 何晴 can pack one batch per dorm. |
| South Bank | On day six of an operating week, book the weekend fair or the night market for the following day. The night market sends two batches of 12 meals, half an hour apart. Returning drones can collect the second batch. |
| East Station | Open 片区活动 for 孟川's advice. Each train brings four orders. Use the regular fleet or reserve drones for the first train, the second or both. The next day, open 最近几场 to compare train deliveries with regular orders across the city around each arrival. |
| Mountain Valley | Use charging stations or cargo drones for long trips. Vehicles serve the market when flights are restricted. Select 程悦 by a garage to dispatch by estimated delivery time or reserve vehicles for the market. The next day, compare on-time deliveries inside and outside the market. |

After the original city's ending, start an operating week. Choose cross-district support with 林晓, staggered meals with 何晴, or skip the assignment. Complete three days to earn a stamp. Open 看明细 to review daily results and event income.

- 林晓 suggests a station based on the previous lunch or dinner rush and the drones available now. Choose another station if you like. Confirm to send a drone.
- When you choose 何晴's assignment, tick the box to split meals into two batches this week and each time you accept it again. Switch back to 集中出餐 to cancel. If the first batch has gone out, today's second batch stays on schedule.
- Each career earns a blue sign on day 30, star lights on day 60 and a lit sign on day 100. Check 配送数据 for progress. Select a station and expand 屋顶装饰 to preview, install or remove them for free.

## Challenges and practice

Choose a shift in 菜单 → 地图 → 调度挑战. The first Old Street shift opens after day one. After clearing a challenge, try another order set or enter a challenge code to replay the same one. Exiting returns you to the same city and career.

Choose the original orders for practice before a shift. In 双渡口 → 返程取餐, try putting four drones on one roof or splitting them between banks. In 谷地夜市, 早雨 and 晚雨 move the rain and flight restrictions to different times while keeping the same 18 orders. Practice scores are separate.

**Coastal practice (滨海试线)**　From the title screen, open 地图与挑战 → 调度挑战 and select 试跑滨海 next to 双渡口. All four shifts are available from the start. Deliver at least 15 orders on time, including four return meals. Use 换站再试 to compare station layouts with the same orders. If both layouts miss the targets, use 换店再试 to switch pickup locations for the return trip. Leaving clears the practice results and keeps your career saves and challenge scores intact.

## Run locally

Run these commands from the repository root with Node 22.18 or later.

```bash
npm ci
npm run dev
```

Open the address printed by Vite. Use `npm test` to run the tests and `npm run build` to build the web version.

## License

[MIT License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Font sources and licenses](public/fonts/SOURCES.md)
