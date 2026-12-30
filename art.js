// Original panda and bear drawings. mood: sleep, look, happy, love
const INK = '#4a2c20';
function head(kind, x, y, s, mood, tilt = 0) {
  const p = kind === 'panda', fur = p ? '#fff' : '#c08255', ear = p ? '#3b2a2a' : '#c08255', st = `stroke="${INK}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"`;
  const eye = q => mood === 'sleep' ? `<path d="M${q - 6} 3q6 6 12 0" fill="none" stroke="${p ? '#fff' : INK}" stroke-width="3.5" stroke-linecap="round"/>`
    : mood === 'love' ? `<path d="M${q - 6} 5q6 -8 12 0" fill="none" stroke="${p ? '#fff' : INK}" stroke-width="3.5" stroke-linecap="round"/>`
    : `<circle cx="${q}" cy="3" r="${p ? 5 : 5.5}" fill="${p ? '#fff' : INK}"/><circle cx="${q + (p ? .8 : 1.8)}" cy="${p ? 3.6 : 1}" r="${p ? 2.8 : 1.8}" fill="${p ? '#2a1c1c' : '#fff'}"/>`;
  return `<g transform="translate(${x} ${y}) scale(${s}) rotate(${tilt})">
  <circle cx="-34" cy="-34" r="15" fill="${ear}" ${st}/><circle cx="34" cy="-34" r="15" fill="${ear}" ${st}/>${p ? '' : '<circle cx="-34" cy="-34" r="7" fill="#f3c9a5"/><circle cx="34" cy="-34" r="7" fill="#f3c9a5"/>'}
  <path d="M0 -46C34 -46 54 -24 54 4C54 32 32 44 0 44C-32 44 -54 32 -54 4C-54 -24 -34 -46 0 -46Z" fill="${fur}" ${st}/>
  ${p ? '<ellipse cx="-21" cy="4" rx="12" ry="14" fill="#3b2a2a" transform="rotate(18 -21 4)"/><ellipse cx="21" cy="4" rx="12" ry="14" fill="#3b2a2a" transform="rotate(-18 21 4)"/>' : '<ellipse cx="0" cy="19" rx="18" ry="13" fill="#f9dfc4"/>'}
  ${eye(-21)}${eye(21)}<ellipse cx="-39" cy="20" rx="8" ry="5" fill="#ff9fb2"/><ellipse cx="39" cy="20" rx="8" ry="5" fill="#ff9fb2"/>
  <ellipse cx="0" cy="13" rx="4.5" ry="3.2" fill="${INK}"/><path d="M-7 19q3.500 5 7 0q3.500 5 7 0" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/></g>`;
}
function body(kind, x) {
  const p = kind === 'panda', limb = p ? '#3b2a2a' : '#a96c42', st = `stroke="${INK}" stroke-width="3.5"`;
  return `<ellipse cx="${x - 20}" cy="171" rx="15" ry="10" fill="${limb}" ${st}/><ellipse cx="${x + 20}" cy="171" rx="15" ry="10" fill="${limb}" ${st}/>
  <path d="M${x - 30} 168C${x - 38} 132 ${x - 22} 112 ${x} 112C${x + 22} 112 ${x + 38} 132 ${x + 30} 168Q${x} 180 ${x - 30} 168Z" fill="${p ? '#fff' : '#c08255'}" ${st}/>${p ? '' : `<ellipse cx="${x}" cy="152" rx="17" ry="16" fill="#f9dfc4"/>`}`;
}
const arm = (kind, d) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="20" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${kind === 'panda' ? '#3b2a2a' : '#c08255'}" stroke-width="13" stroke-linecap="round"/>`;
const heart = (x, y, s, c = '#ff5f7e') => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 9C-16 -2 -9 -13 0 -5C9 -13 16 -2 0 9Z" fill="${c}"/>`;
function couple(state, left = 'bear') { // apart: asleep, near: waiting, together: cuddling
  const right = left === 'bear' ? 'panda' : 'bear', d = { apart: 72, near: 60, together: 43 }[state], L = 160 - d, R = 160 + d;
  const m = { apart: 'sleep', near: 'look', together: 'love' }[state], t = state === 'together' ? 9 : 0;
  const arms = state === 'together' ? arm(left, `M${L + 16} 134Q160 154 ${R - 14} 140`) + arm(right, `M${R - 8} 156Q178 164 164 160`)
    : state === 'near' ? arm(left, `M${L + 24} 138Q${L + 40} 144 ${L + 44} 130`) + arm(right, `M${R - 24} 138Q${R - 40} 144 ${R - 44} 130`)
    : arm(left, `M${L - 22} 138Q${L - 28} 150 ${L - 14} 154`) + arm(right, `M${R + 22} 138Q${R + 28} 150 ${R + 14} 154`);
  const extra = state === 'together' ? heart(160, 20, 1.5) + heart(136, 9, .7, '#ff9fb2') + heart(187, 8, .8, '#ff9fb2')
    : state === 'near' ? heart(160, 116, 1) : `<g fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M150 40h12l-12 13h12"/><path d="M169 20h9l-9 10h9"/></g>`;
  return `<svg class="pair" viewBox="20 0 280 188" aria-hidden="true"><ellipse cx="160" cy="176" rx="${d + 56}" ry="9" fill="#f7a8b8" opacity=".6"/>${body(left, L)}${body(right, R)}
  ${head(left, L, 78, 1, m, t)}${head(right, R, 78, 1, m, -t)}${arms}${extra}</svg>`;
}
const face = (kind, mood = 'happy') => `<svg class="face" viewBox="-60 -56 120 108" aria-hidden="true">${head(kind, 0, 0, 1, mood)}</svg>`;
