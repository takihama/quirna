// Dirección 02 "la pausa". 2A y 2C comparten TODO menos la tipografía display,
// para aislar esa variable. 2B (Pulse.dc.html) se escribe aparte: cambia la
// cantidad de telemetría, no la tipografía.
import { writeFileSync } from "node:fs";

const G = "#0A0A0B", INK = "#F5F3EE", AMBER = "#E0A33E";
const dim = (a) => `rgba(245,243,238,${a})`;
const rule = dim(0.14);

const VARIANTS = [
  {
    file: "Main.dc.html",
    tag: "2A",
    name: "La pausa",
    axis: "serif · telemetría al mínimo",
    fonts: "family=Instrument+Serif:ital@0;1&family=JetBrains+Mono:wght@400;500",
    display: '"Instrument Serif",Georgia,serif',
    displayCss: "font-size:62px;line-height:1.04;letter-spacing:-.02em;font-weight:400",
    headSize: "font-size:40px;line-height:1.06;letter-spacing:-.02em;font-weight:400",
    note: "El boceto que elegiste, afinado: más aire, jerarquía más clara, el contador como protagonista. La telemetría queda reducida a una sola línea al pie — apenas un susurro de 03.",
  },
  {
    file: "Weight.dc.html",
    tag: "2C",
    name: "La pausa, sin serif",
    axis: "grotesca · telemetría al mínimo",
    fonts: "family=Archivo:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500",
    display: '"Archivo",system-ui,sans-serif',
    displayCss: "font-size:56px;line-height:1.02;letter-spacing:-.042em;font-weight:600",
    headSize: "font-size:36px;line-height:1.04;letter-spacing:-.04em;font-weight:600",
    note: "Idéntica a 2A en composición, color y espaciado. Lo único que cambia es la display: grotesca apretada en vez de serif. Sirve para saber si el serif estaba aportando o si el trabajo lo hacía el vacío.",
  },
];

const page = (v) => `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?${v.fonts}&display=swap" rel="stylesheet">
  <style>
    body { margin:0; background:${G}; font-family:${v.display}; -webkit-font-smoothing:antialiased; }
    a { color:${AMBER}; text-decoration:none; } a:hover { color:${INK}; }
    .m { font-family:"JetBrains Mono",ui-monospace,Menlo,monospace; }
    .lbl { font-family:"JetBrains Mono",ui-monospace,Menlo,monospace; font-size:10px; letter-spacing:.2em; text-transform:uppercase; }
  </style>
</helmet>
<div style="width:860px;background:${G};color:${INK};position:relative;display:flex;flex-direction:column;min-height:1400px">

  <div style="position:absolute;left:324px;top:0;bottom:0;width:1px;background:${rule}"></div>

  <div style="display:flex;align-items:center;gap:14px;padding:26px 44px">
    <div class="lbl" style="color:${INK}">Quirna</div>
    <div style="flex:1"></div>
    <div class="lbl" style="color:${dim(0.36)}">${v.tag} · ${v.axis}</div>
  </div>

  <div style="padding:92px 44px 0;display:flex">
    <div style="width:280px;flex:none;display:flex;flex-direction:column;gap:32px">
      <div style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;align-items:center;gap:9px">
          <div style="width:7px;height:7px;border-radius:50%;background:${AMBER};box-shadow:0 0 14px rgba(224,163,62,.9)"></div>
          <div class="lbl" style="color:${AMBER}">Pending</div>
        </div>
        <div class="m" style="font-size:52px;line-height:1;font-weight:400;letter-spacing:-.035em">04:12</div>
        <div class="lbl" style="color:${dim(0.34)}">remaining</div>
      </div>
      <div style="height:1px;width:64px;background:${rule}"></div>
      <div class="m" style="font-size:11px;line-height:2.1;color:${dim(0.42)}">
        treasury.withdraw<br>2,500.00 USD<br>2 signatures required<br>1 collected
      </div>
    </div>

    <div style="flex:1;padding-left:56px;display:flex;flex-direction:column">
      <div style="${v.displayCss};text-wrap:balance;max-width:430px">Nothing moves until someone says yes.</div>
      <div class="m" style="margin-top:36px;max-width:340px;font-size:12px;line-height:1.95;color:${dim(0.48)};text-wrap:pretty">El producto no es la aprobación. Es el momento antes — el sistema detenido, esperando a una persona.</div>
      <div class="lbl" style="margin-top:44px;color:${dim(0.34)}">Solicitar acceso ↓</div>
    </div>
  </div>

  <div style="margin-top:92px;padding:0 44px 0 380px">
    <div style="position:relative;height:58px;border:1px solid ${dim(0.26)};overflow:hidden">
      <div style="position:absolute;left:0;top:0;bottom:0;width:41%;background:rgba(224,163,62,.18);border-right:1px solid ${AMBER}"></div>
      <div class="lbl" style="position:relative;height:100%;display:flex;align-items:center;justify-content:center;color:${INK}">Hold to approve</div>
    </div>
    <div class="lbl" style="margin-top:14px;color:${dim(0.32)}">Face ID required · release cancels</div>
  </div>

  <div style="margin-top:84px;padding:0 44px 0 380px">
    <div class="lbl" style="color:${dim(0.3)}">En el teléfono</div>
    <div style="margin-top:20px;width:330px;border:1px solid ${dim(0.2)};border-radius:30px;padding:11px;background:${G}">
      <div style="border:1px solid ${rule};border-radius:21px;background:${G};padding:26px 22px 22px">
        <div style="display:flex;align-items:center;gap:9px">
          <div style="width:6px;height:6px;border-radius:50%;background:${AMBER};box-shadow:0 0 10px rgba(224,163,62,.8)"></div>
          <div class="lbl" style="color:${AMBER}">Elevated</div>
          <div style="flex:1"></div>
          <div class="m" style="font-size:11px;color:${dim(0.4)}">04:12</div>
        </div>
        <div style="margin-top:24px;${v.headSize}">Refund 2,500.00 USD</div>
        <div class="m" style="margin-top:12px;font-size:11px;letter-spacing:.04em;color:${dim(0.42)}">Ledger · order #124</div>
        <div style="margin-top:26px;height:1px;background:${rule}"></div>
        <div style="margin-top:20px;display:flex;flex-direction:column;gap:13px">
          <div style="display:flex;align-items:baseline;gap:10px"><span class="m" style="font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:${dim(0.38)}">requester</span><span style="flex:1"></span><span class="m" style="font-size:12px;color:${INK}">Treasury Agent</span></div>
          <div style="display:flex;align-items:baseline;gap:10px"><span class="m" style="font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:${dim(0.38)}">requires</span><span style="flex:1"></span><span class="m" style="font-size:12px;color:${INK}">2 signatures</span></div>
          <div style="display:flex;align-items:baseline;gap:10px"><span class="m" style="font-size:10.5px;letter-spacing:.1em;text-transform:uppercase;color:${dim(0.38)}">collected</span><span style="flex:1"></span><span class="m" style="font-size:12px;color:${AMBER}">1 of 2</span></div>
        </div>
        <div style="margin-top:30px;position:relative;height:52px;border:1px solid ${dim(0.26)};overflow:hidden">
          <div style="position:absolute;left:0;top:0;bottom:0;width:0%;background:rgba(224,163,62,.18)"></div>
          <div class="lbl" style="position:relative;height:100%;display:flex;align-items:center;justify-content:center;color:${INK}">Hold to approve</div>
        </div>
        <div class="lbl" style="margin-top:14px;text-align:center;color:${dim(0.3)}">Face ID</div>
      </div>
    </div>
  </div>

  <div style="margin-top:auto;padding:52px 44px 40px 380px;display:flex;flex-direction:column;gap:12px">
    <div style="height:1px;background:${rule}"></div>
    <div class="m" style="padding-top:14px;font-size:10.5px;letter-spacing:.13em;text-transform:uppercase;color:${dim(0.3)}">1,284 decisiones este mes · p50 42s · 0 sin responder</div>
  </div>

</div>
</x-dc>
</body>
</html>
`;

for (const v of VARIANTS) {
  writeFileSync(new URL(v.file, import.meta.url), page(v));
  console.log("wrote", v.file, "—", v.note);
}
