import { safeOutputName, FileKitError } from "./core.js";
/** Multi-sheet workbook operations. XLSX is injected to keep the module testable. */
export function listSheets(workbook) { return [...(workbook?.SheetNames || [])]; }
export function exportWorkbook(workbook, XLSX, format = "csv") {
  const sheets = listSheets(workbook);
  if (!sheets.length) throw new FileKitError("EMPTY_WORKBOOK", "The workbook has no worksheets.");
  return sheets.map((name, index) => {
    const sheet = workbook.Sheets[name];
    let content, extension, type;
    if (format === "csv") { content = XLSX.utils.sheet_to_csv(sheet); extension = "csv"; type = "text/csv;charset=utf-8"; }
    else if (format === "json") { content = JSON.stringify(XLSX.utils.sheet_to_json(sheet, { defval: null, raw: false }), null, 2); extension = "json"; type = "application/json"; }
    else if (format === "html") { content = XLSX.utils.sheet_to_html(sheet); extension = "html"; type = "text/html;charset=utf-8"; }
    else throw new FileKitError("UNSUPPORTED_EXPORT", `Unsupported spreadsheet export: ${format}`);
    return { sheet: name, index, name: safeOutputName(name, `sheet-${index + 1}`) + "." + extension, content, type };
  });
}
export function compareWorkbooks(left, right, XLSX) {
  const leftNames = listSheets(left), rightNames = listSheets(right);
  const names = [...new Set([...leftNames, ...rightNames])];
  return names.map(name => {
    const a = left.Sheets[name], b = right.Sheets[name];
    if (!a || !b) return { sheet: name, status: "missing", left: !!a, right: !!b, differences: [] };
    const rowsA = XLSX.utils.sheet_to_json(a, { header: 1, defval: null, raw: false });
    const rowsB = XLSX.utils.sheet_to_json(b, { header: 1, defval: null, raw: false });
    const differences = [];
    for (let row = 0; row < Math.max(rowsA.length, rowsB.length); row++) {
      const x = rowsA[row] || [], y = rowsB[row] || [];
      for (let col = 0; col < Math.max(x.length, y.length); col++) {
        if (JSON.stringify(x[col] ?? null) !== JSON.stringify(y[col] ?? null))
          differences.push({ row: row + 1, column: col + 1, left: x[col] ?? null, right: y[col] ?? null });
      }
    }
    return { sheet: name, status: differences.length ? "different" : "equal", differences };
  });
}

/** Combine every sheet from every parsed source workbook into one XLSX file. */
export function combineWorkbooks(sources,XLSX,{maxSheets=1000}={}){
 if(!Array.isArray(sources)||sources.length<1)throw new FileKitError("NO_FILES","Choose at least one workbook.");
 const combined=XLSX.utils.book_new(),used=new Set();let count=0;
 const uniqueName=candidate=>{
  const base=String(candidate).replace(/[\\/?*\[\]:]/g," ").replace(/^'+|'+$/g,"").trim().slice(0,31)||"Sheet";
  let name=base,index=2;while(used.has(name.toLowerCase())){const suffix="_"+index++;name=base.slice(0,31-suffix.length)+suffix;}used.add(name.toLowerCase());return name;
 };
 for(const source of sources){for(const originalName of source.workbook.SheetNames){count++;if(count>maxSheets)throw new FileKitError("SHEET_LIMIT","Combined workbook contains too many worksheets.",{maxSheets});const base=source.name.replace(/\.[^.]+$/,"");const name=uniqueName(base+"_"+originalName);XLSX.utils.book_append_sheet(combined,source.workbook.Sheets[originalName],name);}}
 if(!count)throw new FileKitError("EMPTY_WORKBOOK","No worksheets were found in the selected files.");
 return XLSX.write(combined,{type:"array",bookType:"xlsx",cellDates:true});
}

/** Remove repeated data rows while preserving first occurrence and source order. */
export function removeDuplicateRows(rows) {
  if (!Array.isArray(rows)) throw new FileKitError("INVALID_ROWS", "Spreadsheet rows must be an array.");
  const seen = new Set();
  const output = [];
  let removed = 0;
  for (const row of rows) {
    const key = JSON.stringify(row, (_key, value) => value instanceof Date ? value.toISOString() : value);
    if (seen.has(key)) { removed++; continue; }
    seen.add(key); output.push(row);
  }
  return { rows: output, removed };
}

/** Split row arrays by a header name or zero-based column index. */
export function splitRowsByColumn(rows, column) {
  if (!Array.isArray(rows) || rows.length < 2) throw new FileKitError("INSUFFICIENT_ROWS", "A header and at least one data row are required.");
  const headers = rows[0].map(value => String(value ?? ""));
  const index = Number.isInteger(column) ? column : headers.findIndex(header => header.trim().toLowerCase() === String(column).trim().toLowerCase());
  if (index < 0 || index >= headers.length) throw new FileKitError("COLUMN_NOT_FOUND", "The requested split column was not found.", { column, headers });
  const groups = new Map();
  for (const row of rows.slice(1)) {
    const key = String(row[index] ?? "").trim() || "Blank";
    const group = groups.get(key) || [rows[0]];
    group.push(row); groups.set(key, group);
  }
  return [...groups.entries()].map(([value, groupedRows]) => ({ value, rows: groupedRows }));
}
