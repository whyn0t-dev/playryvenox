import { memo } from "react";

/**
 * The company, drawn as a cut-away office that grows with the player:
 * - the room changes at every company stage (garage → coworking → … → orbital),
 * - every team upgrade bought adds people, robots, servers… to the scene.
 * Pure SVG + CSS animations: no image files, so the portal build stays light.
 */

const W = 480;
const H = 300;
const FLOOR = 246;

// deterministic pseudo-random (stable between renders)
function rand(seed) {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

const THEMES = [
  { wall: "#3B3452", wall2: "#332D49", floor: "#2A2440", sky: ["#3E5BA9", "#8F7BD8"] }, // garage
  { wall: "#4A3158", wall2: "#41294F", floor: "#2C2242", sky: ["#4B6CC4", "#A68BEB"] }, // coworking (brick)
  { wall: "#2F2A66", wall2: "#29245C", floor: "#211C4A", sky: ["#3557B8", "#9C86F0"] }, // startup
  { wall: "#2B2760", wall2: "#252155", floor: "#1E1A45", sky: ["#2C3F96", "#7C6AE0"] }, // scale-up (glass)
  { wall: "#30205E", wall2: "#291A52", floor: "#1F1745", sky: ["#2A2E86", "#B06BD8"] }, // unicorn
  { wall: "#1F2A5E", wall2: "#1A2452", floor: "#161C44", sky: ["#1B2C70", "#5B7DE0"] }, // tech giant
  { wall: "#26205A", wall2: "#201B4F", floor: "#1A1642", sky: ["#5F8EE8", "#C9D8FF"] }, // global empire (above clouds)
  { wall: "#1B1A3F", wall2: "#161536", floor: "#121130", sky: ["#05051A", "#1A1450"] }, // orbital
];

const SHIRTS = ["#FF6E9A", "#34DFA2", "#FFD23F", "#7FB2FF", "#A285FF", "#FF9F5A"];
const HAIR = ["#2B1B12", "#F2C14E", "#8A4B2A", "#151515", "#C9572E", "#6B4B9A"];
const SKIN = ["#F1C7A5", "#C98E66", "#8D5A3C", "#F5D3B8", "#B37552", "#E2A982"];

/* ------------------------------------------------------------------ pieces */

function Person({ i, typing = true, cap = false, headset = false }) {
  const shirt = SHIRTS[i % SHIRTS.length];
  const hair = HAIR[(i * 3 + 1) % HAIR.length];
  const skin = SKIN[(i * 5 + 2) % SKIN.length];
  return (
    <g className={typing ? "office-person office-person--typing" : "office-person"} style={{ animationDelay: `${(i * 0.37) % 1.2}s` }}>
      {/* body */}
      <path d="M-11 0 Q-11 -20 0 -21 Q11 -20 11 0 Z" fill={shirt} />
      {/* head */}
      <circle cx="0" cy="-29" r="8.5" fill={skin} />
      <path d="M-8.6 -30 Q-8 -39.5 0 -39 Q8 -39.5 8.6 -30 Q4 -34 -8.6 -30 Z" fill={hair} />
      {cap && <path d="M-9 -33 Q0 -42 9 -33 L13 -32 L-9 -31 Z" fill="#FFD23F" />}
      {headset && (
        <>
          <path d="M-9.5 -29 Q0 -44 9.5 -29" fill="none" stroke="#14123B" strokeWidth="2" />
          <rect x="7.5" y="-31" width="3.5" height="6" rx="1.5" fill="#14123B" />
        </>
      )}
      {/* arms */}
      <g className="office-arms">
        <path d="M-9 -14 L-4 -6" stroke={skin} strokeWidth="3.2" strokeLinecap="round" />
        <path d="M9 -14 L4 -6" stroke={skin} strokeWidth="3.2" strokeLinecap="round" />
      </g>
    </g>
  );
}

function Desk({ x, y, s = 1, i, laptop = false, cap, headset, screen = "#34DFA2" }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {/* chair */}
      <rect x="-9" y="-16" width="18" height="16" rx="4" fill="#191538" />
      <Person i={i} cap={cap} headset={headset} />
      {/* desk */}
      <rect x="-24" y="-8" width="48" height="5" rx="1.5" fill="#D9D4FF" />
      <rect x="-21" y="-3" width="3" height="12" fill="#8C84C9" />
      <rect x="18" y="-3" width="3" height="12" fill="#8C84C9" />
      {laptop ? (
        <g>
          <path d="M-10 -8 L-7 -19 L9 -19 L10 -8 Z" fill="#B8B2E8" />
          <rect x="-6" y="-18" width="14" height="8" fill={screen} className="office-screen" />
        </g>
      ) : (
        <g>
          <rect x="-13" y="-27" width="26" height="17" rx="2" fill="#14123B" />
          <rect x="-11" y="-25" width="22" height="13" rx="1" fill={screen} className="office-screen" />
          <rect x="-2" y="-10" width="4" height="3" fill="#14123B" />
        </g>
      )}
      {/* mug */}
      <rect x="15" y="-13" width="5" height="5" rx="1" fill="#FF6E9A" />
    </g>
  );
}

function Plant({ x, y, s = 1 }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`} className="office-plant">
      <path d="M-7 0 L-9 -14 L9 -14 L7 0 Z" fill="#C9572E" />
      <path d="M0 -14 Q-14 -26 -12 -40 Q-2 -30 0 -14 Z" fill="#34DFA2" />
      <path d="M0 -14 Q12 -30 10 -44 Q2 -32 0 -14 Z" fill="#22B882" />
      <path d="M0 -14 Q-3 -34 2 -48 Q6 -32 0 -14 Z" fill="#4EF0B4" />
    </g>
  );
}

function ServerRack({ x, y, s = 1, seed = 1 }) {
  const leds = [];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 3; c++) {
      const on = rand(seed * 31 + r * 7 + c) > 0.35;
      leds.push(
        <circle
          key={`${r}-${c}`}
          cx={-7 + c * 5}
          cy={-56 + r * 9}
          r="1.4"
          fill={c === 2 ? "#FF6E9A" : "#34DFA2"}
          className={on ? "office-led" : undefined}
          style={{ animationDelay: `${rand(seed + r * 3 + c) * 1.6}s` }}
          opacity={on ? 1 : 0.25}
        />
      );
    }
  }
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <rect x="-14" y="-64" width="28" height="64" rx="3" fill="#14123B" stroke="#4B4590" strokeWidth="1.5" />
      {[0, 1, 2, 3, 4, 5].map((r) => (
        <rect key={r} x="-11" y={-60 + r * 9} width="22" height="7" rx="1" fill="#211C4A" />
      ))}
      {leds}
    </g>
  );
}

function Robot({ y }) {
  return (
    <g className="office-robot" transform={`translate(0 ${y})`}>
      <g className="office-robot__body">
        <ellipse cx="0" cy="1" rx="12" ry="2.5" fill="#000" opacity="0.25" />
        <rect x="-10" y="-14" width="20" height="13" rx="5" fill="#D9D4FF" />
        <rect x="-7" y="-25" width="14" height="11" rx="4" fill="#B8B2E8" />
        <circle cx="-3" cy="-20" r="1.8" fill="#34DFA2" className="office-led" />
        <circle cx="3" cy="-20" r="1.8" fill="#34DFA2" className="office-led" />
        <line x1="0" y1="-25" x2="0" y2="-31" stroke="#B8B2E8" strokeWidth="1.5" />
        <circle cx="0" cy="-32" r="2" fill="#FF6E9A" />
        <circle cx="-6" cy="-1" r="2.5" fill="#4B4590" />
        <circle cx="6" cy="-1" r="2.5" fill="#4B4590" />
      </g>
    </g>
  );
}

function AiOrb({ x, y }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <ellipse cx="0" cy="0" rx="13" ry="3" fill="#A285FF" opacity="0.35" />
      <g className="office-orb">
        <circle cx="0" cy="-20" r="9" fill="#A285FF" opacity="0.35" />
        <circle cx="0" cy="-20" r="5.5" fill="#E4DBFF" />
        <circle cx="0" cy="-20" r="13" fill="none" stroke="#A285FF" strokeWidth="1" strokeDasharray="3 4" />
      </g>
    </g>
  );
}

function QuantumCore({ x, y }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="-12" y="-6" width="24" height="6" rx="2" fill="#14123B" />
      <g className="office-quantum">
        <ellipse cx="0" cy="-26" rx="15" ry="5" fill="none" stroke="#34DFA2" strokeWidth="1.5" />
        <ellipse cx="0" cy="-26" rx="5" ry="15" fill="none" stroke="#FF6E9A" strokeWidth="1.5" />
        <circle cx="0" cy="-26" r="4" fill="#FFD23F" />
      </g>
    </g>
  );
}

/** What can be seen through the window: grows taller, then above the clouds, then space. */
function Outside({ stageIndex, theme, x, y, w, h, clip }) {
  const towers = [];
  const n = 5 + stageIndex * 2;
  for (let i = 0; i < n; i++) {
    const r = rand(i + 11);
    const bw = 10 + r * 14;
    const bx = x + (i / n) * w + rand(i + 3) * 6 - 3;
    const bh = h * (0.25 + r * 0.45) * (stageIndex >= 6 ? 0.35 : 1);
    const lit = [];
    for (let k = 0; k < 4; k++) {
      if (rand(i * 9 + k) > 0.5) lit.push(<rect key={k} x={bx + 3} y={y + h - bh + 5 + k * 7} width={bw - 6} height="2.5" fill="#FFD23F" opacity="0.7" />);
    }
    towers.push(
      <g key={i}>
        <rect x={bx} y={y + h - bh} width={bw} height={bh} fill={i % 2 ? "#4B4590" : "#3D3880"} />
        {lit}
      </g>
    );
  }
  const stars = [];
  if (stageIndex >= 7) {
    for (let i = 0; i < 26; i++) {
      stars.push(<circle key={i} cx={x + rand(i + 50) * w} cy={y + rand(i + 90) * h * 0.7} r={rand(i + 7) * 1.2 + 0.4} fill="#fff" className="office-star" style={{ animationDelay: `${rand(i) * 3}s` }} />);
    }
  }
  return (
    <g clipPath={`url(#${clip})`}>
      <rect x={x} y={y} width={w} height={h} fill={`url(#${clip}-sky)`} />
      {stageIndex >= 7 ? (
        <>
          {stars}
          <circle cx={x + w * 0.5} cy={y + h * 1.9} r={h * 1.25} fill="#3E7BEA" />
          <circle cx={x + w * 0.5} cy={y + h * 1.9} r={h * 1.25} fill="none" stroke="#9FD0FF" strokeWidth="4" opacity="0.6" />
          <path d={`M${x + w * 0.2} ${y + h * 0.72} q 14 -6 30 0 q 12 4 24 -2`} stroke="#2FBF84" strokeWidth="6" fill="none" opacity="0.7" />
        </>
      ) : (
        <>
          <circle cx={x + w * 0.8} cy={y + h * 0.28} r="9" fill="#FFE58A" opacity="0.9" />
          <g className="office-clouds">
            <ellipse cx={x + w * 0.25} cy={y + h * 0.3} rx="16" ry="5" fill="#fff" opacity="0.35" />
            <ellipse cx={x + w * 0.6} cy={y + h * 0.18} rx="12" ry="4" fill="#fff" opacity="0.3" />
          </g>
          {towers}
          {stageIndex >= 6 && (
            <g>
              <ellipse cx={x + w * 0.3} cy={y + h * 0.82} rx={w * 0.35} ry="10" fill="#fff" opacity="0.85" />
              <ellipse cx={x + w * 0.75} cy={y + h * 0.86} rx={w * 0.3} ry="9" fill="#fff" opacity="0.8" />
            </g>
          )}
        </>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ scene */

function OfficeScene({ stageIndex = 0, levels = {}, frenzy = false, centered = false }) {
  const th = THEMES[Math.min(stageIndex, THEMES.length - 1)];
  const lv = (id) => levels[id] || 0;

  // people: the founder, then the team grows with what was hired
  const team = [{ laptop: stageIndex === 0 }];
  if (lv("intern") > 0) team.push({ cap: true });
  if (lv("freelancer") > 0) team.push({ headset: true, laptop: true });
  if (lv("intern") >= 10) team.push({ cap: true });
  if (lv("growth_team") > 0) team.push({});
  if (lv("freelancer") >= 10) team.push({ headset: true });
  if (lv("growth_team") >= 10) team.push({});
  if (lv("ai_agent") >= 10) team.push({ headset: true });

  // desk slots: front row left/right of the big button, then a back row
  const slots = [
    { x: 70, y: FLOOR + 36, s: 1.3 },
    { x: 410, y: FLOOR + 36, s: 1.3 },
    { x: 140, y: FLOOR + 40, s: 1.3 },
    { x: 340, y: FLOOR + 40, s: 1.3 },
    { x: 112, y: FLOOR + 2, s: 1 },
    { x: 368, y: FLOOR + 2, s: 1 },
    { x: 44, y: FLOOR, s: 0.92 },
    { x: 436, y: FLOOR, s: 0.92 },
  ];
  // no big button over the scene (loading screen, dialogs): the founder takes the middle
  if (centered) slots[0] = { x: 240, y: FLOOR + 40, s: 1.5 };
  const seated = team.slice(0, slots.length).map((p, i) => ({ ...p, ...slots[i], i }));
  // draw back row first
  seated.sort((a, b) => a.y - b.y);

  const garage = stageIndex === 0;
  const brick = stageIndex === 1;
  const glass = stageIndex >= 3;
  const win = garage ? { x: 196, y: 70, w: 88, h: 40 } : glass ? { x: 14, y: 40, w: 452, h: 180 } : { x: 150, y: 60, w: 180, h: 130 };
  const screen = frenzy ? "#FF6E9A" : "#34DFA2";

  return (
    <svg className={`office-scene ${frenzy ? "is-frenzy" : ""}`} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <clipPath id="ofc-win">
          <rect x={win.x} y={win.y} width={win.w} height={win.h} rx={garage ? 2 : 6} />
        </clipPath>
        <linearGradient id="ofc-win-sky" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={th.sky[0]} />
          <stop offset="1" stopColor={th.sky[1]} />
        </linearGradient>
        <linearGradient id="ofc-floor" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={th.floor} />
          <stop offset="1" stopColor="#100E2C" />
        </linearGradient>
        <radialGradient id="ofc-light" cx="0.5" cy="0" r="0.8">
          <stop offset="0" stopColor="#FFD23F" stopOpacity="0.22" />
          <stop offset="1" stopColor="#FFD23F" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* back wall */}
      <rect x="0" y="0" width={W} height={FLOOR} fill={th.wall} />
      {garage &&
        Array.from({ length: 12 }, (_, i) => <rect key={i} x="0" y={18 + i * 20} width={W} height="3" fill={th.wall2} />)}
      {brick &&
        Array.from({ length: 13 }, (_, r) =>
          Array.from({ length: 13 }, (_, c) => (
            <rect key={`${r}-${c}`} x={c * 38 + (r % 2 ? 19 : 0) - 10} y={r * 20 + 2} width="35" height="17" rx="2" fill={th.wall2} />
          ))
        )}

      {/* window */}
      <Outside stageIndex={stageIndex} theme={th} clip="ofc-win" {...win} />
      <rect x={win.x} y={win.y} width={win.w} height={win.h} rx={garage ? 2 : 6} fill="none" stroke="#D9D4FF" strokeOpacity="0.5" strokeWidth="3" />
      {glass && [1, 2, 3].map((k) => <rect key={k} x={win.x + (win.w / 4) * k - 1.5} y={win.y} width="3" height={win.h} fill="#D9D4FF" opacity="0.35" />)}
      {!garage && !glass && <rect x={win.x + win.w / 2 - 1.5} y={win.y} width="3" height={win.h} fill="#D9D4FF" opacity="0.5" />}

      {/* stage decor */}
      {garage && (
        <g>
          <line x1="240" y1="0" x2="240" y2="44" stroke="#14123B" strokeWidth="1.5" />
          <circle cx="240" cy="48" r="5" fill="#FFE58A" className="office-bulb" />
          <rect x="18" y={FLOOR - 26} width="34" height="26" fill="#B9844F" />
          <rect x="28" y={FLOOR - 46} width="26" height="20" fill="#C9965E" />
          <rect x="430" y={FLOOR - 30} width="36" height="30" fill="#B9844F" />
          <path d="M18 228 h34 M28 208 h26 M430 225 h36" stroke="#8A5E35" strokeWidth="2" />
        </g>
      )}
      {stageIndex >= 1 && <Plant x={20} y={FLOOR} s={0.9} />}
      {stageIndex >= 2 && <Plant x={462} y={FLOOR} s={0.8} />}
      {stageIndex === 2 && (
        <g>
          <rect x="44" y="80" width="74" height="46" rx="3" fill="#F4F1FF" />
          <path d="M52 116 L68 104 L82 110 L108 88" stroke="#FF6E9A" strokeWidth="3" fill="none" strokeLinecap="round" />
          <rect x="364" y="86" width="70" height="20" rx="10" fill="#14123B" />
          <text x="399" y="100" textAnchor="middle" fontSize="11" fontWeight="800" fill="#FFD23F" className="office-neon">RYVENOX</text>
        </g>
      )}
      {stageIndex >= 4 && (
        <g className="office-neon">
          <rect x={glass ? 196 : 364} y={glass ? 200 : 86} width="88" height="22" rx="11" fill="#14123B" opacity="0.9" />
          <text x={glass ? 240 : 408} y={glass ? 215 : 101} textAnchor="middle" fontSize="11" fontWeight="800" fill="#FF8FB1">★ RYVENOX ★</text>
        </g>
      )}
      {stageIndex >= 5 && (
        <g>
          <rect x="22" y="64" width="60" height="38" rx="3" fill="#14123B" stroke="#4B4590" />
          {[0, 1, 2, 3, 4].map((k) => (
            <rect key={k} x={28 + k * 10} y={96 - (8 + rand(k + 4) * 22)} width="6" height={8 + rand(k + 4) * 22} fill="#34DFA2" className="office-bar" style={{ animationDelay: `${k * 0.2}s` }} />
          ))}
        </g>
      )}

      {/* team upgrades shown as objects */}
      {lv("landing_page") > 0 && !glass && !garage && (
        <g>
          <rect x="382" y="122" width="52" height="34" rx="3" fill="#14123B" />
          <rect x="385" y="125" width="46" height="28" rx="2" fill="#F4F1FF" />
          <rect x="389" y="129" width="22" height="4" rx="2" fill="#A285FF" />
          <rect x="389" y="137" width="36" height="3" rx="1.5" fill="#D9D4FF" />
          <rect x="389" y="144" width="14" height="5" rx="2.5" fill="#FFD23F" />
        </g>
      )}
      {lv("influencer_army") > 0 && (
        <g transform={`translate(${glass ? 196 : 300} ${FLOOR})`}>
          <line x1="0" y1="0" x2="0" y2="-40" stroke="#D9D4FF" strokeWidth="2" />
          <circle cx="0" cy="-48" r="9" fill="none" stroke="#FFE58A" strokeWidth="3" className="office-bulb" />
        </g>
      )}
      {lv("data_center") > 0 && (
        <g>
          <ServerRack x={452} y={FLOOR} s={0.9} seed={1} />
          {lv("data_center") >= 10 && <ServerRack x={424} y={FLOOR} s={0.9} seed={2} />}
        </g>
      )}
      {lv("cloud_infra") > 0 && (
        <g className="office-float" transform="translate(240 40)">
          <path d="M-18 10 a8 8 0 0 1 4 -14 a11 11 0 0 1 21 -2 a8 8 0 0 1 11 16 Z" fill="#D9D4FF" opacity="0.9" />
        </g>
      )}
      {lv("global_expansion") > 0 && (
        <g transform="translate(70 160)">
          <circle r="16" fill="#3E7BEA" />
          <path d="M-10 -8 q6 -2 8 4 q2 6 -4 8 M4 -12 q8 4 6 12 q-4 6 -10 2" fill="#34DFA2" />
          <circle r="16" fill="none" stroke="#D9D4FF" strokeWidth="1.5" />
          <line x1="0" y1="16" x2="0" y2="26" stroke="#D9D4FF" strokeWidth="2" />
        </g>
      )}
      {lv("satellite_network") > 0 && (
        <g className="office-sat" transform={`translate(${win.x + win.w * 0.25} ${win.y + 14})`}>
          <rect x="-4" y="-3" width="8" height="6" fill="#D9D4FF" />
          <rect x="-16" y="-2" width="10" height="4" fill="#7FB2FF" />
          <rect x="6" y="-2" width="10" height="4" fill="#7FB2FF" />
        </g>
      )}

      {/* floor */}
      <rect x="0" y={FLOOR} width={W} height={H - FLOOR} fill="url(#ofc-floor)" />
      <rect x="0" y={FLOOR} width={W} height="2" fill="#D9D4FF" opacity="0.15" />
      <rect x="0" y="0" width={W} height={H} fill="url(#ofc-light)" />

      {lv("ai_agent") > 0 && <AiOrb x={190} y={FLOOR + 6} />}
      {lv("quantum_ai") > 0 && <QuantumCore x={290} y={FLOOR + 6} />}

      {seated.map((p) => (
        <Desk key={p.i} {...p} screen={screen} />
      ))}

      {lv("automation_bot") > 0 && <Robot y={FLOOR + 50} />}
    </svg>
  );
}

export default memo(OfficeScene);
