// Genera los artboards de dirección de paleta.
// Estructura idéntica en los cuatro para que la comparación sea honesta:
// sólo cambian los tokens. Valores de tipografía, radios y espaciado
// levantados de apps/site/public/styles.css y apps/dashboard/public/styles.css.
import { writeFileSync } from "node:fs";

const DIRS = [
  {
    file: "Baseline.dc.html",
    tag: "hoy",
    name: "Lo que hay ahora",
    axis: "papel cálido · tinta cálida",
    thesis:
      "La paleta actual, tal cual está en el código. Va acá para que las otras tres se comparen contra algo real y no contra el recuerdo.",
    trade:
      "Bien ejecutada y coherente — el problema no es la ejecución sino la connotación: beige y negro cálido es el vocabulario de Bear, Craft, Readwise. Lee producto personal con buen gusto.",
    accentChip: "#16130F",
    accentChipInk: "#F6F4F0",
    heroBg: null,
    heroBtnBg: null,
    l: { paper:"#F6F4F0", card:"#FFFFFF", solid:"#16130F", onSolid:"#F6F4F0", ink:"22,19,15", ok:"#1F5C46", warn:"#9A6816", crit:"#B4331F" },
    d: { paper:"#141312", card:"#1D1B19", solid:"#F2EFEA", onSolid:"#141312", ink:"242,239,234", ok:"#7FBF9E", warn:"#D9AC63", crit:"#E88F7B" },
  },
  {
    file: "Vault.dc.html",
    tag: "A",
    name: "Vault",
    axis: "oscuro de marca · un solo degradado",
    thesis:
      "El oscuro es la superficie de marca: site, login y recibo. La consola sigue clara para el trabajo diario. El degradado existe, pero vive sólo en el fondo del hero — nunca en botones ni en cards.",
    trade:
      "Es la lectura más memorable y la que más rápido dice «infraestructura». El riesgo es genérico: todo SaaS oscuro se parece, así que depende de que la ejecución del hero aguante.",
    accentChip: "#5CC49A",
    accentChipInk: "#06120D",
    heroBg:
      "radial-gradient(120% 75% at 12% 0%, rgba(92,196,154,.14) 0%, rgba(11,14,20,0) 58%), radial-gradient(100% 62% at 96% 6%, rgba(70,106,186,.18) 0%, rgba(11,14,20,0) 62%)",
    heroBtnBg: null,
    l: { paper:"#EEF1F5", card:"#FFFFFF", solid:"#0D1117", onSolid:"#EEF1F5", ink:"13,17,23", ok:"#15654A", warn:"#8A5D12", crit:"#A02E1B" },
    d: { paper:"#0B0E14", card:"#141922", solid:"#E6EBF2", onSolid:"#0B0E14", ink:"230,235,242", ok:"#5CC49A", warn:"#DDAC63", crit:"#EE8B74" },
    heroScheme: "d",
  },
  {
    file: "Ledger.dc.html",
    tag: "B",
    name: "Ledger",
    axis: "claro frío · sin degradado",
    thesis:
      "Cambia una sola cosa: la temperatura. Papel hueso frío en vez de beige, navy profundo en vez de negro cálido, verde sólo semántico. Todo lo demás del sistema queda intacto.",
    trade:
      "El menos arriesgado y el más barato — son seis tokens y lo ves mañana en las tres superficies. A cambio es el menos memorable: gana credibilidad, no personalidad.",
    accentChip: "#0F172A",
    accentChipInk: "#F4F6F8",
    heroBg: null,
    heroBtnBg: null,
    l: { paper:"#F4F6F8", card:"#FFFFFF", solid:"#0F172A", onSolid:"#F4F6F8", ink:"15,23,42", ok:"#1B5E45", warn:"#8A6114", crit:"#A32D1C" },
    d: { paper:"#0F131A", card:"#181D27", solid:"#E8EDF4", onSolid:"#0F131A", ink:"232,237,244", ok:"#6FBF9B", warn:"#D7A85F", crit:"#E58C76" },
  },
  {
    file: "Aurora.dc.html",
    tag: "C",
    name: "Aurora",
    axis: "color e identidad · degradado al frente",
    thesis:
      "El brief del diseñador tomado al pie de la letra: degradado índigo a teal como identidad, en el hero y también en la acción principal. Es la dirección con más color de las cuatro.",
    trade:
      "Es de lejos la más diferenciada y la que más se recuerda después de una conferencia. El costo: el degradado saturado en controles es exactamente lo que hace desconfiar a un comprador enterprise — lee cripto o consumer fintech, no custodia.",
    accentChip: "#2A1E68",
    accentChipInk: "#EDEBFA",
    heroBg:
      "linear-gradient(135deg, #2A1E68 0%, #1E4FA3 52%, #178A87 100%)",
    heroBtnBg: "linear-gradient(120deg, #2A1E68 0%, #1E4FA3 60%, #178A87 100%)",
    l: { paper:"#F7F6FB", card:"#FFFFFF", solid:"#2A1E68", onSolid:"#F7F6FB", ink:"23,20,48", ok:"#1C6A4E", warn:"#8B5E0F", crit:"#A32C22" },
    d: { paper:"#100C24", card:"#1A1440", solid:"#EDEBFA", onSolid:"#100C24", ink:"237,235,250", ok:"#5FD3A4", warn:"#E4B269", crit:"#F08C78" },
    heroScheme: "d",
  },
];

const ink = (t, a) => `rgba(${t.ink}, ${a})`;

// --- marca: .mark 26x26 r8 + i 9x9 r3 border 1.8px (site/styles.css) -------
const mark = (t, size = 26) => {
  const i = Math.round((9 / 26) * size * 10) / 10;
  return `<div style="width:${size}px;height:${size}px;flex:none;border-radius:${Math.round((8/26)*size)}px;background:${t.solid};display:flex;align-items:center;justify-content:center"><div style="width:${i}px;height:${i}px;border-radius:3px;border:1.8px solid ${t.onSolid}"></div></div>`;
};

// --- hero del site --------------------------------------------------------
const hero = (d) => {
  const t = d.heroScheme === "d" ? d.d : d.l;
  const bg = d.heroBg ? `background:${t.paper};background-image:${d.heroBg}` : `background:${t.paper}`;
  const btn = d.heroBtnBg
    ? `background-image:${d.heroBtnBg};color:#FFFFFF`
    : `background:${t.solid};color:${t.onSolid}`;
  return `
      <div style="border-radius:16px;border:1px solid ${ink(t,0.1)};overflow:hidden;${bg}">
        <div style="display:flex;align-items:center;gap:18px;padding:14px 22px;border-bottom:1px solid ${ink(t,0.08)}">
          <div style="display:flex;align-items:center;gap:9px">
            ${mark(t)}
            <div style="font:600 15px/1 var(--sans);letter-spacing:-.015em;color:rgb(${t.ink})">Quirna</div>
          </div>
          <div style="flex:1"></div>
          <div style="padding:11px 16px;border-radius:12px;font:600 12.5px/1 var(--sans);${btn}">Join waitlist</div>
        </div>
        <div style="padding:44px 30px 40px;display:flex;flex-direction:column;gap:0">
          <div style="max-width:640px;font:600 40px/1.03 var(--sans);letter-spacing:-.04em;color:rgb(${t.ink});text-wrap:balance">Put a person in front of anything that matters.</div>
          <div style="margin-top:20px;max-width:520px;font:400 16px/1.55 var(--sans);color:${ink(t,0.62)};text-wrap:pretty">Your system asks before it acts. Quirna reaches the right people on their own devices, captures the decision, and hands back a record you can prove.</div>
          <div style="margin-top:28px;padding:16px 18px;border-radius:14px;background:${t.card};border:1px solid ${ink(t,0.1)};max-width:420px;display:flex;flex-direction:column;gap:0">
            <div style="display:flex;align-items:center;gap:8px">
              <div style="width:7px;height:7px;border-radius:50%;background:${t.ok}"></div>
              <div style="font:600 10px/1 var(--mono);letter-spacing:.11em;text-transform:uppercase;color:${t.ok}">approved</div>
              <div style="flex:1"></div>
              <div style="font:500 11px/1 var(--mono);color:${ink(t,0.5)}">09:41:58 UTC</div>
            </div>
            <div style="margin-top:14px;font:600 18px/1.2 var(--sans);letter-spacing:-.025em;color:rgb(${t.ink})">Refund 2,500.00 USD</div>
            <div style="margin-top:6px;font:400 13px/1.4 var(--sans);color:${ink(t,0.5)}">2 of 2 signatures · Treasury Admins</div>
            <div style="margin-top:14px;height:1px;background:${ink(t,0.1)}"></div>
            <div style="margin-top:12px;display:flex;flex-direction:column;gap:6px">
              <div style="font:400 11px/1.3 var(--mono);color:${ink(t,0.5)}">req_8f2a91c4</div>
              <div style="font:400 11px/1.3 var(--mono);color:${ink(t,0.5)}">sha256 9c1f4b02…b307</div>
            </div>
          </div>
          <div style="margin-top:34px;font:500 12px/1 var(--mono);letter-spacing:.1em;text-transform:uppercase;color:${ink(t,0.5)}">See it end to end ↓</div>
        </div>
      </div>`;
};

// --- tabla de la consola (dashboard/styles.css) ---------------------------
const ROWS = [
  ["TW", "treasury.withdraw", "quirna:ledger", "2 of 3", "Production", "critical"],
  ["RF", "refund", "quirna:billing", "1 of 2", "Production", "elevated"],
  ["AG", "access.grant", "quirna:identity", "1 of 1", "Staging", "routine"],
];

const table = (d) => {
  const t = d.l;
  const tierInk = { critical: t.crit, elevated: t.warn, routine: t.ok };
  const rows = ROWS.map(([tag, name, sub, quorum, env, tier], n) => `
          <div style="display:flex;align-items:center;gap:18px;padding:15px 18px;${n < ROWS.length - 1 ? `border-bottom:1px solid ${ink(t,0.06)}` : ""}">
            <div style="flex:1.6;min-width:0;display:flex;align-items:center;gap:11px">
              <div style="width:28px;height:28px;flex:none;border-radius:9px;background:${ink(t,0.06)};display:flex;align-items:center;justify-content:center;font:600 10px/1 var(--mono);color:${ink(t,0.6)}">${tag}</div>
              <div style="min-width:0">
                <div style="font:600 13px/1.25 var(--sans);color:rgb(${t.ink})">${name}</div>
                <div style="margin-top:3px;font:400 11px/1.2 var(--mono);color:${ink(t,0.42)}">${sub}</div>
              </div>
            </div>
            <div style="flex:.9;min-width:0;font:500 12.5px/1 var(--mono);color:${ink(t,0.72)}">${quorum}</div>
            <div style="flex:.9;min-width:0"><span style="padding:4px 8px;border-radius:7px;background:${ink(t,0.05)};font:500 11px/1 var(--sans);color:${ink(t,0.6)}">${env}</span></div>
            <div style="flex:.7;min-width:0;display:flex;align-items:center;gap:8px">
              <div style="width:7px;height:7px;border-radius:50%;background:${tierInk[tier]}"></div>
              <div style="font:600 10px/1 var(--mono);letter-spacing:.11em;text-transform:uppercase;color:${tierInk[tier]}">${tier}</div>
            </div>
          </div>`).join("");
  return `
      <div style="border-radius:16px;background:${t.card};border:1px solid ${ink(t,0.09)}">
        <div style="display:flex;align-items:center;gap:18px;padding:12px 18px;border-bottom:1px solid ${ink(t,0.08)};border-radius:15px 15px 0 0;background:${ink(t,0.02)}">
          <div style="flex:1.6;font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.38)}">kind</div>
          <div style="flex:.9;font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.38)}">quorum</div>
          <div style="flex:.9;font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.38)}">environment</div>
          <div style="flex:.7;font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.38)}">tier</div>
        </div>${rows}
      </div>`;
};

// --- tarjeta del teléfono (site/styles.css .phone) ------------------------
const phone = (d, scheme) => {
  const t = d[scheme];
  return `
        <div style="width:340px;flex:none;border-radius:34px;background:${t.solid};padding:13px;box-shadow:0 40px 70px -30px ${ink(t,0.5)}">
          <div style="border-radius:25px;background:${t.paper};padding:22px 20px 20px">
            <div style="display:flex;align-items:center;gap:8px">
              <div style="width:7px;height:7px;border-radius:50%;background:${t.warn}"></div>
              <div style="font:600 10px/1 var(--mono);letter-spacing:.11em;text-transform:uppercase;color:${t.warn}">elevated</div>
              <div style="flex:1"></div>
              <div style="font:500 11px/1 var(--mono);color:${ink(t,0.5)}">expires 10:24</div>
            </div>
            <div style="margin-top:16px;font:600 22px/1.2 var(--sans);letter-spacing:-.025em;color:rgb(${t.ink})">Refund 2,500.00 USD</div>
            <div style="margin-top:6px;font:400 13px/1.4 var(--sans);color:${ink(t,0.5)}">Ledger · order #124</div>
            <div style="margin-top:18px;height:1px;background:${ink(t,0.1)}"></div>
            <div style="margin-top:16px;display:flex;flex-direction:column;gap:10px">
              <div style="display:flex;align-items:baseline;gap:10px"><span style="font:400 11px/1.3 var(--mono);color:${ink(t,0.5)}">order</span><span style="flex:1;text-align:right;font:500 13px/1.3 var(--mono);color:rgb(${t.ink})">#124</span></div>
              <div style="display:flex;align-items:baseline;gap:10px"><span style="font:400 11px/1.3 var(--mono);color:${ink(t,0.5)}">requester</span><span style="flex:1;text-align:right;font:500 13px/1.3 var(--mono);color:rgb(${t.ink})">Treasury Agent</span></div>
              <div style="display:flex;align-items:baseline;gap:10px"><span style="font:400 11px/1.3 var(--mono);color:${ink(t,0.5)}">requires</span><span style="flex:1;text-align:right;font:500 13px/1.3 var(--mono);color:rgb(${t.ink})">2 signatures</span></div>
            </div>
            <div style="margin-top:22px;padding:17px 0;border-radius:15px;background:${t.solid};text-align:center;font:600 14px/1 var(--sans);color:${t.onSolid}">Hold to approve</div>
            <div style="margin-top:11px;text-align:center;font:400 11.5px/1.4 var(--sans);color:${ink(t,0.52)}">Face ID required</div>
          </div>
        </div>`;
};

const swatches = (d) => {
  const cell = (hex, label, t) => `
          <div style="display:flex;flex-direction:column;gap:7px">
            <div style="width:56px;height:44px;border-radius:10px;background:${hex};border:1px solid ${ink(t,0.14)}"></div>
            <div style="font:500 9px/1.3 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:${ink(t,0.42)}">${label}<br>${hex}</div>
          </div>`;
  const rowOf = (t, title) => `
        <div style="display:flex;flex-direction:column;gap:10px">
          <div style="font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(d.l,0.38)}">${title}</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">${cell(t.paper,"paper",d.l)}${cell(t.card,"card",d.l)}${cell(t.solid,"solid",d.l)}${cell(t.ok,"ok",d.l)}${cell(t.warn,"warn",d.l)}${cell(t.crit,"crit",d.l)}</div>
        </div>`;
  return `
      <div style="display:flex;gap:34px;flex-wrap:wrap">${rowOf(d.l,"light")}${rowOf(d.d,"dark")}</div>`;
};

const page = (d) => {
  const t = d.l;
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Instrument+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --sans: "Instrument Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
      --mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    body { margin: 0; background: ${t.paper}; font-family: var(--sans); -webkit-font-smoothing: antialiased; }
    a { color: ${t.ok}; text-decoration: none; }
    a:hover { color: rgb(${t.ink}); }
  </style>
</helmet>
<div style="width:880px;background:${t.paper};padding:36px;display:flex;flex-direction:column;gap:30px">

  <div style="display:flex;flex-direction:column;gap:12px">
    <div style="display:flex;align-items:center;gap:11px">
      <div style="padding:5px 9px;border-radius:7px;background:${d.accentChip};color:${d.accentChipInk};font:600 11px/1 var(--mono)">${d.tag}</div>
      <div style="font:600 20px/1 var(--sans);letter-spacing:-.025em;color:rgb(${t.ink})">${d.name}</div>
      <div style="flex:1"></div>
      <div style="font:400 11px/1 var(--mono);color:${ink(t,0.45)}">${d.axis}</div>
    </div>
    <div style="max-width:700px;font:400 13.5px/1.65 var(--sans);color:${ink(t,0.66)};text-wrap:pretty">${d.thesis}</div>
  </div>

${swatches(d)}

  <div style="display:flex;flex-direction:column;gap:12px">
    <div style="font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.38)}">site · hero</div>
${hero(d)}
  </div>

  <div style="display:flex;flex-direction:column;gap:12px">
    <div style="font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.38)}">console · policies</div>
${table(d)}
  </div>

  <div style="display:flex;flex-direction:column;gap:12px">
    <div style="font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.38)}">phone · pending · light y dark</div>
    <div style="display:flex;gap:28px;flex-wrap:wrap">
${phone(d, "l")}
${phone(d, "d")}
    </div>
  </div>

  <div style="padding:20px 22px;border-radius:14px;background:${ink(t,0.04)};border:1px solid ${ink(t,0.08)};display:flex;flex-direction:column;gap:8px">
    <div style="font:600 10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:${ink(t,0.42)}">el trade-off</div>
    <div style="font:400 13.5px/1.65 var(--sans);color:${ink(t,0.66)};text-wrap:pretty">${d.trade}</div>
  </div>

</div>
</x-dc>
</body>
</html>
`;
};

for (const d of DIRS) {
  writeFileSync(new URL(d.file, import.meta.url), page(d));
  console.log("wrote", d.file);
}
