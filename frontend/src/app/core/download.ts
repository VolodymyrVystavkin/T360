export function downloadText(contents: string, filename: string, type: string) {
  downloadBlob(new Blob([contents], { type }), filename);
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function csv(rows: (string | number | null | undefined)[][]) {
  return rows
    .map((row) =>
      row
        .map((cell) => {
          if (cell === null || cell === undefined) return '';
          if (typeof cell === 'number') return cell.toString();
          const literal = /^\s*[=+@-]/.test(cell) ? "'" + cell : cell;
          return '"' + literal.replaceAll('"', '""') + '"';
        })
        .join(','),
    )
    .join('\r\n');
}
