import { useMemo } from 'preact/hooks';
import { BASE_COLORS as C } from '../content/palette.ts';
import { STR } from '../content/strings.zh.ts';
import { COAST, COAST_MAPS } from './coast.ts';
import type { CoastFrame, CoastLayout, CoastPlan, CoastPoint, CoastRoof } from './coast.ts';

const T = STR.coast;
const [W, H] = COAST.size;
const WEST = {
  port: 'M 106 1150 Q 100 985 227 870 L 301 795 493 760 748 798 902 893 Q 980 995 842 1220 L 754 1345 475 1407 223 1324 Z',
  islands: 'M 65 1050 L 130 898 277 724 340 709 340 606 520 606 520 687 787 677 920 832 836 972 711 1131 666 1286 395 1441 210 1365 Z',
};
const MAINLAND = {
  port: 'M -80 -60 H 2480 V 340 L 2170 400 1850 370 1615 437 1513 558 H 1430 V 602 H 1272 V 705 H 1128 V 602 H 970 V 558 H 887 L 785 437 550 370 230 400 -80 340 Z',
  islands: 'M -80 -60 H 2480 V 525 L 2165 461 2037 436 2037 536 1843 536 1843 427 1552 389 1360 375 1285 431 1285 598 1115 598 1115 431 1040 375 848 389 557 427 557 536 363 536 363 436 235 461 -80 525 Z',
};

function Ferry({ x, y, east }: { x: number; y: number; east: boolean }) {
  return <g transform={`translate(${x} ${y}) scale(${east ? -1 : 1} 1)`} stroke={C.ink} stroke-width="3" fill={C.board}>
    <path d="M-108 -19 H-65 M-146 0 H-67 M-97 19 H-68" stroke={C.steel} opacity=".54"/>
    <path d="M-66 -23 H36 Q95 0 36 28 H-66Z" fill={C.ink} opacity=".15" transform="translate(4 7)"/>
    <path d="M-67 -27 H35 Q105 0 35 27 H-67Z"/>
    <rect x="-48" y="-19" width="75" height="38" rx="4" fill={C.steel}/>
    <path d="M-42 -11 H18 M-42 11 H18" stroke={C.board} stroke-dasharray="7 6" stroke-width="6"/>
    <path d="M-56 0 H-11 M42 -14 V14" fill="none"/>
    <rect x="-9" y="-12" width="21" height="24" rx="4" fill={C.paper}/>
  </g>;
}

function Coastline({ layout, thumb }: { layout: CoastLayout; thumb: boolean }) {
  const id = thumb ? 'coast-small' : 'coast-large';
  const half = layout === 'port';
  const shapes = [MAINLAND[layout], WEST[layout], WEST[layout]];
  return <g>
    <defs>
      <pattern id={id + '-water'} width="180" height="118" patternUnits="userSpaceOnUse">
        <path d="M24 19 Q35 24 46 19 Q57 24 68 19 M89 82 Q105 87 121 82 M147 44 h17" stroke={C.steel} stroke-width="2.5" fill="none" opacity=".29"/>
      </pattern>
      <pattern id={id + '-roof'} width="106" height="94" patternUnits="userSpaceOnUse" patternTransform="rotate(-7)">
        <rect width="106" height="94" fill={C.paper}/>
        <rect x="6" y="6" width="89" height="81" fill={C.block} stroke={C.alu} stroke-width="1.4"/>
        <g fill={C.board} stroke={C.ink} stroke-width="1.5">
          <rect x="14" y="16" width="34" height="54"/><rect x="56" y="14" width="31" height="29"/>
          <rect x="60" y="55" width="27" height="22"/>
          <path d="M24 16 v54 M68 14 v29 M33 27 h9 v12 h-9z" fill={C.block}/>
        </g>
        <path d="M14 74 h39 v-56 M60 47 h31 v-31" stroke={C.ink} stroke-width="4" opacity=".22" fill="none"/>
        <circle cx="47" cy="80" r="5" fill={C.green}/>
      </pattern>
      <clipPath id={id + '-land'}>{shapes.map((d,i) => <path key={i} d={d} transform={i === 2 ? 'translate(2400) scale(-1 1)' : undefined}/>)}</clipPath>
    </defs>
    <rect width={W} height={H} fill={C.paper}/>
    <rect width={W} height={H} fill={C.steel} opacity=".23"/>
    <rect width={W} height={H} fill={`url(#${id}-water)`}/>
    {shapes.map((d,i) => <g key={i} transform={i === 2 ? 'translate(2400) scale(-1 1)' : undefined} stroke-linejoin="round">
      <path d={d} fill={C.paper} stroke={C.paper} stroke-width="64" opacity=".32"/>
      <path d={d} stroke={C.steel} stroke-width="32" stroke-opacity=".27" fill={C.paper}/>
      <path d={d} stroke={C.steel} stroke-width="14" fill={C.paper} stroke-opacity=".48"/>
      <path d={d} stroke={C.ink} stroke-width="4" fill={C.paper}/>
      <path d={d} stroke={C.board} stroke-width="2" stroke-dasharray="14 11" fill="none"/>
    </g>)}
    <g clip-path={`url(#${id}-land)`}>
      <rect width={W} height={H} fill={`url(#${id}-roof)`} opacity=".46"/>
      {[false,true].map(east => <g key={Number(east)} transform={east ? 'translate(2400) scale(-1 1)' : undefined}>
        <path d={half ? 'M150 1160 Q333 948 894 1000 M521 788 L626 1400 M760 1296 L268 991'
          : 'M397 606 Q425 890 277 1350 M190 941 L790 849 M308 1215 L853 809'}
          stroke={C.paper} stroke-width="42" fill="none"/>
        <path d={half ? 'M5 351 Q475 205 877 440 L1102 502 H1202' : 'M-10 352 L419 376 901 332 1200 394'}
          stroke={C.paper} stroke-width="52" fill="none"/>
        {Array.from({ length: 13 }, (_, i) => <g key={i} transform={`translate(${i*90+58},${122+i%3*19}) rotate(-8)`}>
          <rect x="-32" y="-18" width="70" height="40" fill={i%4 ? C.steel : C.green} opacity=".17" stroke={C.ink} stroke-width="2"/>
          <path d="M-32 2 H38 M-28 -14 h29 v30 h-29z" fill="none" stroke={C.ink} opacity=".38" stroke-width="2"/>
        </g>)}
        <g transform={half ? 'translate(620 1125) rotate(15)' : 'translate(514 785) rotate(-8)'}>
          <rect x="-74" y="-37" width="148" height="74" fill={C.green} opacity=".38" stroke={C.ink} stroke-width="3"/>
          <rect x="-63" y="-26" width="126" height="52" fill="none" stroke={C.board} stroke-width="3"/>
          <circle r="19" stroke={C.board} stroke-width="3" fill="none"/>
        </g>
      </g>)}
    </g>
    {[false,true].map(east => <g key={Number(east)} transform={east ? 'translate(2400) scale(-1 1)' : undefined}>
      <g transform={half ? 'translate(312 380)' : 'translate(770 405)'} stroke={C.ink} stroke-width="2.7">
        <path d="M0 0 V66 H84 V58 H8 V0 Z" fill={C.paper}/>
        {[19,45,71].map(x => <path key={x} d={`M${x} 70 v51 l6 10 6 -10 v-51z`} fill={C.board}/>)}
      </g>
      <g transform={half ? 'translate(115 1090)' : 'translate(120 999)'} stroke={C.ink} stroke-width="3">
        <path d="M-24 15 l10 -70 h28 l10 70 z" fill={C.board}/>
        <path d="M-19 -10 h38 l-3 -22 h-32 z M-24 -54 h48 v-23 l-24 -17 -24 17z" fill={C.amber}/>
        <path d="M-23 -76 h46 v18 h-46z" fill={C.board}/>
        <path d="M-10 -76 v17 M10 -76 v17 M-32 16 h62" fill="none"/>
      </g>
    </g>)}
    <g transform="translate(1200 1240)" fill="none" stroke={C.steel} stroke-width="3" opacity=".58">
      <circle r="97" stroke-dasharray="8 11"/><circle r="80"/><path d="M0 -126 L21 -16 114 0 17 15 0 117 -17 15 -114 0 -21 -16 Z"/>
      <path d="M0 -117 L21 -16 0 0 Z M-17 15 L0 111 V0 Z" fill={C.steel}/>
    </g>
  </g>;
}

function Label({ x, y, text, size = 44 }: { x: number; y: number; text: string; size?: number }) {
  return <text x={x} y={y} text-anchor="middle" font-size={size} font-weight="700" fill={C.ink} stroke={C.paper}
    stroke-width="13" stroke-linejoin="round" paint-order="stroke">{text}</text>;
}

function Station({ point: [x, y], n, active, choose }: {
  point: CoastPoint; n: number; active: boolean; choose?: () => void;
}) {
  const color = active ? C.steel : C.alu;
  return <g transform={`translate(${x} ${y})`} class={choose ? 'coast-choice' : ''} onClick={choose}>
    <rect x="-66" y="-47" width="132" height="95" fill={C.ink} opacity=".24" transform="translate(7 6)"/>
    <rect x="-66" y="-47" width="132" height="95" fill={active ? color : C.paper} stroke={C.ink} stroke-width="4"/>
    <rect x="-55" y="-36" width="110" height="73" stroke={active ? C.board : C.ink} stroke-width="3" stroke-dasharray="9 7" fill="none"/>
    <text text-anchor="middle" y="19" font-size="54" font-weight="700" fill={active ? C.board : C.ink}>{active ? n : '+'}</text>
  </g>;
}

function Route({ from: [x, y], to: [tx, ty], color }: { from: CoastPoint; to: CoastPoint; color: string }) {
  const angle = Math.atan2(ty - y, tx - x) * 180 / Math.PI;
  return <g>
    <path d={`M${x} ${y} L${tx} ${ty}`} stroke={color} stroke-width="6" stroke-dasharray="17 12" opacity=".77"/>
    <path d="M-20 -18 L24 0 -20 18 -12 0Z" fill={color} stroke={C.paper} stroke-width="4"
      transform={`translate(${(x+tx)/2} ${(y+ty)/2}) rotate(${angle})`}/>
  </g>;
}

// 每座岛只示意一趟去程和一趟回程，开班后换成无人机实际航线。
function Routes({ plan }: { plan: CoastPlan }) {
  const map = COAST_MAPS[plan.layout];
  const [x, y] = map.homes[plan.layout === 'port' ? 3 : 5];
  return <g>{map.wharves.map((dock, i) => <g key={i}>
    <Route from={dock} to={[i ? W - x : x, y]} color={C.ink}/>
    <Route from={map.shops[plan.shop][i]!} to={COAST.quay[i]!} color={C.green}/>
  </g>)}</g>;
}

export function CoastMap({ plan, frame, choose }: {
  plan: CoastPlan; frame?: CoastFrame; choose?: (roof: CoastRoof) => void;
}) {
  const map = COAST_MAPS[plan.layout];
  const thumb = !frame;
  const background = useMemo(() => <Coastline layout={plan.layout} thumb={thumb}/>, [plan.layout, thumb]);
  const isPort = plan.layout === 'port';
  return <svg class="coast-chart" viewBox={thumb ? '0 105 2400 1220' : '0 0 2400 1480'} role="img" aria-label={T.mapName}
    preserveAspectRatio={thumb ? 'xMidYMid slice' : 'xMidYMid meet'} data-part={thumb ? 'coast-preview' : 'coast-chart'}>
    {background}
    {(!frame || frame.elapsed === 0) && <Routes plan={plan}/>}
    {frame?.homes.map(({ x, y, outcome, building }) => <g key={building} transform={`translate(${x} ${y})`}>
      <rect x="-38" y="-30" width="76" height="62" fill={C.ink} opacity=".25" transform="translate(7 6)"/>
      <rect x="-38" y="-30" width="76" height="62" fill={outcome === 'delivered' ? C.green : C.board}
        stroke={outcome === 'missed' ? C.red : C.ink} stroke-width={outcome === 'missed' ? 7 : 3}/>
      {outcome === 'missed' ? <path d="M-20 -18 L20 18 M-20 18 L20 -18" stroke={C.red} stroke-width="8"/> :
        outcome === 'delivered' ? <path d="M-22 -4 L-6 14 22 -18" stroke-width="8" stroke={C.board} fill="none"/> :
        <path d="M-26 -16 h28 v30 h-28z M14 -14 h12 M14 2 h12 M14 15 h12" stroke={C.ink} stroke-width="4" fill={C.block}/>}
      {outcome === 'active' && <circle r="52" fill="none" stroke={C.amber} stroke-width="7" stroke-dasharray="15 7"/>}
    </g>)}
    {map.shops[plan.shop].map(([x,y],i) => <g key={i} transform={`translate(${x} ${y})`} stroke={C.ink} stroke-width="3">
      <rect x="-37" y="-22" width="74" height="56" fill={C.board}/>
      <path d="M-39 -31 H39 L45 0 H-45 Z" fill={C.amber}/>
      <path d="M-23 -29 L-26 -2 M0 -29 V-2 M23 -29 L26 -2" stroke={C.paper} stroke-width="10"/>
      <path d="M-17 32 V11 H17 V32" fill={C.amber}/>
    </g>)}
    {map.wharves.map(([x,y],i) => {
      const until = COAST.first + (i ? COAST.gaps[plan.tide] : 0) - (frame?.elapsed ?? 0);
      const motion = thumb ? 0 : Math.max(0, until) * (isPort ? 5.5 : 1.7);
      return <g key={i}>
        <Ferry x={x + (i ? 1 : -1) * (115 + motion)} y={y+99} east={!!i}/>
        <g transform={`translate(${x} ${y})`} stroke={C.ink} stroke-width="4">
          <rect x="-42" y="-28" width="84" height="56" fill={C.amber}/>
          <path d="M-42 -28 L-30 -42 H54 L42 -28 Z M42 -28 L54 -42 V14 L42 28Z" fill={C.board}/>
          <path d="M0 -26 V26 M-22 -26 V26 M22 -26 V26" stroke={C.paper}/>
        </g>
        {!thumb && <Label x={x + (i ? 152 : -152)} y={y + 8} text={i ? T.eastDock : T.westDock}/>}
      </g>;
    })}
    {!thumb && <>
      <Label x={1200} y={88} size={55} text={T.quay}/>
      <Label x={1200} y={336} text={T.legend.base}/>
      <Label x={1200} y={map.roofs[2][1]-78} text={T.hub}/>
      <Label x={isPort ? 558 : 725} y={isPort ? 710 : 1290} size={60} text={T.westIsland}/>
      <Label x={isPort ? 1842 : 1675} y={isPort ? 710 : 1290} size={60} text={T.eastIsland}/>
    </>}
    {choose && !isPort && plan.tide === 'later' &&
      <Label x={W - map.homes[5][0] - 154} y={map.homes[5][1] + 16} text={T.eastFirst}/>}
    <Station point={COAST.base} n={2} active/>
    {([1, 2, 5] as const).map(id => {
      const roof = id === 2 ? 'central' : 'split';
      const active = plan.roof === roof;
      if (!active && (!choose || thumb)) return null;
      return <Station key={id} point={map.roofs[id]} n={id === 2 ? 4 : 2} active={active} choose={choose && (() => choose(roof))}/>;
    })}
    {frame?.drones.map(d => <g key={d.id}>
      {d.flying && <line x1={d.x} y1={d.y} x2={d.tx} y2={d.ty} stroke={d.loaded ? C.green : C.ink} stroke-width="5" stroke-dasharray="14 9"/>}
      <g transform={`translate(${d.x} ${d.y}) rotate(25)`} stroke={C.ink} stroke-width="5">
        <path d="M-27 -26 L27 26 M-27 26 L27 -26" stroke-width="11"/>
        {[-1,1].flatMap(x => [-1,1].map(y => <circle key={x+','+y} cx={x*26} cy={y*25} r="16" fill={C.paper}/>))}
        <rect x="-20" y="-19" width="40" height="38" rx="10" fill={d.loaded ? C.green : C.ink}/>
        {d.loaded && <rect x="-10" y="-9" width="20" height="18" fill={C.board} stroke="none"/>}
      </g>
    </g>)}
  </svg>;
}
