// Local illustrations for fictional test data. Only paths and named DNA colours.
const svg = (id, box, body) =>
  '<svg data-art="'+id+'" aria-hidden="true" viewBox="'+box+'" xmlns="http://www.w3.org/2000/svg">'+body+'</svg>'

const seed = `<path d="M32 59C12 52 9 37 14 26h36C55 37 52 52 32 59" fill="currentColor"/>
<path d="M9 29C7 11 57 11 55 29Z" fill="var(--seed)"/>
<path d="M31 16Q33 3 45 3Q46 14 31 16" fill="currentColor"/>
<path d="M20 35Q20 44 27 48" stroke="var(--surface)" stroke-width="3" fill="none" stroke-linecap="round"/>`

export function mark(id) {
  if (id === 'acorn') return svg(id,'0 0 64 64',seed)
  if (id === 'landscape') return svg(id,'0 0 180 56',`<g transform="translate(2)scale(.86)">${seed}</g>
    <path d="M60 47Q82 -18 118 31Q152 -17 179 47" fill="var(--canopy)"/>
    <path d="M64 47Q99 10 132 37L158 26L180 47" fill="currentColor"/>`)
  if (id === 'portrait') return svg(id,'0 0 56 144',`<path d="M0 0H56V116A28 28 0 0 1 0 116Z" fill="var(--active)"/>
    <path d="M27 0V71M28 32L46 16M28 54L8 35" stroke="currentColor" stroke-width="6" fill="none"/>
    <g transform="translate(0 57)scale(.875)">${seed}</g>`)
  throw new Error('unregistered specimen')
}

function tree(x, y, scale, shade, flip=1) {
  return `<g transform="translate(${x},${y}) scale(${flip*scale},${scale})">
    <path d="M-6 0Q-3-46-21-111L-12-114L0-69L20-122L25-119Q3-66 6 0Z" fill="var(--ink)"/>
    <path d="M-4-85C-53-61-78-104-52-132C-63-176-43-206-17-204C9-233 47-202 38-165C72-147 61-97 38-90C31-79 14-78-4-85" fill="var(--${shade})"/>
    <path d="M-6-54L-9-169M-7-96L-38-135M-8-115L22-152M-7-80L33-113" stroke="var(--ink)" stroke-width="3" stroke-linecap="round" fill="none"/>
    <path d="M-31-165l-7-9M-27-185l6 6M14-172l-2-10M28-129l9-9M-26-119l-9-4" stroke="var(--paper)" stroke-width="4" stroke-linecap="round" opacity=".65"/>
  </g>`
}

function flowers() {
  return Array.from({length:22}, (_,i)=>{
    const x = i<12 ? i*30+12 : i*30+282
    const y = 290+(i*29)%62, r = (i%4)+3
    return `<path d="M${x} ${y+22}q-8-13 -4-25" stroke="var(--ink)" stroke-width="2" fill="none"/>
      <circle cx="${x-4}" cy="${y-4}" r="${r}" fill="var(--${['surface','seed','clay'][i%3]})"/>`
  }).join('')
}

export function grove() {
  return svg('grove','0 0 960 360',`
    <rect width="960" height="360" fill="var(--meadow)"/>
    <circle cx="667" cy="98" r="60" fill="var(--sun)"/>
    <path d="M270 90q9-23 36-18q38-44 66 2q21-8 41 16M740 63q16-25 27-20q24-26 57 20" fill="var(--surface)"/>
    <path d="M0 158Q135 62 269 148T521 145T767 149Q888 75 960 140V360H0" fill="var(--active)"/>
    <path d="M0 154C275 70 291 314 641 183Q855 75 960 188V360H0" fill="var(--canopy)"/>
    <path d="M0 250Q340 144 642 230Q780 257 960 188V360H0" fill="var(--leaf)"/>
    ${tree(678,235,.54,'leaf')}${tree(317,219,.6,'leaf')}
    <path d="M350 247V140L420 84L490 140H610V247" fill="var(--soft)"/>
    <path d="M339 143L420 74L491 143H475L420 96L361 143Z" fill="var(--emphasis)"/>
    <path d="M420 74H554L622 143H491Z" fill="var(--clay)"/>
    <circle cx="420" cy="141" r="15" fill="var(--seed)"/>
    <path d="M394 239V200a26 26 0 0 1 52 0v39" fill="var(--body)"/>
    <path d="M482 169h27v32h-27zm51 0h27v32h-27zm46 0h21v32h-21Z" fill="var(--canopy)"/>
    <path d="M0 273Q267 211 561 243T960 210V360H0Z" fill="var(--active)"/>
    <path d="M408 232C387 270 649 263 526 360H371C629 263 317 281 439 232Z" fill="var(--paper)"/>
    ${tree(218,283,1,'canopy')}${tree(103,315,1.47,'leaf')}${tree(777,274,1.07,'seed',-1)}${tree(894,309,1.4,'leaf',-1)}
    <path d="M0 272Q117 244 215 286L330 360H0M960 242Q805 241 699 313L610 360H960" fill="var(--body)"/>
    ${flowers()}
    <path d="M533 57q12-6 19 3q5-13 19-11M559 84q12-6 18 3q6-12 17-9" stroke="var(--body)" stroke-width="4" stroke-linecap="round" fill="none"/>
  `)
}
