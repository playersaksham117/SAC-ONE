import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text } from 'react-native';
import { colors } from './components';

/** Small pill switch: print an item (or every item) as its SKU only on the bill. */
export function SkuPill({ on, label, onPress, hint, testID }: { on: boolean; label: string; onPress: () => void; hint: string; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={hint}
      testID={testID}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 4, height: 26, paddingHorizontal: 10, borderRadius: 999, borderWidth: 1,
        borderColor: on ? colors.primary : colors.border,
        backgroundColor: on ? colors.primary : pressed ? colors.primarySoft : colors.surface,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <Ionicons name={on ? 'checkmark-circle' : 'barcode-outline'} size={14} color={on ? '#fff' : colors.textMuted} />
      <Text style={{ fontSize: 11, fontWeight: '800', letterSpacing: 0.5, color: on ? '#fff' : colors.textMuted }}>{label}</Text>
    </Pressable>
  );
}
