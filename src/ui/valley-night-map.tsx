// 谷地夜市开班前，地图上标出的两个地面站候选路口：路口上一个圈，旁边写路口的名称，选中的一个圈实心、名称反白。
// 只读界面状态里的位置（game.ts 按镜头算好，窗口坐标），不接收点击：路口在开班纸条上选。
import { valleyNightNodes, windowView } from './state.ts';

/** 名称的字号和一个字占的宽，设计像素，名称牌的宽按字数算。 */
const NAME_EM = 16;
const PLATE_PAD = 6;
const PLATE_HEIGHT = 24;

export function ValleyNightNodes() {
  const marks = valleyNightNodes.value;
  if (marks.length === 0) return null;
  const { scale } = windowView.value;
  return (
    <svg class="valley-nodes" data-part="valley-night-nodes" aria-hidden="true">
      {marks.map((mark) => {
        const width = [...mark.text].length * NAME_EM + 2 * PLATE_PAD;
        return (
          <g key={mark.station} class={mark.selected ? 'valley-node selected' : 'valley-node'} data-part={`valley-night-node-${mark.station}`}
            data-selected={String(mark.selected)} transform={`translate(${mark.x} ${mark.y}) scale(${scale})`}>
            <circle class="valley-node-ring" r={mark.selected ? 10 : 9} />
            {mark.selected ? <circle class="valley-node-dot" r="4.5" /> : null}
            <rect class="valley-node-plate" x="15" y={-PLATE_HEIGHT / 2} width={width} height={PLATE_HEIGHT} />
            <text class="valley-node-name" x={15 + PLATE_PAD} y="5.5">{mark.text}</text>
          </g>
        );
      })}
    </svg>
  );
}
