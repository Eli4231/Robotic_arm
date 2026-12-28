import { File, Paths } from 'expo-file-system';
import { shareAsync } from 'expo-sharing';

// Writes a file and opens the share sheet, to save it or send it. (On the web: saveJson.web.ts.)
export async function saveJson(name: string, data: unknown): Promise<void> {
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(JSON.stringify(data, null, 2));
  await shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json' });
}
