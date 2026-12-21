/**
 * A small PDF writer for the report.
 *
 * The desktop app prints its report HTML with Electron; a web page cannot print to
 * a file without a dialog, so this lays the same blocks out directly: same sections,
 * same order, same sentences, Helvetica text, figures embedded as baseline JPEG.
 */

const A4W = 595.28;
const A4H = 841.89;
const MARGIN = 42;
const INK = [0.086, 0.086, 0.102];
const INK2 = [0.227, 0.227, 0.259];
const MUTED = [0.42, 0.42, 0.46];
const LINE = [0.86, 0.86, 0.9];
const RED = [0.639, 0.086, 0.129];
const GREEN = [0.106, 0.369, 0.125];

const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];

const HELVB = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

const UNICODE_TO_WINANSI = {
  "\u00b7": 0xb7, "\u00d7": 0xd7, "\u2013": 0x96, "\u2014": 0x97, "\u2018": 0x91,
  "\u2019": 0x92, "\u201c": 0x93, "\u201d": 0x94, "\u2022": 0x95, "\u2026": 0x85,
  "\u00b0": 0xb0, "\u00b1": 0xb1, "\u00a0": 0x20, "\u2011": 0x2d, "\u2212": 0x2d,
  "\u2192": 0x2d, "\u00e9": 0xe9, "\u00e8": 0xe8, "\u00fc": 0xfc, "\u00e4": 0xe4,
  "\u00f6": 0xf6, "\u00e7": 0xe7, "\u00df": 0xdf,
};

function toLatin1(str) {
  const out = [];
  for (const ch of String(str)) {
    const code = ch.codePointAt(0);
    if (code === 10 || code === 13) { out.push(0x20); continue; }
    if (code >= 32 && code <= 126) { out.push(code); continue; }
    const mapped = UNICODE_TO_WINANSI[ch];
    if (mapped) { out.push(mapped); continue; }
    if (code >= 160 && code <= 255) { out.push(code); continue; }
    out.push(0x3f);
  }
  return out;
}

function escapeString(str) {
  let s = "";
  for (const code of toLatin1(str)) {
    const ch = String.fromCharCode(code);
    if (ch === "(" || ch === ")" || ch === "\\") s += "\\" + ch;
    else s += ch;
  }
  return s;
}

function textWidth(str, size, bold) {
  const table = bold ? HELVB : HELV;
  let total = 0;
  for (const code of toLatin1(str)) {
    total += code >= 32 && code <= 126 ? table[code - 32] : 556;
  }
  return (total * size) / 1000;
}

function wrap(str, size, bold, maxWidth) {
  const words = String(str).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? line + " " + word : word;
    if (textWidth(candidate, size, bold) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else if (textWidth(candidate, size, bold) > maxWidth) {
      // a single word wider than the column: hard-break it
      let piece = "";
      for (const ch of word) {
        if (textWidth(piece + ch, size, bold) > maxWidth && piece) {
          lines.push(piece);
          piece = ch;
        } else piece += ch;
      }
      line = piece;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

class Layout {
  constructor() {
    this.pages = [];
    this.images = [];
    this.newPage();
  }

  newPage() {
    this.page = [];
    this.pages.push(this.page);
    this.y = A4H - MARGIN;
  }

  op(str) { this.page.push(str); }

  room(height) {
    if (this.y - height < MARGIN + 30) this.newPage();
  }

  fill(color) { this.op(`${color[0]} ${color[1]} ${color[2]} rg`); }
  stroke(color) { this.op(`${color[0]} ${color[1]} ${color[2]} RG`); }

  text(x, y, str, size, bold, color) {
    this.fill(color);
    this.op(`BT /${bold ? "F2" : "F1"} ${size} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapeString(str)}) Tj ET`);
  }

  rightText(xRight, y, str, size, bold, color) {
    this.text(xRight - textWidth(str, size, bold), y, str, size, bold, color);
  }

  paragraph(str, opts = {}) {
    const size = opts.size || 9.5;
    const bold = !!opts.bold;
    const color = opts.color || INK;
    const indent = opts.indent || 0;
    const leading = opts.leading || 1.38;
    const maxWidth = A4W - MARGIN * 2 - indent;
    for (const line of wrap(str, size, bold, maxWidth)) {
      this.room(size * leading);
      this.y -= size * leading;
      this.text(MARGIN + indent, this.y, line, size, bold, color);
    }
    this.y -= opts.gap === undefined ? 4 : opts.gap;
  }

  rule(color = LINE, width = 0.7) {
    this.room(10);
    this.stroke(color);
    this.op(`${width} w ${MARGIN} ${this.y.toFixed(2)} m ${(A4W - MARGIN).toFixed(2)} ${this.y.toFixed(2)} l S`);
    this.y -= 8;
  }

  box(height, color = LINE) {
    this.stroke(color);
    this.op(`0.9 w ${MARGIN} ${(this.y - height).toFixed(2)} ${(A4W - MARGIN * 2).toFixed(2)} ${height.toFixed(2)} re S`);
  }

  rect(x, y, w, h, color) {
    this.fill(color);
    this.op(`${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  }

  image(jpeg, width, height, x, y, w, h) {
    const name = `Im${this.images.length}`;
    this.images.push({ name, jpeg, width, height });
    this.op(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /${name} Do Q`);
  }
}

function blockHeight(layout, block) {
  const width = A4W - MARGIN * 2;
  if (block.kind === "section") {
    let h = 18;
    h += wrap(block.summary || "", 9.5, false, width).length * 13;
    for (const f of block.findings || []) {
      h += 13 + wrap(f.detail || "", 9, false, width - 12).length * 12.4;
    }
    h += (block.metrics || []).length * 13;
    if (block.note) h += wrap(block.note, 8.5, false, width).length * 11.7 + 6;
    return h + 10;
  }
  return 40;
}

function renderHeader(layout, block) {
  layout.y -= 18;
  const topY = layout.y;
  layout.text(MARGIN, topY, "Trust", 15, true, INK);
  layout.text(MARGIN + textWidth("Trust", 15, true), topY, "Frame", 15, true, [0.12, 0.23, 0.37]);
  layout.y = topY - 13;
  layout.text(MARGIN, layout.y, block.subtitle, 9, false, MUTED);
  let metaY = topY;
  for (const line of block.meta) {
    if (!line) continue;
    layout.rightText(A4W - MARGIN, metaY, line, 8.5, false, MUTED);
    metaY -= 11;
  }
  layout.y = Math.min(layout.y, metaY + 11) - 6;
  layout.stroke(INK);
  layout.op(`1.4 w ${MARGIN} ${layout.y.toFixed(2)} m ${(A4W - MARGIN).toFixed(2)} ${layout.y.toFixed(2)} l S`);
  layout.y -= 16;
}

function renderVerdict(layout, block) {
  const width = A4W - MARGIN * 2;
  const sentenceLines = wrap(block.sentence, 9.5, false, width - 24);
  const disclaimerLines = wrap(block.disclaimer, 8.5, false, width - 24);
  const height = 66 + sentenceLines.length * 13 + disclaimerLines.length * 11.7 + 16;
  layout.room(height + 8);
  const top = layout.y;
  layout.box(height);
  const inner = top - 22;

  layout.text(MARGIN + 12, inner, `${Math.round(block.generated)}%`, 26, true, RED);
  const genWidth = textWidth(`${Math.round(block.generated)}%`, 26, true);
  layout.rightText(A4W - MARGIN - 12, inner, `${Math.round(block.authentic)}%`, 26, true, GREEN);

  const barX = MARGIN + 12 + genWidth + 18;
  const barW = A4W - MARGIN - 12 - barX - genWidth - 18;
  const barY = inner + 2;
  layout.rect(barX, barY, barW * (block.generated / 100), 9, RED);
  layout.rect(barX + barW * (block.generated / 100), barY, barW * (block.authentic / 100), 9, GREEN);
  layout.text(barX, barY - 12, `AI-generated ${Math.round(block.generated)}% \u00b7 authentic ${Math.round(block.authentic)}%`, 8, false, MUTED);

  let y = inner - 30;
  layout.text(MARGIN + 12, y, block.label, 12.5, true, INK);
  y -= 12;
  layout.text(MARGIN + 12, y, `Confidence: ${block.confidence}`, 8, false, MUTED);
  y -= 15;
  for (const line of sentenceLines) {
    layout.text(MARGIN + 12, y, line, 9.5, false, INK);
    y -= 13;
  }
  y -= 3;
  for (const line of disclaimerLines) {
    layout.text(MARGIN + 12, y, line, 8.5, false, MUTED);
    y -= 11.7;
  }
  layout.y = top - height - 14;
}

function renderFigures(layout, block) {
  const figures = block.figures.filter((f) => f && f.jpeg && f.width);
  if (!figures.length) return;
  const gap = 12;
  const slotW = (A4W - MARGIN * 2 - gap * (figures.length - 1)) / figures.length;
  const slotH = Math.min(170, slotW * 0.75);
  layout.room(slotH + 24);
  const top = layout.y;
  figures.forEach((fig, i) => {
    const scale = Math.min(slotW / fig.width, slotH / fig.height);
    const w = fig.width * scale;
    const h = fig.height * scale;
    const x = MARGIN + i * (slotW + gap) + (slotW - w) / 2;
    layout.image(fig.jpeg, fig.width, fig.height, x, top - h, w, h);
    layout.text(MARGIN + i * (slotW + gap), top - h - 15, fig.label, 8, false, MUTED);
  });
  layout.y = top - slotH - 20;
}

function renderSection(layout, block) {
  layout.room(blockHeight(layout, block));
  const width = A4W - MARGIN * 2;
  layout.stroke(LINE);
  layout.op(`0.7 w ${MARGIN} ${layout.y.toFixed(2)} m ${(A4W - MARGIN).toFixed(2)} ${layout.y.toFixed(2)} l S`);
  layout.y -= 13;
  layout.text(MARGIN, layout.y, block.title, 11, true, INK);
  layout.rightText(A4W - MARGIN, layout.y, block.scoreText, 11, true, INK);
  layout.y -= 10;
  layout.text(MARGIN, layout.y, block.status, 7.8, false, MUTED);
  layout.y -= 6;

  if (block.summary) layout.paragraph(block.summary, { size: 9.5, color: INK2 });

  for (const finding of block.findings || []) {
    const lines = wrap(finding.detail || "", 9, false, width - 12);
    layout.room(13 + lines.length * 12.4);
    layout.y -= 6;
    const color = finding.strength === "strong" ? RED : finding.strength === "moderate" ? [0.54, 0.43, 0] : LINE;
    layout.rect(MARGIN, layout.y - 4 - lines.length * 12.4, 2.2, 12 + lines.length * 12.4, color);
    const pts = finding.points ? ` ${finding.points > 0 ? "+" : ""}${finding.points}` : "";
    layout.text(MARGIN + 8, layout.y, (finding.title || "") + pts, 9.2, true, INK);
    layout.y -= 12;
    for (const line of lines) {
      layout.text(MARGIN + 8, layout.y, line, 9, false, INK2);
      layout.y -= 12.4;
    }
  }

  for (const [label, value] of block.metrics || []) {
    layout.room(13);
    layout.y -= 12.5;
    layout.text(MARGIN, layout.y, label, 8.8, false, MUTED);
    layout.text(MARGIN + width * 0.46, layout.y, value, 8.8, false, INK2);
  }

  if (block.note) {
    layout.y -= 4;
    layout.paragraph(block.note, { size: 8.5, color: MUTED });
  }
  layout.y -= 10;
}

function renderLimits(layout, block) {
  layout.room(30);
  layout.y -= 10;
  layout.text(MARGIN, layout.y, block.title, 10.5, true, INK);
  layout.y -= 4;
  for (const item of block.items || []) {
    layout.paragraph(`\u00b7  ${item}`, { size: 8.8, color: INK2, indent: 6 });
  }
  layout.y -= 8;
}

function renderFooter(layout, block) {
  layout.room(24);
  layout.stroke(LINE);
  layout.op(`0.7 w ${MARGIN} ${layout.y.toFixed(2)} m ${(A4W - MARGIN).toFixed(2)} ${layout.y.toFixed(2)} l S`);
  layout.y -= 11;
  for (const line of block.lines) {
    layout.text(MARGIN, layout.y, line, 7.8, false, MUTED);
    layout.y -= 10;
  }
}

function latin1Bytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) out[i] = str.charCodeAt(i) & 0xff;
  return out;
}

export function blocksToPdf(blocks, opts = {}) {
  const layout = new Layout();
  for (const block of blocks) {
    switch (block.kind) {
      case "header": renderHeader(layout, block); break;
      case "verdict": renderVerdict(layout, block); break;
      case "figures": renderFigures(layout, block); break;
      case "section": renderSection(layout, block); break;
      case "limits": renderLimits(layout, block); break;
      case "footer": renderFooter(layout, block); break;
      default: break;
    }
  }

  // page numbers, added once the page count is known
  const total = layout.pages.length;
  layout.pages.forEach((ops, index) => {
    const label = `${opts.footerLabel || "TrustFrame"} \u00b7 page ${index + 1} of ${total}`;
    ops.push("0.42 0.42 0.46 rg");
    ops.push(`BT /F1 7.5 Tf 1 0 0 1 ${(MARGIN).toFixed(2)} ${(MARGIN - 16).toFixed(2)} Tm (${escapeString(label)}) Tj ET`);
  });

  const objects = [];
  const pageIndexes = [];
  // 1 catalog, 2 pages, 3 F1, 4 F2
  objects.push({ dict: "<< /Type /Catalog /Pages 2 0 R >>" });
  objects.push({ dict: null });
  objects.push({ dict: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" });
  objects.push({ dict: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>" });

  const xobjects = layout.images.map((img) => {
    const index = objects.length + 1;
    objects.push({
      dict: `<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode >>`,
      stream: img.jpeg,
    });
    return { name: img.name, index };
  });
  const xobjectDict = xobjects.length
    ? ` /XObject << ${xobjects.map((x) => `/${x.name} ${x.index} 0 R`).join(" ")} >>`
    : "";

  layout.pages.forEach((ops) => {
    const content = latin1Bytes(ops.join("\n"));
    const contentIndex = objects.length + 1;
    objects.push({ dict: "<< >>", stream: content });
    const pageIndex = objects.length + 1;
    objects.push({
      dict: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4W.toFixed(2)} ${A4H.toFixed(2)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xobjectDict} >> /Contents ${contentIndex} 0 R >>`,
    });
    pageIndexes.push(pageIndex);
  });

  objects[1].dict = `<< /Type /Pages /Count ${pageIndexes.length} /Kids [${pageIndexes.map((i) => `${i} 0 R`).join(" ")}] >>`;

  const chunks = [];
  let length = 0;
  const push = (bytes) => { chunks.push(bytes); length += bytes.length; };
  push(latin1Bytes("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"));
  const offsets = [];
  objects.forEach((obj, i) => {
    offsets.push(length);
    let dict = obj.dict;
    if (obj.stream) dict = dict.replace(/>>\s*$/, `/Length ${obj.stream.length} >>`);
    push(latin1Bytes(`${i + 1} 0 obj\n${dict}\n`));
    if (obj.stream) {
      push(latin1Bytes("stream\n"));
      push(obj.stream);
      push(latin1Bytes("\nendstream\n"));
    }
    push(latin1Bytes("endobj\n"));
  });
  const xrefStart = length;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) xref += `${String(offset).padStart(10, "0")} 00000 n \n`;
  push(latin1Bytes(xref));
  push(latin1Bytes(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`));

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
