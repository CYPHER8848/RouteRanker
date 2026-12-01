type CsvCell = string | number | null | undefined;

function encodeCell(value: CsvCell): string {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  // Preserve textual fields as text when a spreadsheet opens the file.
  const safeText = /^\s*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safeText.replaceAll('"', '""') + '"';
}

export function downloadCsv(filename: string, rows: readonly (readonly CsvCell[])[]) {
  const csv = rows.map(row => row.map(encodeCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv, '\r\n'], {type: 'text/csv;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
