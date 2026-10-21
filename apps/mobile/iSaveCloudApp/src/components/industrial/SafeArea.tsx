// Real safe-area insets (status bar, notch, gesture/3-button bar). They are 0 where the
// system already keeps the app clear of those areas, and correct where it does not
// (edge-to-edge Android 15+, iOS notch), so layouts never need hard-coded padding.
export {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
