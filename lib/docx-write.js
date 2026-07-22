'use strict';

// Zero-dependency Word (.docx) writer that produces a MARKED-UP copy of a draft:
// real Word comments anchored to the exact sentences the marker is commenting
// on, plus a detailed feedback report at the end — mirroring the Turnitin /
// Grademark format the user's own marks come back in.
//
// A .docx is a ZIP of XML parts. We build the parts, then pack them into a ZIP
// by hand (local headers + central directory + EOCD, CRC32, DEFLATE via zlib).

const zlib = require('zlib');

// ---- CRC32 (needed for ZIP entries) ---------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- Minimal ZIP writer ----------------------------------------------------
function zip(files) {
  // files: [{ name, data: Buffer }]
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const comp = zlib.deflateRawSync(f.data);
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(8, 8); // method: deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date (1980-ish)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(0, 12);
    cen.writeUInt16LE(0x21, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(f.data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);

    offset += local.length + nameBuf.length + comp.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

// ---- XML helpers -----------------------------------------------------------
function xmlEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}
function run(text, opts = {}) {
  const rpr = [];
  if (opts.bold) rpr.push('<w:b/>');
  if (opts.italic) rpr.push('<w:i/>');
  if (opts.color) rpr.push(`<w:color w:val="${opts.color}"/>`);
  if (opts.size) rpr.push(`<w:sz w:val="${opts.size}"/><w:szCs w:val="${opts.size}"/>`);
  const rprXml = rpr.length ? `<w:rPr>${rpr.join('')}</w:rPr>` : '';
  return `<w:r>${rprXml}<w:t xml:space="preserve">${xmlEsc(text)}</w:t></w:r>`;
}
function para(inner, opts = {}) {
  const ppr = [];
  if (opts.style) ppr.push(`<w:pStyle w:val="${opts.style}"/>`);
  if (opts.spacingBefore || opts.spacingAfter) {
    ppr.push(`<w:spacing w:before="${opts.spacingBefore || 0}" w:after="${opts.spacingAfter || 0}"/>`);
  }
  const pprXml = ppr.length ? `<w:pPr>${ppr.join('')}</w:pPr>` : '';
  return `<w:p>${pprXml}${inner}</w:p>`;
}

// ---- Table helpers (for the LawBridge dimension table) --------------------
function cell(innerParagraphs, widthDxa, opts = {}) {
  const shd = opts.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${opts.shade}"/>` : '';
  return `<w:tc><w:tcPr><w:tcW w:w="${widthDxa}" w:type="dxa"/>${shd}</w:tcPr>${innerParagraphs}</w:tc>`;
}
function tableRow(cells) {
  return `<w:tr>${cells.join('')}</w:tr>`;
}
function table(rows) {
  const borders =
    '<w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>`)
      .join('') +
    '</w:tblBorders>';
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${borders}</w:tblPr>${rows.join('')}</w:tbl>`;
}

// Build a body paragraph, wrapping the first occurrence of each pending comment
// quote in commentRangeStart/End + a commentReference.
function paragraphWithComments(text, comments) {
  // Find, for this paragraph, the earliest non-overlapping quote matches.
  const hits = [];
  for (const c of comments) {
    if (c.used || !c.quote) continue;
    const idx = text.indexOf(c.quote);
    if (idx >= 0) hits.push({ c, start: idx, end: idx + c.quote.length });
  }
  hits.sort((a, b) => a.start - b.start);
  // Drop overlaps (keep earliest).
  const chosen = [];
  let cursorGuard = -1;
  for (const h of hits) {
    if (h.start < cursorGuard) continue;
    chosen.push(h);
    cursorGuard = h.end;
    h.c.used = true;
  }
  if (!chosen.length) return para(run(text));

  let out = '';
  let cursor = 0;
  for (const h of chosen) {
    if (h.start > cursor) out += run(text.slice(cursor, h.start));
    out += `<w:commentRangeStart w:id="${h.c.id}"/>`;
    out += run(text.slice(h.start, h.end), { color: '1F6FEB' });
    out += `<w:commentRangeEnd w:id="${h.c.id}"/>`;
    out += `<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="${h.c.id}"/></w:r>`;
    cursor = h.end;
  }
  if (cursor < text.length) out += run(text.slice(cursor));
  return para(out);
}

// ---- Public API ------------------------------------------------------------
// opts: {
//   title, meta:{module,question,candidate}, paragraphs:[string],
//   comments:[{quote,note,ref}],  markResult:{mark,outOf,classification,
//     criteria:[{name,score,outOf,comment}], general, topFix, markedBy, date}
// }
function buildMarkedDocx(opts) {
  const nowIso = (() => {
    try { return new Date().toISOString(); } catch (e) { return '2026-01-01T00:00:00Z'; }
  })();
  const comments = (opts.comments || []).map((c, i) => ({ ...c, id: i, used: false }));
  const paragraphs = opts.paragraphs || [];

  // --- document.xml body ---
  const body = [];
  const m = opts.markResult || {};

  body.push(para(run(opts.title || 'Marked draft', { bold: true, size: 32 })));
  if (opts.meta && opts.meta.module) body.push(para(run(opts.meta.module, { color: '666666' })));
  if (opts.meta && opts.meta.question) {
    body.push(para(run('Question: ' + opts.meta.question, { italic: true, color: '666666' })));
  }
  body.push(para(run('Your draft, with comments in the margin. The overall assessment is at the end.', { italic: true, color: '666666' })));
  body.push(para(run('')));

  // The submission text, with anchored margin comments.
  for (const p of paragraphs) {
    const clean = String(p).replace(/\s+\n/g, '\n').trim();
    if (!clean) { body.push(para(run(''))); continue; }
    body.push(paragraphWithComments(clean, comments));
  }

  // --- Feedback section (format-specific) ---
  if ((m.format || opts.format) === 'lawbridge') {
    renderLawbridgeFeedback(body, m);
  } else {
    renderGrademarkFeedback(body, m);
  }

  // Any comments whose quote wasn't found in the text: list them so nothing is lost.
  const orphan = comments.filter((c) => !c.used);
  if (orphan.length) {
    body.push(para(run('')));
    body.push(para(run('Further comments', { bold: true, size: 24 })));
    for (const c of orphan) {
      body.push(para(run(`${c.kind ? c.kind + ': ' : c.ref ? c.ref + ': ' : ''}${c.note}`)));
    }
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:body>${body.join('')}` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>` +
    `</w:body></w:document>`;

  // --- comments.xml ---
  const commentEls = comments
    .map((c) => {
      const initials = 'CC';
      const prefix = c.kind ? c.kind + ': ' : c.ref ? c.ref + ': ' : '';
      return `<w:comment w:id="${c.id}" w:author="${xmlEsc(c.author || (m.markedBy || 'UNI Marks (Claude)'))}" w:date="${nowIso}" w:initials="${initials}">` +
        `<w:p><w:r><w:t xml:space="preserve">${xmlEsc(prefix + c.note)}</w:t></w:r></w:p>` +
        `</w:comment>`;
    })
    .join('');
  const commentsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:comments xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${commentEls}</w:comments>`;

  // --- static parts ---
  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>` +
    `</Types>`;
  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;
  const docRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>` +
    `</Relationships>`;

  return zip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8') },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(docRels, 'utf8') },
    { name: 'word/comments.xml', data: Buffer.from(commentsXml, 'utf8') },
  ]);
}

// --- Grademark-style feedback (essays, marked out of 100) ---
function renderGrademarkFeedback(body, m) {
  body.push(para(run('')));
  body.push(para(run('— — —', { color: '999999' })));
  body.push(para(run('Assessment & Feedback', { bold: true, size: 30 })));
  if (typeof m.mark === 'number') {
    body.push(para([
      run('Predicted grade: ', { bold: true }),
      run(`${m.mark}/${m.outOf || 100}`, { bold: true, size: 32, color: '1F6FEB' }),
      run(`   ${m.classification || ''}`, { bold: true }),
    ].join('')));
    body.push(para(run('This is a prediction from your learning system, calibrated to how your professor marks — not an official grade.', { italic: true, color: '666666' })));
  }
  if (m.topFix) {
    body.push(para(run('')));
    body.push(para(run('Highest-leverage fix', { bold: true, size: 24 })));
    body.push(para(run(m.topFix)));
  }
  if ((m.criteria || []).length) {
    body.push(para(run('')));
    body.push(para(run('Per-criterion', { bold: true, size: 24 })));
    for (const c of m.criteria) {
      body.push(para(run(`${c.name}: ${c.score}/${c.outOf || 10}`, { bold: true })));
      if (c.comment) body.push(para(run(c.comment, { color: '333333' })));
    }
  }
  if (m.general) {
    body.push(para(run('')));
    body.push(para(run('General feedback', { bold: true, size: 24 })));
    for (const line of String(m.general).split(/\n{2,}/)) {
      if (line.trim()) body.push(para(run(line.trim())));
    }
  }
}

// --- LawBridge-style feedback (skills assessments, marked out of 25) ---
function renderLawbridgeFeedback(body, m) {
  body.push(para(run('')));
  body.push(para(run('Assessment & Feedback', { bold: true, size: 30 })));

  const total = typeof m.mark === 'number' ? m.mark : null;
  const label = m.markLabel ||
    (typeof m.markBand === 'number' ? `Mark ${m.markBand}` : '');
  body.push(para([
    run(`${total == null ? '—' : total} / ${m.outOf || 25}`, { bold: true, size: 32, color: '1F6FEB' }),
    run(label ? `    ${label}` : '', { bold: true }),
  ].join('')));
  body.push(para(run('Predicted by your learning system, calibrated to your marker — not an official grade.', { italic: true, color: '666666' })));

  // Five-dimension table.
  const dims = m.dimensions || [];
  if (dims.length) {
    body.push(para(run('')));
    body.push(para(run('Assessment against the dimensions', { bold: true, size: 24 })));
    const W = [2600, 900, 2900, 2600];
    const header = tableRow([
      cell(para(run('Dimension', { bold: true })), W[0], { shade: 'F0F2F5' }),
      cell(para(run('Mark', { bold: true })), W[1], { shade: 'F0F2F5' }),
      cell(para(run('Why this mark', { bold: true })), W[2], { shade: 'F0F2F5' }),
      cell(para(run('How to strengthen this answer', { bold: true })), W[3], { shade: 'F0F2F5' }),
    ]);
    const rows = dims.map((d) => tableRow([
      cell(para(run(d.name, { bold: true })), W[0]),
      cell(para(run(`${d.score}/${d.outOf || 5}`)), W[1]),
      cell(para(run(d.why || '')), W[2]),
      cell(para(run(d.howToStrengthen || '')), W[3]),
    ]));
    body.push(table([header, ...rows]));
  }

  if (m.overallDiagnosis) {
    body.push(para(run('')));
    body.push(para(run('Overall diagnosis', { bold: true, size: 24 })));
    body.push(para(run(m.overallDiagnosis)));
  }
  if ((m.whatYouDidWell || []).length) {
    body.push(para(run('')));
    body.push(para(run('What you did well', { bold: true, size: 24 })));
    for (const w of m.whatYouDidWell) {
      body.push(para(run('•  ' + w)));
    }
  }
  if ((m.prioritiesToImprove || []).length) {
    body.push(para(run('')));
    body.push(para(run('Priorities to improve', { bold: true, size: 24 })));
    for (const p of m.prioritiesToImprove) {
      const sev = p.severity || 'Improvement';
      body.push(para([run(sev + ': ', { bold: true }), run(p.text || '')].join('')));
    }
  }
  if (m.nextAction) {
    body.push(para(run('')));
    body.push(para(run('Next action', { bold: true, size: 24 })));
    body.push(para(run(m.nextAction)));
  }
}

module.exports = { buildMarkedDocx, crc32 };
