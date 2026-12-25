import { zipSync, strToU8 } from 'fflate';
import { SaxesParser } from 'saxes';
import yauzl from 'yauzl';
import { ApiError } from '../errors.js';

export const workbookMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const importLimit = 5000;
export const workbookBytes = 2 * 1024 * 1024;
const expandedLimit = 12 * 1024 * 1024;
const statuses = 'NOT_MARKED,PRESENT,ABSENT,LATE,EXCUSED';
const headings = ['Enrollment ID', 'Learner ID', 'Learner', 'Attendance status', 'Staff remarks'];
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const sheetNS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const invalid = () => new ApiError(422, 'INVALID_WORKBOOK', 'Upload a supported .xlsx attendance workbook without formulas or external content.');

function xml(value: string) {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/gu, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
    .replaceAll('\r', '&#13;');
}

function worksheet(rows: string[][], widths: number[], attendance = false) {
  const columns = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"${attendance ? ' style="2"' : ''}/>`).join('');
  const cells = rows.map((row, offset) => `<row r="${offset + 1}">` + row.map((value, index) =>
    `<c r="${String.fromCharCode(65 + index)}${offset + 1}" t="inlineStr"${offset ? '' : ' s="1"'}><is><t xml:space="preserve">${xml(value)}</t></is></c>`,
  ).join('') + '</row>').join('');
  const validation = attendance && rows.length > 1 ? `<dataValidations count="1"><dataValidation type="list" errorStyle="stop" showErrorMessage="1" sqref="D2:D${rows.length}"><formula1>"${statuses}"</formula1></dataValidation></dataValidations>` : '';
  return header + `<worksheet xmlns="${sheetNS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns}</cols><sheetData>${cells}</sheetData>${validation}</worksheet>`;
}

export function attendanceWorkbook(context: {
  token: string; lecture: string; course: string; batch: string; startsAt: Date; timezone: string; rows: string[][];
}) {
  const instructions = [
    ['Classroom attendance', 'Template version 1'],
    ['Template ID', context.token], ['Course', context.course], ['Batch', context.batch],
    ['Lecture', context.lecture], ['Starts at (UTC)', context.startsAt.toISOString()], ['Display timezone', context.timezone],
    ['Instructions', 'Edit Attendance status and Staff remarks on the Attendance tab.'],
    ['', 'Keep all rows and identifiers. Sort entire rows if needed.'],
    ['', 'Save as .xlsx and upload it in Classroom to preview the changes.'],
    ['Allowed statuses', statuses.replaceAll(',', ', ')],
  ];
  const files = {
    '[Content_Types].xml': header + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      [1, 2].map(index => `<Override PartName="/xl/worksheets/sheet${index}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
    '_rels/.rels': header + `<Relationships xmlns="${packageNS}"><Relationship Id="rId1" Type="${relNS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': header + `<workbook xmlns="${sheetNS}" xmlns:r="${relNS}"><bookViews><workbookView/></bookViews><sheets><sheet name="Instructions" sheetId="1" r:id="rId1"/><sheet name="Attendance" sheetId="2" r:id="rId2"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': header + `<Relationships xmlns="${packageNS}">` +
      [1, 2].map(index => `<Relationship Id="rId${index}" Type="${relNS}/worksheet" Target="worksheets/sheet${index}.xml"/>`).join('') +
      `<Relationship Id="rId3" Type="${relNS}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': header + `<styleSheet xmlns="${sheetNS}"><fonts count="2"><font><sz val="11"/><name val="Aptos"/></font><font><b/><sz val="11"/><name val="Aptos"/><color rgb="FFFFFFFF"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF38226B"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf fontId="0" fillId="0" borderId="0" numFmtId="0" xfId="0"/><xf fontId="1" fillId="2" borderId="0" numFmtId="0" xfId="0" applyFont="1" applyFill="1"/><xf fontId="0" fillId="0" borderId="0" numFmtId="49" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/worksheets/sheet1.xml': worksheet(instructions, [27, 78]),
    'xl/worksheets/sheet2.xml': worksheet([headings, ...context.rows], [39, 39, 34, 23, 60], true),
  };
  return Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, strToU8(value)]))));
}

const safePart = /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:app|core|custom)\.xml|xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|styles\.xml|sharedStrings\.xml|theme\/theme\d+\.xml|worksheets\/sheet\d+\.xml))$/;
const decoder = new TextDecoder('utf-8', { fatal: true });

function unzip(buffer: Buffer): Promise<Map<string, string>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true }, (error, archive) => {
      if (error || !archive) return reject(invalid());
      const fail = () => { archive.close(); reject(invalid()); };
      if (archive.entryCount > 24) return fail();
      let declared = 0;
      const files = new Map<string, string>();
      archive.once('error', fail);
      archive.once('end', () => { archive.close(); resolve(files); });
      archive.on('entry', entry => {
        declared += entry.uncompressedSize;
        if (!safePart.test(entry.fileName) || files.has(entry.fileName) || (entry.generalPurposeBitFlag & 1) ||
          declared > expandedLimit || entry.uncompressedSize > expandedLimit) return fail();
        archive.openReadStream(entry, async (readError, stream) => {
          if (readError || !stream) return fail();
          try {
            const chunks: Buffer[] = [];
            let bytes = 0;
            for await (const chunk of stream) {
              bytes += chunk.length;
              if (bytes > entry.uncompressedSize) throw invalid();
              chunks.push(chunk);
            }
            files.set(entry.fileName, decoder.decode(Buffer.concat(chunks)));
            archive.readEntry();
          } catch { fail(); }
        });
      });
      archive.readEntry();
    });
  });
}

type Attributes = Record<string, string>;
function parse(source: string | undefined, visit: {
  open?: (name: string, attrs: Attributes) => void;
  text?: (text: string) => void;
  close?: (name: string) => void;
} = {}) {
  if (!source) throw invalid();
  const parser = new SaxesParser({ xmlns: true });
  let depth = 0;
  parser.on('error', () => { throw invalid(); });
  parser.on('doctype', () => { throw invalid(); });
  parser.on('processinginstruction', () => { throw invalid(); });
  parser.on('opentag', tag => {
    if (++depth > 48) throw invalid();
    const attrs = Object.fromEntries(Object.entries(tag.attributes).map(([name, value]) => [name, value.value]));
    if (tag.local === 'f' || tag.local === 'definedName' ||
      ['externalReference', 'hyperlink', 'oleObject', 'control', 'drawing'].includes(tag.local) ||
      Object.entries(attrs).some(([name, value]) =>
        name === 'TargetMode' && value.toLowerCase() === 'external' ||
        name === 'ContentType' && /macroenabled|vba|oleobject/i.test(value))) throw invalid();
    visit.open?.(tag.local, attrs);
  });
  parser.on('text', value => visit.text?.(value));
  parser.on('cdata', value => visit.text?.(value));
  parser.on('closetag', tag => { depth--; visit.close?.(tag.local); });
  parser.write(source).close();
}

function sharedStrings(source?: string) {
  const values: string[] = [];
  let current = '';
  let text = false;
  if (source) parse(source, {
    open(name) {
      if (name === 'si') current = '';
      if (name === 't') text = true;
    },
    text(value) { if (text) current += value; },
    close(name) {
      if (name === 't') text = false;
      if (name === 'si') {
        if (values.length >= (importLimit + 20) * 5 || current.length > 2048) throw invalid();
        values.push(current);
      }
    },
  });
  return values;
}

function readCells(source: string | undefined, shared: string[], maxRows: number, maxColumns: number) {
  const cells = new Map<number, Map<number, string>>();
  let current: { row: number; col: number; type: string; value: string } | undefined;
  let readText = false;
  parse(source, {
    open(name, attrs) {
      if (name === 'c') {
        const cell = /^([A-Z])([1-9][0-9]{0,4})$/.exec(attrs.r ?? '');
        if (!cell || current) throw invalid();
        const col = cell[1].charCodeAt(0) - 65;
        const row = Number(cell[2]);
        if (col >= maxColumns || row > maxRows || cells.get(row)?.has(col)) throw invalid();
        current = { row, col, value: '', type: attrs.t ?? 'n' };
      }
      if (name === 'v' || name === 't') readText = true;
    },
    text(value) { if (current && readText) current.value += value; },
    close(name) {
      if (name === 'v' || name === 't') readText = false;
      if (name !== 'c' || !current) return;
      const { row, col, type, value } = current;
      let decoded = value;
      if (type === 's') {
        if (!/^\d{1,6}$/.test(value) || shared[Number(value)] === undefined) throw invalid();
        decoded = shared[Number(value)];
      } else if (!['inlineStr', 'str', 'n'].includes(type) || type === 'n' && value && col !== 4) throw invalid();
      if (decoded.length > 2048) throw invalid();
      const line = cells.get(row) ?? new Map();
      line.set(col, decoded);
      cells.set(row, line);
      current = undefined;
    },
  });
  return cells;
}

export async function readAttendanceWorkbook(buffer: Buffer) {
  const files = await unzip(buffer);
  let workbookRoot = false;
  parse(files.get('_rels/.rels'), {
    open(name, attrs) {
      if (name === 'Relationship' && attrs.Type?.endsWith('/officeDocument')) {
        if (workbookRoot || !/^\/?xl\/workbook\.xml$/.test(attrs.Target ?? '')) throw invalid();
        workbookRoot = true;
      }
    },
  });
  if (!workbookRoot || !files.has('[Content_Types].xml')) throw invalid();
  const parts = new Map<string, string>();
  parse(files.get('xl/_rels/workbook.xml.rels'), {
    open(name, attrs) {
      if (name !== 'Relationship' || !attrs.Type?.endsWith('/worksheet')) return;
      const file = attrs.Target?.replace(/^\/?xl\//, '') ?? '';
      if (!/^worksheets\/sheet\d+\.xml$/.test(file) || !attrs.Id || parts.has(attrs.Id)) throw invalid();
      parts.set(attrs.Id, 'xl/' + file);
    },
  });
  const tabs = new Map<string, string>();
  parse(files.get('xl/workbook.xml'), {
    open(name, attrs) {
      if (name !== 'sheet') return;
      const relation = Object.entries(attrs).find(([key]) => key.endsWith(':id'))?.[1] ?? '';
      const target = parts.get(relation);
      if (!target || !['Instructions', 'Attendance'].includes(attrs.name) || tabs.has(attrs.name)) throw invalid();
      tabs.set(attrs.name, target);
    },
  });
  if (tabs.size !== 2 || new Set(tabs.values()).size !== 2) throw invalid();
  for (const [name, value] of files) {
    if (!name.startsWith('xl/worksheets/') && name !== 'xl/sharedStrings.xml') parse(value);
    else if (name.startsWith('xl/worksheets/') && ![...tabs.values()].includes(name)) throw invalid();
  }
  const shared = sharedStrings(files.get('xl/sharedStrings.xml'));
  const instructions = readCells(files.get(tabs.get('Instructions')!), shared, 16, 2);
  const cells = readCells(files.get(tabs.get('Attendance')!), shared, importLimit + 1, headings.length);
  if (instructions.get(1)?.get(1) !== 'Template version 1' ||
    headings.some((label, index) => cells.get(1)?.get(index) !== label)) throw invalid();
  const token = instructions.get(2)?.get(1);
  if (!token || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token)) throw invalid();
  const rows = [...cells].filter(([row, columns]) => row > 1 && [...columns.values()].some(value => value !== ''))
    .sort(([left], [right]) => left - right)
    .map(([row, columns]) => ({
      row, enrollmentId: columns.get(0) ?? '', userId: columns.get(1) ?? '',
      status: columns.get(3)?.trim() ?? '', remarks: columns.get(4)?.trim() || null,
    }));
  return { token, rows };
}
