import { Text, TextInput, View } from 'react-native';
import { quotationTermsDefault } from '../services/pos';
import { useCart } from '../store/cart';
import { useDevice } from '../store/device';
import { colors, font, radius, space } from './components';

const label = { color: colors.textMuted, fontSize: font.xs, fontWeight: '700' as const };
const input = {
  marginTop: space.xs, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, padding: space.sm,
  color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' as const,
};

/** Notes and terms & conditions of the quotation being made; terms start from the firm's usual ones. */
export function QuotationTextFields() {
  const notes = useCart((s) => s.notes);
  const terms = useCart((s) => s.terms);
  useDevice((s) => s.info?.settings.invoice); // the usual terms arrive with a sync
  const { setNotes, setTerms } = useCart.getState();
  return (
    <View style={{ gap: space.sm }}>
      <View>
        <Text style={label}>NOTES (printed on the quotation)</Text>
        <TextInput value={notes} onChangeText={setNotes} multiline maxLength={500} placeholder="e.g. Delivery by Friday" placeholderTextColor={colors.textFaint} style={[input, { minHeight: 48 }]} testID="quote-notes" />
      </View>
      <View>
        <Text style={label}>TERMS & CONDITIONS (one per line)</Text>
        <TextInput value={terms ?? quotationTermsDefault()} onChangeText={setTerms} multiline maxLength={2000} placeholder="e.g. Payment: 50% advance, balance on delivery" placeholderTextColor={colors.textFaint} style={[input, { minHeight: 104 }]} testID="quote-terms" />
      </View>
    </View>
  );
}
