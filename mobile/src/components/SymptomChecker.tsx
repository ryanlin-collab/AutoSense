import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  type EvidenceReview,
  type SymptomAssessment,
  useVehicleEvidence,
} from '../context/VehicleEvidenceContext';

type Urgency = SymptomAssessment['urgency'];

type OpenRouterResponse = {
  error?: {
    message?: string;
  };
  choices?: {
    message?: {
      content?:
        | string
        | { text?: string }[]
        | null;
      refusal?: string;
    };
  }[];
};

type UserContent =
  | {
      type: 'text';
      text: string;
    }
  | {
      type: 'image_url';
      image_url: {
        url: string;
      };
    };

const MODEL_ID = 'google/gemini-3.8-flash';

const OPENROUTER_URL =
  'https://openrouter.ai/api/v1/chat/completions';

const OPENROUTER_API_KEY =
  process.env.EXPO_PUBLIC_OPENROUTER_API_KEY?.trim() ??
  '';

const COLORS = {
  panel: '#121C24',
  border: '#26343D',
  text: '#F3F6F2',
  muted: '#96A4A8',
  green: '#B8F36B',
  red: '#FF6B6B',
  amber: '#FFBF69',
};

const ASSESSMENT_SCHEMA = {
  type: 'json_schema',
  json_schema: {
    name: 'vehicle_symptom_assessment',
    strict: true,
    schema: {
      type: 'object',
      properties: {
        summary: {
          type: 'string',
        },
        urgency: {
          type: 'string',
          enum: [
            'stop_safely',
            'service_soon',
            'monitor',
          ],
        },
        evidenceReview: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              source: {
                type: 'string',
                enum: [
                  'User report',
                  'Engine-bay scan',
                  'Dashboard scan',
                ],
              },
              relevance: {
                type: 'string',
                enum: [
                  'used',
                  'reviewed_not_relevant',
                ],
              },
              observation: {
                type: 'string',
              },
            },
            required: [
              'source',
              'relevance',
              'observation',
            ],
            additionalProperties: false,
          },
        },
        possibleCauses: {
          type: 'array',
          items: {
            type: 'string',
          },
        },
        safeNextSteps: {
          type: 'array',
          items: {
            type: 'string',
          },
        },
        mechanicNotes: {
          type: 'array',
          items: {
            type: 'string',
          },
        },
      },
      required: [
        'summary',
        'urgency',
        'evidenceReview',
        'possibleCauses',
        'safeNextSteps',
        'mechanicNotes',
      ],
      additionalProperties: false,
    },
  },
};

const QUICK_SYMPTOMS = [
  'Strange noise',
  'Pulling or drifting',
  'Starting issue',
  'Vibration',
];

export default function SymptomChecker({
  onOpenReport,
}: {
  onOpenReport: () => void;
}) {
  const {
    engineEvidence,
    dashboardEvidence,
    setSymptomReport,
  } = useVehicleEvidence();

  const [vehicle, setVehicle] = useState('');
  const [symptom, setSymptom] = useState('');
  const [timing, setTiming] = useState('');
  const [recentChanges, setRecentChanges] =
    useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] =
    useState<SymptomAssessment | null>(null);

  const assessSymptoms = async () => {
    const trimmedVehicle = vehicle.trim();
    const trimmedSymptom = symptom.trim();
    const trimmedTiming = timing.trim();
    const trimmedRecentChanges =
      recentChanges.trim();

    if (!trimmedSymptom || !trimmedTiming) {
      Alert.alert(
        'Add a little more detail',
        'Describe the symptom and when it happens.',
      );
      return;
    }

    if (!OPENROUTER_API_KEY) {
      Alert.alert(
        'OpenRouter key not configured',
        'Add EXPO_PUBLIC_OPENROUTER_API_KEY to mobile/.env.local, then restart Expo.',
      );
      return;
    }

    setLoading(true);
    setResult(null);

    try {
      const engineParts =
        engineEvidence?.parts
          .map((part) => part.name)
          .join(', ') ||
        'No labeled parts saved';

      const dashboardLights =
        dashboardEvidence?.result?.lights
          .map((light) => light.name)
          .join(', ') ||
        'No warning-light results saved';

      const userContent: UserContent[] = [
        {
          type: 'text',
          text: `Vehicle: ${
            trimmedVehicle || 'Not provided'
          }
Symptom: ${trimmedSymptom}
When it happens: ${trimmedTiming}
Recent work or changes: ${
            trimmedRecentChanges || 'None reported'
          }

Saved engine scan summary: ${
            engineEvidence?.summary ||
            'No engine summary saved'
          }
Saved visible engine parts: ${engineParts}
Saved dashboard scan summary: ${
            dashboardEvidence?.result?.summary ||
            'No dashboard summary saved'
          }
Saved dashboard lights: ${dashboardLights}

Review the user report and every available saved scan before producing the assessment.

In evidenceReview:
- Include one entry for the User report.
- Include an Engine-bay scan entry when engine evidence is available.
- Include a Dashboard scan entry when dashboard evidence is available.
- Do not describe engine components as intact, undamaged, normal, leak-free, or safe based on an engine-bay photo. The engine scan only identifies visible parts unless its saved results explicitly identify a visible concern.
- Use relevance "used" whenever evidence is referenced in the summary, urgency, possible causes, safe next steps, or mechanic notes, even when it only adds uncertainty or a verification step.
- Use "reviewed_not_relevant" only when the evidence did not affect any part of the assessment or recommendations.
- Briefly state the specific observation and how it relates to the symptoms.
- Never invent damage or abnormalities that are not visibly supported.
- Dashboard lights photographed while the engine is off may be part of a normal startup bulb-check cycle; explain this uncertainty when applicable.

Use saved scans only as supporting evidence. Image labels may be uncertain. Provide cautious urgency, possible categories to discuss with a mechanic, safe next steps, and useful notes for the mechanic.`,
        },
      ];

      if (engineEvidence?.photo) {
        userContent.push({
          type: 'image_url',
          image_url: {
            url: `data:${engineEvidence.photo.mimeType};base64,${engineEvidence.photo.base64}`,
          },
        });
      }

      if (dashboardEvidence?.photo) {
        userContent.push({
          type: 'image_url',
          image_url: {
            url: `data:${dashboardEvidence.photo.mimeType};base64,${dashboardEvidence.photo.base64}`,
          },
        });
      }

      const messages = [
        {
          role: 'system',
          content:
            'You help a new car owner organize vehicle symptoms for a qualified mechanic. Return only the requested structured JSON. Do not make a definitive diagnosis, provide repair procedures, estimate prices, or state that a vehicle is safe to drive. Present possible causes as uncertain categories to discuss with a professional. Use stop_safely for symptoms that may indicate an immediate safety risk, including serious braking or steering loss, smoke, fire, strong fuel odor, severe overheating, or rapidly worsening control problems. For stop_safely, advise stopping in a safe location and contacting roadside or emergency assistance as appropriate. Give only low-risk next steps such as documenting conditions, checking the owner manual, or contacting a qualified mechanic. Return no more than 4 concise items in each list.',
        },
        {
          role: 'user',
          content: userContent,
        },
      ];

      const request = (
        responseFormat:
          | typeof ASSESSMENT_SCHEMA
          | { type: 'json_object' },
      ) =>
        fetch(OPENROUTER_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json',
            'X-Title': 'AutoSense',
          },
          body: JSON.stringify({
            model: MODEL_ID,
            temperature: 0.2,
            max_completion_tokens: 1600,
            response_format: responseFormat,
            provider: {
              require_parameters: true,
            },
            messages,
          }),
        });

      let response = await request(
        ASSESSMENT_SCHEMA,
      );

      let payload = (await response
        .json()
        .catch(() => ({}))) as OpenRouterResponse;

      let answer = getAnswer(payload);

      if (
        response.status === 400 ||
        (response.ok && !answer)
      ) {
        response = await request({
          type: 'json_object',
        });

        payload = (await response
          .json()
          .catch(() => ({}))) as OpenRouterResponse;

        answer = getAnswer(payload);
      }

      if (!response.ok) {
        throw new Error(
          payload.error?.message ||
            `OpenRouter returned ${response.status}.`,
        );
      }

      if (!answer) {
        throw new Error(
          payload.choices?.[0]?.message?.refusal ||
            'The model returned no result.',
        );
      }

      const firstBrace = answer.indexOf('{');
      const lastBrace = answer.lastIndexOf('}');

      if (
        firstBrace < 0 ||
        lastBrace <= firstBrace
      ) {
        throw new Error(
          'The model returned an unexpected response. Please try again.',
        );
      }

      const parsed = JSON.parse(
        answer.slice(firstBrace, lastBrace + 1),
      ) as SymptomAssessment;

      if (
        typeof parsed.summary !== 'string' ||
        !parsed.summary.trim() ||
        !isUrgency(parsed.urgency) ||
        !Array.isArray(parsed.evidenceReview) ||
        !Array.isArray(parsed.possibleCauses) ||
        !Array.isArray(parsed.safeNextSteps) ||
        !Array.isArray(parsed.mechanicNotes)
      ) {
        throw new Error(
          'The model did not return a usable assessment.',
        );
      }

      const cleanedResult: SymptomAssessment = {
        summary: parsed.summary.trim(),
        urgency: parsed.urgency,
        evidenceReview: parsed.evidenceReview
          .filter(isEvidenceReview)
          .map((item) => ({
            ...item,
            observation: item.observation.trim(),
          }))
          .slice(0, 3),
        possibleCauses: cleanList(
          parsed.possibleCauses,
        ),
        safeNextSteps: cleanList(
          parsed.safeNextSteps,
        ),
        mechanicNotes: cleanList(
          parsed.mechanicNotes,
        ),
      };

      setResult(cleanedResult);

      setSymptomReport({
        vehicle: trimmedVehicle,
        symptom: trimmedSymptom,
        timing: trimmedTiming,
        recentChanges: trimmedRecentChanges,
        assessment: cleanedResult,
        createdAt: new Date().toISOString(),
      });
    } catch (error) {
      Alert.alert(
        'Assessment failed',
        error instanceof Error
          ? error.message
          : 'Could not assess the symptoms.',
      );
    } finally {
      setLoading(false);
    }
  };

  const reset = () => {
    setVehicle('');
    setSymptom('');
    setTiming('');
    setRecentChanges('');
    setResult(null);
    setSymptomReport(null);
  };

  return (
    <View>
      <Text style={styles.eyebrow}>
        GUIDED TROUBLESHOOTING
      </Text>

      <Text style={styles.title}>
        What are you noticing?
      </Text>

      <Text style={styles.body}>
        Describe what your car is doing. AutoSense
        will help you organize the details and decide
        what to do next.
      </Text>

      {(engineEvidence || dashboardEvidence) && (
        <View style={styles.evidenceCard}>
          <Text style={styles.evidenceTitle}>
            SAVED SCAN EVIDENCE
          </Text>

          {engineEvidence && (
            <View style={styles.evidenceRow}>
              <Text style={styles.evidenceCheck}>
                ✓
              </Text>

              <View style={styles.evidenceCopy}>
                <Text style={styles.evidenceName}>
                  Engine-bay photo attached
                </Text>

                <Text style={styles.evidenceDetail}>
                  {engineEvidence.parts.length
                    ? `${
                        engineEvidence.parts.length
                      } labeled part${
                        engineEvidence.parts.length ===
                        1
                          ? ''
                          : 's'
                      } included`
                    : 'Photo included; scan results not available yet'}
                </Text>
              </View>
            </View>
          )}

          {dashboardEvidence && (
            <View style={styles.evidenceRow}>
              <Text style={styles.evidenceCheck}>
                ✓
              </Text>

              <View style={styles.evidenceCopy}>
                <Text style={styles.evidenceName}>
                  Dashboard photo attached
                </Text>

                <Text style={styles.evidenceDetail}>
                  {dashboardEvidence.result?.lights
                    .length
                    ? `${
                        dashboardEvidence.result.lights
                          .length
                      } identified light${
                        dashboardEvidence.result.lights
                          .length === 1
                          ? ''
                          : 's'
                      } included`
                    : 'Photo included; scan results not available yet'}
                </Text>
              </View>
            </View>
          )}
        </View>
      )}

      <Field
        label="VEHICLE (OPTIONAL)"
        value={vehicle}
        onChangeText={setVehicle}
        placeholder="Example: 2018 Honda Civic"
      />

      <Text style={styles.fieldLabel}>
        WHAT ARE YOU NOTICING?
      </Text>

      <View style={styles.chips}>
        {QUICK_SYMPTOMS.map((item) => {
          const selected = symptom === item;

          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={item}
              style={[
                styles.chip,
                selected && styles.activeChip,
              ]}
              onPress={() => setSymptom(item)}
            >
              <Text
                style={[
                  styles.chipText,
                  selected &&
                    styles.activeChipText,
                ]}
              >
                {item}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <TextInput
        accessibilityLabel="Describe what you are noticing"
        value={symptom}
        onChangeText={setSymptom}
        placeholder="Describe the sound, feeling, smell, light, or behavior"
        placeholderTextColor="#66757B"
        style={[styles.input, styles.multiline]}
        multiline
        textAlignVertical="top"
        maxLength={600}
      />

      <Field
        label="WHEN DOES IT HAPPEN?"
        value={timing}
        onChangeText={setTiming}
        placeholder="Example: braking downhill above 30 mph"
      />

      <Field
        label="RECENT WORK OR CHANGES (OPTIONAL)"
        value={recentChanges}
        onChangeText={setRecentChanges}
        placeholder="Example: hit a pothole two days ago"
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Review my symptoms"
        accessibilityState={{ disabled: loading }}
        disabled={loading}
        style={[
          styles.primaryButton,
          loading && styles.disabled,
        ]}
        onPress={() => void assessSymptoms()}
      >
        {loading ? (
          <ActivityIndicator color="#152013" />
        ) : (
          <Text style={styles.primaryButtonText}>
            Review my symptoms
          </Text>
        )}

        {!loading && (
          <Text style={styles.buttonIcon}>→</Text>
        )}
      </Pressable>

      {loading && (
        <Text style={styles.loadingText}>
          Organizing your observations…
        </Text>
      )}

      {result && (
        <View style={styles.results}>
          <View
            style={[
              styles.urgencyCard,
              {
                borderColor: urgencyColor(
                  result.urgency,
                ),
              },
            ]}
          >
            <View style={styles.urgencyHeader}>
              <View
                style={[
                  styles.urgencyDot,
                  {
                    backgroundColor: urgencyColor(
                      result.urgency,
                    ),
                  },
                ]}
              />

              <Text style={styles.urgencyTitle}>
                {urgencyLabel(result.urgency)}
              </Text>
            </View>

            <Text style={styles.summary}>
              {result.summary}
            </Text>
          </View>

          <EvidenceResultSection
            items={result.evidenceReview}
          />

          <ResultSection
            title="POSSIBLE AREAS TO DISCUSS"
            items={result.possibleCauses}
          />

          <ResultSection
            title="SAFE NEXT STEPS"
            items={result.safeNextSteps}
          />

          <ResultSection
            title="TELL THE MECHANIC"
            items={result.mechanicNotes}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open mechanic-ready report"
            style={styles.reportButton}
            onPress={onOpenReport}
          >
            <Text style={styles.reportButtonText}>
              Open mechanic-ready report
            </Text>

            <Text style={styles.reportButtonIcon}>
              →
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Start a new symptom check"
            style={styles.resetButton}
            onPress={reset}
          >
            <Text style={styles.resetText}>
              Start a new symptom check
            </Text>
          </Pressable>
        </View>
      )}

      <Text style={styles.disclaimer}>
        AutoSense cannot inspect your vehicle or
        confirm a diagnosis. If you feel unsafe, stop
        in a safe place and contact a qualified
        professional.
      </Text>
    </View>
  );
}

function Field({
  label,
  value,
  onChangeText,
  placeholder,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>
        {label}
      </Text>

      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#66757B"
        style={styles.input}
        maxLength={300}
      />
    </View>
  );
}

function EvidenceResultSection({
  items,
}: {
  items: EvidenceReview[];
}) {
  if (!items.length) {
    return null;
  }

  return (
    <View style={styles.resultSection}>
      <Text style={styles.sectionTitle}>
        EVIDENCE CONSIDERED
      </Text>

      {items.map((item, index) => {
        const used = item.relevance === 'used';

        return (
          <View
            key={`${item.source}-${index}`}
            style={styles.resultRow}
          >
            <View
              style={[
                styles.bullet,
                !used && styles.neutralBullet,
              ]}
            />

            <Text style={styles.resultText}>
              <Text style={styles.evidenceSource}>
                {item.source}:{' '}
              </Text>

              {item.observation}

              {!used && (
                <Text style={styles.notRelevantText}>
                  {' '}
                  Reviewed, but not relevant to this
                  assessment.
                </Text>
              )}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function ResultSection({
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
    <View style={styles.resultSection}>
      <Text style={styles.sectionTitle}>
        {title}
      </Text>

      {items.map((item, index) => (
        <View
          key={`${title}-${item}-${index}`}
          style={styles.resultRow}
        >
          <View style={styles.bullet} />

          <Text style={styles.resultText}>
            {item}
          </Text>
        </View>
      ))}
    </View>
  );
}

function getAnswer(payload: OpenRouterResponse) {
  const content =
    payload.choices?.[0]?.message?.content;

  return (
    (typeof content === 'string'
      ? content
      : content
          ?.map((part) => part.text ?? '')
          .join(''))?.trim() ?? ''
  );
}

function cleanList(items: unknown[]) {
  return items
    .filter(
      (item): item is string =>
        typeof item === 'string' &&
        Boolean(item.trim()),
    )
    .map((item) => item.trim())
    .slice(0, 4);
}

function isEvidenceReview(
  value: unknown,
): value is EvidenceReview {
  if (
    typeof value !== 'object' ||
    value === null
  ) {
    return false;
  }

  const item = value as Partial<EvidenceReview>;

  return (
    (item.source === 'User report' ||
      item.source === 'Engine-bay scan' ||
      item.source === 'Dashboard scan') &&
    (item.relevance === 'used' ||
      item.relevance ===
        'reviewed_not_relevant') &&
    typeof item.observation === 'string' &&
    Boolean(item.observation.trim())
  );
}

function isUrgency(
  value: unknown,
): value is Urgency {
  return (
    value === 'stop_safely' ||
    value === 'service_soon' ||
    value === 'monitor'
  );
}

function urgencyLabel(urgency: Urgency) {
  if (urgency === 'stop_safely') {
    return 'Stop safely';
  }

  if (urgency === 'service_soon') {
    return 'Schedule service soon';
  }

  return 'Monitor and document';
}

function urgencyColor(urgency: Urgency) {
  if (urgency === 'stop_safely') {
    return COLORS.red;
  }

  if (urgency === 'service_soon') {
    return COLORS.amber;
  }

  return COLORS.green;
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
    marginBottom: 6,
  },
  evidenceCard: {
    marginTop: 16,
    backgroundColor: COLORS.panel,
    borderColor: COLORS.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 13,
    gap: 10,
  },
  evidenceTitle: {
    color: COLORS.green,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  evidenceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  evidenceCheck: {
    color: COLORS.green,
    fontSize: 14,
    fontWeight: '900',
    marginRight: 9,
    marginTop: 1,
  },
  evidenceCopy: {
    flex: 1,
  },
  evidenceName: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '700',
  },
  evidenceDetail: {
    color: COLORS.muted,
    fontSize: 10,
    lineHeight: 15,
    marginTop: 2,
  },
  field: {
    width: '100%',
  },
  fieldLabel: {
    color: COLORS.muted,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.3,
    marginTop: 17,
    marginBottom: 8,
  },
  input: {
    minHeight: 50,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.panel,
    color: COLORS.text,
    fontSize: 13,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  multiline: {
    minHeight: 108,
    lineHeight: 19,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.panel,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  activeChip: {
    backgroundColor: COLORS.green,
    borderColor: COLORS.green,
  },
  chipText: {
    color: COLORS.muted,
    fontSize: 10,
    fontWeight: '700',
  },
  activeChipText: {
    color: '#152013',
  },
  primaryButton: {
    backgroundColor: COLORS.green,
    minHeight: 52,
    borderRadius: 14,
    paddingHorizontal: 17,
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 20,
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
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.45,
  },
  loadingText: {
    color: COLORS.muted,
    fontSize: 11,
    textAlign: 'center',
    marginTop: 11,
  },
  results: {
    marginTop: 22,
    gap: 13,
  },
  urgencyCard: {
    backgroundColor: COLORS.panel,
    borderRadius: 14,
    borderWidth: 1,
    padding: 15,
  },
  urgencyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    marginBottom: 9,
  },
  urgencyDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  urgencyTitle: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: '800',
  },
  summary: {
    color: COLORS.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  resultSection: {
    backgroundColor: COLORS.panel,
    borderRadius: 14,
    padding: 14,
  },
  sectionTitle: {
    color: COLORS.green,
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 1.2,
    marginBottom: 5,
  },
  resultRow: {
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
  evidenceSource: {
    color: COLORS.text,
    fontWeight: '800',
  },
  notRelevantText: {
    color: COLORS.muted,
    fontStyle: 'italic',
  },
  resultText: {
    color: COLORS.text,
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  reportButton: {
    backgroundColor: COLORS.green,
    borderRadius: 13,
    minHeight: 50,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
  },
  reportButtonText: {
    color: '#152013',
    fontSize: 13,
    fontWeight: '800',
    flex: 1,
  },
  reportButtonIcon: {
    color: '#152013',
    fontSize: 21,
    fontWeight: '700',
  },
  resetButton: {
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 13,
    minHeight: 47,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resetText: {
    color: COLORS.text,
    fontSize: 12,
    fontWeight: '700',
  },
  disclaimer: {
    color: '#718084',
    fontSize: 10,
    lineHeight: 15,
    textAlign: 'center',
    marginTop: 20,
  },
});