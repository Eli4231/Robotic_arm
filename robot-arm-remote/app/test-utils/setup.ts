jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

// Where each key is on the screen; test renderers can't measure views.
jest.mock('../src/measure', () => ({
  measureInPage: (view: any, done: (rect: object) => void) => {
    const positions: Record<string, [number, number]> = {
      'arrow-up': [100, 0], 'arrow-left': [0, 100], 'arrow-right': [200, 100], 'arrow-down': [100, 200],
      'arrow-rollLeft': [0, 300], 'arrow-rollRight': [200, 300], 'arrow-clawOpen': [0, 400], 'arrow-clawClose': [200, 400],
      stop: [100, 600],
    };
    const [x, y] = positions[view.props.testID];
    done({ x, y, width: 90, height: 80 });
  },
}));
