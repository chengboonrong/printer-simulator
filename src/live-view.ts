// The paper passes in front of the rear cover and behind the cutter.
// Clip it at the roller so only the portion already fed is visible.
export const LIVE_VIEW_CSS = /* css */ `
  .viewer { display: flex; flex: 1; min-width: 0; min-height: 0; flex-direction: column; }
  .toolbar { display: flex; gap: 12px; align-items: center; padding: 12px 20px; min-height: 58px;
    background: #222428; border-bottom: 1px solid #141519; }
  .toolbar h2 { display: flex; align-items: center; flex: none; gap: 9px; margin: 0; color: #f3f4f5; font-size: 14px; }
  #signal { width: 8px; height: 8px; background: #f3b653; border-radius: 50%; }
  #signal.live { background: #8ee3bd; }
  #phase { font-size: 12px; line-height: 1.25; color: #bfc5cb; }
  #phase.busy { color: #a7e7ca; }
  .tools { margin-left: auto; display: flex; align-items: center; gap: 8px; }
  .tools button, .tools select { background: #303338; color: #e9ecee; border: 1px solid #484b51;
    font: 500 12px system-ui, sans-serif; height: 32px; border-radius: 6px; padding: 0 9px; cursor: pointer; }
  .tools select { color-scheme: dark; }
  .tools button { display: flex; align-items: center; justify-content: center; gap: 6px; min-width: 86px; }
  .tools button:disabled { cursor: default; opacity: .55; }
  #replay .skip, #replay.playing .restart { display: none; }
  #replay.playing .skip { display: block; }
  #main { flex: 1; display: flex; flex-direction: column; container-type: size;
    position: relative; overflow: auto; padding: 20px 26px 40px;
    background: radial-gradient(ellipse at 50% 40%, #3c3f45 0%, #2c2f34 60%, #25282c 100%); }
  #machine { position: relative; isolation: isolate; flex: none; width: min(100%, 704px);
    container-type: inline-size; margin: auto auto 0; padding-bottom: max(0px, 50cqh - min(240px, 42cqi + 17px));
    --lip: clamp(25px, 6.8cqi, 48px); }
  #outlet { position: relative; z-index: 1; overflow: clip; display: flex; align-items: center;
    flex-direction: column; justify-content: flex-end; min-height: min(50cqi, 370px); padding-top: 42px; }
  #outlet::after { content: ""; pointer-events: none; position: absolute; inset: auto 0 0; height: 10px;
    background: linear-gradient(transparent, #0005); clip-path: inset(0 6%); }
  .paper { position: relative; flex: none; box-shadow: 0 10px 24px #080b1060, 0 2px 5px #0004; }
  .paper.separated { transform: translateY(-16px); }
  .empty { margin: auto; padding: 12px 0 max(24px, calc(var(--lip) + 6px)); max-width: 345px; text-align: center; font-size: 14px;
    color: #c3c7ce; line-height: 1.55; }
  .empty strong { display: block; font-size: 21px; font-weight: 600; color: #f6f6f6; margin-bottom: 6px; }
  .stub { width: min(422px, 86%); aspect-ratio: 422 / 12; background: #fff;
    box-shadow: 0 -4px 20px #0b0c1026; }
  #machine[data-state="empty"] .stub { visibility: hidden; }

  /* Fixed printer housing. The bevels remain stationary while paper and rollers move. */
  .chassis { position: relative; margin-top: calc(-1 * var(--lip)); height: clamp(105px, 25cqi, 176px);
    border-radius: 5cqi 5cqi 4cqi 4cqi; color: #bec2c6;
    background: linear-gradient(90deg, #17191d, #282b2f 2%, #141619 6%, #16181b 94%, #26292d 98%, #15171a);
    box-shadow: 0 1px 1px #101215, 0 9px 13px -4px #090b0ece, 0 33px 46px -15px #0c0e13ad; }
  .chassis::before, .chassis::after { content: ""; position: absolute; inset: 0 0 18%;
    border-radius: 5cqi 5cqi 2.6cqi 2.6cqi;
    background: linear-gradient(90deg, #11151c66, #fff1 1.2%, transparent 3%, transparent 97%, #fff1 98.8%, #11151c80),
      linear-gradient(#61656a 0%, #4d5156 6%, #393d42 33%, #35383e 63%, #404349 85%, #35393e 95%, #212429);
    box-shadow: inset 0 1px 1px #ffffff50, inset 0 -1px 2px #0009, 0 2px 0 #0e0f11, 0 3px 1px #ffffff14; }
  .chassis::after { inset: auto 8% 6% auto; width: 10%; height: 6%; border-radius: 0; box-shadow: none;
    background: repeating-linear-gradient(90deg, #090a0b, #090a0b 2px, #303238 2px, #17191c 4px, #17191c 7px); }
  .slot { position: absolute; inset: calc(var(--lip) - 14px) 5% auto; height: 27px; overflow: hidden;
    border: 1px solid #121316; border-radius: 7px; background: #08090b;
    box-shadow: 0 -2px 1px #202328, 0 1px 1px #878a8d, 0 0 0 5px #1d2024, 0 1px 0 6px #686c71; }
  .roller { position: absolute; inset: 1px 1.5% auto; height: 36px; border-radius: 3px;
    background: repeating-linear-gradient(0deg, #17191c 0 2px, #2f3136 2px 3px, #222429 3px 6px); }
  .slot::after { content: ""; position: absolute; inset: 0;
    background: linear-gradient(#000c, transparent 32%, #0008 57%, #000 85%),
      linear-gradient(90deg, transparent 2%, #08090b 2% 2.6%, transparent 2.6% 97.4%, #08090b 97.4% 98%, transparent 98%); }
  .cutter { position: absolute; z-index: 2; left: 6%; right: 6%; top: calc(var(--lip) + 1px);
    height: 10px; border-radius: 1px 1px 4px 4px; background: linear-gradient(#8b9094, #373a3f 18%, #151619 62%, #08090a);
    box-shadow: 0 1px 2px #000a; }
  .face { position: absolute; left: 6%; right: 6%; top: 48%; bottom: 26%; display: flex; align-items: center;
    justify-content: space-between; font: 700 clamp(12px, 2.4cqi, 17px) system-ui, sans-serif;
    text-shadow: 0 1px 1px #111; letter-spacing: .03em; }
  .indicators { display: flex; gap: 2.4cqi; font-size: clamp(8px, 1.4cqi, 10px); font-weight: 600;
    letter-spacing: .06em; color: #cacdd0; }
  .indicators span { display: flex; align-items: center; gap: .85cqi; }
  .indicators span::before { content: ""; display: block; width: clamp(5px, 1cqi, 7px); aspect-ratio: 1;
    background: #1b1c1e; border-radius: 50%; box-shadow: inset 0 1px 2px #07080a, 0 1px 1px #727578; }
  .device:not([data-state="disconnected"]) .power::before,
  .device[data-phase="feed"] .activity::before, .device[data-phase="cut"] .activity::before {
    background: #9dfacd; box-shadow: 0 0 4px #73f7b880, 0 0 9px #6affb24a, inset 0 1px 1px #d5fae3; }
  .device:is([data-state="empty"],[data-state="fault"]) .error::before {
    background: #ff7d65; box-shadow: 0 0 6px #fa78528c; }
  .device[data-state="low"] .error::before { background: #ffd680; box-shadow: 0 0 6px #ffb95173; }
  .device[data-phase="feed"] .roller { animation: roll .08s linear infinite; }
  @keyframes roll { to { transform: translateY(-6px); } }

  @media (max-width: 760px), (max-height: 550px) {
    .toolbar { padding: 8px 12px; gap: 8px; min-height: 50px; display: grid; grid-template-columns: 1fr auto; }
    .toolbar h2, #phase { grid-area: 1 / 1; font-size: 13px; min-width: 0; }
    .toolbar:has(#phase:not(:empty)) h2 { visibility: hidden; }
    .tools { gap: 6px; grid-area: 1 / 2; }
    .tools button, .tools select { height: 34px; padding: 0 7px; }
    .tools button { min-width: 80px; }
    #main { padding: 8px 14px 26px; }
    #outlet { padding-top: 32px; }
    .empty { font-size: 13px; }
    .empty strong { font-size: 18px; }
  }
  @media (max-height: 550px), (max-height: 655px) and (orientation: portrait) {
    #main { padding: 4px 12px 12px; }
    #machine { width: min(100%, max(245px, 110cqh)); }
    #outlet { padding-top: 22px; }
    .empty { padding: 0 0 calc(var(--lip) + 4px); }
  }
  @media (max-height: 655px) and (orientation: portrait) {
    .chassis { height: 86px; }
    #machine { width: min(100%, max(232px, 105cqh)); }
    #main { padding-block: 2px 8px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .device[data-phase="feed"] .roller { animation: none; }
  }
`;

export const LIVE_VIEW_HTML = /* html */ `
<section class="viewer" aria-label="Live viewer">
  <div class="toolbar">
    <h2><span id="signal" aria-hidden="true"></span>Live viewer</h2>
    <span id="phase" role="status"></span>
    <div class="tools">
      <button id="manage-printers" aria-label="Manage printers" title="Manage printers" aria-haspopup="dialog" hidden>
        <svg aria-hidden="true" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
          <path d="M5 7V2h10v5M5 15H2V7h16v8h-3M5 12h10v6H5zM14 9.5h1.5"/>
        </svg><span>Printers</span>
      </button>
      <select id="speed" aria-label="Animation speed">
        <option value="0.5">0.5× speed</option>
        <option value="1" selected>1× speed</option>
        <option value="2">2× speed</option>
        <option value="0">Instant</option>
      </select>
      <button id="replay" disabled>
        <svg aria-hidden="true" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
          <path class="restart" d="M3 3v5h5M3 8a7.3 7.3 0 1 1 1 6"/>
          <path class="skip" d="M4 4v12l9-6zM16 4v12"/>
        </svg>
        <span>Replay</span>
      </button>
    </div>
  </div>
  <nav id="printer-tabs" aria-label="Select printer" hidden>
    <button class="printer-tab" id="all-printers" aria-pressed="false">All printers</button>
  </nav>
  <main id="main" aria-label="Printer output" tabindex="0">
    <div id="overview" hidden></div>
    <div class="device" id="machine" data-phase="idle" data-state="disconnected">
      <div id="outlet"></div>
      <div class="chassis" aria-hidden="true">
        <div class="slot"><div class="roller"></div></div>
        <div class="cutter" id="blade"></div>
        <div class="face">
          <span>TM-L100</span>
          <div class="indicators"><span class="power">POWER</span><span class="activity">PRINT</span><span class="error">ERROR</span></div>
        </div>
      </div>
    </div>
  </main>
  <div id="logs"></div>
</section>`;
