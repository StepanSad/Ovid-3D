/** Зберегти Blob файлом: у програмі відкриється звичайне вікно «Зберегти як» */
export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // посилання живе, доки файл не забрали (велику посилку зберігати довго)
  window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
}
