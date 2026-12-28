export async function saveJson(name: string, data: unknown): Promise<void> {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Not at once: the browser may not have started reading it yet.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
