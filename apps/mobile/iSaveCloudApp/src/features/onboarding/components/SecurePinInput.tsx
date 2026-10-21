import React, {useRef} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View} from 'react-native';

type Props = {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  autoFocus?: boolean;
};

export function SecurePinInput({value, onChange, error, autoFocus = false}: Props): React.JSX.Element {
  const inputRef = useRef<TextInput>(null);

  return (
    <View>
      <Pressable onPress={() => inputRef.current?.focus()} style={styles.row}>
        {Array.from({length: 6}).map((_, index) => (
          <View key={index} style={[styles.box, value[index] && styles.boxActive, error && styles.boxError]}>
            <Text style={styles.dot}>{value[index] ? '●' : ''}</Text>
          </View>
        ))}
      </Pressable>

      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={text => onChange(text.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        secureTextEntry
        maxLength={6}
        style={styles.hidden}
        autoFocus={autoFocus}
      />

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {flexDirection: 'row', justifyContent: 'space-between'},
  box: {
    width: 42,
    height: 54,
    borderRadius: 14,
    borderWidth: 1.4,
    borderColor: '#D4DEEC',
    backgroundColor: '#FAFCFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxActive: {borderColor: '#2878FF', backgroundColor: '#EDF4FF'},
  boxError: {borderColor: '#DF4B4B'},
  dot: {color: '#17355E', fontSize: 18, fontWeight: '900'},
  hidden: {position: 'absolute', width: 1, height: 1, opacity: 0},
  error: {marginTop: 8, color: '#DF4B4B', fontSize: 12, fontWeight: '600'},
});
