// This pure renderer is shared with the private, offline draft editor.
const colors = [["#332b4a","#dccdff"],["#36302d","#f3d4aa"],["#243a3a","#b1e9e1"]];
const escape = value => value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");

function split(text) {
  const lines = [];
  const chars = Array.from(text);
  while (chars.length > 35) {
    const end = chars.lastIndexOf(" ",35);
    lines.push(chars.splice(0,end > 12 ? end : 35).join(""));
    if (chars[0] === " ") chars.shift();
  }
  return [...lines,chars.join("")];
}

export function tagLayout(labels, signoff, start, mobile=false) {
  const values = signoff ? [...labels, "rtc"] : labels;
  const extra = labels.length === 3 ? Math.max(0,labels.join("").length-60) : 0;
  const padding = 27 - Math.min(4,extra)*7.1/3;
  const widths = values.map(label => padding + label.length*7.1);
  const scale = Math.min(1,(836-start-Math.max(0,values.length-1)*10)/(widths.reduce((a,b)=>a+b,0)||1));
  let x = mobile ? 16 : start, y = mobile ? start : 183, row = 0;
  const svg = values.map((label,i) => {
    const [bg,fg] = colors[i] || colors[0];
    const text = label.replace(/\s*,\s*/g," , ");
    const lines = mobile ? split(text) : [text];
    const w = mobile ? Math.min(312,26+Math.max(...lines.map(line=>Array.from(line).length))*7.9) : widths[i]*scale;
    const h = mobile ? 30+(lines.length-1)*17 : 34;
    if (mobile && x+w>328) { x=16; y+=row+6; row=0; }
    row = Math.max(row,h);
    const body=lines.map((line,j) => {
      const fit = /[A-ZMW]/.test(line) && line.length*9.6>w-14 ? ` textLength="${w-16}" lengthAdjust="spacingAndGlyphs"` : "";
      return `<text x="${x+w/2}" y="${y+(mobile?20:22)+j*17}" fill="${fg}" font-size="${mobile?13.5:12*scale}" font-weight="750" text-anchor="middle"${fit}>${escape(line)}</text>`;
    }).join("");
    const chip=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${mobile?15:17}" fill="${bg}"/>${body}`;
    x+=w+(mobile?6:10);
    return chip;
  }).join("");
  return {svg,height:mobile ? y+row+16 : 242};
}
