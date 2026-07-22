'use strict';

// Zero-dependency text extraction from dropped files.
//   .docx  -> unzip word/document.xml (built-in zlib) and strip the XML
//   .txt / .md -> read as-is
// A .docx is a ZIP archive; we parse the central directory by hand and inflate
// the one entry we need. No external packages.

const zlib = require('zlib');

const EOCD_SIG = 0x06054b50; // End of central directory
const CEN_SIG = 0x02014b50; // Central directory file header
const LOC_SIG = 0x04034b50; // Local file header

function findEOCD(buf) {
  // EOCD is at the end; scan backwards (comment field is usually empty).
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

function readCentralDirectory(buf) {
  const eocd = findEOCD(buf);
  if (eocd < 0) throw new Error('Not a valid ZIP/.docx file (no end-of-central-directory record).');
  const count = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(offset) !== CEN_SIG) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen);
    entries.push({ name, method, compressedSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntry(buf, entry) {
  // Jump to the local header to find where the data actually starts
  // (the local header's name/extra lengths can differ from the central one).
  const lo = entry.localOffset;
  if (buf.readUInt32LE(lo) !== LOC_SIG) throw new Error('Corrupt ZIP local header.');
  const nameLen = buf.readUInt16LE(lo + 26);
  const extraLen = buf.readUInt16LE(lo + 28);
  const start = lo + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return Buffer.from(data); // stored
  if (entry.method === 8) return zlib.inflateRawSync(data); // deflate
  throw new Error(`Unsupported ZIP compression method ${entry.method}.`);
}

function decodeEntities(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function documentXmlToText(xml) {
  // Normalise structural elements to whitespace, then pull the text runs.
  const withBreaks = xml
    .replace(/<w:tab\b[^>]*\/?>/g, '\t')
    .replace(/<w:br\b[^>]*\/?>/g, '\n')
    .replace(/<\/w:p>/g, '\n'); // each paragraph ends with a newline
  // Text lives inside <w:t ...> ... </w:t> runs.
  const runs = [...withBreaks.matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]);
  // Rebuild by walking the string so paragraph newlines survive between runs.
  let out = '';
  let lastIndex = 0;
  const re = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g;
  let m;
  while ((m = re.exec(withBreaks)) !== null) {
    const between = withBreaks.slice(lastIndex, m.index);
    if (between.includes('\n')) out += '\n';
    if (between.includes('\t')) out += '\t';
    out += m[1];
    lastIndex = re.lastIndex;
  }
  const tail = withBreaks.slice(lastIndex);
  if (tail.includes('\n')) out += '\n';
  return decodeEntities(out)
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractDocx(buffer) {
  const entries = readCentralDirectory(buffer);
  const doc = entries.find((e) => e.name === 'word/document.xml');
  if (!doc) throw new Error('.docx has no word/document.xml — is it a real Word file?');
  const xml = readEntry(buffer, doc).toString('utf8');
  return documentXmlToText(xml);
}

// Main entry point. Give it a filename (for the extension) and a Buffer.
function extractText(filename, buffer) {
  const ext = String(filename || '').toLowerCase().split('.').pop();
  if (ext === 'docx') return extractDocx(buffer);
  if (ext === 'txt' || ext === 'md' || ext === 'markdown' || ext === 'text') {
    return buffer.toString('utf8').replace(/\r/g, '').trim();
  }
  if (ext === 'doc') {
    throw new Error('Legacy .doc is not supported — save as .docx, .txt or .md and drop again.');
  }
  if (ext === 'pdf') {
    throw new Error('PDF text extraction is not built in — copy the text into a .txt/.md, or paste it into the form.');
  }
  throw new Error(`Unsupported file type ".${ext}". Use .docx, .txt or .md.`);
}

module.exports = { extractText, extractDocx, documentXmlToText };
