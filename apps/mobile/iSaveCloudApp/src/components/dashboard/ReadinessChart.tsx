import React, {useState} from 'react';
import {LayoutAnimation, Pressable, StyleSheet, Text, View} from 'react-native';
import {Ionicons} from '@expo/vector-icons';
import {colors} from '../../theme/dashboard.theme';
import {useI18n} from '../../i18n/I18nProvider';

type Item = {id: string; label: string; complete: boolean};
type Pick = 'good' | 'bad' | null;

const SIZE = 120; // diameter of the whole chart
const HOLE = 20; // radius of the navy centre
const LINE_END = SIZE + 24; // where the callout lines stop and their labels begin
const ANGLE = (35 * Math.PI) / 180;
const NAVY = '#24497A';

/**
 * Recovery Readiness as concentric rings: the amber band is what is working (its thickness is the "good" share), the red band inside it is what is missing
 * (the "bad" share), around a navy centre. Each ring has a callout line and label ("63% | Good", "37% | Bad"). Tap a ring, or its label, to open the list of
 * protections it stands for; tap it again (or the centre) to close the list. Drawn with plain round views, so there is no chart library to ship.
 */
export function ReadinessChart({score, label, items}: {score: number; label: string; items: Item[]}) {
  const {t} = useI18n();
  const [pick, setPick] = useState<Pick>(null);
  const good = Math.max(0, Math.min(100, Math.round(score)));
  const bad = 100 - good;
  const on = items.filter(item => item.complete);
  const off = items.filter(item => !item.complete);

  const select = (next: Pick) => {
    try { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut); } catch { /* animation is a nicety */ }
    setPick(current => (next === null || current === next ? null : next));
  };

  const radius = SIZE / 2;
  const redOuter = HOLE + (radius - HOLE) * (bad / 100); // the red band takes its share of the space between the centre and the amber band
  const amberMid = (radius + redOuter) / 2;
  const redMid = (redOuter + HOLE) / 2;
  const goodPoint = {x: radius + amberMid * Math.cos(ANGLE), y: radius - amberMid * Math.sin(ANGLE)};
  const badPoint = {x: radius + redMid * Math.cos(ANGLE), y: radius + redMid * Math.sin(ANGLE)};

  const dim = (which: Exclude<Pick, null>) => (pick !== null && pick !== which ? 0.45 : 1);
  const ring = (which: Exclude<Pick, null>) => (pick === which ? styles.picked : null);
  const shown = pick === 'good' ? on : pick === 'bad' ? off : [];

  return (
    <View>
      <View style={styles.chart}>
        {/* outer disc = the amber "good" band */}
        <Pressable
          accessibilityLabel={`${label}, ${good} percent. Show the protections that are on`}
          accessibilityRole="button"
          onPress={() => select('good')}
          style={[styles.disc, {width: SIZE, height: SIZE, borderRadius: radius, left: 0, top: 0, backgroundColor: colors.warning, opacity: dim('good')}, ring('good')]}
        />
        {/* red disc = the "bad" band */}
        <Pressable
          accessibilityLabel={`Bad, ${bad} percent. Show what is missing`}
          accessibilityRole="button"
          onPress={() => select('bad')}
          style={[styles.disc, {width: redOuter * 2, height: redOuter * 2, borderRadius: redOuter, left: radius - redOuter, top: radius - redOuter, backgroundColor: colors.danger, opacity: dim('bad')}, ring('bad')]}
        />
        {/* navy centre: closes the list */}
        <Pressable
          accessibilityLabel="Close the list"
          accessibilityRole="button"
          onPress={() => select(null)}
          style={[styles.disc, {width: HOLE * 2, height: HOLE * 2, borderRadius: HOLE, left: radius - HOLE, top: radius - HOLE, backgroundColor: NAVY}]}
        />

        {/* callout lines, each ending in a dot on its ring */}
        <View pointerEvents="none" style={[styles.line, {left: goodPoint.x, top: goodPoint.y - 0.5, width: LINE_END - goodPoint.x}]} />
        <View pointerEvents="none" style={[styles.dot, {left: goodPoint.x - 3, top: goodPoint.y - 3}]} />
        <View pointerEvents="none" style={[styles.line, {left: badPoint.x, top: badPoint.y - 0.5, width: LINE_END - badPoint.x}]} />
        <View pointerEvents="none" style={[styles.dot, {left: badPoint.x - 3, top: badPoint.y - 3}]} />

        <Pressable onPress={() => select('good')} style={[styles.callout, {top: goodPoint.y - 12, opacity: dim('good')}]}>
          <Text style={styles.calloutTitle}>{good}% | {label}</Text>
          <Text style={styles.calloutSub}>{on.length} of {items.length} on</Text>
        </Pressable>
        <Pressable onPress={() => select('bad')} style={[styles.callout, {top: badPoint.y - 12, opacity: dim('bad')}]}>
          <Text style={styles.calloutTitle}>{bad}% | Bad</Text>
          <Text style={styles.calloutSub}>{off.length} to fix</Text>
        </Pressable>
      </View>

      {pick === null ? (
        <Text style={styles.hint}>Tap a ring to see what is on and what is missing.</Text>
      ) : (
        <View style={styles.panel}>
          <Text style={styles.panelTitle}>{pick === 'good' ? 'Protections that are on' : t('m.recoveryScoreCard.addMoreProtectionLayers')}</Text>
          {shown.length ? shown.map(item => (
            <View key={item.id} style={styles.row}>
              <Ionicons name={item.complete ? 'checkmark-circle' : 'alert-circle-outline'} size={16} color={item.complete ? colors.success : colors.warning} />
              <Text style={styles.rowText}>{item.label}</Text>
            </View>
          )) : <Text style={styles.rowText}>{pick === 'good' ? 'Nothing is on yet.' : 'Nothing is missing. Every protection is on.'}</Text>}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chart: {height: SIZE, width: LINE_END + 6 + 96, alignSelf: 'center', marginTop: 8},
  disc: {position: 'absolute'},
  picked: {borderWidth: 2, borderColor: '#ffffff'},
  line: {position: 'absolute', height: 1, backgroundColor: colors.textSecondary},
  dot: {position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: '#ffffff', borderWidth: 1, borderColor: colors.textSecondary},
  callout: {position: 'absolute', left: LINE_END + 6, right: 0},
  calloutTitle: {color: colors.text, fontSize: 14, fontWeight: '900'},
  calloutSub: {color: colors.textMuted, fontSize: 10, marginTop: 1},
  hint: {color: colors.textMuted, fontSize: 10, marginTop: 6, textAlign: 'center'},
  panel: {marginTop: 8, paddingTop: 6, borderTopWidth: 1, borderTopColor: colors.border, gap: 2},
  panelTitle: {color: colors.textSecondary, fontSize: 11, marginBottom: 2},
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 18},
  rowText: {marginLeft: 6, color: colors.textSecondary, fontSize: 11},
});
