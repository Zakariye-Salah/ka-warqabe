const decoder = new TextDecoder('utf-8');

export function parseCsv(text) {
  const rows = [];
  let row = [], value = '', quoted = false;
  const source = String(text || '').replace(/^\uFEFF/, '');
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { value += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(value); value = ''; }
    else if (char === '\n') { row.push(value.replace(/\r$/, '')); rows.push(row); row = []; value = ''; }
    else value += char;
  }
  if (value.length || row.length) { row.push(value.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((line) => line.some((cell) => String(cell ?? '').trim() !== ''));
}

function findEndRecord(bytes, view) {
  const minimum = Math.max(0, bytes.length - 65557);
  for (let offset = bytes.length - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054B50) return offset;
  }
  throw new Error('This Excel file is not a valid .xlsx workbook.');
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot read compressed Excel workbooks. Open the file in an updated Chrome or Edge browser, or save it as CSV.');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzipEntries(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const end = findEndRecord(bytes, view);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const files = new Map();
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(offset, true) !== 0x02014B50) throw new Error('Excel workbook ZIP directory is damaged.');
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.slice(offset + 46, offset + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.slice(dataStart, dataStart + compressedSize);
    let content;
    if (method === 0) content = compressed;
    else if (method === 8) content = await inflateRaw(compressed);
    else { offset += 46 + nameLength + extraLength + commentLength; continue; }
    files.set(name, decoder.decode(content));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function xmlDocument(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('An Excel worksheet could not be read.');
  return doc;
}

function columnIndex(reference) {
  const letters = String(reference || '').match(/^[A-Z]+/i)?.[0]?.toUpperCase() || 'A';
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

export async function parseXlsx(file) {
  const files = await unzipEntries(await file.arrayBuffer());
  const workbookXml = files.get('xl/workbook.xml');
  const relsXml = files.get('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !relsXml) throw new Error('This Excel file does not contain a readable workbook.');
  const workbook = xmlDocument(workbookXml);
  const relationships = xmlDocument(relsXml);
  const relationMap = new Map([...relationships.getElementsByTagName('Relationship')].map((item) => [item.getAttribute('Id'), item.getAttribute('Target')]));
  const sharedXml = files.get('xl/sharedStrings.xml');
  const sharedStrings = sharedXml ? [...xmlDocument(sharedXml).getElementsByTagName('si')].map((item) => [...item.getElementsByTagName('t')].map((node) => node.textContent || '').join('')) : [];
  const sheets = [];
  for (const sheet of [...workbook.getElementsByTagName('sheet')]) {
    const name = sheet.getAttribute('name') || 'Sheet';
    const relationId = sheet.getAttribute('r:id');
    let target = relationMap.get(relationId) || '';
    if (target.startsWith('/')) target = target.slice(1);
    else if (!target.startsWith('xl/')) target = `xl/${target.replace(/^\.\//, '')}`;
    const content = files.get(target);
    if (!content) continue;
    const sheetDoc = xmlDocument(content);
    const rows = [];
    for (const rowNode of [...sheetDoc.getElementsByTagName('row')]) {
      const row = [];
      for (const cell of [...rowNode.getElementsByTagName('c')]) {
        const index = columnIndex(cell.getAttribute('r'));
        const type = cell.getAttribute('t');
        let value = '';
        if (type === 'inlineStr') value = [...cell.getElementsByTagName('t')].map((node) => node.textContent || '').join('');
        else {
          const raw = cell.getElementsByTagName('v')[0]?.textContent || '';
          if (type === 's') value = sharedStrings[Number(raw)] ?? '';
          else if (type === 'b') value = raw === '1';
          else value = raw;
        }
        row[index] = value;
      }
      rows.push(row.map((value) => value ?? ''));
    }
    sheets.push({ name, rows });
  }
  if (!sheets.length) throw new Error('No readable worksheets were found in this Excel file.');
  return sheets;
}

export async function parseImportFile(file) {
  const name = String(file?.name || '').toLowerCase();
  if (name.endsWith('.csv') || file.type === 'text/csv') return [{ name: 'CSV', rows: parseCsv(await file.text()) }];
  if (name.endsWith('.xlsx') || file.type.includes('spreadsheetml')) return parseXlsx(file);
  throw new Error('Choose a .csv or .xlsx file.');
}

const key = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
function findColumn(headers, candidates) { return headers.findIndex((header) => candidates.includes(key(header))); }

export function mapImportRows(sheets) {
  const accepted = [];
  const issues = [];
  for (const sheet of sheets || []) {
    if (!Array.isArray(sheet.rows) || sheet.rows.length < 2) continue;
    const headers = sheet.rows[0].map((value) => String(value || '').trim());
    const columns = {
      date: findColumn(headers, ['date','transactiondate']),
      type: findColumn(headers, ['type','transactiontype','transaction']),
      amount: findColumn(headers, ['amount','value','transactionamount']),
      currency: findColumn(headers, ['currency','curr']),
      exchangeRate: findColumn(headers, ['exchangerate','rate','sosperusd']),
      wallet: findColumn(headers, ['wallet','walletname','paymentmethod','account']),
      category: findColumn(headers, ['category','typecategory']),
      description: findColumn(headers, ['description','details','memo']),
      source: findColumn(headers, ['source','incomesource','sender']),
      reference: findColumn(headers, ['reference','referencenumber','transactionid']),
      notes: findColumn(headers, ['notes','note'])
    };
    if (columns.date < 0 || columns.amount < 0 || (columns.type < 0 && !/income|expense/i.test(sheet.name))) continue;
    for (let rowIndex = 1; rowIndex < sheet.rows.length; rowIndex += 1) {
      const row = sheet.rows[rowIndex] || [];
      const get = (column) => column >= 0 ? String(row[column] ?? '').trim() : '';
      const rawType = (get(columns.type) || sheet.name).toLowerCase();
      const type = rawType.startsWith('inc') ? 'income' : rawType.startsWith('exp') ? 'expense' : '';
      const amount = Number(String(get(columns.amount)).replace(/[$,\s]/g, ''));
      const rawDate = get(columns.date);
      const excelSerial = Number(rawDate);
      const date = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0,10) : (Number.isFinite(excelSerial) && excelSerial > 20000 && excelSerial < 80000 ? new Date(Date.UTC(1899,11,30) + excelSerial * 86400000).toISOString().slice(0,10) : rawDate.slice(0,10));
      if (!type || !Number.isFinite(amount) || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        issues.push({ sheet: sheet.name, row: rowIndex + 1, reason: 'Check type, date (YYYY-MM-DD) and positive amount.' });
        continue;
      }
      accepted.push({
        type, date, amount,
        currency: ['USD','SOS'].includes(get(columns.currency).toUpperCase()) ? get(columns.currency).toUpperCase() : '',
        exchangeRate: Number(String(get(columns.exchangeRate)).replace(/[,\s]/g,'')) || 0,
        walletName: get(columns.wallet), category: get(columns.category) || (type === 'income' ? 'Other Income' : 'Other Expenses'),
        description: get(columns.description), source: get(columns.source), referenceNumber: get(columns.reference), notes: get(columns.notes),
        sourceSheet: sheet.name, sourceRow: rowIndex + 1
      });
    }
  }
  return { records: accepted, issues };
}
