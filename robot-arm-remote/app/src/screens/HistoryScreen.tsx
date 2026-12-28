import { useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Body, Button, Card, Title } from '../components/ui';
import { saveJson } from '../saveJson';
import { exportAll, exportRun } from '../server/history';
import { EventRow, Reply, Request, Run, RunSummary } from '../server/protocol';
import { actionText, EVENTS, eventText, reasonText, replyText, RESULTS, timeText } from '../server/text';
import { colors, fonts } from '../theme';
import { MachineApi, MachineView } from '../useMachine';

const PAGE = 100;

type Props = { view: MachineView; api: MachineApi };

export function HistoryScreen({ view, api }: Props) {
  const [showing, setShowing] = useState<'runs' | 'events'>('runs');
  const [eventType, setEventType] = useState<string | undefined>();
  const [choosing, setChoosing] = useState(false);
  const [runId, setRunId] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const connected = view.status === 'connected';
  const runs = usePages<RunSummary>(api, connected && showing === 'runs' && runId === null, { type: 'listRuns' });
  const events = usePages<EventRow>(api, connected && showing === 'events' && runId === null, { type: 'listEvents', eventType });

  async function save(name: string, read: () => Promise<unknown>) {
    setMessage(null);
    setExporting(true);
    try {
      await saveJson(name, await read());
    } catch (error) {
      const { code } = error as Reply;
      setMessage(code ? `הייצוא לא הושלם. ${reasonText(code)}` : 'הייצוא לא הושלם');
    }
    setExporting(false);
  }
  const exportButton = (name: string, read: () => Promise<unknown>) => (
    <Button
      style={styles.grow}
      kind="plain"
      label={exporting ? 'מייצא...' : 'ייצוא JSON'}
      disabled={!connected || exporting}
      onPress={() => {
        save(name, read);
      }}
    />
  );
  const failure = message && <Card alert><Body>{message}</Body></Card>;

  if (runId !== null) {
    return (
      <View style={styles.screen}>
        <View style={styles.buttons}>
          <Button style={styles.grow} kind="dark" label="חזרה לרשימה" onPress={() => setRunId(null)} />
          {exportButton(`run-${runId}.json`, () => exportRun(api.ask, runId))}
        </View>
        {failure}
        <RunDetails key={runId} api={api} runId={runId} connected={connected} />
      </View>
    );
  }

  const list = showing === 'runs' ? runs : events;
  return (
    <View style={styles.screen}>
      <View style={styles.buttons}>
        <Button style={styles.grow} kind={showing === 'runs' ? 'dark' : 'plain'} label="הרצות" onPress={() => setShowing('runs')} />
        <Button style={styles.grow} kind={showing === 'events' ? 'dark' : 'plain'} label="אירועים" onPress={() => setShowing('events')} />
      </View>
      <View style={styles.buttons}>
        <Button style={styles.grow} kind="plain" label="רענון" disabled={!connected} onPress={list.reload} />
        {exportButton('history.json', () => exportAll(api.ask))}
      </View>
      {showing === 'events' && (
        <Button kind="plain" label={`סינון: ${eventType ? EVENTS[eventType] : 'הכול'}`} onPress={() => setChoosing(!choosing)} />
      )}
      {failure}
      {list.error && <Card alert><Body>{list.error}</Body></Card>}

      {showing === 'events' && choosing ? (
        <ScrollView contentContainerStyle={styles.types}>
          {[undefined, ...Object.keys(EVENTS)].map((type) => (
            <Button
              key={type ?? ''}
              kind={type === eventType ? 'dark' : 'plain'}
              label={type ? EVENTS[type] : 'הכול'}
              onPress={() => {
                setEventType(type);
                setChoosing(false);
              }}
            />
          ))}
        </ScrollView>
      ) : showing === 'runs' ? (
        <FlatList
          key="runs"
          data={runs.rows}
          keyExtractor={(run) => String(run.id)}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => <RunRow run={item} onOpen={() => setRunId(item.id)} />}
          ListEmptyComponent={runs.rows ? <Card><Title>עוד לא הופעלה אף משימה</Title></Card> : undefined}
          ListFooterComponent={runs.more ? <Button kind="plain" label="עוד" onPress={runs.next} /> : undefined}
        />
      ) : (
        <FlatList
          key="events"
          data={events.rows}
          initialNumToRender={PAGE + 1}
          keyExtractor={(event) => String(event.id)}
          contentContainerStyle={styles.list}
          renderItem={({ item }) => <EventLine event={item} />}
          ListEmptyComponent={events.rows ? <Card><Title>אין אירועים כאלה</Title></Card> : undefined}
          ListFooterComponent={events.more ? <Button kind="plain" label="עוד" onPress={events.next} /> : undefined}
        />
      )}
    </View>
  );
}

// A list that is read page by page, newest first. Read again when the request changes or when it
// becomes active, which includes a reconnection.
function usePages<T extends { id: number }>(
  api: MachineApi, active: boolean, request: Extract<Request, { type: 'listRuns' | 'listEvents' }>,
) {
  const [rows, setRows] = useState<T[]>();
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0); // a slow answer to an earlier request must not replace a newer one

  async function read(old: T[]) {
    const mine = ++latest.current;
    const reply = await api.ask({ ...request, beforeId: old.at(-1)?.id, limit: PAGE });
    if (mine !== latest.current) return;
    setError(reply.ok ? null : replyText(reply));
    if (!reply.ok) return;
    setRows([...old, ...reply.data]);
    setMore(reply.data.length === PAGE);
  }

  const wanted = JSON.stringify(request);
  useEffect(() => {
    if (active) read([]);
  }, [active, wanted]);

  return { rows, more, error, reload: () => { read([]); }, next: () => { read(rows ?? []); } };
}

function RunRow({ run, onOpen }: { run: RunSummary; onOpen: () => void }) {
  const bad = run.result === 'FAILED' || run.result === 'STOPPED';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`הרצה ${run.id}, ${run.taskName}, ${RESULTS[run.result]}`}
      onPress={onOpen}
    >
      <Card>
        <View style={styles.between}>
          <Title style={styles.grow}>{run.taskName}</Title>
          <Title style={bad && styles.bad}>{RESULTS[run.result]}</Title>
        </View>
        {run.reason && <Body>{reasonText(run.reason)}</Body>}
        <Body style={styles.soft}>{`הרצה ${run.id} · ${run.username} · ${timeText(run.startedAt)}`}</Body>
      </Card>
    </Pressable>
  );
}

function EventLine({ event }: { event: EventRow }) {
  const text = eventText(event);
  const color = event.severity === 'error' ? colors.redDark : event.severity === 'warn' ? colors.amber : colors.ink;
  return (
    <View testID="event" accessible accessibilityLabel={`${timeText(event.at)} ${text}`} style={[styles.event, { borderColor: color }]}>
      <Body style={{ color, fontFamily: event.severity === 'info' ? fonts.body : fonts.bold }}>{text}</Body>
      <Body style={styles.time}>{timeText(event.at)}</Body>
    </View>
  );
}

function RunDetails({ api, runId, connected }: { api: MachineApi; runId: number; connected: boolean }) {
  const [run, setRun] = useState<Run | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!connected) return;
    let gone = false;
    exportRun(api.ask, runId)
      .then((data) => {
        if (gone) return;
        setError(null);
        setRun(data.run);
        setEvents(data.events);
      })
      .catch((reply: Reply) => !gone && setError(replyText(reply)));
    return () => {
      gone = true;
    };
  }, [api, runId, connected]);

  if (error) return <Card alert><Body>{error}</Body></Card>;
  if (!run) return <Card><Body>טוען...</Body></Card>;
  return (
    <FlatList
      data={events}
      initialNumToRender={PAGE}
      keyExtractor={(event) => String(event.id)}
      contentContainerStyle={styles.list}
      renderItem={({ item }) => <EventLine event={item} />}
      ListHeaderComponent={
        <Card>
          <Title>{`הרצה ${run.id}: ${run.taskName}`}</Title>
          <Title style={run.result !== 'SUCCEEDED' && styles.bad}>
            {[RESULTS[run.result], run.reason && reasonText(run.reason)].filter(Boolean).join(': ')}
          </Title>
          <Body>{`הפעיל/ה: ${run.username}`}</Body>
          <Body>{`התחלה: ${timeText(run.startedAt)}`}</Body>
          {run.endedAt && <Body>{`סיום: ${timeText(run.endedAt)}`}</Body>}
          {run.lastAction !== null && <Body>{`הפעולה האחרונה: ${run.lastAction} מתוך ${run.actions.length}`}</Body>}
          <Body style={styles.heading}>המשימה כפי שהייתה בהרצה:</Body>
          {run.actions.map((action, index) => <Body key={index}>{`${index + 1}. ${actionText(action)}`}</Body>)}
        </Card>
      }
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 8 },
  buttons: { flexDirection: 'row-reverse', gap: 8 },
  between: { flexDirection: 'row-reverse', gap: 8 },
  grow: { flex: 1 },
  list: { gap: 6, paddingBottom: 8 },
  types: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8, paddingBottom: 8 },
  event: { backgroundColor: colors.key, borderRadius: 8, borderRightWidth: 5, paddingHorizontal: 10, paddingVertical: 5 },
  time: { fontSize: 13, color: colors.soft },
  heading: { fontFamily: fonts.bold, marginTop: 6 },
  soft: { color: colors.soft },
  bad: { color: colors.redDark },
});
