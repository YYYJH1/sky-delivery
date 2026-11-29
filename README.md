<p align="center"><b>English</b> · <a href="README_zh.md">简体中文</a></p>

# 楼顶外卖站

You run a drone takeout station on the city's rooftops. Mealtimes get busy, and you decide which order goes first.

**Play in the browser: <https://yyyjh1.github.io/sky-delivery/>**

<p align="center">
<a href="https://github.com/YYYJH1/sky-delivery/actions/workflows/pages.yml"><img alt="Build and deploy" src="https://github.com/YYYJH1/sky-delivery/actions/workflows/pages.yml/badge.svg"></a>
<a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-2a3770"></a>
</p>

<p align="center"><img alt="At 11:47 in the group-meal challenge, the first batch has arrived and the shift panel offers priority dispatch for the second." src="docs/screenshot.png" width="880"></p>

- Build stations on rooftops and buy drones and upgrades. Orders are dispatched automatically. The upgrade list says when each upgrade helps and which number to watch.
- There is a rush at lunch and another at dinner. When a rush starts, each open district gets an on-time target worked out from the last two days and the star line, unless there is too little data or the rate is already safe. After the rush a summary shows what the delivery time was made of and how the fleet spent its time. If the rush used dispatch or cooperation cards other than the starting ones, the summary also compares the result with the starting strategy on the same orders, and says so when the difference is within the usual swing of a single rush.
- A data clerk can forecast a purchase or strategy change on 32 sets of orders. At a full station, you can forecast adding one bay and one drone together, even while saving for both. Strategy forecasts show the expected change in each district. When placing a landing pad, you can compare the candidate rooftops together. Keep the page open after an upgrade to see how its results compare with the same rush without the upgrade.
- The first flight speed upgrade is available early. A mechanic unlocks advanced speed, extended-range batteries and faster handling. A procurement clerk buys drones and bays up to your targets for each station and landing pad while keeping the cash reserve you set. You can also ask the clerk to set aside University Town's opening fee once the district appears. That reserve ends when you open the district.
- Group meals, afternoon tea and late-night orders arrive at different times. Complete a trial to sign a contract, then choose a tier your fleet can handle. After a successful group meal trial, the signing button shows the nearest eligible shop as the default. You can choose another shop before signing. Your service score counts on-time deliveries, and milestones offer rewards.
- Adjust the cards on the dispatch board and check the result in the next rush. The game keeps running while the daily receipt is open.

The original city starts with three districts to unlock: Old Street, the Office District and University Town. At first there is only Old Street. Office District orders peak at lunch, while University Town and Old Street orders peak at dinner. Each day ends with a daily receipt. A district is rated on its on-time and cancellation rates over the last two days, and it gains a star when it reaches the next level. A district at three stars or more loses one if it falls short two days running. A district with more stars gets more orders the next day, and its customers are less patient, so orders that wait too long are cancelled. The Office District appears on the map when Old Street reaches three stars. You can preview rooftop prices and the suggested setup budget, then pay to open the district the next morning or later. University Town appears when the Office District reaches four stars. A district has to be paid for before you can build stations there, and a newly opened district gets fewer orders for its first two days. When all three districts reach four stars, a closing note shows how many orders you delivered and how many days it took.

Each Office District rooftop preview shows the cost of opening the district, building on that roof and adding two drones. After opening, the district note lets you choose a rooftop and buy the local starter drones. A station attendant appears on the first working Office District station, and a meal packer appears by the restaurant handling the day’s group meal.

The dispatch board has three columns of strategy: dispatch order, order batching and station cooperation. Each column has a few strategy cards that unlock as you play. Once the Office District is open, the lunch rush and the dinner rush can each have their own settings.

After reaching the original city's ending, you can schedule dispatch strategies, expand rooftops, fit three-tier cargo boxes, and try breakfast, express and cross-district contracts. The business specialist offers one-off bulk orders. Each invitation stays open for five game days, and accepting it schedules the order for the next day. When you book a trial for one of the new contracts, you can ask to sign automatically if the trial passes and a contract slot is free. You can also start in the water town, where the ferry market has a different rush and fewer bays are available. Each city has its own save.

After the original city’s ending, South Market (南岸街市) appears to the south on the same map. Opening it costs ¥600 and makes three rooftops available, with a station slot reserved for the market. Its orders favor nearby shops and peak around dinner. Use 查看本区 to zoom in and 全城总览 to return to the whole city. Once open, South Market can join the next Operating Week.

Open 赶集活动 from the South Market note to book the optional market fair for 14:40 or 15:20 the following day. Six snack orders arrive in three small waves. Deliver at least five on time to earn an extra ¥80. The booking and result stay in your save.

The Operating Week (经营周) opens after the original city’s ending and uses your existing fleet. A different district handles extra rush orders each day. Meet the on-time targets in the featured district and in the other districts combined on at least four of seven days. Lin Xiao can reserve one or two drones at another station to serve the featured district during its rush. With an active group-meal contract, He Qing can release the portions together at 11:10 or split them between 11:10 and 11:20. The schedule and daily results stay in your save. You can start another week after the results come in.

After the original city's ending, open the dispatch challenges (调度挑战) from the menu. The four shifts cover lunch and dinner rushes, the ferry market, a rainy evening and group meals. Each shift starts with a preset fleet and the same orders on every retry. Clearing a shift unlocks the next one. You can replay unlocked shifts from the menu, and challenge scores are saved separately.

Space pauses. The keys 1, 2 and 3 change the speed. A right click or Esc backs out one step at a time. You can close the page. When you come back, you receive offline earnings at 30% of your income rate over the last two days, counting at most 30 minutes away. The save stays in the browser, and the menu can export it as a line of text to import in another browser.

The game is in Chinese only. It is made for a desktop browser and a window of 1280 × 720 or larger. In a smaller window the page scrolls.

## Run it yourself

You need Node 22.18 or later. In the root of the repository:

```bash
npm ci
npm run dev
```

Vite prints the address to open. `npm test` runs the tests, and `npm run build` builds the web version into `dist/`.

## License

The game is under the MIT License, see [LICENSE](LICENSE). Everything on screen is drawn by code, with [PixiJS](https://pixijs.com) (MIT), [Preact](https://preactjs.com) (MIT) and @preact/signals (MIT). The fonts are subsets of Noto Serif SC, Noto Sans SC, Fusion Pixel Font and Xiaolai, all under the SIL Open Font License 1.1, and [public/fonts/SOURCES.md](public/fonts/SOURCES.md) gives their sources and license texts. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists every third-party component with its license.
