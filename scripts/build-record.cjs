// Build the static Bench record from the offline exporter. Keep its public
// fixture, gate, scripted replies and renderer. Leave out both transports,
// the camera simulation and the automatic votes so only the visitor adds rows.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { buildDemo } = require('./export-demo.cjs');
const target = path.join(__dirname, '..', 'docs', 'record.html');

function part(text, start, stop) {
  const i = text.indexOf(start), j = text.indexOf(stop, i + start.length);
  if (i < 0 || j <= i || i !== text.lastIndexOf(start) || j !== text.lastIndexOf(stop)) {
    throw new Error('Review the updated demo template near ' + start);
  }
  return text.slice(i, j).trimEnd();
}

function assets() {
  const html = buildDemo().replace(/\r\n?/g, '\n');
  const opening = part(html, '<!doctype html>', '<title>');
  const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g), m => m[1]);
  if (!opening.includes('data-offline-replay') || !opening.includes("default-src 'none'") ||
      !opening.includes("form-action 'none'") || scripts.length !== 2) {
    throw new Error('Expected the protected two-script offline export');
  }
  const [simulator, renderer] = scripts;
  const logic = [
    part(simulator, '  const LOW =', '  const TICK_HZ'),
    part(simulator, '  const project = {', '  const sim = {'),
    part(simulator, '  function agentReply(', '  /* ------------------------------------------------------------- autopilot'),
    part(simulator, '  function enableExperiment()', '  function markPage()'),
    part(renderer, 'const el = (id)', 'function connect()'),
  ].join('\n');
  const scores = Array.from(html.matchAll(/data-score="(\d+)"[^>]*>\d+ · ([A-Za-z]+)<\/button>/g),
    ([,value,level]) => ({ value, level }));
  const request = logic.match(/const body = '([^'<>&]+)'/);
  if (!request || scores.map(row => row.value).join(',') !== '20,50,85' ||
      /<\/script|\b(?:fetch|WebSocket|XMLHttpRequest|EventSource|localStorage|sessionStorage)\b/.test(logic)) {
    throw new Error('Review the request, scores or offline boundary of this demo');
  }
  return { opening, logic, request: request[1], scores };
}

// Injected after the original functions. emit() and answerPayload() are the
// local write and read paths. A question never calls contribute().
function wirePage() {
  // A renamed download may be the only file in the visitor's folder.
  // Only deliberate navigation can open the website. The log stays local.
  if (location.protocol === 'file:' && !location.pathname.endsWith('/record.html')) {
    for (const link of document.querySelectorAll('a[href="./index.html"]')) {
      link.href = 'https://jim4226.github.io/bench-eeg-camera-workbench/';
    }
  }
  const sim = { lastTouched: 0 };
  const panel = el('demo-experiment');
  const button = el('ask-send');
  const prompt = el('ask-input');
  const result = el('demo-result');
  const initial = result.textContent;
  const color = { challenged: 'var(--orange)', proposed: 'var(--blue)', merged: 'var(--lime)' };
  const routes = ['challenged', 'proposed', 'merged'];
  const ranges = ['Below ' + LOW, LOW + ' to ' + (HIGH - 1), HIGH + ' or more'];
  routes.forEach((key, index) => {
    el(key).querySelector('small').textContent = ranges[index];
  });

  function displaySummary() {
    el('answer').textContent = answerPayload().text;
    el('answer').hidden = false;
  }

  function draw() {
    render(project);
    const latest = project.contributions[project.contributions.length - 1];
    el('reset-log').disabled = !latest;
    el('readout').textContent = latest ? latest.effort : '··';
    el('arc').setAttribute('stroke-dasharray', (latest ? latest.effort : 0) + ' 100');
    panel.style.setProperty('--signal', color[latest?.status] || 'var(--muted)');
    for (const key of routes) {
      el(key).classList.toggle('selected', latest?.status === key);
      el('wire-' + key).classList.toggle('selected', latest?.status === key);
    }
    if (!latest) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = 'No decisions yet. Choose 20, 50 or 85 to add the first request.';
      el('commits').replaceChildren(empty);
    }
    if (!el('answer').hidden) displaySummary();
  }

  function emit(message) {
    if (message.project === project) draw();
  }

  const choices = Array.from(panel.querySelectorAll('button[data-score]'));
  el('run-all').addEventListener('click', () => {
    const before = project.contributions.length;
    choices.forEach(choice => choice.click());
    const values = project.contributions.slice(before).map(c => c.effort + ' as ' + c.status);
    result.textContent = 'Logged ' + values.slice(0, -1).join(', ') + ' and ' + values.at(-1) + '.';
  });
  el('reset-log').addEventListener('click', () => {
    project.contributions.length = 0;
    restat();
    choices.forEach(choice => choice.setAttribute('aria-pressed', 'false'));
    result.textContent = initial;
    prompt.value = '';
    el('answer').hidden = true;
    el('answer').textContent = '';
    draw();
    choices[0].focus({ preventScroll: true });
  });
  button.addEventListener('click', displaySummary);
  prompt.addEventListener('keydown', event => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      button.click();
    }
  });
  enableExperiment();
  draw();
}

const css = `
:root {
  color-scheme:dark;
  --ink:#101817; --paper:#edf3ed; --lime:#d5ff4a; --muted:#acbfb6; --line:#354640;
  --orange:#ffae75; --blue:#9cd5ff; --mono:"SFMono-Regular",Consolas,"Liberation Mono",monospace;
  --signal:var(--muted);
}
*{box-sizing:border-box}
body{margin:0;background:var(--ink);color:var(--paper);font:16px/1.5 Arial,Helvetica,sans-serif}
[hidden]{display:none!important}
h1,h2,h3,p,figure,dl,dt,dd{margin:0}
main,header,footer{width:90%;max-width:1400px;margin-inline:auto}
button,textarea{font:inherit;color:inherit}
button{border:0;padding:0;background:none;cursor:pointer;touch-action:manipulation}
button:disabled{cursor:default;opacity:.55}
a{color:inherit;text-underline-offset:4px;text-decoration-thickness:1px;text-decoration-color:#7c9188}
a:focus-visible,button:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid var(--lime);outline-offset:4px}
a:hover,summary:hover,.minor:hover:enabled{color:var(--lime)}
svg{display:block}
.mono,.rail,.eyebrow,.screen-cap,.rs-cap,.tag,.commit-meta,.file-kind{font:600 12px/1.34 var(--mono);text-transform:uppercase;letter-spacing:.06em}
.rail,.rail a,.rail p,.eyebrow,.run,.actions,.screen-cap,.panel-footer,.project,.p-digit,.log-head,.file,.ver-top{display:flex;align-items:center}
.rail{justify-content:space-between;gap:12px;padding:13px 0;border-bottom:1px solid var(--line)}
.rail a{gap:11px;text-decoration:none;min-height:44px}
.rail svg,.lime,.eyebrow{color:var(--lime)}
.rail p{gap:15px}
.rail p b{color:#8b9f95}
.rail p span{color:var(--muted)}
.test{display:grid;grid-template-columns:minmax(0,.88fr) minmax(0,1.12fr);gap:clamp(26px,5.4vw,94px);align-items:center;padding:clamp(30px,4.3vw,72px) 0 clamp(28px,3.8vw,60px)}
.eyebrow,.screen-cap span,.log-head a{gap:10px}
.eyebrow::before,.screen-cap span::before,.panel-footer::before{content:"";width:8px;height:8px;background:currentColor;flex-shrink:0}
h1{font-size:clamp(52px,6.35vw,103px);letter-spacing:-.062em;margin:18px 0 20px -.045em;font-weight:700;line-height:1.01}
.prompt{font-size:clamp(19px,1.72vw,28px);font-weight:600;line-height:1.27;letter-spacing:-.032em;text-wrap:balance}
.copy{font-size:16px;color:var(--muted);line-height:1.56;max-width:48ch}
.test .copy{margin:11px 0 20px}
.scores{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.scores button{display:flex;flex-wrap:wrap;gap:4px 11px;justify-content:center;align-items:baseline;padding:17px 5px 14px;border:1px solid #789188;background:#1b2825;line-height:1.2}
.scores strong{font:600 clamp(24px,2.15vw,34px)/1 var(--mono);letter-spacing:-.055em}
.scores small{font-size:14px}
.scores button:hover{border-color:var(--lime);color:var(--lime)}
.scores button[aria-pressed=true]{background:var(--signal);border-color:var(--signal);color:var(--ink)}
.actions{margin-top:13px;gap:22px}
.run{background:var(--lime);color:var(--ink);justify-content:center;gap:16px;font-weight:700;line-height:1.25;min-height:48px;padding:11px 20px}
.run:hover{background:#e6ff90}
.minor{font-size:15px;min-height:46px;text-decoration:underline;text-underline-offset:4px}
.scope{font:13px/1.52 var(--mono);max-width:54ch;color:var(--muted);margin-top:17px}
.screen{position:relative;border:1px solid #425b50;background:#0b1211;min-width:0}
.screen::before,.screen::after{position:absolute;content:"";width:10px;height:10px;border:1.5px solid #9baa9e;pointer-events:none}
.screen::before{top:-1px;left:-1px;border-right:0;border-bottom:0}
.screen::after{right:-1px;bottom:-1px;border-left:0;border-top:0}
.screen-cap{justify-content:space-between;gap:12px;padding:18px 4.8%;color:var(--muted)}
.screen-cap span{display:flex;align-items:center;color:var(--paper)}
.screen-cap span::before{background:var(--lime)}
.diagram{position:relative;display:grid;grid-template-columns:37% 20% 43%;align-items:center;padding:3.7% 5% 5%;min-height:250px;background:radial-gradient(#475f542f .85px,transparent 1px) 0 0/13px 13px}
.dial{position:relative;display:grid;place-items:center}
.dial>*{grid-area:1 / 1}
.dial svg{width:100%;height:auto;overflow:visible}
#arc{stroke:var(--signal);transition:stroke-dasharray .42s ease-out}
.p-digit{flex-direction:column;text-align:center;gap:6px}
#readout{font:600 clamp(44px,5vw,86px)/.95 var(--mono);letter-spacing:-.08em;color:var(--signal);padding-right:.08em}
.p-digit small{color:var(--muted);font:12px var(--mono);letter-spacing:.07em;text-transform:uppercase}
.wires,.states{height:clamp(216px,18.5vw,300px)}
.wires{width:100%;overflow:visible;fill:none;stroke:#546c63;stroke-width:1.45}
.wires path{vector-effect:non-scaling-stroke}
.wires .selected{stroke:var(--signal);stroke-width:2.6;stroke-dasharray:100;animation:connect .42s ease-out}
@keyframes connect{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
.states{display:grid;grid-template-rows:repeat(3,1fr);align-items:center}
.route{position:relative;padding:10px 15px 10px 20px;background:#14201c;border:1px solid #42574d;display:grid;gap:4px;line-height:1.12;font-size:clamp(17px,1.5vw,23px);font-weight:650;letter-spacing:-.035em}
.route small{font:12px var(--mono);letter-spacing:.015em;color:var(--muted)}
.route::before{content:"";position:absolute;width:9px;height:9px;background:#70867b;top:calc(50% - 4.5px);left:-5px}
.route.selected{border-color:var(--signal);color:var(--signal);background:#192821}
.route.selected::before{background:var(--signal);box-shadow:0 0 15px var(--signal)}
.panel-footer{gap:13px;line-height:1.45;min-height:78px;padding:13px 4.8%;border-top:1px solid var(--line);background:#141e1b}
.panel-footer::before{color:var(--signal)}
.panel-footer a{padding:11px 0;margin-left:auto;white-space:nowrap;color:var(--lime);font-size:14px}
#decision-log{scroll-margin-top:24px}
.project{border-block:1px solid var(--line);justify-content:space-between;gap:26px;padding:25px 0}
h2{font-size:clamp(25px,2.35vw,38px);line-height:1.17;letter-spacing:-.05em}
#p-desc{font-size:15px;margin-top:6px;max-width:61ch;color:var(--muted)}
.stats{display:flex;flex-wrap:wrap;gap:15px 0}
.rs{display:grid;gap:4px;padding:0 clamp(15px,1.95vw,31px);border-left:1px solid var(--line)}
.rs:last-child{padding-right:0}
.rs-num{font:500 30px/1.14 var(--mono);letter-spacing:-.04em}
.rs-cap{font-size:11px;color:var(--muted)}
#s-challenged{color:var(--orange)}
.columns{display:grid;grid-template-columns:1.33fr 1fr;column-gap:6.5%;padding:44px 0 64px}
.columns>*,.ver-body,.commit-body{min-width:0;overflow-wrap:anywhere}
.log-head{justify-content:space-between;align-items:baseline;gap:12px}
.log-head .mono{font-size:11px;color:var(--muted)}
.empty{padding:28px 0;font-size:17px;color:var(--muted);max-width:42ch}
#commits{margin-top:23px;border-top:1px solid var(--line)}
.commit{display:grid;grid-template-columns:69px minmax(0,1fr);align-items:start;gap:19px;padding:23px 0;border-bottom:1px solid var(--line)}
.commit:first-child{animation:arrive .3s ease-out}
@keyframes arrive{from{opacity:.3;transform:translateY(-6px)}to{opacity:1;transform:none}}
.commit-effort{text-align:center;color:var(--blue)}
.ce-num{display:block;font:500 31px/1 var(--mono);letter-spacing:-.04em}
.ce-cap{display:block;font:11px/1.4 var(--mono);margin-top:7px;text-transform:uppercase}
.ce-focused,.tag.merged{color:var(--lime)}
.ce-diffuse,.tag.challenged{color:var(--orange)}
.tag.proposed{color:var(--blue)}
.commit-meta{display:flex;flex-wrap:wrap;align-items:center;gap:7px 12px;color:var(--muted);margin-bottom:8px;font-size:11px}
.tag{padding:3px 7px;border:1px solid;font-size:11px}
.commit-body p{font-size:17px;font-weight:600;letter-spacing:-.015em}
.commit-agent{font-size:15px;color:var(--muted);line-height:1.56;padding-top:7px;white-space:pre-wrap}
.read .copy{margin:11px 0 17px;font-size:15px}
textarea{width:100%;font:16px/1.45 Arial,Helvetica,sans-serif;display:block;resize:vertical;background:#17231f;border:1px solid #70887d;padding:13px;min-height:75px}
textarea::placeholder{color:#a8bbb1}
.ask-controls{margin-top:12px;display:flex;align-items:center;gap:12px;justify-content:space-between}
#ask-send{border:1px solid var(--lime);padding:11px 15px;min-height:46px;color:var(--lime);font-weight:600}
#ask-send:hover{color:var(--ink);background:var(--lime)}
.ask-controls small{color:var(--muted);font:12px var(--mono)}
#answer{white-space:pre-wrap;line-height:1.6;border-left:2px solid var(--lime);padding-left:17px;margin:21px 0 6px;font-size:15px}
details{border-top:1px solid var(--line);margin-top:28px}
details+details{margin-top:7px}
summary{cursor:pointer;font-weight:600;padding-block:14px;font-size:17px}
.ver,.file{padding:13px 0;font-size:15px;border-top:1px solid var(--line)}
.ver-top,.file{flex-wrap:wrap;justify-content:space-between;gap:10px}
.ver-name{font-weight:600}
.ver-meta,.file-kind,.attn-cap,.file-name{font:13px var(--mono)}
.ver-meta,.file-kind,.attn-cap{color:var(--muted)}
.ver-sum{margin:6px 0 8px}
.attn-bar,.ver-dot{display:none}
footer{border-top:1px solid var(--line);display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:16px;font-size:14px;color:var(--muted);padding:24px 0 45px}
@media(max-width:1120px){
  .test{gap:3.4vw}
  .route{padding-left:12px}
  .scores button{padding:11px 3px}
  .rs{padding-inline:13px}
  .scope{font-size:12px}
  .rs-cap{font-size:10px}
}
@media(max-width:880px){
  .test{grid-template-columns:1fr;gap:25px}
  h1{font-size:clamp(50px,10vw,81px);margin:16px 0}
  .prompt{font-size:24px}
  .test .copy,.scope{max-width:65ch}
  .scores button{padding-block:16px}
  .diagram{grid-template-columns:33% 23% 44%;min-height:0}
  #readout{font-size:clamp(35px,10vw,70px)}
  .route{font-size:19px;padding-left:17px}
  .project{display:block}
  .stats{margin-top:20px}
  .rs{flex:1}
  .rs:first-child{padding-left:0;border:0}
  .columns{grid-template-columns:100%;gap:36px;padding:32px 0 43px}
  .rail p span,.rail p b{display:none}
}
@media(max-width:540px){
  .rail{padding:6px 0;font-size:11px}
  .rail a,.rail p{gap:8px}
  .rail svg.mark{width:23px}
  .test{gap:17px;padding:25px 0}
  .prompt{font-size:20px}
  .scores{gap:7px}
  .scores button{flex-direction:column;min-height:62px;gap:4px;align-items:center;padding:8px 4px}
  .scores strong{font-size:24px}
  .scores small{font-size:13px}
  .actions{justify-content:space-between;gap:12px}
  .run{padding-inline:15px;font-size:15px;gap:12px}
  .scope{margin-top:13px}
  .screen-cap{padding:13px 14px;font-size:10px}
  .diagram{padding:3px 14px 13px;grid-template-columns:36% 16% 48%}
  .wires,.states{height:189px}
  .route{font-size:16px;padding:8px 4px 8px 12px;gap:3px}
  .route small{font-size:11px}
  .panel-footer{font-size:14px;min-height:86px;gap:10px}
  .panel-footer a{font-size:13px}
  .p-digit{gap:3px}
  .p-digit small{font-size:10px}
  .rs-num{font-size:26px}
  .rs-cap{font-size:10px;letter-spacing:0}
  .project{padding:20px 0}
  .commit{gap:12px;grid-template-columns:57px minmax(0,1fr)}
  .ce-cap{font-size:10px}
  .commit-agent{font-size:14px}
  .ask-controls small{display:none}
}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important}}
@media(forced-colors:active){.selected,.scores button[aria-pressed=true]{outline:2px solid Highlight}.wires path{stroke:CanvasText}.wires .selected{stroke:Highlight}}
`;

function buildRecord() {
  const { opening, logic, request, scores } = assets();
  const buttons = scores.map(({ value, level }) =>
    `<button type="button" data-score="${value}" aria-pressed="false"><strong>${value}</strong> <small>${level}</small></button>`
  ).join('\n        ');
  const ticks = Array.from({ length: 41 }, (_, i) => {
    const tilt = -125 + 6.25 * i;
    return `<path d="M100 10v${i % 4 ? 4 : 9}" transform="rotate(${tilt} 100 100)"/>`;
  }).join('');
  const body = wirePage.toString().replace(/\r\n?/g, '\n');
  const setup = body.slice(body.indexOf('{') + 1, body.lastIndexOf('}'));

  return `${opening}
<meta name="theme-color" content="#101817">
<meta name="description" content="Run a scripted Bench review. Send the same request at three scores and see what goes into the offline decision log.">
<title>Bench · Decision log</title>
<style>${css}</style>
</head>
<body>
<header class="rail">
  <a href="./index.html"><svg width="23" height="18" viewBox="0 0 23 18" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 9h19M10 1 2 9l8 8"/></svg> Back to Bench</a>
  <p><span>Design review</span><b aria-hidden="true">/</b> Bench
    <svg class="mark" viewBox="0 0 34 24" width="31" height="22" fill="currentColor" aria-hidden="true"><path d="M0 0h20v5H5v14h15v5H0zm9 9h20V0h5v24h-5V14H9z"/></svg>
  </p>
</header>
<main>
  <section class="test" id="demo-experiment" aria-labelledby="title">
    <div>
      <p class="eyebrow">Scripted demo · offline</p>
      <h1 id="title">Decision log<span class="lime">.</span></h1>
      <p class="prompt">“${request}”</p>
      <p class="copy" id="directions">Pick a score to send this request. Try a different score and watch where the same words end up.</p>
      <div class="scores" role="group" aria-label="Choose a simulated score" aria-describedby="directions">
        ${buttons}
      </div>
      <div class="actions">
        <button class="run" id="run-all" type="button">Run all three
          <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M0 9h20M13 2l7 7-7 7"/></svg>
        </button>
        <button class="minor" id="reset-log" type="button" disabled>Reset log</button>
      </div>
      <p class="scope">No live EEG, cameras or agents. The score routes a simulated request. No design files change.</p>
    </div>

    <figure class="screen" aria-label="Rule for routing a request">
      <div class="screen-cap"><span>Routing rule</span> Score / 100</div>
      <div class="diagram">
        <div class="dial">
          <svg viewBox="0 0 200 200" aria-hidden="true" fill="none">
            <circle cx="100" cy="100" r="98" stroke="#41544d" fill="#101917"/>
            <g stroke="#81998f" stroke-width="1.2">${ticks}</g>
            <path d="M37.745 143.594 A76 76 0 1 1 162.255 143.594" stroke="#30433b" stroke-width="5"/>
            <path id="arc" pathLength="100" stroke-dasharray="0 100" d="M37.745 143.594 A76 76 0 1 1 162.255 143.594" stroke-width="5"/>
            <path d="M89 174h22" stroke="#688477" stroke-width="2"/>
          </svg>
          <div class="p-digit"><b id="readout">··</b><small>Score</small></div>
        </div>
        <svg class="wires" viewBox="0 0 120 300" preserveAspectRatio="none" aria-hidden="true">
          <path id="wire-challenged" pathLength="100" d="M-2 150H20L74 50H120"/>
          <path id="wire-merged" pathLength="100" d="M-2 150H20L74 250H120"/>
          <path id="wire-proposed" pathLength="100" d="M-2 150H120"/>
        </svg>
        <div class="states">
          <div class="route" id="challenged">Challenged <small></small></div>
          <div class="route" id="proposed">Proposed <small></small></div>
          <div class="route" id="merged">Merged <small></small></div>
        </div>
      </div>
      <figcaption class="panel-footer">
        <span id="demo-result" role="status">Choose a score to see which rule applies.</span>
        <a href="#decision-log">View log ↓</a>
      </figcaption>
    </figure>
  </section>

  <section class="project" aria-labelledby="p-name">
    <div>
      <h2 id="p-name"></h2>
      <p id="p-desc"></p>
    </div>
    <dl class="stats">
      <div class="rs"><dt class="rs-cap">Decisions</dt><dd class="rs-num" id="s-decisions">0</dd></div>
      <div class="rs"><dt class="rs-cap">Avg score</dt><dd class="rs-num" id="s-effort">··</dd></div>
      <div class="rs"><dt class="rs-cap">Challenged</dt><dd class="rs-num" id="s-challenged">0</dd></div>
    </dl>
  </section>

  <div class="columns">
    <section aria-labelledby="log-title" id="decision-log" tabindex="-1">
      <div class="log-head"><h2 id="log-title">Decisions</h2><span class="mono">Newest first</span></div>
      <div id="commits"></div>
    </section>
    <section class="read" aria-labelledby="read-title">
      <h2 id="read-title"><label for="ask-input">Ask the record</label></h2>
      <p class="copy" id="read-note">Every question returns the same scripted summary of the current log. Questions stay in this tab and never add a decision.</p>
      <textarea id="ask-input" aria-describedby="read-note" rows="2" placeholder="How many requests were challenged?"></textarea>
      <div class="ask-controls">
        <button id="ask-send" type="button">Ask for summary</button>
        <small>Ctrl / ⌘ + Enter</small>
      </div>
      <div id="answer" role="status" hidden></div>
      <details>
        <summary>Compare shell designs</summary>
        <div id="versions"></div>
      </details>
      <details>
        <summary>View the file list</summary>
        <div id="files"></div>
      </details>
    </section>
  </div>
  <noscript>Turn on JavaScript locally to run the scripted review.</noscript>
</main>
<footer>
  <a href="./index.html">← Back to Bench</a>
  <p>Temporary log · Reload to start over</p>
</footer>
<script>
(() => {
  'use strict';
${logic}
${setup}
})();
</script>
</body>
</html>
`;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
    console.error('Usage: node scripts/build-record.cjs [--check]');
    process.exitCode = 2;
  } else {
    const html = buildRecord();
    if (args[0] === '--check') {
      if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8').replace(/\r\n?/g, '\n') !== html) {
        console.error('Run node scripts/build-record.cjs to refresh docs/record.html');
        process.exitCode = 1;
      } else {
        console.log('docs/record.html matches the offline export and record template.');
      }
    } else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, html, 'utf8');
      console.log('Built docs/record.html. Open it directly in a browser.');
    }
  }
}

module.exports = { buildRecord };
