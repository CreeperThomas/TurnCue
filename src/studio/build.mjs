// This file is the entire input to the offline builder. Only the two functions
// below and their literal data become executable code in a finished work.
function lights(seed) {
  const cells = [...document.querySelectorAll('#lamps button')]
  const status = document.querySelector('#status')
  const reset = document.querySelector('#action')
  const undo = document.querySelector('#undo')
  const lit = Array(9).fill(false)
  const moves = []

  function flip(index) {
    for (let i = 0; i < lit.length; i++) {
      const dx = Math.abs(i % 3 - index % 3)
      const dy = Math.abs(Math.floor(i / 3) - Math.floor(index / 3))
      if (dx + dy <= 1) lit[i] = !lit[i]
    }
  }
  function draw() {
    const won = !lit.some(Boolean)
    cells.forEach((cell, i) => {
      cell.setAttribute('aria-pressed', String(lit[i]))
      cell.disabled = won
    })
    undo.disabled = !moves.length || won
    status.textContent = (won ? '全灭！' : '已走') + moves.length + '步'
    if (won) reset.focus()
  }
  cells.forEach((cell, i) => {
    cell.onclick = () => {
      moves.push(i)
      flip(i)
      draw()
    }
    cell.onkeydown = event => {
      let next = i
      switch (event.key) {
        case 'ArrowRight': if (i % 3 !== 2) next++; break
        case 'ArrowLeft': if (i % 3 !== 0) next--; break
        case 'ArrowDown': if (i < 6) next += 3; break
        case 'ArrowUp': if (i >= 3) next -= 3; break
        default: return
      }
      event.preventDefault()
      cells[next].focus()
    }
  })
  undo.onclick = () => {
    const last = moves.pop()
    flip(last)
    draw()
    if (undo.disabled) cells[last].focus()
  }
  function start() {
    moves.length = 0
    lit.fill(false)
    seed.forEach(flip)
    draw()
  }
  reset.onclick = () => { start(); cells[0].focus() }
  start()
}

function note(pages) {
  const action = document.querySelector('#action')
  const status = document.querySelector('#status')
  const paper = document.querySelector('#paper')
  const folio = document.querySelector('#folio')
  let side = 0
  function open(page) {
    side = page
    status.textContent = pages[side]
    paper.setAttribute('data-side', String(side))
    folio.textContent = side === 0 ? '01 / 02' : '02 / 02'
    action.textContent = side === 0 ? '翻到背面' : '再读一遍'
  }
  action.onclick = () => open(1 - side)
  action.onkeydown = event => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    event.preventDefault()
    open(event.key === 'ArrowRight' ? 1 : 0)
  }
  open(0)
}

const moonPages = [
  '我把月光折成一只小船。\n它在窗台停了一整夜，\n天快亮时，才等到风。',
  '风问我要寄到哪里。\n我说，去那扇\n还没关灯的窗。'
]
const rainPages = [
  '今晚的巷子有两种声音。\n伞外，雨点敲着青石板。\n伞里，我们的鞋跟一唱一和。',
  '走到巷口，又绕了一圈。\n我们谁也没提，\n其实雨早就停了。'
]

function readChoice(input) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype ||
      Reflect.ownKeys(input).length !== 3) throw Error('choice')
  function pick(key, options) {
    const field = Object.getOwnPropertyDescriptor(input, key)
    if (!field?.enumerable || !options.includes(field.value)) throw Error('choice')
    return field.value
  }
  return {
    game: pick('kind', ['game', 'page']) === 'game',
    moon: pick('theme', ['moon', 'rain']) === 'moon',
    blue: pick('color', ['blue', 'plum']) === 'blue'
  }
}

const blueInk = '--sky:#152b4d;--deep:#091428;--tint:#70bcd3;--haze:#96dbe2;--quiet:#b9ccde;--frame:#284665'
const plumInk = '--sky:#432941;--deep:#211326;--tint:#d788a9;--haze:#f4bac4;--quiet:#e2c4d5;--frame:#63415d'

const star = '<path d="M0-8Q.7-.8 6 0Q.7.8 0 8Q-.7.8-6 0Q-.7-.8 0-8Z"/>'

function sky(moon) {
  const texture = moon
    ? `<circle cx="24" cy="47" r=".8"/><circle cx="153" cy="30" r=".9"/>
      <circle cx="218" cy="138" r="1"/><circle cx="99" cy="217" r=".8"/>
      <circle cx="278" cy="50" r=".6"/><circle cx="252" cy="223" r=".5"/>
      <g transform="translate(42 142) scale(.5)">${star}</g>`
    : `<path stroke="currentColor" stroke-width=".8" d="M19 17l-4 15M98 68l-4 15M72 151l-7 27M161 123l-3 11M225 44l-6 24M266 190l-4 15M114 219l-2 8"/> `
  return `<svg class="sky" width="100%" height="100%" aria-hidden="true">
    <pattern id="sky" width="294" height="246" patternUnits="userSpaceOnUse">${texture}</pattern>
    <rect width="100%" height="100%" fill="url(#sky)"/></svg>`
}

function moonlight() {
  return `<circle fill="url(#glow)" cx="224" cy="89" r="87"/>
    <circle fill="#ffeac0" cx="224" cy="89" r="42"/>
    <path fill="var(--sky)" opacity=".09" d="M208 51q-10 11 4 15t1 22q-10 6-5 13t-10 19a42 42 0 0 1 10-69"/>
    <g fill="none" stroke="var(--haze)" stroke-linecap="round">
      <path opacity=".5" d="M80 66h76m-24 4h61m69 16h55m-25-6h69M30 89h39m296-42h41"/>
      <path opacity=".28" d="M55 57h41m150 12h28m69 4h34M98 98h53m-49 5h72"/></g>
    <g fill="#ffeabc">
      <g transform="translate(85 41)">${star}</g><g transform="translate(304 31) scale(.6)">${star}</g>
      <g transform="translate(356 90) scale(.8)">${star}</g>
      <path d="M149 38l61-26-58 28z"/><circle cx="149" cy="39" r="1.8"/></g>
    <path fill="var(--tint)" opacity=".45" d="M0 144L80 102l35 12 32-15 53 19 23-5 24 5 48-17 18 6 25-9 142 46Z"/>
    <path fill="var(--frame)" d="M0 99l65 9 55 21 37-12 64 25 94-32 37 11 128-35v63H0Z"/>
    <path fill="var(--deep)" d="M0 94l66 23 50 9 53 19H0ZM291 145l48-16 78-9 63-28v53Z"/>
    <path d="M95 131v-13h-4l13-9 13 9h-3v15M342 135v-16h-5l17-12 16 12h-5v16" fill="var(--deep)"/>
    <path stroke="#ffc382" stroke-width="3" d="M100 120v4m6-4v4m242-3v5m6-5v5m6-5v5"/>
    <path fill="url(#water)" d="M0 145h480v95H0z"/>
    <g stroke-linecap="round" stroke="#ffdb97" fill="none">
      <path opacity=".65" d="M192 145h60m-36 4h31m-64 4h53m-29 4h59m-75 6h37m-15 3h37m-76 7h50m6 7h19m-62 5h42m-27 5h18m-2 9h22m-50-2h9m8 9h29m-22 8h9"/>
      <path opacity=".45" d="M94 151h13m-3 6h6m232-8h26m-13 5h11m-21 7h12M92 174h9m253 12h14"/></g>
    <path fill="none" stroke="var(--haze)" opacity=".55" d="M91 196h68m78 5h91M49 165h40m53-11h29m101-3h41m-15 19h27m-178 45h31"/>
    <g class="boat">
      <path fill="#ffdea0" d="M262 172l37 14 41-17-18 23h-42Z"/>
      <path fill="#fff1cc" d="M285 181l15-24 14 23-15 6Z"/>
      <path fill="#eaaa74" d="M300 157l-1 29 15-6Zm-38 15 37 14-19 6Z"/>
      <path fill="#fff7d7" d="M280 192l60-23-18 23Z"/>
      <path fill="#ffcc75" opacity=".23" d="M280 195h42l-9 5-18 1Z"/></g>`
}

function rainyLane() {
  const houses = Array.from({ length: 5 }, (_, i) => {
    const x = 88 + 76 * i
    const y = [67, 91, 100, 82, 56][i]
    return `<g transform="translate(${x} ${y})">
      <path d="M-34 103V25h68v78Z" fill="var(--deep)"/>
      <path d="M-49 24Q-36 27 0 0Q33 26 49 24l-12 6h-74Z" fill="var(--deep)"/>
      <path d="M-47 24Q-32 26 0 0Q30 25 47 24" stroke="var(--haze)" opacity=".7" fill="none"/>
      <path opacity=".5" d="M-29 32v67m58-67v67M-32 58h64" stroke="var(--frame)" stroke-width="3"/>
      <path opacity="${i % 2 ? '.52' : '.92'}" stroke="#ffcb83" stroke-width="6" d="M-21 39v11m9-11v11m24-11v11m9-11v11M-4 68v12m9-12v12"/></g>`
  }).join('')
  return `<path fill="var(--frame)" d="M0 109l101-54 70 24 34-13 49 15 65-29 47 7 114-21v149H0Z"/>
    <g fill="none" stroke="var(--deep)" stroke-width="1.5">
      <path d="M0 0q113 99 218 46t262 17M0 10q122 103 220 46t260 25"/></g>
    <g clip-path="url(#street)">${houses}</g>
    <path fill="url(#water)" d="M0 153l120 3 90 13h61l89-13 120-3v87H0z"/>
    <path stroke="var(--haze)" opacity=".38" fill="none" d="M60 178h55m28 0h46m102 6h75m-229-6-47 34m269-46 94 41m-351 0h256m-220 12h74m45 4h20m102-5h63"/>
    <path stroke="#ffc17d" opacity=".65" fill="none" d="M125 166h38m-30 4h17m-26 10h13m93-6h16m-33 11h28m-15 6h21m61-20h31m-14 6h40m-35 4h16m-10 8h28m-19 8h8"/>
    <g fill="none" stroke="var(--haze)" opacity=".65"><ellipse cx="140" cy="195" rx="29" ry="4"/><ellipse cx="140" cy="195" rx="13" ry="1.5"/>
      <ellipse cx="304" cy="210" rx="27" ry="4"/><ellipse cx="363" cy="180" rx="16" ry="2"/></g>
    <g transform="translate(99 55)">
      <circle fill="url(#glow)" r="54"/>
      <path d="M0-17v37" stroke="#ffc378" stroke-width="2"/>
      <rect x="-10" y="-13" width="20" height="26" rx="7" fill="#ffb261"/>
      <ellipse rx="6" ry="13" fill="#ffe7a6"/>
      <path d="M-7-13H7M-7 13H7" stroke="var(--deep)" stroke-width="3"/></g>
    <g transform="translate(250 120) rotate(13)">
      <path d="M0-22v94a8 8 0 0 1-16 0" fill="none" stroke="#ffe8b7" stroke-width="3"/>
      <path d="M-69 26Q-56-10 0-16Q56-10 69 26Q50 16 35 27Q18 16 0 28Q-18 16-35 27Q-50 16-69 26" fill="#e47362"/>
      <path d="M-35 27Q-30-4 0-16V28Q-18 16-35 27M0-16Q27-3 35 27Q50 16 69 26Q56-10 0-16" fill="#ffa67e"/>
      <path fill="none" stroke="#ffe2ab" d="M-69 26Q-56-10 0-16Q56-10 69 26M0-16Q27-3 35 27M0-16Q-30-4-35 27"/></g>
    <rect width="480" height="210" fill="url(#drops)"/>`
}

function illustration(moon) {
  return `<svg class="scene" viewBox="0 0 480 240" aria-hidden="true">
    <defs>
      <radialGradient id="glow"><stop stop-color="#ffce86" stop-opacity=".8"/><stop offset="1" stop-color="#ffcf92" stop-opacity="0"/></radialGradient>
      <linearGradient id="water" x2="0" y2="1">
        <stop stop-color="var(--tint)" stop-opacity=".56"/><stop offset="1" stop-color="var(--sky)" stop-opacity="0"/></linearGradient>
      <clipPath id="street"><path d="M0 0h480v153l-120 3-89 13h-61l-90-13-120-3Z"/></clipPath>
    <pattern id="drops" width="82" height="68" patternUnits="userSpaceOnUse">
        <path stroke="var(--haze)" opacity=".52" stroke-width="1" d="M17 6l-4 16M62 36l-5 21M28 49l-2 8"/></pattern>
    </defs>${moon ? moonlight() : rainyLane()}</svg>`
}

const commonStyles = `
*{box-sizing:border-box}
:root{--gold:#ffda98;--ivory:#fff6e2;--serif:"Songti SC",STSong,"Noto Serif CJK SC",SimSun,serif}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;position:relative;
  background:radial-gradient(ellipse at 30% 35%,var(--sky),var(--deep) 96%);color:var(--ivory);
  font:1rem/1.75 system-ui,sans-serif}
.sky{position:absolute;inset:0;pointer-events:none;fill:var(--quiet);color:var(--quiet);opacity:.35}
main{position:relative;width:min(92%,62rem);padding-block:2.5rem;display:grid;
  grid-template-columns:1.1fr 1fr;align-items:center;gap:6%}
header{text-align:center;min-width:0}
h1,p{margin:0}
.mark{display:flex;align-items:center;justify-content:center;gap:.65em;color:var(--gold);
  font:600 .95rem/1.5 var(--serif);letter-spacing:.22em}
.mark:before,.mark:after{content:"";width:2.6rem;height:1px;background:currentColor;opacity:.5}
.mark svg{width:1.7rem;height:1.7rem}
h1{font:500 clamp(2.4rem,5.2vw,3.65rem)/1.35 var(--serif);
  letter-spacing:.14em;text-indent:.14em;margin:.35em auto .4em;text-shadow:0 0 1em var(--tint)}
header p{color:var(--quiet);font-size:clamp(.88rem,1.65vw,1rem);text-wrap:balance}
.scene{display:block;width:100%;margin:1rem auto 0;mask-image:linear-gradient(90deg,transparent,black 18%,black 82%,transparent);
  -webkit-mask-image:linear-gradient(90deg,transparent,black 18%,black 82%,transparent)}
.boat{animation:rock 6s ease-in-out infinite alternate;transform-origin:300px 185px}
@keyframes rock{to{transform:translate(-5px,-2px) rotate(-3deg)}}
section{width:min(100%,24rem);margin:auto;min-width:0}
button{font:inherit;color:inherit;cursor:pointer;border:0;background:transparent;touch-action:manipulation}
button:focus-visible{outline:3px solid var(--gold);outline-offset:4px}
footer{display:flex;align-items:center;justify-content:space-between;gap:.6em;margin-top:1.15rem}
footer button{min-height:2.9rem;display:flex;align-items:center;justify-content:center;gap:.4em;
  padding:.48em 1em;border-radius:2rem;transition:transform .16s,background .16s}
button:disabled{cursor:default}
footer button:disabled{opacity:.5}
#action{background:var(--gold);color:var(--deep);font-weight:600}
footer button:enabled:active{transform:scale(.96)}
footer svg{width:1.2em;height:1.2em}
@media(hover:hover){#action:hover{background:var(--ivory)}}
@media(max-width:52rem){
  main{width:min(90%,26rem);padding:1.55rem 0;grid-template-columns:1fr;gap:1rem}
  h1{font-size:clamp(2rem,9vw,2.8rem);margin:.28em 0}
  .scene{width:clamp(10rem,32vh,20rem);max-width:100%;margin:.4rem auto 0}
  .mark{font-size:.84rem}.mark svg{width:1.38rem;height:1.38rem}
  header p{font-size:.88rem}footer{font-size:.9rem;margin-top:.9rem}
}
@media(max-width:52rem) and (max-height:47rem){
  main{padding:.55rem 0;gap:.8rem}.scene{width:clamp(9rem,calc(62vh - 13rem),14rem)}
  h1{font-size:1.9rem}
}
@media(min-width:35rem) and (max-height:38rem){
  main{width:min(94%,54rem);grid-template-columns:1fr 1fr;gap:4%;padding:.55rem 0}
  h1{font-size:1.9rem;margin:.22em 0}header p{font-size:.83rem}
  .scene{width:min(100%,72vh);margin-top:.3rem}footer{font-size:.84rem;margin-top:.6rem}
  footer button{padding-inline:.7rem}
}
@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`

const gameStyles = `
#lamps{display:grid;grid-template-columns:repeat(3,1fr);gap:clamp(.36rem,1.25vw,.75rem);
  padding:clamp(.7rem,2vw,1.15rem);border:1px solid #ffffff30;border-radius:1.7rem;
  background:linear-gradient(145deg,var(--frame),var(--sky) 68%);box-shadow:0 18px 50px #0003,inset 0 0 0 5px #ffffff08}
#lamps button{position:relative;border-radius:14%;padding:0;aspect-ratio:1;
  background:linear-gradient(var(--deep),var(--sky));box-shadow:inset 0 3px 8px #0005,0 1px 1px #ffffff25;
  transition:transform .18s}
#lamps button:enabled:active{transform:scale(.94)}
@media(hover:hover){#lamps button:enabled:hover{box-shadow:inset 0 0 0 2px var(--haze)}}
#lamps button:before{content:"";position:absolute;inset:13% 22% 15%;border-radius:50% 50% 2% 2% / 40% 40% 2% 2%;
  background:linear-gradient(var(--sky),var(--frame));border:2px solid var(--frame);
  box-shadow:0 0 0 3px var(--deep);transition:box-shadow .3s}
#lamps button[aria-pressed=true]:before{background:linear-gradient(#ffb464,#fff2a9 70%,#ffcc75);
  border-color:#f3b566;box-shadow:0 0 22px #ffb1588a,0 0 0 3px var(--deep)}
#lamps button:after{content:"";position:absolute;inset:13% 17% 12%;background:var(--deep);
  clip-path:polygon(0 94%,22% 94%,22% 45%,9% 45%,9% 40%,24% 40%,12% 22%,15% 18%,29% 40%,47% 40%,47% 0,53% 0,53% 40%,71% 40%,85% 18%,88% 22%,76% 40%,91% 40%,91% 45%,78% 45%,78% 94%,73% 94%,73% 45%,27% 45%,27% 94%,0 94%,0 100%,100% 100%,100% 94%)}
#lamps button span{position:absolute;inset:53% 40% 25%;background:var(--haze);opacity:.55;
  clip-path:polygon(50% 0,60% 39%,100% 50%,60% 61%,50% 100%,40% 61%,0 50%,40% 39%)}
#lamps button[aria-pressed=true] span{background:var(--deep);opacity:.85}
#status{margin-right:auto;font-variant-numeric:tabular-nums;white-space:nowrap}
#undo{padding-inline:.4em;color:var(--quiet)}
@media(max-width:52rem){section{max-width:clamp(16rem,47vh,22rem)}}
@media(max-width:23rem){footer{font-size:.84rem;gap:.3em}footer button{padding-inline:.7em}}
@media(min-width:35rem) and (max-height:38rem){section{max-width:clamp(14rem,74vh,22rem)}}
@media(forced-colors:active){#lamps button[aria-pressed=true]{border:4px solid Highlight}}
`

function gameBoard() {
  const windows = Array.from({ length: 9 }, (_, i) =>
    `<button data-cell aria-label="第${Math.floor(i / 3) + 1}行第${i % 3 + 1}列的灯"><span></span></button>`)
  return `<div id="lamps" role="group" aria-label="九格灯阵">${windows.join('')}</div>
    <footer>
      <p id="status" aria-live="polite"></p>
      <button id="undo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
        <path d="M9 4 3 10l6 6M4 10h10a6 6 0 0 1 6 6v4"/></svg>退一步</button>
      <button id="action"><svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" aria-hidden="true">
        <path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/></svg>重来</button>
    </footer>`
}

const pageStyles = `
section{width:min(100%,26rem)}
#paper{position:relative;padding:clamp(1.4rem,3.6vw,2.2rem);color:var(--sky);
  background:linear-gradient(115deg,#fff8e7,#f7e9cc);box-shadow:0 20px 50px #0004;isolation:isolate;
  border-radius:3px;transform:rotate(-1.3deg);transition:transform .36s;font:500 1.1rem/1.8 var(--serif)}
#paper[data-side="1"]{transform:rotate(1.3deg)}
#paper:before{content:"";position:absolute;inset:.65rem;border:1px solid #986d443d;z-index:-1}
#paper>div{display:flex;align-items:center;justify-content:space-between}
#paper svg{width:41%;max-width:8.6rem}
#status{margin:1.6em 0;font-size:clamp(1.03rem,2vw,1.28rem);line-height:2.4;white-space:pre-line;
  background:repeating-linear-gradient(transparent 0 calc(2.4em - 1px),#93643740 calc(2.4em - 1px) 2.4em)}
#paper .sign{display:flex;align-items:center;justify-content:flex-end;gap:.5em;letter-spacing:.12em}
.sign span{color:#ad5141;font:600 .68rem/1 var(--serif);padding:.27em .22em .27em .29em;letter-spacing:.04em;
  border:1px solid;border-radius:20%;transform:rotate(5deg)}
#folio{color:var(--quiet);letter-spacing:.2em;font:1rem/1.5 Georgia,serif}
#action{padding-inline:1.5em}
#action:after{content:"";width:.43em;height:.43em;border:solid currentColor;border-width:1.5px 1.5px 0 0;transform:rotate(45deg)}
@media(max-width:52rem){#status{font-size:clamp(.97rem,4.55vw,1.22rem);margin:1.35em 0}
  #paper{font-size:1rem;padding:clamp(1.2rem,6.8vw,2rem)}}
@media(max-width:52rem) and (max-height:42rem){
  #paper{padding:1.4rem}#status{font-size:1.1rem;margin:.84em 0}
}
@media(min-width:35rem) and (max-height:38rem){
  #paper{font-size:1rem;padding:1.2rem}#status{font-size:clamp(.95rem,2vw,1.14rem);margin:.75em 0}
  #paper svg{width:min(34%,26vh)}
}
`

function postcard(moon) {
  const stamp = moon
    ? '<circle cx="100" cy="29" r="14" fill="#ffe9ad"/><path d="M77 49l12-11 16 8 17-13v23H77Z" fill="var(--frame)"/>'
    : '<path d="M79 39Q100 4 121 39Q110 35 100 39Q90 35 79 39" fill="#ff9e78"/><path stroke="#ffe6af" fill="none" d="M100 19v30q0 7-6 3M84 16l-2 6m31-3-2 6m6 19-2 6"/>'
  return `<article id="paper">
    <div>给你，
      <svg viewBox="0 0 136 76" aria-hidden="true">
        <path fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="3 3" d="M70 4h60v66H70z"/>
        <path fill="currentColor" d="M74 8h52v58H74z"/>${stamp}
        <path stroke="#ffe6af" d="M84 59h32"/>
        <g fill="none" stroke="#995949" opacity=".78">
          <circle cx="61" cy="46" r="23"/><circle cx="61" cy="46" r="19"/>
          <path d="M1 36q9-6 18 0t18 0t18 0m-54 6q9-6 18 0t18 0t18 0m-54 6q9-6 18 0t18 0t18 0"/></g>
        <g transform="translate(64 47)" fill="#995949">${star}</g>
      </svg>
    </div>
    <p id="status" aria-live="polite"></p>
    <p class="sign">云雀<span>手书</span></p>
  </article>
  <footer><p id="folio"></p><button id="action" aria-controls="paper">翻到背面</button></footer>`
}

export function build(choice) {
  const { game, moon, blue } = readChoice(choice)
  const title = (moon ? '月夜' : '雨巷') + (game ? '熄灯' : '短笺')
  const seed = moon ? [0, 4, 8] : [2, 4, 6]
  const pages = moon ? moonPages : rainPages
  const script = '(' + (game ? lights : note).toString() + ')(' + JSON.stringify(game ? seed : pages) + ');'
  const subtitle = game
    ? '点一扇窗，同时切换它和上下左右的灯。<br>试着把九盏灯都熄灭。'
    : moon ? '有一封信，托晚风捎给你。' : '有些话，写在了雨声的背面。'
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${title}</title>
<style>
:root{${blue ? blueInk : plumInk}}
${commonStyles}${game ? gameStyles : pageStyles}
</style>
</head>
<body>
${sky(moon)}
<main>
  <header>
    <div class="mark">
      <svg viewBox="0 0 32 32" aria-hidden="true" fill="currentColor">
        <path d="M17 2a14 14 0 1 0 13 17A13 13 0 0 1 17 2"/>
        <g transform="translate(22 10)">${star}</g>
      </svg>云雀手记
    </div>
    <h1>${title}</h1>
    <p>${subtitle}</p>
    ${illustration(moon)}
  </header>
  <section aria-label="${game ? '熄灯游戏' : '双面短笺'}">${game ? gameBoard() : postcard(moon)}</section>
</main>
<script>${script}</script>
</body>
</html>`
  return Object.freeze({ html, script })
}
