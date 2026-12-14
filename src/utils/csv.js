'use strict';

function escapeCell(value) {
  const str = String(value ?? '');
  if (/[",\n;\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCSV(headers, rows) {
  const allRows = [headers, ...rows];
  return '\uFEFF' + allRows.map((row) => row.map(escapeCell).join(',')).join('\n');
}

module.exports = {
  toCSV
};