import { EventRow, Reply, Request, Run, RunSummary } from './protocol';

type Ask = (request: Request) => Promise<Reply>;
const EXPORT_PAGE = 500; // the most the server gives at once

// Reads every page of a list, oldest first. Throws the refused reply.
async function readAll<T extends { id: number }>(page: (beforeId?: number) => Promise<Reply>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const reply = await page(rows.at(-1)?.id);
    if (!reply.ok) throw reply;
    rows.push(...reply.data);
    if (reply.data.length < EXPORT_PAGE) return rows.reverse();
  }
}

const readEvents = (ask: Ask, runId?: number) =>
  readAll<EventRow>((beforeId) => ask({ type: 'listEvents', runId, beforeId, limit: EXPORT_PAGE }));

export async function exportRun(ask: Ask, runId: number): Promise<{ run: Run; events: EventRow[] }> {
  const reply = await ask({ type: 'getRun', runId });
  if (!reply.ok) throw reply;
  return { run: reply.data, events: await readEvents(ask, runId) };
}

export async function exportAll(ask: Ask): Promise<{ runs: RunSummary[]; events: EventRow[] }> {
  const runs = await readAll<RunSummary>((beforeId) => ask({ type: 'listRuns', beforeId, limit: EXPORT_PAGE }));
  return { runs, events: await readEvents(ask) };
}
