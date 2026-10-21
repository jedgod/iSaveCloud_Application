import React from 'react';
import {Platform, SafeAreaView as NativeSafeAreaView} from 'react-native';

type IndustrialSafeAreaProps = React.ComponentProps<typeof NativeSafeAreaView> & {
  edges?: ReadonlyArray<'top' | 'right' | 'bottom' | 'left'>;
};

export function SafeAreaView({edges: _edges, ...props}: IndustrialSafeAreaProps): React.JSX.Element {
  return <NativeSafeAreaView {...props} />;
}

export function useSafeAreaInsets() {
  // Android's standard 3-button navigation bar is ~48dp tall (taller than the
  // ~24dp gesture-nav strip this previously assumed). Under-reporting this
  // leaves the bottom nav's rightmost tabs rendered partly behind the real
  // system bar, so their taps land on system UI / whatever is behind the app
  // instead of the app's own buttons.
  return {top: 0, right: 0, bottom: Platform.OS === 'android' ? 48 : 0, left: 0};
}
