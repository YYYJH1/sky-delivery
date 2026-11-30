<p align="center"><b>English</b> · <a href="README_zh.md">简体中文</a></p>

# 楼顶外卖站

Build a rooftop drone fleet and keep food deliveries moving through the city's lunch and dinner rushes.

**[Play in your browser](https://yyyjh1.github.io/sky-delivery/)**

<p align="center"><img alt="Drones on duty in the group-meal challenge. The shift panel lets you give one batch priority." src="docs/screenshot.png" width="880"></p>

## Getting started

1. **Send the first order.** Click an order ticket on the map to send a drone. Automatic dispatch starts after you deliver the opening orders.
2. **Grow the fleet.** Click a rooftop station to buy drones or add bays. Build more stations as new districts open.
3. **Adjust dispatch.** Open 菜单 → 调度设置 to change delivery priority, batching or cooperation between stations. A rush summary also links here.
4. **Compare a change.** Once the data clerk arrives, choose 配送数据 → 显示推演按钮 to compare a purchase or strategy.
5. **Look up a control.** Open 菜单 → 新手指南 to check unlock conditions or turn automatic hints off.

## Cities and challenges

Expand the original city from Old Street to East Station, where you can book deliveries for arriving trains. After the original city's ending, open 菜单 → 地图 to switch to Water Town or start the dispatch challenges. The five challenges unlock in order. Their previews show starting stations and busy delivery destinations. When you miss a target, the results show where and when the most orders missed their deadline, with an adjustment to try. Exiting a challenge returns you to the career you came from.

**New games and saves.** Choose 菜单 → 新开一局 to start from day one in another career. Each city has two career slots. Use 菜单 → 存档 to switch careers, keep up to three named checkpoints per career, undo a restore, or preview a save code before importing it.

**Controls.** Space pauses. Press 1, 2 or 3 to change speed. Esc or right click backs out. The game uses Chinese text and is designed for desktop windows of 1280 × 720 or larger.

## Run locally

With Node 22.18 or later, run this from the repository root:

```bash
npm ci
npm run dev
```

Open the address printed by Vite. Use `npm test` to run the tests and `npm run build` to build the web version.

## License

[MIT License](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Font sources and licenses](public/fonts/SOURCES.md)
