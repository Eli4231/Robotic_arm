import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Step } from '../server/guide';
import { colors } from '../theme';
import { MachineApi, MachineView } from '../useMachine';
import { Body, Button, Card, Title } from './ui';

type Props = { step: Step; view: MachineView; api: MachineApi };

// Says what blocks the work and offers the one action that moves it forward.
export function NextStep({ step, view, api }: Props) {
  const { title, text, alert, button } = step;
  if (button?.request.type === 'confirm') {
    // The key closes the confirmation when the situation that was read has changed.
    return <Confirm key={button.request.confirmId} step={step} view={view} api={api} />;
  }
  return (
    <Card alert={alert}>
      <Title>{title}</Title>
      {text && <Body>{text}</Body>}
      {button && <Button label={button.label} disabled={view.pending} onPress={() => api.act(button.request)} />}
    </Card>
  );
}

function Confirm({ step, view, api }: Props) {
  const [reading, setReading] = useState(false);
  if (!reading) {
    return (
      <Card>
        <Title>{step.title}</Title>
        <Body>{step.text}</Body>
        <Button label={step.button!.label} onPress={() => setReading(true)} />
      </Card>
    );
  }
  const known = view.machine?.positionKnown ?? false;
  return (
    <Card alert={!known}>
      <Title>האזור פנוי, אין ידיים ליד הזרוע, ומצב הזרוע נבדק</Title>
      {known ? (
        <Body>הזרוע תישאר במקומה.</Body>
      ) : (
        <Body style={styles.warning}>
          המיקום לא ידוע. אחרי האישור הזרוע תעבור לתנוחת הבית, וזו עלולה להיות תנועה מהירה ופתאומית. התרחקו מהזרוע.
        </Body>
      )}
      <Button label="אישור והפעלה" disabled={view.pending} onPress={() => api.act(step.button!.request)} />
      <Button label="ביטול" kind="plain" onPress={() => setReading(false)} />
    </Card>
  );
}

const styles = StyleSheet.create({ warning: { color: colors.redDark } });
