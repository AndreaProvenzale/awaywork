/** Renders the README hero, light and dark: `node scripts/hero.mjs`. */
import { writeFileSync } from 'node:fs'

const out = new URL('../docs/public/brand/', import.meta.url)

const themes = {
  dark: {
    bg: '#0b111d',
    grid: '#1b2435',
    band: '#0f1726',
    box: '#121b2c',
    core: '#0b111d',
    border: '#2a3547',
    text: '#e3e8ef',
    muted: '#8b97a9',
    accent: '#F7B240',
    tick: '#5d6a7e',
    markBody: '#ffffff',
  },
  light: {
    bg: '#fbfaf7',
    grid: '#e9e6de',
    band: '#f5f3ee',
    box: '#ffffff',
    core: '#ffffff',
    border: '#d4d0c6',
    text: '#0E182B',
    muted: '#5f6b7d',
    accent: '#E09A1F',
    tick: '#a2aab7',
    markBody: '#0E182B',
  },
}

const W = 1000,
  H = 420
const box = { w: 118, h: 40, y: 34 }
const sources = ['GitHub', 'Linear', 'Jira', 'Asana'].map((label, i) => ({
  label,
  x: 32 + i * 132,
}))
const agents = ['Claude Code', 'Codex', 'Cursor'].map((label, i) => ({ label, x: 586 + i * 132 }))
const band = { x: 20, y: 130, w: 960, h: 170 }
const core = { x: 430, y: 185, w: 140, h: 60 }
const strip = { y: 215, pitch: 24, period: 144, seconds: 9 }
const runsOn = ['local machine', 'GitHub Actions', 'VPS'].map((label, i) => ({
  label,
  x: 254 + i * 171,
}))

const cx = (b, w = box.w) => b.x + w / 2
const sourceWires = sources.map((s, i) => {
  const x = cx(s),
    entry = [452, 464, 476, 488][i],
    lane = [166, 158, 150, 0][i]
  return lane
    ? [
        [x, 74],
        [x, lane],
        [entry, lane],
        [entry, core.y],
      ]
    : [
        [x, 74],
        [x, core.y],
      ]
})
const agentWires = agents.map((a, i) => {
  const x = cx(a),
    entry = [512, 524, 536][i],
    lane = [150, 158, 166][i]
  return [
    [x, 74],
    [x, lane],
    [entry, lane],
    [entry, core.y],
  ]
})

const d = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ')
const len = (pts) =>
  pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0)

// moves along pts over the first `share` of the cycle, turning at each corner
function flightKeyframes(name, pts, share) {
  const total = len(pts)
  const angle = (i) =>
    (Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]) * 180) / Math.PI
  const at = (t, [x, y], a) =>
    `${(t * 100).toFixed(2)}%{transform:translate(${x}px,${y}px) rotate(${a}deg)}`
  const frames = [at(0, pts[0], angle(0))]
  let acc = 0
  for (let i = 1; i < pts.length; i++) {
    acc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
    const t = (acc / total) * share
    frames.push(at(t, pts[i], angle(i - 1)))
    if (i < pts.length - 1) frames.push(at(t + 0.0001, pts[i], angle(i)))
  }
  const last = at(1, pts.at(-1), angle(pts.length - 2)).replace(
    '100.00%',
    `${(share * 100).toFixed(2)}%,100%`,
  )
  const fade = `@keyframes ${name}-fade{0%,${(share * 100).toFixed(2)}%,100%{opacity:0}${(share * 8).toFixed(2)}%,${(share * 92).toFixed(2)}%{opacity:1}}`
  return `@keyframes ${name}{${frames.join('')}${last}}${fade}`
}

const chevron = (c) =>
  `<path d="M -3 -5 L 3 0 L -3 5" fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
const commit = (c) =>
  `<path d="M 0 -9 V -4 M 0 4 V 9" stroke="${c}" stroke-width="1.5"/><circle r="3.5" fill="none" stroke="${c}" stroke-width="1.5"/>`
const decision = (c) =>
  `<rect x="-4.5" y="-4.5" width="9" height="9" transform="rotate(45)" fill="${c}" fill-opacity=".2" stroke="${c}" stroke-width="1.5"/>`

function stripRow(slots) {
  const items = []
  for (let x = -strip.period * 2; x < W + strip.period; x += strip.pitch) {
    const kind = slots[(((x / strip.pitch) % slots.length) + slots.length) % slots.length]
    if (kind) items.push(`<g transform="translate(${x} ${strip.y})">${kind}</g>`)
  }
  return items.join('')
}

function render(t) {
  const label = (x, y, s, opts = '') => `<text x="${x}" y="${y}" ${opts}>${s}</text>`
  const boxEl = (b, w = box.w, y = box.y) =>
    `<rect x="${b.x + 0.5}" y="${y + 0.5}" width="${w}" height="${box.h}" rx="3" fill="${t.box}" stroke="${t.border}"/>` +
    label(b.x + w / 2, y + 25, b.label, `class="box" text-anchor="middle"`)

  const tab = (x, y, s, fill) => {
    const w = s.length * 7.3 + 14
    return (
      `<rect x="${x + 0.5}" y="${y - 7.5}" width="${w}" height="16" rx="2" fill="${fill}" stroke="${t.border}"/>` +
      label(x + w / 2, y + 4.5, s, `class="note" text-anchor="middle"`)
    )
  }
  const group = (x, y, w, h, s) =>
    `<rect x="${x + 0.5}" y="${y + 0.5}" width="${w}" height="${h}" rx="6" stroke="${t.border}" stroke-dasharray="4 4"/>` +
    tab(x + 10, y, s, t.bg)

  const flights = []
  const keyframes = []
  sourceWires.forEach((pts, i) => {
    const name = `in${i}`
    keyframes.push(flightKeyframes(name, pts, 0.45))
    for (const delay of [0, -2.7, -5.4])
      flights.push(
        `<g style="animation:${name} 8s linear ${delay - i * 0.9}s infinite,${name}-fade 8s linear ${delay - i * 0.9}s infinite" opacity="0">${chevron(t.accent)}</g>`,
      )
  })
  agentWires.forEach((pts, i) => {
    const name = `ag${i}`
    const out = [...pts].reverse()
    keyframes.push(flightKeyframes(name, [...out, ...pts.slice(1)], 0.6))
    for (const delay of [0, -4.5])
      flights.push(
        `<g style="animation:${name} 9s ease-in-out ${delay - i * 1.3}s infinite,${name}-fade 9s ease-in-out ${delay - i * 1.3}s infinite" opacity="0"><circle r="2.5" fill="${t.text}"/></g>`,
      )
  })

  const inSlots = [
    chevron(t.accent),
    chevron(t.accent),
    null,
    chevron(t.accent),
    chevron(t.accent),
    chevron(t.accent),
  ]
  const outSlots = [
    commit(t.tick),
    commit(t.tick),
    decision(t.accent),
    commit(t.tick),
    commit(t.tick),
    null,
  ]
  const leftClip = { x: 40, w: core.x - 40 }
  const rightClip = { x: core.x + core.w, w: 960 - core.x - core.w }
  const busX = runsOn.map((r) => cx(r, 150))
  const markScale = 28 / 512

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" fill="none" role="img" aria-label="awaywork takes items from your tracker, runs your agent on each under your rules, and leaves PRs and decisions for you, on your machine, GitHub Actions or a VPS">
<style>
text{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:14px;fill:${t.text}}
text.note{font-size:12px;font-style:italic;fill:${t.muted}}
text.brand{font-size:16px;font-weight:600}
.strip{animation:strip ${strip.seconds}s linear infinite}
@keyframes strip{to{transform:translateX(${strip.period}px)}}
${keyframes.join('\n')}
@media (prefers-reduced-motion:reduce){.flights{display:none}.strip{animation:none}}
</style>
<defs>
<pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M 40 0 H 0 V 40" stroke="${t.grid}" stroke-width=".75"/></pattern>
<radialGradient id="gridFade" cx=".5" cy=".5" r=".6"><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<mask id="gridMask"><rect width="${W}" height="${H}" fill="url(#gridFade)"/></mask>
<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M 0 0 V 6" stroke="${t.accent}" stroke-opacity=".3"/></pattern>
<linearGradient id="fadeL" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".25" stop-color="#fff"/></linearGradient>
<linearGradient id="fadeR" x1="0" x2="1"><stop offset=".75" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<mask id="maskL"><rect x="${leftClip.x}" y="${strip.y - 14}" width="${leftClip.w}" height="28" fill="url(#fadeL)"/></mask>
<mask id="maskR"><rect x="${rightClip.x}" y="${strip.y - 14}" width="${rightClip.w}" height="28" fill="url(#fadeR)"/></mask>
</defs>
<rect width="${W}" height="${H}" rx="14" fill="${t.bg}"/>
<rect width="${W}" height="${H}" fill="url(#grid)" mask="url(#gridMask)"/>
${group(22, 24, 534, 60, 'your tracker')}
${group(576, 24, 402, 60, 'your agent')}
<rect x="${band.x + 0.5}" y="${band.y + 0.5}" width="${band.w}" height="${band.h}" rx="4" fill="${t.band}" stroke="${t.border}"/>
<g stroke="${t.border}" stroke-width="1.25">${[...sourceWires, ...agentWires].map((p) => `<path d="${d(p)}"/>`).join('')}</g>
${sources.map((s) => boxEl(s)).join('')}
${agents.map((a) => boxEl(a)).join('')}
<line x1="${leftClip.x}" x2="${rightClip.x + rightClip.w}" y1="${strip.y}" y2="${strip.y}" stroke="${t.border}" stroke-dasharray="2 4"/>
<g mask="url(#maskL)"><g class="strip">${stripRow(inSlots)}</g></g>
<g mask="url(#maskR)"><g class="strip">${stripRow(outSlots)}</g></g>
${tab(band.x + 20, band.y + band.h, 'your rules', t.bg)}
${label(235, 270, 'rules pick items, skills do the work', `class="note" text-anchor="middle"`)}
${label(765, 270, 'checks and gates, then your call', `class="note" text-anchor="middle"`)}
<g stroke="${t.border}" stroke-width="1.25"><path d="M 500 ${core.y + core.h} V 320 M ${busX[0]} 320 H ${busX[2]} ${busX.map((x) => `M ${x} 320 V 350`).join(' ')}"/></g>
<rect x="${core.x + 10.5}" y="${core.y + 10.5}" width="${core.w}" height="${core.h}" rx="3" stroke="${t.accent}" stroke-opacity=".25"/>
<rect x="${core.x + 5.5}" y="${core.y + 5.5}" width="${core.w}" height="${core.h}" rx="3" stroke="${t.accent}" stroke-opacity=".45"/>
<rect x="${core.x + 0.5}" y="${core.y + 0.5}" width="${core.w}" height="${core.h}" rx="3" fill="${t.core}"/>
<rect x="${core.x + 0.5}" y="${core.y + 0.5}" width="${core.w}" height="${core.h}" rx="3" fill="url(#hatch)" stroke="${t.accent}" stroke-width="1.25"/>
<rect x="${core.x + 12}" y="${core.y + 12}" width="116" height="36" rx="3" fill="${t.core}" stroke="${t.border}"/>
<g transform="translate(${core.x + 18} ${core.y + 16}) scale(${markScale})"><path fill="${t.markBody}" d="M261.7 5a249.6 249.6 0 0 1 153.98 52.84A184 184 0 0 0 350.5 46C248.6 46 166 128.6 166 230.5S248.6 415 350.5 415c59.6 0 112.58-28.25 146.32-72.1-35.43 95.47-127.33 163.5-235.12 163.5C123.24 506.4 11 394.16 11 255.7S123.24 5 261.7 5"/><path fill="${t.accent}" d="M481 283.5a18 18 0 0 1 0 36h-96a18 18 0 0 1 0-36zM345.05 227.7a19 19 0 1 1 23.4 29.94l-74.08 57.87a19 19 0 0 1-23.4-29.94z"/><path fill="${t.accent}" d="M368.44 227.57a19 19 0 0 1-23.4 29.94l-74.07-57.87a19 19 0 1 1 23.4-29.94z"/></g>
${label(core.x + 52, core.y + 35, 'awaywork', `class="brand"`)}
<g class="flights">${flights.join('')}</g>
${group(244, 340, 512, 60, 'your runner')}
${runsOn.map((r) => boxEl(r, 150, 350)).join('')}
</svg>
`
}

writeFileSync(new URL('hero-dark.svg', out), render(themes.dark))
writeFileSync(new URL('hero.svg', out), render(themes.light))
