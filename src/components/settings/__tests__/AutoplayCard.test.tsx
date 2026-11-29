jest.mock('../../../store/persistence/kvStorage', () =>
  require('../../../store/persistence/__mocks__/kvStorage'),
);

jest.mock('../../../hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      primary: '#ff6600',
      textPrimary: '#ffffff',
      textSecondary: '#888888',
      label: '#aaaaaa',
      border: '#333333',
      card: '#1e1e1e',
    },
  }),
}));

import { fireEvent, render, screen } from '@testing-library/react-native';

import { AutoplayCard } from '../AutoplayCard';
import { playbackSettingsStore } from '../../../store/playbackSettingsStore';

describe('AutoplayCard', () => {
  beforeEach(() => {
    playbackSettingsStore.setState({ autoplayEnabled: false });
  });

  it('renders the section title, toggle label, and hint', () => {
    render(<AutoplayCard />);
    expect(screen.getByText('Autoplay')).toBeTruthy();
    expect(screen.getByText('Continue with similar songs')).toBeTruthy();
    expect(
      screen.getByText('Automatically add similar songs when your queue reaches the end.'),
    ).toBeTruthy();
    const toggle = screen.getByTestId('autoplay-toggle');
    expect(toggle.props.value ?? toggle.props.on).toBe(false);
  });

  it('toggling the switch updates autoplayEnabled in playbackSettingsStore', () => {
    render(<AutoplayCard />);
    const toggle = screen.getByTestId('autoplay-toggle');

    fireEvent(toggle, 'valueChange', true);
    expect(playbackSettingsStore.getState().autoplayEnabled).toBe(true);

    fireEvent(toggle, 'valueChange', false);
    expect(playbackSettingsStore.getState().autoplayEnabled).toBe(false);
  });
});
