import * as Clipboard from 'expo-clipboard';
import {
  Alert,
  Image,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  type SymptomAssessment,
  type SymptomUrgency,
  useVehicleEvidence,
} from '../context/VehicleEvidenceContext';

const COLORS = {
  panel: '#121C24',
  border: '#26343D',
  text: '#F3F6F2',
  muted: '#96A4A8',
  green: '#B8F36B',
  red: '#FF6B6B',
  amber: '#FFBF69',
};

const MECHANIC_QUESTIONS = [
  'What should be inspected first based on these observations?',
  'Which findings require prompt attention, and which can be monitored?',
  'What diagnostic checks should be completed before authorizing repairs?',
];

type ReportTextInput = {
  vehicle: string;
  symptom: string;
  timing: string;
  recentChanges: string;
  assessment: SymptomAssessment;
  engineSummary?: string;
  engineParts?: string[];
  dashboardSummary?: string;
  dashboardLights?: string[];
  createdAt: string;
};

export default function MechanicReport({
  onOpenSymptoms,
}: {
  onOpenSymptoms: () => void;
}) {
  const {
    engineEvidence,
    dashboardEvidence,
    symptomReport,
  } = useVehicleEvidence();

  if (!symptomReport) {
    return (
      <View>
        <Text style={styles.eyebrow}>
          MECHANIC HANDOFF
        </Text>

        <Text style={styles.title}>
          Report not ready
        </Text>

        <Text style={styles.body}>
          Complete the guided symptom check to create
          a report combining your observations and
          saved scan evidence.
        </Text>

        <View style={styles.emptyCard}>
          <Text style={styles.emptyIcon}>▤</Text>

          <Text style={styles.emptyTitle}>
            No symptom assessment yet
          </Text>

          <Text style={styles.emptyText}>
            Your completed report will appear here
            for copying or sharing with a mechanic.
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open symptom checker"
          style={styles.primaryButton}
          onPress={onOpenSymptoms}
        >
          <Text style={styles.primaryButtonText}>
            Open symptom checker
          </Text>

          <Text style={styles.buttonIcon}>→</Text>
        </Pressable>
      </View>
    );
  }

  const {
    vehicle,
    symptom,
    timing,
    recentChanges,
    assessment,
    createdAt,
  } = symptomReport;

  const reportText = buildReportText({
    vehicle,
    symptom,
    timing,
    recentChanges,
    assessment,
    engineSummary: engineEvidence?.summary,
    engineParts: engineEvidence?.parts.map(
      (part) => part.name,
    ),
    dashboardSummary:
      dashboardEvidence?.result?.summary,
    dashboardLights:
      dashboardEvidence?.result?.lights.map(
        (light) =>
          `${light.name} (${light.color})`,
      ),
    createdAt,
  });

  const copyReport = async () => {
    try {
      await Clipboard.setStringAsync(reportText);

      Alert.alert(
        'Report copied',
        'The mechanic-ready report was copied to your clipboard.',
      );
    } catch (error) {
      Alert.alert(
        'Could not copy report',
        error instanceof Error
          ? error.message
          : 'Please try again.',
      );
    }
  };

  const shareReport = async () => {
    try {
      await Share.share({
        title: 'AutoSense mechanic report',
        message: reportText,
      });
    } catch (error) {
      Alert.alert(
        'Could not share report',
        error instanceof Error
          ? error.message
          : 'Please try again.',
      );
    }
  };

  return (
    <View>
      <Text style={styles.eyebrow}>
        MECHANIC HANDOFF
      </Text>

      <Text style={styles.title}>
        Mechanic-ready report
      </Text>

      <Text style={styles.body}>
        Review this summary, then copy or share it
        with a qualified mechanic.
      </Text>

      <View
        style={[
          styles.urgencyCard,
          {
            borderColor: urgencyColor(
              assessment.urgency,
            ),
          },
        ]}
      >
        <View
          style={[
            styles.urgencyDot,
            {
              backgroundColor: urgencyColor(
                assessment.urgency,
              ),
            },
          ]}
        />

        <View style={styles.urgencyCopy}>
          <Text style={styles.urgencyLabel}>
            {urgencyLabel(assessment.urgency)}
          </Text>

          <Text style={styles.summary}>
            {assessment.summary}
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>
          DRIVER REPORT
        </Text>

        <Detail
          label="Vehicle"
          value={vehicle || 'Not provided'}
        />

        <Detail
          label="Symptom"
          value={symptom}
        />

        <Detail
          label="When it happens"
          value={timing}
        />

        <Detail
          label="Recent work or changes"
          value={
            recentChanges || 'None reported'
          }
        />
      </View>

      {(engineEvidence || dashboardEvidence) && (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>
            SAVED SCAN EVIDENCE
          </Text>

          {engineEvidence && (
            <ScanEvidence
              title="Engine-bay scan"
              imageUri={engineEvidence.photo.uri}
              summary={engineEvidence.summary}
              detail={
                engineEvidence.parts.length
                  ? engineEvidence.parts
                      .map((part) => part.name)
                      .join(', ')
                  : 'No labeled parts'
              }
            />
          )}

          {dashboardEvidence && (
            <ScanEvidence
              title="Dashboard scan"
              imageUri={
                dashboardEvidence.photo.uri
              }
              summary={
                dashboardEvidence.result
                  ?.summary ||
                'Dashboard image saved without completed results.'
              }
              detail={
                dashboardEvidence.result?.lights
                  .length
                  ? dashboardEvidence.result.lights
                      .map(
                        (light) =>
                          `${light.name} (${light.color})`,
                      )
                      .join(', ')
                  : 'No identified lights'
              }
            />
          )}
        </View>
      )}

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>
          EVIDENCE CONSIDERED
        </Text>

        {assessment.evidenceReview.map(
          (item, index) => (
            <View
              key={`${item.source}-${index}`}
              style={styles.listRow}
            >
              <View
                style={[
                  styles.bullet,
                  item.relevance ===
                    'reviewed_not_relevant' &&
                    styles.neutralBullet,
                ]}
              />

              <Text style={styles.listText}>
                <Text style={styles.bold}>
                  {item.source}:{' '}
                </Text>

                {item.observation}

                {item.relevance ===
                  'reviewed_not_relevant' && (
                  <Text style={styles.mutedItalic}>
                    {' '}
                    Reviewed, but not relevant to
                    this assessment.
                  </Text>
                )}
              </Text>
            </View>
          ),
        )}
      </View>

      <ReportSection
        title="POSSIBLE AREAS TO DISCUSS"
        items={assessment.possibleCauses}
      />

      <ReportSection
        title="SAFE NEXT STEPS"
        items={assessment.safeNextSteps}
      />

      <ReportSection
        title="TELL THE MECHANIC"
        items={assessment.mechanicNotes}
      />

      <ReportSection
        title="QUESTIONS TO ASK"
        items={MECHANIC_QUESTIONS}
      />

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share mechanic report"
          style={styles.primaryButton}
          onPress={() => void shareReport()}
        >
          <Text style={styles.primaryButtonText}>
            Share report
          </Text>

          <Text style={styles.buttonIcon}>↗</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Copy mechanic report"
          style={styles.secondaryButton}
          onPress={() => void copyReport()}
        >
          <Text style={styles.secondaryButtonText}>
            Copy report
          </Text>

          <Text style={styles.secondaryButtonIcon}>
            ▣
          </Text>
        </Pressable>
      </View>

      <Text style={styles.disclaimer}>
        This report contains general AI-supported
        observations, not a confirmed diagnosis.
        Photos remain in this app session; the Share
        button sends the written report.
      </Text>
    </View>
  );
}

function ScanEvidence({
  title,
  imageUri,
  summary,
  detail,
}: {
  title: string;
  imageUri: string;
  summary: string;
  detail: string;
}) {
  return (
    <View style={styles.scanEvidence}>
      <Image
        accessible
        accessibilityLabel={`${title} photograph`}
        source={{ uri: imageUri }}
        style={styles.scanImage}
        resizeMode="cover"
      />

      <View style={styles.scanCopy}>
        <Text style={styles.scanTitle}>
          {title}
        </Text>

        <Text style={styles.scanSummary}>
          {summary}
        </Text>

        <Text style={styles.scanDetail}>
          {detail}
        </Text>
      </View>
    </View>
  );
}

function Detail({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>
        {label}
      </Text>

      <Text style={styles.detailValue}>
        {value}
      </Text>
    </View>
  );
}

function ReportSection({
  title,
  items,
}: {
  title: string;
  items: string[];
}) {
  if (!items.length) {
    return null;
  }

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>
        {title}
      </Text>

      {items.map((item, index) => (
        <View
          key={`${title}-${item}-${index}`}
          style={styles.listRow}
        >
          <View style={styles.bullet} />

          <Text style={styles.listText}>
            {item}
          </Text>
        </View>
      ))}
    </View>
  );
}

function urgencyLabel(
  urgency: SymptomUrgency,
) {
  if (urgency === 'stop_safely') {
    return 'Stop safely';
  }

  if (urgency === 'service_soon') {
    return 'Schedule service soon';
  }

  return 'Monitor and document';
}

function urgencyColor(
  urgency: SymptomUrgency,
) {
  if (urgency === 'stop_safely') {
    return COLORS.red;
  }

  if (urgency === 'service_soon') {
    return COLORS.amber;
  }

  return COLORS.green;
}

function buildReportText({
  vehicle,
  symptom,
  timing,
  recentChanges,
  assessment,
  engineSummary,
  engineParts,
  dashboardSummary,
  dashboardLights,
  createdAt,
}: ReportTextInput) {
  const formatList = (items: string[]) =>
    items.length
      ? items
          .map((item) => `- ${item}`)
          .join('\n')
      : '- None recorded';

  const evidence =
    assessment.evidenceReview.length > 0
      ? assessment.evidenceReview
          .map(
            (item) =>
              `- ${item.source} [${
                item.relevance === 'used'
                  ? 'Used'
                  : 'Reviewed; not relevant'
              }]: ${item.observation}`,
          )
          .join('\n')
      : '- None recorded';

  return `AUTOSENSE MECHANIC-READY REPORT

Created: ${new Date(createdAt).toLocaleString()}
Vehicle: ${vehicle || 'Not provided'}

DRIVER REPORT
Symptom: ${symptom}
When it happens: ${timing}
Recent work or changes: ${
    recentChanges || 'None reported'
  }

URGENCY
${urgencyLabel(assessment.urgency)}

SUMMARY
${assessment.summary}

EVIDENCE CONSIDERED
${evidence}

ENGINE-BAY SCAN
${engineSummary || 'No engine-bay scan included'}
Visible labeled parts:
${formatList(engineParts || [])}

DASHBOARD SCAN
${dashboardSummary || 'No dashboard scan included'}
Identified lights:
${formatList(dashboardLights || [])}

POSSIBLE AREAS TO DISCUSS
${formatList(assessment.possibleCauses)}

SAFE NEXT STEPS
${formatList(assessment.safeNextSteps)}

TELL THE MECHANIC
${formatList(assessment.mechanicNotes)}

QUESTIONS TO ASK
${formatList(MECHANIC_QUESTIONS)}

AutoSense provides general AI-supported observations, not a confirmed diagnosis.`;
}

const styles = StyleSheet.create({
  eyebrow: {
    color: COLORS.green,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 2,
    marginBottom: 14,
  },
  title: {
    color: COLORS.text,
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -0.8,
  },
  body: {
    color: COLORS.muted,
    fontSize: 14,
    lineHeight: 21,
    marginTop: 12,
    marginBottom: 18,
  },
  emptyCard: {
    backgroundColor: COLORS.panel,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 22,
    alignItems: 'center',
    marginBottom: 18,
  },
  emptyIcon: {
    color: COLORS.green,
    fontSize: 34,
  },
  emptyTitle: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: '800',
    marginTop: 10,
  },
  emptyText: {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
    marginTop: 7,
  },
  urgencyCard: {
    backgroundColor: COLORS.panel,
    borderWidth: 1,
    borderRadius: 14,
    padding: 15,
    flexDirection: 'row',
    marginBottom: 13,
  },
  urgencyDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 5,
    marginRight: 11,
  },
  urgencyCopy: {
    flex: 1,
  },
  urgencyLabel: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: '800',
  },
  summary: {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 7,
  },
  card: {
    backgroundColor: COLORS.panel,
    borderRadius: 14,
    padding: 14,
    marginBottom: 13,
  },
  sectionTitle: {
    color: COLORS.green,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 7,
  },
  detail: {
    paddingVertical: 7,
  },
  detailLabel: {
    color: COLORS.muted,
    fontSize: 9,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.7,
  },
  detailValue: {
    color: COLORS.text,
    fontSize: 12,
    lineHeight: 18,
    marginTop: 3,
  },
  scanEvidence: {
    borderTopColor: COLORS.border,
    borderTopWidth: 1,
    paddingTop: 12,
    marginTop: 7,
  },
  scanImage: {
    width: '100%',
    height: 140,
    borderRadius: 11,
    backgroundColor: '#0A1118',
  },
  scanCopy: {
    marginTop: 9,
  },
  scanTitle: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '800',
  },
  scanSummary: {
    color: COLORS.muted,
    fontSize: 11,
    lineHeight: 17,
    marginTop: 4,
  },
  scanDetail: {
    color: COLORS.text,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 5,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 8,
  },
  bullet: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.green,
    marginTop: 6,
    marginRight: 10,
  },
  neutralBullet: {
    backgroundColor: COLORS.muted,
  },
  listText: {
    color: COLORS.text,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  bold: {
    fontWeight: '800',
  },
  mutedItalic: {
    color: COLORS.muted,
    fontStyle: 'italic',
  },
  actions: {
    gap: 10,
    marginTop: 3,
  },
  primaryButton: {
    backgroundColor: COLORS.green,
    minHeight: 52,
    borderRadius: 14,
    paddingHorizontal: 17,
    flexDirection: 'row',
    alignItems: 'center',
  },
  primaryButtonText: {
    color: '#152013',
    fontSize: 14,
    fontWeight: '800',
    flex: 1,
  },
  buttonIcon: {
    color: '#152013',
    fontSize: 22,
    fontWeight: '700',
  },
  secondaryButton: {
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.panel,
    paddingHorizontal: 17,
    flexDirection: 'row',
    alignItems: 'center',
  },
  secondaryButtonText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '700',
    flex: 1,
  },
  secondaryButtonIcon: {
    color: COLORS.green,
    fontSize: 18,
  },
  disclaimer: {
    color: '#718084',
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 18,
  },
});